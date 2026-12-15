// Google Calendar for Jadwal Shoot. verify_jwt is off only because Google's OAuth redirect (GET) carries no JWT;
// every POST checks the signed-in user's JWT and workspace membership itself, like creator-api.
// Several Google accounts per workspace; each refresh token is kept in Vault.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import postgres from "npm:postgres@3.4.9";
import { fonnteSend } from "./delivery.ts";
import { DRIVE_SCOPE, SCOPES, backupFileName, backupStamp, emailOf, eventBody, fromGoogle, peekState, readState, signState, type CalEvent } from "./gcal.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const fail = (code: string, error: string, status = 400) => json({ code, error }, status);
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 2 });
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default ?? "";
const admin = createClient(Deno.env.get("SUPABASE_URL")!, SERVICE);
const auth = createClient(Deno.env.get("SUPABASE_URL")!, JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS")!).default);
const SELF = `${Deno.env.get("SUPABASE_URL")}/functions/v1/gcal`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLORS = ["#16a36a", "#2563eb", "#d97706", "#db2777", "#0891b2", "#7c3aed"];
const RANK: Record<string, number> = { editor: 1, admin: 2, owner: 3 };
/** Only send people back to our own app (no open redirect). */
const okReturn = (u: string) => { try { const x = new URL(u); return x.protocol === "https:" && (x.hostname.endsWith("forior.id") || x.hostname.endsWith(".vercel.app") || x.hostname.endsWith(".github.io")); } catch { return false; } };

async function secret(ws: string, name: string): Promise<string | null> {
  const [row] = await sql`
    select private.get_secret(m.user_id, ${name}) as v from public.workspace_members m
    where m.workspace_id = ${ws}::uuid and m.role = 'owner' and private.get_secret(m.user_id, ${name}) is not null
    order by m.created_at limit 1`;
  return row?.v ?? null;
}
async function client(ws: string) {
  const [id, sec] = await Promise.all([secret(ws, "google_client_id"), secret(ws, "google_client_secret")]);
  if (!id || !sec) throw Object.assign(new Error("OAuth Client ID / Secret Google belum disimpan. Buka Settings → AI & Models."), { code: "no_key" });
  return { id, sec };
}
async function accessToken(ws: string, secretId: string, need?: string): Promise<string> {
  const { id, sec } = await client(ws);
  const [row] = await sql`select decrypted_secret as v from vault.decrypted_secrets where id = ${secretId}::uuid`;
  if (!row?.v) throw new Error("Token akun Google hilang. Hubungkan ulang akun ini.");
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: id, client_secret: sec, refresh_token: row.v, grant_type: "refresh_token" }) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.access_token) throw Object.assign(new Error(data.error === "invalid_grant" ? "Izin akun Google kedaluwarsa atau dicabut. Hubungkan ulang akun ini." : `Google menolak token (${data.error ?? r.status}).`), { code: "reauth" });
  if (need && !String(data.scope ?? "").split(" ").includes(need)) throw Object.assign(new Error("Akun Google ini belum memberi izin Google Drive. Klik \"Hubungkan ulang\" lalu centang izin Drive."), { code: "reauth" });
  return data.access_token;
}
async function cal(token: string, path: string, init: { method?: string; body?: unknown; query?: Record<string, string> } = {}) {
  const url = `https://www.googleapis.com/calendar/v3/${path}${init.query ? "?" + new URLSearchParams(init.query) : ""}`;
  const r = await fetch(url, { method: init.method ?? "GET", headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) }, body: init.body ? JSON.stringify(init.body) : undefined });
  if (r.status === 204) return {};
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Google Calendar: ${data.error?.message ?? r.status}`);
  return data;
}

// ---------- Backup to Google Drive ----------
const BACKUP_KEY = "backupDrive";
type BackupCfg = { accountId?: string; folderId?: string; auto?: boolean; last?: { at: string; link: string; files: number; bytes: number; by: string } };
async function drive(token: string, path: string, init: RequestInit & { query?: Record<string, string> } = {}) {
  const r = await fetch(`https://www.googleapis.com/${path}${init.query ? "?" + new URLSearchParams(init.query) : ""}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...init.headers } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Google Drive: ${data.error?.message ?? r.status}`);
  return data;
}
const folder = (token: string, name: string, parent?: string) => drive(token, "drive/v3/files", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder", ...(parent ? { parents: [parent] } : {}) }), query: { fields: "id,webViewLink" } });
async function upload(token: string, parent: string, name: string, type: string, bytes: Uint8Array | string) {
  // Resumable upload: one call for the session, one for the bytes; works for any size.
  const r = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "X-Upload-Content-Type": type }, body: JSON.stringify({ name, parents: [parent] }) });
  const loc = r.headers.get("Location");
  if (!r.ok || !loc) throw new Error(`Google Drive: ${(await r.json().catch(() => ({}))).error?.message ?? r.status}`);
  const put = await fetch(loc, { method: "PUT", headers: { "Content-Type": type }, body: bytes });
  if (!put.ok) throw new Error(`Google Drive: upload ${name} gagal (${put.status}).`);
}

/** Everything the workspace owns: rows as one JSON, storage files as-is. Never secret values (names only). */
async function runBackup(ws: string, by: string, accountId?: string) {
  const [row] = await sql`select value from public.app_state where workspace_id = ${ws}::uuid and key = ${BACKUP_KEY}`;
  const cfg: BackupCfg = row?.value ?? {};
  const id = accountId ?? cfg.accountId ?? "";
  if (!UUID.test(id)) throw new Error("Pilih akun Google untuk menyimpan backup.");
  const [a] = await sql`select id, secret_id from public.gcal_accounts where id = ${id}::uuid and workspace_id = ${ws}::uuid`;
  if (!a) throw new Error("Akun Google tidak ditemukan. Pilih akun lain.");
  const token = await accessToken(ws, a.secret_id, DRIVE_SCOPE);

  let root = id === cfg.accountId ? cfg.folderId : undefined;
  if (root) { const f = await drive(token, `drive/v3/files/${root}`, { query: { fields: "id,trashed" } }).catch(() => null); if (!f || f.trashed) root = undefined; }
  if (!root) root = (await folder(token, "FORIOR Workspace Backup")).id as string;
  const run = await folder(token, backupStamp(), root);

  const [w] = await sql`select * from public.workspaces where id = ${ws}::uuid`;
  const data: Record<string, unknown> = { version: 1, createdAt: new Date().toISOString(), workspace: w };
  data.members = await sql`select m.user_id, m.role, m.created_at, u.email from public.workspace_members m left join auth.users u on u.id = m.user_id where m.workspace_id = ${ws}::uuid`;
  data.secretNames = await sql`select u.email, s.name, s.updated_at from private.user_secrets s join public.workspace_members m on m.user_id = s.user_id and m.workspace_id = ${ws}::uuid left join auth.users u on u.id = s.user_id order by 1, 2`;
  const hidden: Record<string, string[]> = { gcal_accounts: ["secret_id"], ig_accounts: ["verify_token"] };
  const tables = await sql`select table_name from information_schema.columns where table_schema = 'public' and column_name = 'workspace_id' and table_name not in ('workspace_members') and table_name in (select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE') order by 1`;
  for (const { table_name: t } of tables) {
    const rows = await sql`select * from ${sql(t)} where workspace_id = ${ws}::uuid`;
    data[t] = rows.map(r => { for (const c of hidden[t] ?? []) delete r[c]; return r; });
  }
  // Quotations have no workspace column; like their RLS, they belong to the business workspace.
  const business = w.kind === "business";
  if (business) for (const t of ["quote_answers", "quote_approvals", "quote_opens"]) data[t] = await sql`select * from ${sql(t)}`;
  const json = JSON.stringify(data, null, 1);
  await upload(token, run.id, "data.json", "application/json", json);

  const objects = await sql`select bucket_id, name, metadata->>'mimetype' as type from storage.objects where (bucket_id = 'payment-proofs' and name like ${ws + "/%"}) ${business ? sql`or bucket_id = 'quotes'` : sql``} order by 1, 2`;
  let files = 1, bytes = json.length;
  for (const o of objects) {
    const { data: blob, error } = await admin.storage.from(o.bucket_id).download(o.name);
    if (error || !blob) throw new Error(`Gagal membaca file ${o.name} dari storage.`);
    const buf = new Uint8Array(await blob.arrayBuffer());
    await upload(token, run.id, backupFileName(o.bucket_id, o.name), o.type || "application/octet-stream", buf);
    files++; bytes += buf.length;
  }
  const next: BackupCfg = { ...cfg, accountId: id, folderId: root, auto: cfg.auto ?? true, last: { at: new Date().toISOString(), link: run.webViewLink, files, bytes, by } };
  await sql`insert into public.app_state (workspace_id, key, value, updated_at) values (${ws}::uuid, ${BACKUP_KEY}, ${sql.json(next)}, now()) on conflict (workspace_id, key) do update set value = excluded.value, updated_at = now()`;
  return next;
}

/** Sends client WhatsApp queued outside sending hours (private.wa_queue); runs from pg_cron at 08:00 WIB. Three tries per message. */
async function flushWa() {
  const due = await sql`select id, workspace_id, target, message from private.wa_queue where sent_at is null and send_at <= now() and attempts < 3 order by created_at limit 200`;
  let sent = 0;
  for (const r of due) {
    const token = await secret(r.workspace_id, "fonnte");
    const err = token ? await fonnteSend(token, r.target, r.message) : "Token Fonnte belum disimpan";
    if (!err) sent++; else console.error("wa queue", r.id, err);
    await sql`update private.wa_queue set attempts = attempts + 1, error = ${err}, sent_at = ${err ? null : new Date().toISOString()}::timestamptz where id = ${r.id}::uuid`;
  }
  return { due: due.length, sent };
}
async function callback(url: URL): Promise<Response> {
  // Query goes before any #hash, so the app's hash route (e.g. #settings) survives the round trip.
  const back = (ret: string, q: Record<string, string>) => { const [base, hash] = ret.split("#"); return new Response(null, { status: 302, headers: { Location: `${base}${base.includes("?") ? "&" : "?"}${new URLSearchParams(q)}${hash ? `#${hash}` : ""}` } }); };
  const raw = url.searchParams.get("state") ?? "";
  const wsGuess = peekState(raw);
  if (!UUID.test(wsGuess)) return new Response("Permintaan tidak valid.", { status: 400 });
  const { id, sec } = await client(wsGuess);
  const st = await readState(raw, sec);
  if (!st || !okReturn(st.ret)) return new Response("Link kedaluwarsa. Ulangi dari Jadwal Shoot.", { status: 400 });
  if (url.searchParams.get("error")) return back(st.ret, { gcal: "cancel" });
  const [member] = await sql`select role from public.workspace_members where workspace_id = ${st.ws}::uuid and user_id = ${st.uid}::uuid`;
  if (!member) return back(st.ret, { gcal: "error", msg: "Bukan anggota workspace." });
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code: url.searchParams.get("code") ?? "", client_id: id, client_secret: sec, redirect_uri: SELF, grant_type: "authorization_code" }) });
  const tok = await r.json().catch(() => ({}));
  const email = emailOf(tok.id_token ?? "");
  if (!r.ok || !email) return back(st.ret, { gcal: "error", msg: `Google menolak (${tok.error ?? r.status}).` });
  const [existing] = await sql`select id, secret_id from public.gcal_accounts where workspace_id = ${st.ws}::uuid and email = ${email}`;
  if (!tok.refresh_token && !existing) return back(st.ret, { gcal: "error", msg: "Google tidak memberi izin offline. Cabut akses aplikasi di akun Google lalu hubungkan ulang." });
  if (existing) { if (tok.refresh_token) await sql`select vault.update_secret(${existing.secret_id}::uuid, ${tok.refresh_token})`; }
  else {
    const [{ count }] = await sql`select count(*)::int as count from public.gcal_accounts where workspace_id = ${st.ws}::uuid`;
    const [{ sid }] = await sql`select vault.create_secret(${tok.refresh_token}, ${`gcal:${st.ws}:${email}:${crypto.randomUUID()}`}) as sid`;
    await sql`insert into public.gcal_accounts (workspace_id, email, color, is_default, secret_id) values (${st.ws}::uuid, ${email}, ${COLORS[count % COLORS.length]}, ${count === 0}, ${sid}::uuid)`;
  }
  return back(st.ret, { gcal: "ok", email });
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  try {
    if (req.method === "GET") return await callback(url);
    if (req.method !== "POST") return fail("method", "Gunakan POST.", 405);
    // Monthly run from pg_cron: authenticated by a key kept in Vault, not a user JWT.
    const cronKey = req.headers.get("x-backup-cron") ?? "";
    if (cronKey) {
      const [k] = await sql`select decrypted_secret as v from vault.decrypted_secrets where name = 'backup_cron_key'`;
      if (!k?.v || k.v !== cronKey) return fail("auth", "Kunci cron salah.", 401);
      if ((await req.json().catch(() => ({})))?.job === "wa") return json(await flushWa());
      const due = await sql`select workspace_id from public.app_state where key = ${BACKUP_KEY} and coalesce((value->>'auto')::boolean, true) and value ? 'accountId'`;
      const results = [];
      for (const { workspace_id } of due) results.push(await runBackup(workspace_id, "otomatis").then(() => ({ ws: workspace_id, ok: true }), e => ({ ws: workspace_id, ok: false, error: String(e?.message ?? e) })));
      console.log("backup cron", JSON.stringify(results));
      return json({ results });
    }
    const jwt = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    const { data: who, error: authError } = await auth.auth.getUser(jwt);
    if (authError || !who.user) return fail("auth", "Sesi login tidak valid. Masuk ulang.", 401);
    let body: Record<string, any>;
    try { body = await req.json(); } catch { return fail("input", "Body harus JSON."); }
    const ws = String(body.workspaceId ?? "");
    if (!UUID.test(ws)) return fail("input", "Workspace tidak dikenal.");
    const [member] = await sql`select role from public.workspace_members where workspace_id = ${ws}::uuid and user_id = ${who.user.id}::uuid`;
    if (!member) return fail("forbidden", "Anda bukan anggota workspace ini.", 403);
    const account = async () => { const id = String(body.accountId ?? ""); if (!UUID.test(id)) throw new Error("Akun Google tidak dikenal."); const [a] = await sql`select id, email, calendar_id, color, secret_id from public.gcal_accounts where id = ${id}::uuid and workspace_id = ${ws}::uuid`; if (!a) throw new Error("Akun Google tidak ditemukan."); return a; };

    switch (body.action) {
      case "connect": {
        if (RANK[String(member.role)] < RANK.admin) return fail("forbidden", "Hanya Owner/Admin yang bisa menghubungkan akun Google.", 403);
        const ret = String(body.ret ?? "");
        if (!okReturn(ret)) return fail("input", "Alamat kembali tidak diizinkan.");
        const { id, sec } = await client(ws);
        const state = await signState({ ws, uid: who.user.id, ret }, sec);
        const q = new URLSearchParams({ client_id: id, redirect_uri: SELF, response_type: "code", scope: SCOPES, access_type: "offline", prompt: "consent select_account", include_granted_scopes: "true", state });
        return json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${q}`, redirectUri: SELF });
      }
      case "events": {
        const timeMin = String(body.timeMin ?? ""), timeMax = String(body.timeMax ?? "");
        if (Number.isNaN(Date.parse(timeMin)) || Number.isNaN(Date.parse(timeMax))) return fail("input", "Rentang tanggal tidak valid.");
        const accts = await sql`select id, email, calendar_id, color, secret_id from public.gcal_accounts where workspace_id = ${ws}::uuid order by created_at`;
        const events: CalEvent[] = [], errors: { email: string; error: string }[] = [];
        await Promise.all(accts.map(async a => {
          try {
            const token = await accessToken(ws, a.secret_id);
            const data = await cal(token, `calendars/${encodeURIComponent(a.calendar_id)}/events`, { query: { timeMin, timeMax, singleEvents: "true", orderBy: "startTime", maxResults: "250" } });
            for (const e of data.items ?? []) { const x = fromGoogle(e, { id: a.id, email: a.email, color: a.color }); if (x) events.push(x); }
          } catch (e) { errors.push({ email: a.email, error: e instanceof Error ? e.message : String(e) }); }
        }));
        return json({ events, errors });
      }
      case "upsert": {
        const a = await account(), token = await accessToken(ws, a.secret_id);
        const ev = eventBody({ summary: String(body.summary ?? ""), description: String(body.description ?? ""), location: String(body.location ?? ""), start: String(body.start ?? ""), hours: Number(body.hours), guests: Array.isArray(body.guests) ? body.guests.map(String) : [] });
        const eventId = typeof body.eventId === "string" && /^[A-Za-z0-9_-]{5,1024}$/.test(body.eventId) ? body.eventId : "";
        const path = `calendars/${encodeURIComponent(a.calendar_id)}/events${eventId ? `/${eventId}` : ""}`;
        // PATCH replaces the attendee list, so new guests are added to whoever is already invited.
        if (eventId && "attendees" in ev) {
          const cur = await cal(token, path);
          const seen = new Set(ev.attendees!.map(x => x.email));
          ev.attendees = [...(cur.attendees ?? []).filter((x: { email?: string }) => x.email && !seen.has(x.email.toLowerCase())), ...ev.attendees!];
        }
        // Guests get Google's invitation or update email (a moved shoot included); with no guests nobody is notified.
        const data = await cal(token, path, { method: eventId ? "PATCH" : "POST", body: ev, query: { sendUpdates: "all" } });
        return json({ eventId: data.id, link: data.htmlLink, accountId: a.id, email: a.email });
      }
      case "delete": {
        const a = await account(), token = await accessToken(ws, a.secret_id);
        const eventId = String(body.eventId ?? "");
        if (!/^[A-Za-z0-9_-]{5,1024}$/.test(eventId)) return fail("input", "Event tidak dikenal.");
        await cal(token, `calendars/${encodeURIComponent(a.calendar_id)}/events/${eventId}`, { method: "DELETE" }).catch(e => { if (!/404|410|deleted/i.test(String(e))) throw e; });
        return json({ ok: true });
      }
      case "backup": {
        if (RANK[String(member.role)] < RANK.admin) return fail("forbidden", "Hanya Owner/Admin yang bisa membuat backup.", 403);
        return json(await runBackup(ws, who.user.email ?? "admin", body.accountId ? String(body.accountId) : undefined));
      }
      case "backup-auto": {
        if (RANK[String(member.role)] < RANK.admin) return fail("forbidden", "Hanya Owner/Admin.", 403);
        await sql`update public.app_state set value = jsonb_set(value, '{auto}', ${sql.json(!!body.auto)}), updated_at = now() where workspace_id = ${ws}::uuid and key = ${BACKUP_KEY}`;
        return json({ ok: true });
      }
      case "disconnect": {
        if (RANK[String(member.role)] < RANK.admin) return fail("forbidden", "Hanya Owner/Admin yang bisa melepas akun Google.", 403);
        const a = await account();
        const [row] = await sql`select decrypted_secret as v from vault.decrypted_secrets where id = ${a.secret_id}::uuid`;
        if (row?.v) await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(row.v)}`, { method: "POST" }).catch(() => {});
        await sql`delete from public.gcal_accounts where id = ${a.id}::uuid`;
        await sql`delete from vault.secrets where id = ${a.secret_id}::uuid`;
        const [left] = await sql`select id from public.gcal_accounts where workspace_id = ${ws}::uuid and is_default limit 1`;
        if (!left) await sql`update public.gcal_accounts set is_default = true where id = (select id from public.gcal_accounts where workspace_id = ${ws}::uuid order by created_at limit 1)`;
        return json({ ok: true });
      }
      default: return fail("input", "Aksi tidak dikenal.");
    }
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "no_key" || code === "reauth") return fail(code, (e as Error).message);
    console.error(e);
    return fail("server", e instanceof Error ? e.message : "Terjadi kesalahan di server.", 500);
  }
});
