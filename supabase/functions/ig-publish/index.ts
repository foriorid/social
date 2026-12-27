// Instagram posting per workspace. Two callers:
// - pg_cron with the shared cron key: job "run" (due posts, every minute) and "daily" (drop old files);
// - the signed-in user: status / connect / disconnect of the workspace's Instagram account.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import postgres from "npm:postgres@3.4.9";
import { containerState, createContainer, GRAPH, GraphError, isToken, MAYBE_LIVE, pickAccount, publish, type Account, type Call, type Kind } from "./publish.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const fail = (code: string, error: string, status = 400) => json({ code, error }, status);

const URL_ = Deno.env.get("SUPABASE_URL")!;
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1 });
const auth = createClient(URL_, JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS")!).default);
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default ?? "";
const admin = createClient(URL_, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const fileUrl = (path: string) => `${URL_}/storage/v1/object/public/ig-media/${path}`;

const caller = (token: string): Call => async (method, path, params = {}) => {
  const q = new URLSearchParams(params);
  const r = await fetch(`${GRAPH}/${path}${method === "GET" && q.size ? `?${q}` : ""}`, {
    method, headers: { Authorization: `Bearer ${token}`, ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
    // A stream body cannot be replayed: with a plain body the runtime silently resends the POST when the connection drops, which could post twice.
    ...(method === "POST" ? { body: new Blob([q.toString()]).stream() } : {}), signal: AbortSignal.timeout(60_000)
  });
  const data = await r.json(); // not JSON: the outcome is unknown, let it throw
  if (data?.error) throw new GraphError(String(data.error.error_user_msg || data.error.message || `Instagram error ${r.status}`));
  if (!r.ok) { if (r.status >= 500) throw new Error(`HTTP ${r.status}`); throw new GraphError(`Instagram error ${r.status}`); }
  return data;
};
const accountOf = async (ws: string) => (await sql`select t.ig_user_id, t.username, t.expires_at, d.decrypted_secret as token from private.ig_tokens t join vault.decrypted_secrets d on d.id = t.secret_id where t.workspace_id = ${ws}::uuid`)[0] as { ig_user_id: string; username: string; expires_at: Date | null; token: string } | undefined;

type Row = { id: string; workspace_id: string; kind: Kind; caption: string; media: string[]; status: string; container_id: string | null; started_at: Date | null };
const WAIT_MAX = 30 * 60_000;

async function step(p: Row) {
  const stop = (error: string) => sql`update public.ig_posts set status = 'failed', error = ${error.slice(0, 500)}, locked_until = null where id = ${p.id}`;
  try {
    if (p.status === "publishing") return await stop(MAYBE_LIVE); // a run died between publishing and saving the result
    const acct = await accountOf(p.workspace_id);
    if (!acct) return await stop("Akun Instagram belum tersambung di workspace ini.");
    const call = caller(acct.token);
    let container = p.status === "processing" ? p.container_id : null;
    if (!container) {
      if (p.media.some(m => !m.startsWith(`${p.workspace_id}/`))) return await stop("File bukan milik workspace ini.");
      container = await createContainer(call, acct.ig_user_id, { kind: p.kind, caption: p.caption, urls: p.media.map(fileUrl) });
      await sql`update public.ig_posts set status = 'processing', container_id = ${container}, started_at = now(), error = null where id = ${p.id}`;
      p.started_at = new Date();
    }
    // Images are ready in seconds, videos can take minutes: check a few times, then leave it to the next minute.
    for (let i = 0; i < 6; i++) {
      const s = await containerState(call, container);
      if (s.state === "bad") return await stop(s.why);
      if (s.state === "ready") {
        await sql`update public.ig_posts set status = 'publishing' where id = ${p.id}`;
        const done = await publish(call, acct.ig_user_id, container);
        await sql`update public.ig_posts set status = 'published', ig_media_id = ${done.id}, permalink = ${done.permalink}, published_at = now(), locked_until = null, error = null where id = ${p.id}`;
        return;
      }
      await new Promise(r => setTimeout(r, 4000));
    }
    if (p.started_at && Date.now() - new Date(p.started_at).getTime() > WAIT_MAX) return await stop("Instagram terlalu lama memproses file. Coba lagi atau kecilkan videonya.");
    await sql`update public.ig_posts set locked_until = null where id = ${p.id}`;
  } catch (e) {
    console.error("ig post", p.id, e instanceof Error ? e.message : e);
    await stop(e instanceof Error ? e.message : String(e));
  }
}

async function run() {
  // The lock outlives one run, so two overlapping runs never take the same post.
  const due = await sql<Row[]>`
    update public.ig_posts set locked_until = now() + interval '5 minutes' where id in (
      select id from public.ig_posts where status in ('scheduled', 'processing', 'publishing') and publish_at <= now() and (locked_until is null or locked_until < now())
      order by publish_at limit 3 for update skip locked)
    returning id, workspace_id, kind, caption, media, status, container_id, started_at`;
  await Promise.all(due.map(step));
  return due.length;
}

async function daily() {
  for (const p of await sql`select id, media from public.ig_posts where status = 'published' and not media_deleted and published_at < now() - interval '3 days' limit 50`) {
    const { error } = await admin.storage.from("ig-media").remove(p.media);
    if (!error) await sql`update public.ig_posts set media_deleted = true where id = ${p.id}`;
  }
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return fail("method", "Gunakan POST.", 405);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return fail("input", "Body harus JSON."); }
  try {
    const cronKey = req.headers.get("x-backup-cron") ?? "";
    if (cronKey) {
      const [k] = await sql`select decrypted_secret as v from vault.decrypted_secrets where name = 'backup_cron_key'`;
      if (!k?.v || k.v !== cronKey) return fail("auth", "Kunci cron salah.", 401);
      if (body.job === "daily") { await daily(); return json({ ok: true }); }
      return json({ ok: true, posts: await run() });
    }
    const { data: who } = await auth.auth.getUser(req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "");
    if (!who.user) return fail("auth", "Sesi login tidak valid. Masuk ulang.", 401);
    const ws = String(body.workspaceId ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(ws)) return fail("input", "Workspace tidak valid.");
    const [m] = await sql`select role from public.workspace_members where workspace_id = ${ws}::uuid and user_id = ${who.user.id}::uuid`;
    if (!m) return fail("forbidden", "Anda bukan anggota workspace ini.", 403);

    if (body.action === "status") { const a = await accountOf(ws); return json({ account: a ? { username: a.username, expiresAt: a.expires_at } : null }); }
    if (m.role !== "owner") return fail("forbidden", "Hanya Owner yang bisa mengatur akun Instagram.", 403);
    if (body.action === "disconnect") {
      const [t] = await sql`delete from private.ig_tokens where workspace_id = ${ws}::uuid returning secret_id`;
      if (t) await sql`delete from vault.secrets where id = ${t.secret_id}`;
      await sql`update public.ig_accounts set ig_user_id = null, dm_ready = false, updated_at = now() where workspace_id = ${ws}::uuid`;
      return json({ ok: true });
    }
    if (body.action === "connect") {
      const token = String(body.token ?? "").trim();
      if (!isToken(token)) return fail("input", "Ini bukan token Instagram. Token yang benar diawali huruf EAA, dari tombol “Generate token”.");
      const call = caller(token);
      const mine = await call("GET", "me/assigned_instagram_accounts", { fields: "id,username", limit: "50" });
      const picked = pickAccount((Array.isArray(mine.data) ? mine.data : []) as Account[], String(body.igUserId ?? ""));
      if ("error" in picked) return fail("input", picked.error);
      if ("choose" in picked) return json({ choose: picked.choose });
      const { id: ig, username } = picked.account;
      await call("GET", `${ig}/content_publishing_limit`, { fields: "quota_usage" }); // refused when the posting permission is missing
      // 0 = never expires. Only used to tell the owner, so a refusal here does not block connecting.
      const info = await call("GET", "debug_token", { input_token: token }).then(r => r.data as { expires_at?: number }, () => null);
      const expires = info?.expires_at ? new Date(info.expires_at * 1000) : null;
      const [other] = await sql`select w.name from private.ig_tokens t join public.workspaces w on w.id = t.workspace_id where t.ig_user_id = ${ig} and t.workspace_id <> ${ws}::uuid`;
      if (other) return fail("input", `@${username} sudah tersambung ke workspace ${other.name}.`);
      const [old] = await sql`select secret_id from private.ig_tokens where workspace_id = ${ws}::uuid`;
      if (old) { await sql`select vault.update_secret(${old.secret_id}::uuid, ${token})`; await sql`update private.ig_tokens set ig_user_id = ${ig}, username = ${username}, expires_at = ${expires}, updated_at = now() where workspace_id = ${ws}::uuid`; }
      else { const [s] = await sql`select vault.create_secret(${token}, ${`ig:${ws}`}) as id`; await sql`insert into private.ig_tokens (workspace_id, secret_id, ig_user_id, username, expires_at) values (${ws}::uuid, ${s.id}::uuid, ${ig}, ${username}, ${expires})`; }
      // Auto DM listens on the same account. Refused when the token may only post: posting still works, Auto DM stays off.
      const dm = await call("POST", `${ig}/subscribed_apps`, { subscribed_fields: "comments,messages,messaging_postbacks" }).then(() => true, e => { console.error("ig subscribe", ws, e instanceof Error ? e.message : e); return false; });
      await sql`insert into public.ig_accounts (workspace_id, ig_user_id, dm_ready) values (${ws}::uuid, ${ig}, ${dm}) on conflict (workspace_id) do update set ig_user_id = excluded.ig_user_id, dm_ready = excluded.dm_ready, updated_at = now()`;
      return json({ account: { username, expiresAt: expires } });
    }
    return fail("input", "Aksi tidak dikenal.");
  } catch (e) {
    if (e instanceof GraphError) return fail("upstream", `Instagram menolak: ${e.message}`, 502);
    console.error(e);
    return fail("server", "Terjadi kesalahan di server. Coba lagi.", 500);
  }
});
