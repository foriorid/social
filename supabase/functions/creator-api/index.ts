// Server side of FORIOR Hub: keeps the API keys in Vault and makes the calls that need them.
// Every request carries the signed-in user's JWT (verify_jwt is on) and the active workspace; the caller must
// be a member of it. One set of keys is shared: they belong to the workspace owners (today Alvian owns both
// workspaces), while usage and cost are recorded per workspace by the client.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import Anthropic from "npm:@anthropic-ai/sdk@1.8.0";
import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import postgres from "npm:postgres@3.4.9";
import { announce, teamInvoiceOp, type TeamOp } from "./invoice-server.ts";
import { cleanDoc, copyPhoto, googleToken, parseServiceAccount, SHOWCASE, ShowcaseError, showcaseSlug, writeShowcase } from "./showcase.ts";
import { finalLocked, InvoiceError, type InvoiceData, type InvoiceState, type PayStage } from "./invoice.ts";
import { discordOn, DISCORD_EVENTS_KEY, DISCORD_GUILD_KEY, DISCORD_MENTION_KEY, discordMentions, discordPhaseMessage, discordProjectMessage, fonnteSend, waDeliver, monthChannel, parseThreadLink, rescheduleDiscord, rescheduleWa, sendDiscord, waDue, threadName, waNumber, waOn, waTemplates, waText, WA_TEMPLATES_KEY, type DcId, type DiscordStage, type DiscordThread, type Gallery, type WaStage } from "./delivery.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const fail = (code: string, error: string, status = 400) => json({ code, error }, status);

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1 });
const auth = createClient(Deno.env.get("SUPABASE_URL")!, JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS")!).default);
// Admin client for invitations only (creates the invited account and its sign-in link; sends no email).
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default ?? "";
const admin = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const NAMES = ["anthropic", "google", "meta_token", "ig_user_id", "meta_app_secret", "google_client_id", "google_client_secret", "discord_webhook", "discord_bot", "discord_public_key", "fonnte", "doku_client", "doku_secret", "showcase_sa"] as const;
/** Discord channel webhook (Settings › Integrasi): only real Discord webhook URLs are accepted. */
const DISCORD = /^https:\/\/(?:canary\.|ptb\.)?(?:discord|discordapp)\.com\/api\/webhooks\/\d{5,}\/[\w-]{20,}$/;
/** Discord REST call as the workspace's bot; throws with Discord's own message when it refuses. */
async function discordApi<T>(bot: string, path: string, body?: unknown, method = body ? "POST" : "GET"): Promise<T> {
  const r = await fetch(`https://discord.com/api/v10${path}`, { method, headers: { Authorization: `Bot ${bot}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new DiscordError(r.status, data?.message ?? `Discord error ${r.status}`);
  return data as T;
}
class DiscordError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }
/** Bot permissions the invite link asks for: view, send, embed links, read history, manage channels (month channels), manage threads (rename on reschedule), create public threads, send in threads. */
const BOT_PERMISSIONS = (1024n + 2048n + 16384n + 65536n + 16n + (1n << 17n) + (1n << 34n) + (1n << 35n) + (1n << 38n)).toString();
const MODELS = ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"];

/** A member's display name for team messages: profile name, else the part of the email before @. */
const memberName = (u: { user_metadata?: Record<string, unknown>; email?: string }) => String(u.user_metadata?.display_name || u.email?.split("@")[0] || "");
/** Runs after the response when the runtime allows it (notifications). */
const later = (job: Promise<unknown>) => { const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime; if (rt) rt.waitUntil(job); else return job; };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RANK: Record<string, number> = { editor: 1, admin: 2, owner: 3 };

/** The workspace's key: the first owner of the workspace who saved one. */
async function secret(ws: string, name: string): Promise<string | null> {
  const [row] = await sql`
    select private.get_secret(m.user_id, ${name}) as v
    from public.workspace_members m
    where m.workspace_id = ${ws}::uuid and m.role = 'owner' and private.get_secret(m.user_id, ${name}) is not null
    order by m.created_at limit 1`;
  return row?.v ?? null;
}

/** Settings › Notifikasi for the workspace (built-in messages when nothing is saved). */
async function waConfig(ws: string) {
  const [row] = await sql`select value from public.app_state where workspace_id = ${ws}::uuid and key = ${WA_TEMPLATES_KEY} limit 1`;
  return waTemplates(row?.value);
}
/** Which team Discord messages are switched off (Settings › Notifikasi). */
async function dcConfig(ws: string): Promise<unknown> {
  const [row] = await sql`select value from public.app_state where workspace_id = ${ws}::uuid and key = ${DISCORD_EVENTS_KEY} limit 1`;
  return row?.value;
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return fail("method", "Gunakan POST.", 405);
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const { data: who, error: authError } = await auth.auth.getUser(token);
  if (authError || !who.user) return fail("auth", "Sesi login tidak valid. Masuk ulang.", 401);
  const user = who.user.id;
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return fail("input", "Body harus JSON."); }
  const ws = String(body.workspaceId ?? "");
  if (!UUID.test(ws)) return fail("input", "Workspace tidak dikenal. Muat ulang halaman.");
  const [member] = await sql`select m.role, w.kind from public.workspace_members m join public.workspaces w on w.id = m.workspace_id where m.workspace_id = ${ws}::uuid and m.user_id = ${user}::uuid`;
  if (!member) return fail("forbidden", "Anda bukan anggota workspace ini.", 403);
  const role = String(member.role), kind = String(member.kind);
  const redirectTo = typeof body.redirectTo === "string" && /^https:\/\/[^\s]+$/.test(body.redirectTo) ? body.redirectTo : undefined;
  /** Invite links open Hub itself, and the token is used only when the person presses "Terima undangan":
   *  Supabase's own link is spent by the first GET, which WhatsApp's link preview already makes. */
  const hubBase = (() => { try { const u = new URL(redirectTo ?? ""); if (u.hostname === "forior.id" || u.hostname.endsWith(".forior.id")) return u.origin; } catch { /* default */ } return "https://app.forior.id"; })();
  const links = (rowId: string, g: Gallery) => ({ hub: `${hubBase}/#/photo-delivery/${rowId}`, client: `${hubBase}/gallery/${g.slug}/` });
  /** A fresh sign-in link that lands on "choose a password": invite for new accounts, recovery once confirmed. */
  const inviteLink = async (email: string) => {
    const hubLink = (type: string, hash: string) => `${hubBase}/?invite=${encodeURIComponent(hash)}&t=${type}`;
    const first = await admin.auth.admin.generateLink({ type: "invite", email });
    if (!first.error) return { link: hubLink("invite", first.data.properties.hashed_token), userId: first.data.user.id };
    const again = await admin.auth.admin.generateLink({ type: "recovery", email });
    if (again.error) throw new Error(again.error.message);
    return { link: hubLink("recovery", again.data.properties.hashed_token), userId: again.data.user.id };
  };

  try {
    switch (body.action) {
      case "secrets.status": {
        const rows = await sql`
          select s.name, max(s.updated_at) as updated_at
          from public.workspace_members m cross join lateral private.secret_status(m.user_id) s
          where m.workspace_id = ${ws}::uuid and m.role = 'owner'
          group by s.name`;
        return json({ saved: Object.fromEntries(rows.map(r => [r.name, r.updated_at])) });
      }
      case "secrets.set": {
        if (RANK[role] < RANK.owner) return fail("forbidden", "Hanya Owner yang bisa mengubah API key.", 403);
        const name = String(body.name ?? ""), value = typeof body.value === "string" ? body.value.trim() : "";
        if (!NAMES.includes(name as typeof NAMES[number])) return fail("input", "Nama key tidak dikenal.");
        if (value.length > 4000) return fail("input", "Key terlalu panjang.");
        if (name === "discord_bot" && value && !/^[\w-]{20,}\.[\w-]{4,}\.[\w-]{20,}$/.test(value)) return fail("input", "Itu bukan token bot Discord. Salin dari Discord Developer Portal › Bot › Reset Token.");
        if (name === "discord_public_key" && value && !/^[0-9a-f]{64}$/i.test(value)) return fail("input", "Public Key Discord berupa 64 karakter (0-9, a-f). Salin dari Developer Portal › General Information.");
        if (name === "fonnte" && value && !/^\S{8,200}$/.test(value)) return fail("input", "Itu bukan token Fonnte. Salin dari fonnte.com › Device › Token.");
        if (name === "doku_client" && value && !/^[A-Za-z0-9][\w-]{5,80}$/.test(value)) return fail("input", "Itu bukan Client ID DOKU. Salin dari DOKU Dashboard › Integration › API Keys (mis. BRN-0000-0000000000000).");
        if (name === "doku_secret" && value && !/^\S{10,200}$/.test(value)) return fail("input", "Itu bukan Secret Key DOKU. Salin dari DOKU Dashboard › Integration › API Keys.");
        if (name === "showcase_sa" && value && !parseServiceAccount(value)) return fail("input", "Itu bukan file service account Firebase. Buka Firebase › Project settings › Service accounts › Generate new private key, lalu tempel seluruh isi file JSON-nya.");
        if (name === "showcase_sa" && value && parseServiceAccount(value)!.project_id !== SHOWCASE.project) return fail("input", `Service account ini milik project \"${parseServiceAccount(value)!.project_id}\", bukan \"${SHOWCASE.project}\".`);
        if (name === "discord_webhook" && value && !DISCORD.test(value)) return fail("input", "Itu bukan URL webhook Discord. Salin dari Discord: Pengaturan Server › Integrasi › Webhook › Salin URL Webhook.");
        await sql`select private.set_secret(${user}::uuid, ${name}, ${value})`;
        return json({ ok: true });
      }
      case "discord.test": {
        if (RANK[role] < RANK.admin) return fail("forbidden", "Hanya Owner/Admin yang bisa mengirim pesan tes.", 403);
        const url = await secret(ws, "discord_webhook");
        if (!url) return fail("no_key", "Webhook Discord belum disimpan.");
        const r = await fetch(`${url}?with_components=true`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "FORIOR Workspace", components: [{ type: 1, components: [{ type: 2, style: 5, label: "Buka FORIOR Workspace", url: hubBase }] }], embeds: [{ title: "✅ FORIOR Workspace terhubung", description: "Notifikasi aksi klien di galeri project (pilihan foto, add-on, revisi, persetujuan foto & video) akan masuk ke channel ini.", color: 0x8756e8, footer: { text: "FORIOR Workspace · Projects" }, timestamp: new Date().toISOString() }] }) });
        if (!r.ok) return fail("upstream", r.status === 404 ? "Webhook tidak ditemukan — mungkin sudah dihapus di Discord. Buat webhook baru." : `Discord menolak (${r.status}).`, 502);
        return json({ ok: true });
      }
      case "wa.test": {
        // Settings › Notifikasi: the message as previewed (sample data) to the admin's own number from their profile.
        if (RANK[role] < RANK.admin) return fail("forbidden", "Hanya Owner/Admin yang bisa mengirim pesan tes.", 403);
        const text = String(body.text ?? "").trim();
        if (!text || text.length > 4000) return fail("input", "Pesan kosong atau terlalu panjang.");
        const to = waNumber({ client: { whatsapp: String(who.user.user_metadata?.whatsapp ?? "") } } as Gallery);
        if (!to) return fail("input", "Isi dulu nomor WhatsApp kamu di bagian atas halaman ini.");
        const token = await secret(ws, "fonnte");
        if (!token) return fail("no_key", "Token Fonnte belum disimpan. Buka Settings › Integrasi › WhatsApp.");
        const err = await fonnteSend(token, to, `[TES] ${text}`);
        return err ? fail("upstream", `Fonnte: ${err}`, 502) : json({ ok: true });
      }
      case "discord.phase": {
        // The editor started editing (FYI), or loaded the preview / draft / final photos: tell the admin(s) on Discord with the client link.
        const rowId = String(body.rowId ?? "");
        if (!UUID.test(rowId)) return fail("input", "Project tidak dikenal.");
        const [row] = await sql`select data from public.galleries where id = ${rowId}::uuid and workspace_id = ${ws}::uuid`;
        if (!row) return fail("input", "Project tidak ditemukan.");
        const g = row.data as Gallery;
        const [webhook, bot] = await Promise.all([secret(ws, "discord_webhook"), g.discord?.id ? secret(ws, "discord_bot") : null]);
        const [m] = await sql`select value from public.app_state where workspace_id = ${ws}::uuid and key = ${DISCORD_MENTION_KEY} limit 1`;
        const cfg = await waConfig(ws);
        const stage = String(body.stage ?? "");
        if (!["editing", "preview", "draft", "revision", "final"].includes(stage)) return fail("input", "Tahap tidak dikenal.");
        const editor = memberName(who.user);
        // The client gets this stage's WhatsApp once (Fonnte fetches the ?v= link's photo preview), when the stage has photos.
        // Final files still locked behind an unpaid invoice: skipped, the pelunasan-paid message tells the client instead.
        let wa = "";
        const photos = stage === "preview" ? g.previewPhotos : stage === "draft" ? g.draftPhotos : stage === "revision" ? g.revisionPhotos : stage === "final" ? g.finalPhotos : [];
        if (photos?.length && waDue(g, stage as WaStage) && waNumber(g) && waOn(cfg, stage as WaStage)) {
          const [inv] = stage === "final" ? await sql`select data, state from public.invoices where gallery_id = ${rowId}::uuid` : [];
          const token = inv && finalLocked(inv.data as InvoiceData, inv.state as InvoiceState, g) ? null : await secret(ws, "fonnte");
          if (token) {
            const { err, later } = await waDeliver(sql, ws, token, waNumber(g), waText(g, links(rowId, g).client, stage as WaStage, cfg));
            if (err) wa = `⚠️ WhatsApp otomatis ke klien gagal (Fonnte: ${err}).`;
            else {
              await sql`update public.galleries set data = data || jsonb_build_object('waSent', coalesce(data->'waSent', '{}'::jsonb) || jsonb_build_object(${stage}::text, ${new Date().toISOString()}::text)), updated_at = now() where id = ${rowId}::uuid`;
              wa = later ? `📲 WhatsApp ${stage} ke klien dijadwalkan pukul 08.00 WIB (di luar jam kirim).` : `📲 WhatsApp ${stage} sudah terkirim otomatis ke klien.`;
            }
          }
        }
        const msg = discordPhaseMessage(g, stage as DiscordStage, links(rowId, g), stage === "editing" ? [] : discordMentions(m?.value), editor, "", cfg);
        if (wa.startsWith("📲")) msg.components = msg.components?.map(r => ({ ...r, components: r.components.filter(b => !("url" in b) || !b.url.startsWith("https://wa.me/")) }));
        if (wa && msg.content) msg.content = `${msg.content}\n${wa}`.slice(0, 2000);
        if (!discordOn(await dcConfig(ws), `phase_${stage}` as DcId)) return json({ ok: false, skipped: "off", ...(wa ? { wa } : {}) });
        if (!webhook && !bot) return json({ ok: false, skipped: "no_discord", ...(wa ? { wa } : {}) });
        const sent = await sendDiscord(msg, { thread: g.discord?.id, bot, webhook });
        if (!sent) return fail("upstream", "Discord menolak pesan. Cek bot / webhook di Settings › Integrasi.", 502);
        return json({ ok: true, sent, ...(wa ? { wa } : {}) });
      }
      case "project.changed": {
        // After "Edit detail" is saved: keep the thread name in step, and when the shoot moved, tell the thread and (if asked) the client.
        const rowId = String(body.rowId ?? "");
        if (!UUID.test(rowId)) return fail("input", "Project tidak dikenal.");
        const [row] = await sql`select data from public.galleries where id = ${rowId}::uuid and workspace_id = ${ws}::uuid`;
        if (!row) return fail("input", "Project tidak ditemukan.");
        const g = row.data as Gallery, out: { renamed?: string; renameError?: string; wa?: string } = {};
        const bot = g.discord?.id ? await secret(ws, "discord_bot") : null;
        if (bot && g.discord) {
          const name = threadName(g);
          try {
            const ch = await discordApi<{ name: string }>(bot, `/channels/${g.discord.id}`);
            if (name && ch.name !== name) { await discordApi(bot, `/channels/${g.discord.id}`, { name }, "PATCH"); out.renamed = name; }
          } catch (e) { out.renameError = e instanceof DiscordError && e.status === 403 ? "bot belum punya izin Manage Threads" : e instanceof Error ? e.message : String(e); }
        }
        const from = typeof body.from === "string" ? body.from : null;
        if (from !== null && from !== (g.shootDate ?? "")) {
          if (bot && g.discord && discordOn(await dcConfig(ws), "resched")) await sendDiscord({ content: rescheduleDiscord(from || undefined, g, memberName(who.user)), flags: 4, allowed_mentions: { parse: [], users: [] } }, { thread: g.discord.id, bot });
          const cfg = await waConfig(ws);
          if (body.wa === true && g.shootDate && waOn(cfg, "resched")) {
            const token = await secret(ws, "fonnte");
            out.wa = !token ? "Token Fonnte belum disimpan" : !waNumber(g) ? "Nomor WhatsApp klien belum diisi" : await waDeliver(sql, ws, token, waNumber(g), rescheduleWa(g, links(rowId, g).client, cfg)).then(r => r.err ?? (r.later ? "queued" : "sent"));
          }
        }
        return json(out);
      }
      case "invoice.issue":
      case "invoice.decide":
      case "invoice.mark": {
        // Payments are Owner/Admin only: issue a stage, confirm or reject a transfer receipt, or record a payment received another way.
        if (RANK[role] < RANK.admin) return fail("forbidden", "Hanya Owner/Admin yang bisa mengelola pembayaran.", 403);
        const rowId = String(body.rowId ?? ""), stage = String(body.stage ?? "") as PayStage;
        if (!UUID.test(rowId)) return fail("input", "Project tidak dikenal.");
        const op: TeamOp = body.action === "invoice.issue" ? { op: "issue", stage } : body.action === "invoice.mark" ? { op: "mark", stage } : { op: "decide", paymentId: String(body.paymentId ?? ""), ok: body.ok === true, reason: String(body.reason ?? "") };
        if (op.op !== "decide" && !["dp", "final"].includes(stage)) return fail("input", "Tahap tidak dikenal.");
        const deps = { sql, secret, app: hubBase };
        const r = (await teamInvoiceOp(deps, ws, rowId, op, memberName(who.user)))!; // null only for repeated online payments
        await later(announce(deps, ws, rowId, r.g, r.number, r.event));
        return json({ state: r.state, gallery: r.g });
      }
      case "invoice.proof": {
        // A short-lived link to a client's transfer receipt (private storage).
        if (RANK[role] < RANK.admin) return fail("forbidden", "Hanya Owner/Admin yang bisa melihat bukti transfer.", 403);
        const rowId = String(body.rowId ?? "");
        if (!UUID.test(rowId)) return fail("input", "Project tidak dikenal.");
        const [row] = await sql`select state from public.invoices where gallery_id = ${rowId}::uuid and workspace_id = ${ws}::uuid`;
        const path = ((row?.state as InvoiceState | undefined)?.payments ?? []).find(p => p.id === body.paymentId)?.proof;
        if (!path) return fail("input", "Bukti transfer tidak ditemukan.");
        const { data, error } = await admin.storage.from("payment-proofs").createSignedUrl(path, 600);
        if (error) return fail("upstream", `Gagal membuka bukti: ${error.message}`, 502);
        return json({ url: data.signedUrl });
      }
      case "discord.bot": {
        // Settings: who the bot is, which servers it is in, and the link to invite it.
        if (RANK[role] < RANK.admin) return fail("forbidden", "Hanya Owner/Admin yang bisa mengatur bot Discord.", 403);
        const bot = await secret(ws, "discord_bot");
        if (!bot) return fail("no_key", "Token bot Discord belum disimpan.");
        const me = await discordApi<{ id: string; username: string }>(bot, "/users/@me");
        const guilds = await discordApi<{ id: string; name: string }[]>(bot, "/users/@me/guilds");
        return json({ name: me.username, guilds: guilds.map(x => ({ id: x.id, name: x.name })), invite: `https://discord.com/oauth2/authorize?client_id=${me.id}&scope=bot&permissions=${BOT_PERMISSIONS}` });
      }
      case "discord.thread.create":
      case "discord.thread.link": {
        // Gives a project its Discord thread: a new one in the month channel, or one the team already made (pasted link).
        const rowId = String(body.rowId ?? "");
        if (!UUID.test(rowId)) return fail("input", "Project tidak dikenal.");
        const [row] = await sql`select data from public.galleries where id = ${rowId}::uuid and workspace_id = ${ws}::uuid`;
        if (!row) return fail("input", "Project tidak ditemukan.");
        const bot = await secret(ws, "discord_bot");
        if (!bot) return fail("no_key", "Bot Discord belum dipasang. Buka Settings › Integrasi › Discord.");
        const g = row.data as Gallery;
        let thread: DiscordThread;
        if (body.action === "discord.thread.link") {
          const link = parseThreadLink(String(body.link ?? ""));
          if (!link) return fail("input", "Itu bukan link Discord. Di Discord: tekan lama thread › Salin Link.");
          let ch: { id: string; name: string; type: number };
          try { ch = await discordApi(bot, `/channels/${link.id}`); }
          catch (e) {
            // Discord says 404 for a thread in a server the bot is not in, 403 when it may not see the channel (private category or private thread).
            if (e instanceof DiscordError && e.status === 404) return fail("input", "Thread tidak ditemukan oleh bot. Pastikan link-nya thread di server tempat bot diundang (tekan lama thread › Salin Link).");
            if (e instanceof DiscordError && e.status === 403) return fail("input", "Bot belum boleh melihat thread ini. Di Discord: klik kanan channel induk thread › Edit Channel › Permissions › tambahkan bot (atau role-nya) dengan izin View Channel, Read Message History dan Send Messages in Threads. Kalau thread-nya privat, mention bot di dalam thread supaya ikut bergabung.");
            throw e;
          }
          if (![10, 11, 12].includes(ch.type)) return fail("input", "Link itu channel, bukan thread. Salin link thread project-nya.");
          thread = { id: ch.id, name: ch.name, guild: link.guild };
        } else {
          const [gv] = await sql`select value from public.app_state where workspace_id = ${ws}::uuid and key = ${DISCORD_GUILD_KEY} limit 1`;
          const guild = String(gv?.value?.id ?? "");
          if (!/^\d{15,21}$/.test(guild)) return fail("input", "Pilih server Discord dulu di Settings › Integrasi › Discord.");
          const name = threadName(g), month = monthChannel(g.shootDate);
          if (!name || !month) return fail("input", "Isi jadwal shoot dulu — thread masuk ke channel bulan shoot.");
          type Ch = { id: string; name: string; type: number; parent_id?: string | null };
          const channels = await discordApi<Ch[]>(bot, `/guilds/${guild}/channels`);
          const lower = (x: string) => x.toLowerCase();
          let target = channels.find(c => c.type === 0 && c.name === month.name) ?? (month.legacy ? channels.find(c => c.type === 0 && c.name === month.legacy) : undefined);
          if (!target) {
            const cat = channels.find(c => c.type === 4 && lower(c.name) === lower(month.category)) ?? await discordApi<Ch>(bot, `/guilds/${guild}/channels`, { name: month.category, type: 4 });
            target = await discordApi<Ch>(bot, `/guilds/${guild}/channels`, { name: month.name, type: 0, parent_id: cat.id });
          }
          const made = await discordApi<{ id: string; name: string }>(bot, `/channels/${target.id}/threads`, { name, type: 11, auto_archive_duration: 10080 });
          thread = { id: made.id, name: made.name, guild };
          // Ping every member so all of them join the thread. Listing members needs the Server Members Intent; without it fall back to @everyone.
          const members = await discordApi<{ user: { id: string; bot?: boolean } }[]>(bot, `/guilds/${guild}/members?limit=1000`).catch(() => null);
          const ids = members?.filter(x => !x.user.bot).map(x => x.user.id) ?? [];
          if (discordOn(await dcConfig(ws), "project_new")) await sendDiscord(discordProjectMessage(g, links(rowId, g), ids.length && ids.length <= 80 ? ids : "everyone"), { thread: made.id, bot });
        }
        await sql`update public.galleries set data = jsonb_set(data, '{discord}', ${sql.json(thread as never)}), updated_at = now() where id = ${rowId}::uuid`;
        return json({ discord: thread });
      }
      case "ai": {
        const key = await secret(ws, "anthropic");
        if (!key) return fail("no_key", "API key Anthropic belum disimpan. Buka Settings → AI & Models.");
        const model = String(body.model ?? "");
        if (!MODELS.includes(model)) return fail("input", `Model "${model}" tidak diizinkan.`);
        const maxTokens = Math.min(Math.max(Number(body.maxTokens) || 1500, 64), 8000); // the client already fits this under the per-call cost cap
        const client = new Anthropic({ apiKey: key });
        // Haiku has no server-side refusal fallback; the other tiers retry on Anthropic's default fallback model.
        const fallback = model.includes("haiku") ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const };
        try {
          // Hidden reasoning is billed as output; drafting tasks don't need it (Opus can't turn it off).
          const thinking = model.includes("haiku") ? { thinking: { type: "disabled" as const } } : model.includes("sonnet") ? { thinking: { type: "between_tools" as const } } : {};
          // Optional client documents (Penawaran › Brief): PDFs and images as base64, Word files as extracted text.
          const docs = Array.isArray(body.documents) ? body.documents as Record<string, unknown>[] : [];
          if (docs.length > 8) return fail("input", "Maksimal 8 dokumen sekali analisis.");
          if (docs.reduce((a, d) => a + String(d?.data ?? "").length, 0) > 14_000_000) return fail("input", "Total dokumen terlalu besar (maks ±10 MB).");
          const blocks: unknown[] = [];
          for (const d of docs) {
            const name = String(d?.name ?? "dokumen").slice(0, 120), data = String(d?.data ?? ""), media = String(d?.mediaType ?? "");
            if (d?.kind === "pdf" && media === "application/pdf" && /^[A-Za-z0-9+/=]+$/.test(data)) blocks.push({ type: "document", title: name, source: { type: "base64", media_type: "application/pdf", data } });
            else if (d?.kind === "image" && /^image\/(jpeg|png|webp|gif)$/.test(media) && /^[A-Za-z0-9+/=]+$/.test(data)) blocks.push({ type: "image", source: { type: "base64", media_type: media, data } });
            else if (d?.kind === "text" && data.length <= 200_000) blocks.push({ type: "document", title: name, source: { type: "text", media_type: "text/plain", data } });
            else return fail("input", `Dokumen "${name}" tidak didukung.`);
          }
          const content = blocks.length ? [...blocks, { type: "text", text: String(body.prompt ?? "") }] : String(body.prompt ?? "");
          // deno-lint-ignore no-explicit-any
          const response = await client.beta.messages.create({ ...fallback, ...thinking, model, max_tokens: maxTokens, output_config: { effort: "low" }, system: String(body.system ?? ""), messages: [{ role: "user", content: content as any }] });
          const text = response.content.map(b => (b.type === "text" ? b.text : "")).join("").trim();
          return json({ text, stop_reason: response.stop_reason, model: response.model, usage: { input_tokens: response.usage.input_tokens, output_tokens: response.usage.output_tokens } });
        } catch (e) {
          if (e instanceof Anthropic.AuthenticationError) return fail("bad_key", "API key Anthropic ditolak. Periksa di Settings.", 400);
          if (e instanceof Anthropic.RateLimitError) return fail("rate_limit", "Terlalu banyak permintaan ke Anthropic. Tunggu sebentar.", 429);
          if (e instanceof Anthropic.APIError) return fail("upstream", `Anthropic API error ${e.status ?? ""}: ${e.message}`, 502);
          throw e;
        }
      }
      case "drive": {
        const key = await secret(ws, "google");
        if (!key) return fail("no_key", "Google API key belum disimpan. Buka Settings → AI & Models.");
        const folder = String(body.folderId ?? "");
        if (!/^[A-Za-z0-9_-]{10,}$/.test(folder)) return fail("input", "ID folder tidak valid.");
        // Photo galleries can hold hundreds of files, so follow nextPageToken (capped at 5,000).
        const files: unknown[] = [];
        let pageToken = "";
        do {
          const params = new URLSearchParams({ q: `'${folder}' in parents and trashed = false`, fields: "nextPageToken,files(id,name,mimeType,size,modifiedTime,webViewLink)", pageSize: "1000", orderBy: "folder,name", supportsAllDrives: "true", includeItemsFromAllDrives: "true", key });
          if (pageToken) params.set("pageToken", pageToken);
          const r = await fetch("https://www.googleapis.com/drive/v3/files?" + params);
          const data = await r.json().catch(() => ({}));
          if (!r.ok) return fail("upstream", data?.error?.message ? `Google Drive: ${data.error.message}` : `Google Drive error ${r.status}`, 502);
          files.push(...(data.files ?? []));
          pageToken = data.nextPageToken ?? "";
        } while (pageToken && files.length < 5000);
        return json({ files });
      }
      case "showcase.upload":
      case "showcase.publish": {
        if (RANK[role] < RANK.admin) return fail("forbidden", "Hanya Owner/Admin yang bisa publish ke Showcase.", 403);
        const rowId = String(body.rowId ?? "");
        if (!UUID.test(rowId)) return fail("input", "Project tidak dikenal.");
        const [row] = await sql`select data from public.galleries where id = ${rowId}::uuid and workspace_id = ${ws}::uuid`;
        if (!row) return fail("input", "Project tidak ditemukan.");
        const sa = parseServiceAccount(await secret(ws, "showcase_sa") ?? "");
        if (!sa) return fail("no_key", "Service account Firebase belum disimpan. Buka Settings › Integrasi › Showcase.");
        const g = row.data as Gallery;
        try {
          const token = await googleToken(sa);
          if (body.action === "showcase.upload") {
            const fileId = String(body.fileId ?? "");
            // Only this project's own photos can be copied to the public site.
            if (![...g.previewPhotos, ...g.draftPhotos, ...g.revisionPhotos, ...g.finalPhotos].some(p => p.id === fileId)) return fail("input", "Foto tidak ada di project ini.");
            return json({ url: await copyPhoto(token, fileId) });
          }
          const doc = cleanDoc(body), now = Date.now(), id = g.showcase?.id ?? `foto-${now}`;
          await writeShowcase(token, id, doc, now);
          const files = Object.fromEntries(Object.entries(body.files && typeof body.files === "object" ? body.files as Record<string, unknown> : {}).filter(([, u]) => typeof u === "string" && (doc.gallery.includes(u) || doc.image === u)));
          const showcase = { id, at: new Date(now).toISOString(), url: `${SHOWCASE.site}/foto/${showcaseSlug(doc.title)}`, files };
          await sql`update public.galleries set data = jsonb_set(data, '{showcase}', ${sql.json(showcase)}), updated_at = now() where id = ${rowId}::uuid`;
          return json({ showcase });
        } catch (e) {
          if (e instanceof ShowcaseError) return fail("upstream", e.message, 502);
          throw e;
        }
      }
      case "workspace.galleries": {
        if (RANK[role] < RANK.admin) return fail("forbidden", "Hanya Owner/Admin yang bisa mengimpor dari Workspace.", 403);
        // Read-only copy of Photo Delivery galleries from the FORIOR Workspace app (workspace.forior.id; it left app.forior.id when Hub took that domain).
        // The Workspace password is used once to get a token and is never stored or logged.
        const email = String(body.email ?? "").trim(), password = String(body.password ?? "");
        if (!email || !password || email.length > 200 || password.length > 200) return fail("input", "Isi email dan kata sandi Workspace.");
        const base = "https://workspace.forior.id/api";
        const login = await fetch(`${base}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
        const auth = await login.json().catch(() => ({}));
        if (!login.ok || !auth.token) return fail("workspace_auth", auth.error === "Invalid email or password" ? "Email atau kata sandi Workspace salah." : (auth.error ?? `Workspace menolak login (${login.status}).`), 400);
        const r = await fetch(`${base}/galleries`, { headers: { Authorization: `Bearer ${auth.token}` } });
        const list = await r.json().catch(() => null);
        if (!r.ok || !Array.isArray(list)) return fail("upstream", `Gagal membaca galeri Workspace (${r.status}).`, 502);
        return json({ galleries: list });
      }
      case "members.list": {
        const rows = await sql`
          select m.user_id, m.role, m.created_at, u.email, u.last_sign_in_at
          from public.workspace_members m join auth.users u on u.id = m.user_id
          where m.workspace_id = ${ws}::uuid
          order by case m.role when 'owner' then 0 when 'admin' then 1 else 2 end, m.created_at`;
        return json({ kind, you: role, members: rows.map(r => ({ userId: r.user_id, email: r.email, role: r.role, joinedAt: r.created_at, active: !!r.last_sign_in_at, self: r.user_id === user })) });
      }
      case "members.invite": {
        if (kind !== "business") return fail("forbidden", "Workspace pribadi tidak bisa mengundang anggota.", 403);
        if (RANK[role] < RANK.admin) return fail("forbidden", "Hanya Owner/Admin yang bisa mengundang.", 403);
        const email = String(body.email ?? "").trim().toLowerCase(), newRole = String(body.role ?? "editor");
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return fail("input", "Email belum valid.");
        if (!["editor", "admin"].includes(newRole)) return fail("input", "Peran tidak dikenal.");
        if (newRole === "admin" && role !== "owner") return fail("forbidden", "Hanya Owner yang bisa menambah Admin.", 403);
        const [existing] = await sql`select u.id, u.last_sign_in_at, m.role from auth.users u left join public.workspace_members m on m.user_id = u.id and m.workspace_id = ${ws}::uuid where lower(u.email) = ${email}`;
        if (existing?.role) return fail("input", "Email ini sudah menjadi anggota workspace.");
        let userId = existing?.id as string | undefined, link: string | null = null;
        if (!existing || !existing.last_sign_in_at) { const made = await inviteLink(email); userId = made.userId; link = made.link; }
        await sql`insert into public.workspace_members (workspace_id, user_id, role) values (${ws}::uuid, ${userId!}::uuid, ${newRole}) on conflict do nothing`;
        return json({ added: true, link, existingAccount: !!existing?.last_sign_in_at });
      }
      case "members.link":
      case "members.role":
      case "members.remove": {
        if (RANK[role] < RANK.admin) return fail("forbidden", "Hanya Owner/Admin yang bisa mengelola anggota.", 403);
        const target = String(body.userId ?? "");
        if (!UUID.test(target)) return fail("input", "Anggota tidak dikenal.");
        const [t] = await sql`select m.role, u.email, u.last_sign_in_at from public.workspace_members m join auth.users u on u.id = m.user_id where m.workspace_id = ${ws}::uuid and m.user_id = ${target}::uuid`;
        if (!t) return fail("input", "Anggota tidak ditemukan.");
        if (body.action === "members.link") return json({ link: (await inviteLink(String(t.email))).link });
        if (target === user) return fail("forbidden", "Anda tidak bisa mengubah akses Anda sendiri.", 403);
        if (t.role === "owner") return fail("forbidden", "Owner tidak bisa diubah atau dikeluarkan.", 403);
        if (role !== "owner" && t.role !== "editor") return fail("forbidden", "Admin hanya bisa mengelola Editor.", 403);
        if (body.action === "members.remove") { await sql`delete from public.workspace_members where workspace_id = ${ws}::uuid and user_id = ${target}::uuid`; return json({ ok: true }); }
        const newRole = String(body.role ?? "");
        if (!["editor", "admin"].includes(newRole)) return fail("input", "Peran tidak dikenal.");
        if (newRole === "admin" && role !== "owner") return fail("forbidden", "Hanya Owner yang bisa menjadikan Admin.", 403);
        await sql`update public.workspace_members set role = ${newRole} where workspace_id = ${ws}::uuid and user_id = ${target}::uuid`;
        return json({ ok: true });
      }
      case "instagram": {
        const [token, igId] = await Promise.all([secret(ws, "meta_token"), secret(ws, "ig_user_id")]);
        if (!token || !igId) return fail("no_key", "Token Meta belum disimpan.");
        const username = String(body.username ?? "");
        if (!/^[A-Za-z0-9._]{1,30}$/.test(username)) return fail("input", "Username tidak valid.");
        const fields = `business_discovery.username(${username}){followers_count,media.limit(30){caption,like_count,comments_count,media_type,timestamp}}`;
        const r = await fetch(`https://graph.facebook.com/${encodeURIComponent(igId)}?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(token)}`);
        const data = await r.json().catch(() => ({}));
        if (!r.ok || data.error) return fail("upstream", data.error?.message ?? `Meta API error ${r.status}`, 502);
        return json(data.business_discovery ?? {});
      }
      default:
        return fail("input", "Aksi tidak dikenal.");
    }
  } catch (e) {
    if (e instanceof InvoiceError) return fail(e.code === "server" ? "server" : "input", e.message, e.code === "server" ? 500 : 400);
    if (e instanceof DiscordError) return fail("upstream", e.status === 401 ? "Token bot Discord ditolak. Simpan ulang token di Settings." : e.status === 403 ? `Bot tidak punya izin (${e.message}). Undang ulang bot lewat link di Settings › Integrasi.` : `Discord: ${e.message}`, 502);
    console.error(e);
    return fail("server", "Terjadi kesalahan di server. Coba lagi.", 500);
  }
});
