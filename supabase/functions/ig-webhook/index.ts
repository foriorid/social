// Auto DM. Every workspace uses the Instagram account it connected in Konten (private.ig_tokens). Three callers:
// - Meta (public, verify_jwt off): GET answers the subscription check with the workspace's verify token; POST must
//   carry a valid X-Hub-Signature-256 made with the Meta app secret. Optional: it only makes the answers instant.
// - pg_cron with the shared cron key: job "poll" looks for new comments and DMs every minute.
// - the signed-in owner: actions "check" (permissions, connection), "posts" (posts to choose from), "settings" and "test" (admin), and "starters" (buttons in a new chat).
// Flow: keyword comment → optional public reply → private reply DM with a button → on tap, check follow →
// follow prompt (button re-checks) or the link → optionally ask place and WhatsApp number, and tell the admin. Rules and message shapes live in autodm.ts.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import postgres from "npm:postgres@3.4.9";
import { automationOf, choiceOf, followGateMessage, linkMessage, matchChoice, matchComment, matchDm, matchStarter, NEEDED, newComments, newDms, norm, openingMessage, parseWebhook, pickable, pickReply, plain, pollSince, readStarters, signatureOk, starterButtons, wantsLink, WEBHOOK_FIELDS, withChoice, type Automation, type Message, type WebhookEvent } from "./autodm.ts";
import { answerName, findPhone, greeting, hello, isAck, isDecline, leadNotice, leadTexts, onlyAsks, personInChat, quietUntil, waitingDms, waitingNotice } from "./lead.ts";

const GRAPH = "https://graph.facebook.com/v26.0";
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 2 });
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const later = (job: Promise<unknown>) => { const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime; if (rt) rt.waitUntil(job); else return job; };

/** The workspace's key: the first owner of the workspace who saved one (same rule as creator-api). */
async function secret(ws: string, name: string): Promise<string | null> {
  const [row] = await sql`
    select private.get_secret(m.user_id, ${name}) as v from public.workspace_members m
    where m.workspace_id = ${ws}::uuid and m.role = 'owner' and private.get_secret(m.user_id, ${name}) is not null
    order by m.created_at limit 1`;
  return row?.v ?? null;
}

type Account = { ws: string; igId: string; username: string; token: string };
const accounts = async (where: { ws?: string; igId?: string }) => (await sql`
  select t.workspace_id::text as ws, t.ig_user_id as "igId", t.username, d.decrypted_secret as token
  from private.ig_tokens t join vault.decrypted_secrets d on d.id = t.secret_id
  where (${where.ws ?? null}::uuid is null or t.workspace_id = ${where.ws ?? null}::uuid) and (${where.igId ?? null}::text is null or t.ig_user_id = ${where.igId ?? null}::text)`) as unknown as Account[];
const automations = async (ws: string) => (await sql`select * from public.dm_automations where workspace_id = ${ws}::uuid and active order by created_at`) as unknown as Automation[];

type Ctx = Account & { autos: Automation[] };
const log = (c: Ctx, kind: string, a: Automation | null, user: string, detail = "", comment: string | null = null) =>
  sql`insert into public.dm_events (workspace_id, automation_id, kind, ig_user, comment_id, detail) values (${c.ws}::uuid, ${a?.id ?? null}, ${kind}, ${user}, ${comment}, ${detail.slice(0, 500)})`.catch(e => console.error("log", e));

/** One Graph request. The token travels in a header, never in the URL. */
async function graph(c: Pick<Account, "token">, path: string, init?: { method?: string; body?: unknown }): Promise<{ ok: boolean; data: any; error: string }> {
  const r = await fetch(`${GRAPH}/${path}`, { method: init?.method ?? (init?.body ? "POST" : "GET"), headers: { Authorization: `Bearer ${c.token}`, ...(init?.body ? { "Content-Type": "application/json" } : {}) }, body: init?.body ? JSON.stringify(init.body) : undefined, signal: AbortSignal.timeout(20_000) });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok && !data.error, data, error: String(data.error?.error_user_msg || data.error?.message || `Instagram error ${r.status}`) };
}
/** Sends a DM; if Instagram refuses buttons for this account, sends the plain-text version. Also tells who received it. */
async function send(c: Ctx, recipient: Record<string, string>, m: Message, a: Automation): Promise<{ err: string | null; to: string | null }> {
  const path = `${c.igId}/messages`; // "me" is the system user with this kind of token, not the Instagram account
  let r = await graph(c, path, { body: { recipient, message: m } });
  if (!r.ok) r = await graph(c, path, { body: { recipient, message: plain(m, a) } });
  return { err: r.ok ? null : r.error, to: r.data?.recipient_id ? String(r.data.recipient_id) : null };
}
/** true / false from Instagram, or null when it cannot tell (then the link is sent rather than blocking forever). */
async function follows(c: Ctx, igsid: string): Promise<boolean | null> {
  const r = await graph(c, `${encodeURIComponent(igsid)}?fields=is_user_follow_business`);
  return r.ok && typeof r.data.is_user_follow_business === "boolean" ? r.data.is_user_follow_business : null;
}

/** Tells the admin on WhatsApp (Fonnte) and the team on Discord, whichever is set up. Returns what went wrong, or null when at least one arrived. */
async function tellAdmin(ws: string, text: string): Promise<string | null> {
  const [row] = await sql`select admin_wa from public.ig_accounts where workspace_id = ${ws}::uuid`;
  const [fonnte, discord] = await Promise.all([row?.admin_wa ? secret(ws, "fonnte") : null, secret(ws, "discord_webhook")]);
  const out = await Promise.all([
    fonnte && wa(fonnte, row.admin_wa, text),
    discord && fetch(discord, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: text.slice(0, 1900), flags: 4, allowed_mentions: { parse: [] } }), signal: AbortSignal.timeout(10_000) }).then(r => (r.ok ? null : `Discord menolak (${r.status})`), () => "Discord tidak terjangkau")
  ].filter(x => x !== null && x !== ""));
  if (!out.length) return "Nomor admin (dengan token Fonnte) atau Discord belum diatur.";
  return out.includes(null) ? null : out.join(" | ");
}
/** WhatsApp through the workspace's Fonnte device. null when sent, else the reason. */
async function wa(token: string, target: string, message: string): Promise<string | null> {
  try {
    const r = await fetch("https://api.fonnte.com/send", { method: "POST", headers: { Authorization: token }, body: new URLSearchParams({ target, message, countryCode: "62" }), signal: AbortSignal.timeout(15_000) }), d = await r.json().catch(() => ({}));
    return r.ok && d?.status === true ? null : `Fonnte: ${d?.reason ?? r.status}`;
  } catch { return "Fonnte tidak terjangkau"; }
}
type Lead = { id: string; automation_id: string | null; ig_user: string; username: string; answer: string; messages: string; phone: string | null; state: "asked" | "asked_phone" | "done" };
async function report(c: Ctx, a: Automation | null, l: Lead) {
  const err = await tellAdmin(c.ws, leadNotice(l));
  await sql`update public.dm_leads set notified_at = now() where id = ${l.id}::uuid`;
  if (err) await log(c, "error", a, l.ig_user, `Pemberitahuan admin: ${err}`);
}
const openLead = async (c: Ctx, user: string) => (await sql`select * from public.dm_leads where workspace_id = ${c.ws}::uuid and ig_user = ${user} and updated_at > now() - interval '7 days'`)[0] as Lead | undefined;

/** After the link: note who asked and ask for the place and number, once per person per week. `said`: what they already wrote with their answer. */
async function startLead(c: Ctx, a: Automation, sender: string, answer: string, username: string, said: string) {
  const texts = leadTexts(a.lead); if (!texts) return;
  if (await openLead(c, sender)) { if (answer) await sql`update public.dm_leads set answer = ${answer}, automation_id = ${a.id}::uuid where workspace_id = ${c.ws}::uuid and ig_user = ${sender}`; return; }
  const name = username || String((await graph(c, `${encodeURIComponent(sender)}?fields=username`)).data?.username ?? "");
  await sql`insert into public.dm_leads (workspace_id, automation_id, ig_user, username, answer) values (${c.ws}::uuid, ${a.id}::uuid, ${sender}, ${name}, ${answer})
    on conflict (workspace_id, ig_user) do update set automation_id = excluded.automation_id, username = excluded.username, answer = excluded.answer, messages = '', phone = null, state = 'asked', status = 'Baru', notified_at = null, created_at = now(), updated_at = now()`;
  const lead = said.split(/\s+/).length > 3 || findPhone(said) ? await openLead(c, sender) : undefined;
  if (lead && findPhone(said)) return void await leadReply(c, lead, said); // the number came along: nothing left to ask
  if (lead) await sql`update public.dm_leads set messages = ${said.slice(0, 1000)} where id = ${lead.id}::uuid`;
  const { err } = await send(c, { id: sender }, { text: texts.ask }, a); if (err) await log(c, "error", a, sender, err);
}
/** Their answer to that question. false: nothing left for the automation to do here. */
async function leadReply(c: Ctx, l: Lead, text: string): Promise<boolean> {
  const a = c.autos.find(x => x.id === l.automation_id), texts = leadTexts(a?.lead), phone = findPhone(text);
  if (!a || !texts || (l.phone ? true : l.state === "done" && !phone)) return false;
  const messages = [l.messages, text.trim()].filter(Boolean).join("\n").slice(0, 1000), no = !phone && isDecline(text), state = phone || no || l.state === "asked_phone" ? "done" : "asked_phone";
  const [now] = await sql`update public.dm_leads set phone = ${phone}, messages = ${messages}, state = ${state}, updated_at = now() where id = ${l.id}::uuid and state = ${l.state} and phone is null returning *`;
  if (!now) return true; // the same message through the other route
  await log(c, "lead", a, l.ig_user, phone ? "Nomor diterima" : "");
  if (phone || no || state === "asked_phone") { const { err } = await send(c, { id: l.ig_user }, { text: phone ? texts.thanks : no ? texts.later : texts.ask_phone }, a); if (err) await log(c, "error", a, l.ig_user, err); }
  if (state === "done") await report(c, a, now as unknown as Lead);
  if (phone && texts.greet.trim()) {
    const token = await secret(c.ws, "fonnte"), hello = greeting(texts.greet, l), later = quietUntil(new Date());
    if (later) await sql`insert into private.wa_queue (workspace_id, target, message, send_at) values (${c.ws}::uuid, ${phone}, ${hello}, ${later.toISOString()}::timestamptz)`;
    else { const err = token ? await wa(token, phone, hello) : "Token Fonnte belum disimpan."; if (err) await log(c, "error", a, l.ig_user, `Sapaan WhatsApp: ${err}`); }
  }
  return true;
}

/** `choice`: which answer they gave, for an automation that asks first; without one it asks (again). `named`: their own word for it, when it was not a button. */
async function deliverLink(c: Ctx, auto: Automation, sender: string, choice: number | null = null, username = "", said = "", named = "") {
  if (auto.choices?.length && !auto.choices[choice ?? -1]) { const { err } = await send(c, { id: sender }, openingMessage(auto), auto); await log(c, err ? "error" : "dm_sent", auto, sender, err ?? ""); return; }
  const a = withChoice(auto, choice), answer = named || (auto.choices?.[choice ?? -1]?.label ?? "");
  if (a.require_follow) {
    const f = await follows(c, sender);
    if (f === false) { const { err } = await send(c, { id: sender }, followGateMessage(a, choice), a); await log(c, err ? "error" : "gated", a, sender, err ?? answer); return; }
    if (f === null) await log(c, "error", a, sender, "Status follow tidak terbaca; link tetap dikirim");
  }
  const { err } = await send(c, { id: sender }, linkMessage(a), a);
  await log(c, err ? "error" : "link_sent", a, sender, err ?? answer);
  if (!err) await startLead(c, a, sender, answer, username, said);
}

async function handle(c: Ctx, e: WebhookEvent) {
  if (e.kind === "comment") {
    if (e.fromId === c.igId || e.fromUsername === c.username) return; // our own replies
    const a = matchComment(c.autos, e.text, e.mediaId);
    if (!a) return;
    const [first] = await sql`insert into public.dm_events (workspace_id, automation_id, kind, ig_user, comment_id, detail) values (${c.ws}::uuid, ${a.id}, 'triggered', ${e.fromId}, ${e.commentId}, ${e.text.slice(0, 300)}) on conflict (comment_id) where kind = 'triggered' do nothing returning id`;
    if (!first) return; // duplicate delivery
    const reply = pickReply(a.public_replies);
    if (reply) { const r = await graph(c, `${encodeURIComponent(e.commentId)}/replies`, { body: { message: reply } }); if (!r.ok) await log(c, "error", a, e.fromId, `Balasan publik: ${r.error}`); }
    const { err, to } = await send(c, { comment_id: e.commentId }, openingMessage(a, e.fromUsername), a);
    await log(c, err ? "error" : "dm_sent", a, to ?? e.fromId, err ?? ""); // the DM id, so their answer finds this automation
    return;
  }
  if (e.kind === "payload") {
    const id = automationOf(e.payload), a = c.autos.find(x => x.id === id);
    if (a) await deliverLink(c, a, e.sender, choiceOf(e.payload));
    return;
  }
  const starter = matchStarter(c.autos, e.text);
  if (starter) return await deliverLink(c, starter, e.sender, null, e.username);
  // A button tap arrives as its text ("Lihat pricelist"): continue the automation this person was last sent (7 days)
  // before looking for keywords, or a button that contains a keyword would start the same automation again.
  const [last] = await sql`select automation_id, kind, detail, exists (select 1 from public.dm_events l where l.workspace_id = d.workspace_id and l.ig_user = d.ig_user and l.kind = 'link_sent' and l.at > d.at) as answered
    from public.dm_events d where workspace_id = ${c.ws}::uuid and ig_user = ${e.sender} and kind in ('dm_sent', 'gated') and at > now() - interval '7 days' order by at desc limit 1`;
  const a = c.autos.find(x => x.id === last?.automation_id), said = e.burst || e.text, name = e.username ?? "";
  // What they wrote before our question ("saya Budi dari …") belongs to the lead too.
  const told = [last?.kind === "dm_sent" && !last.answered && last.detail, said].filter(Boolean).join("\n");
  const byKeyword = matchDm(c.autos, said), again = !!byKeyword && onlyAsks(said, byKeyword.keywords);
  const lead = again || (a?.choices?.length && matchChoice(a, e.text, false) !== null) ? undefined : await openLead(c, e.sender);
  if (lead && await leadReply(c, lead, said)) return;
  if (a?.choices?.length) {
    // Once answered, only a tap on another button counts: they may now be telling us the name of their hotel.
    const i = matchChoice(a, e.text, !last.answered) ?? (last.answered ? null : matchChoice(a, said, true));
    if (i !== null) {
      // "Kost" goes with Rumah, but the admin should read what they said.
      const own = norm(said).includes(norm(a.choices[i].label)) ? "" : answerName(said);
      return await deliverLink(c, a, e.sender, i, name, told, own === "Lainnya" ? "" : own);
    }
    const before = last.kind === "gated" ? a.choices.findIndex(x => x.label === last.detail) : -1;
    if (!last.answered && wantsLink(a, e.text)) return await deliverLink(c, a, e.sender, before < 0 ? null : before, name);
    // "Kost", "ruko 3 lantai": not on the buttons, but they did answer. Better the general link than silence.
    const other = a.choices.findIndex(x => x.other);
    if (!last.answered && last.kind === "dm_sent" && other >= 0 && !again && !isAck(said) && !isDecline(said)) return await deliverLink(c, a, e.sender, other, name, told, answerName(said));
  } else if (a && wantsLink(a, e.text)) return await deliverLink(c, a, e.sender, null, name);
  // In a running conversation the keyword must be the whole request: "harga segini bisa nego?" is for a person.
  if (byKeyword && (!last || again)) {
    // "Saya Budi dari Villa Senja, mau minta harga": they answered already, so do not ask.
    const known = byKeyword.choices?.length ? matchChoice(byKeyword, said, true) : null;
    if (known !== null) return await deliverLink(c, { ...byKeyword, choices: byKeyword.choices!.map(x => ({ ...x, message: `${hello(name)}\n\n${x.message}` })) }, e.sender, known, name, said);
    const { err } = await send(c, { id: e.sender }, openingMessage(byKeyword, name), byKeyword); await log(c, err ? "error" : "dm_sent", byKeyword, e.sender, err ?? (again ? "" : said)); }
}

const each = async (c: Ctx, events: WebhookEvent[]) => { for (const e of events) try { await handle(c, e); } catch (err) { console.error(err); await log(c, "error", null, "", err instanceof Error ? err.message : String(err)); } };

/** New comments (latest 12 posts plus the posts an automation names) and new DMs of one account. */
async function poll(acct: Account) {
  const autos = await automations(acct.ws); if (!autos.length) return "off";
  // Claiming the check in the same statement keeps two overlapping runs apart.
  const [was] = await sql`with old as (select polled_at from public.ig_accounts where workspace_id = ${acct.ws}::uuid for update)
    update public.ig_accounts a set polled_at = now() from old where a.workspace_id = ${acct.ws}::uuid and (old.polled_at is null or old.polled_at < now() - interval '30 seconds') returning old.polled_at as at`;
  if (!was) return "busy";
  const c: Ctx = { ...acct, autos }, me = { id: acct.igId, username: acct.username }, since = pollSince(was.at ? new Date(was.at) : null, new Date());
  const fields = "id,comments.limit(30){id,text,username,timestamp,from}", named = [...new Set(autos.flatMap(a => a.media_ids))].slice(0, 50);
  const [recent, chats] = await Promise.all([
    graph(c, `${c.igId}/media?limit=12&fields=${encodeURIComponent(fields)}`),
    graph(c, `${c.igId}/conversations?platform=instagram&limit=15&fields=${encodeURIComponent("updated_time,messages.limit(10){id,created_time,from,message}")}`)
  ]);
  const media: Record<string, unknown>[] = recent.ok ? recent.data.data ?? [] : [], older = named.filter(id => !media.some(m => m.id === id));
  if (older.length) {
    const all = await graph(c, `?ids=${older.map(encodeURIComponent).join(",")}&fields=${encodeURIComponent(fields)}`);
    // One deleted post makes the whole request fail: then ask one by one and skip what is gone.
    if (all.ok) media.push(...Object.values(all.data) as Record<string, unknown>[]);
    else for (const r of await Promise.all(older.map(id => graph(c, `${encodeURIComponent(id)}?fields=${encodeURIComponent(fields)}`)))) if (r.ok) media.push(r.data);
  }
  const errors = [!recent.ok && `Komentar: ${recent.error}`, !chats.ok && `DM: ${chats.error}`].filter(Boolean).join(" | ");
  await sql`update public.ig_accounts set dm_error = ${errors.slice(0, 500) || null} where workspace_id = ${acct.ws}::uuid`;
  await each(c, newComments(media, me, since).slice(0, 25));
  const inbox = chats.ok ? chats.data.data ?? [] : [], now = new Date();
  for (const { at, chat, event } of newDms(inbox, me, since)) {
    // shortcut: only seen here, not on the webhook route; check there too once the webhook is set up.
    if (personInChat(chat, me, autos, now)) continue; // someone of ours is answering: stay out
    // Already answered since that message (by the webhook or an earlier check)?
    const [done] = await sql`select 1 from public.dm_events where workspace_id = ${acct.ws}::uuid and ig_user = ${event.sender} and kind not in ('triggered', 'alert') and at >= ${at} limit 1`;
    if (!done) await each(c, [event]);
  }
  // People who got the link but gave no number within half an hour are still worth a follow-up.
  for (const l of await sql`select * from public.dm_leads where workspace_id = ${acct.ws}::uuid and notified_at is null and state <> 'done' and updated_at < now() - interval '30 minutes' limit 10` as unknown as Lead[]) await report(c, autos.find(a => a.id === l.automation_id) ?? null, l);
  const [cfg] = await sql`select alert_since from public.ig_accounts where workspace_id = ${acct.ws}::uuid`;
  if (cfg.alert_since) {
    const late: ReturnType<typeof waitingDms> = [];
    for (const w of waitingDms(inbox, me, new Date(cfg.alert_since), now)) if (!(await sql`select 1 from public.dm_events where workspace_id = ${acct.ws}::uuid and ig_user = ${w.sender} and kind not in ('triggered', 'error') and at >= ${w.at} limit 1`).length) late.push(w);
    if (late.length) { const err = await tellAdmin(acct.ws, waitingNotice(late)); for (const w of late) await log(c, "alert", null, w.sender, w.text); if (err) await log(c, "error", null, "", `Pemberitahuan admin: ${err}`); }
  }
  return errors || "ok";
}

/** What the owner sees in Auto DM › Koneksi Instagram. Also (re)subscribes the account, which Meta wants per account. */
async function check(acct: Account | undefined, ws: string) {
  await sql`insert into public.ig_accounts (workspace_id) values (${ws}::uuid) on conflict do nothing`;
  const [row] = await sql`select verify_token, polled_at, last_event_at, dm_error, admin_wa, alert_since from public.ig_accounts where workspace_id = ${ws}::uuid`;
  const [fonnte, discord] = await Promise.all([secret(ws, "fonnte"), secret(ws, "discord_webhook")]);
  // A message to the sending phone itself arrives without a sound, so the owner should know.
  const device = fonnte && row.admin_wa ? await fetch("https://api.fonnte.com/device", { method: "POST", headers: { Authorization: fonnte }, signal: AbortSignal.timeout(8000) }).then(r => r.json()).then(d => findPhone(String(d?.device ?? "")), () => null) : null;
  const base = { adminWa: row.admin_wa, alert: !!row.alert_since, fonnte: !!fonnte, discord: !!discord, waSelf: !!device && device === row.admin_wa, username: acct?.username ?? null, verifyToken: row.verify_token, secret: !!await secret(ws, "meta_app_secret"), polledAt: row.polled_at, pollError: row.dm_error, lastEventAt: row.last_event_at };
  if (!acct) return { ...base, missing: [], commentsOk: false, dmOk: false, subscribed: false, starters: null, startersError: null, appId: null, error: null };
  const [info, comments, dms, sub, ice] = await Promise.all([
    graph(acct, `debug_token?input_token=${encodeURIComponent(acct.token)}`),
    graph(acct, `${acct.igId}/media?limit=1&fields=${encodeURIComponent("id,comments.limit(1){id,username}")}`),
    graph(acct, `${acct.igId}/conversations?platform=instagram&limit=1`),
    graph(acct, `${acct.igId}/subscribed_apps?subscribed_fields=${WEBHOOK_FIELDS.join(",")}`, { method: "POST" }),
    graph(acct, `${acct.igId}/messenger_profile?platform=instagram&fields=ice_breakers`)
  ]);
  const scopes = info.ok && Array.isArray(info.data.data?.scopes) ? info.data.data.scopes as string[] : null;
  return { ...base, missing: scopes ? NEEDED.filter(s => !scopes.includes(s)) : [], commentsOk: comments.ok, dmOk: dms.ok, subscribed: sub.ok, starters: ice.ok ? readStarters(ice.data) : null, startersError: ice.ok ? null : ice.error, appId: info.data?.data?.app_id ? String(info.data.data.app_id) : null,
    error: [!comments.ok && `Komentar: ${comments.error}`, !dms.ok && `DM: ${dms.error}`, !sub.ok && `Webhook: ${sub.error}`].filter(Boolean).join(" | ") || null };
}

/** Puts the automations' questions on Instagram as buttons in a new chat. Buttons made elsewhere are only replaced when asked to. */
async function starters(acct: Account | undefined, replace: boolean) {
  if (!acct) return json({ error: "Instagram belum tersambung. Sambungkan di halaman Konten." }, 400);
  const path = `${acct.igId}/messenger_profile`, want = starterButtons(await automations(acct.ws)), now = await graph(acct, `${path}?platform=instagram&fields=ice_breakers`);
  if (!now.ok) return json({ error: `Instagram menolak: ${now.error}` }, 502);
  const has = readStarters(now.data);
  if (has.foreign && !replace) return json(want.length ? { conflict: has.questions } : { questions: has.questions });
  if (!want.length && !has.questions.length) return json({ questions: [] });
  let r = await graph(acct, path, want.length ? { body: { platform: "instagram", ice_breakers: [{ call_to_actions: want }] } } : { method: "DELETE", body: { platform: "instagram", fields: ["ice_breakers"] } });
  if (!r.ok && want.length) r = await graph(acct, path, { body: { platform: "instagram", ice_breakers: [{ call_to_actions: want, locale: "default" }] } }); // some accounts want a locale
  return r.ok ? json({ questions: want.map(x => x.question) }) : json({ error: `Instagram menolak: ${r.error}` }, 502);
}

/** One page of the account's posts, for picking which ones an automation listens to. */
async function posts(acct: Account | undefined, after: string) {
  if (!acct) return json({ error: "Instagram belum tersambung. Sambungkan di halaman Konten." }, 400);
  const r = await graph(acct, `${acct.igId}/media?limit=24&fields=id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp${/^[\w=-]{1,600}$/.test(after) ? `&after=${encodeURIComponent(after)}` : ""}`);
  if (!r.ok) return json({ error: `Instagram menolak: ${r.error}` }, 502);
  return json({ items: pickable(r.data.data), next: r.data.paging?.next ? r.data.paging.cursors?.after ?? null : null });
}

/** Requests from our own cron and app. */
async function own(req: Request, body: Record<string, unknown>): Promise<Response> {
  const cronKey = req.headers.get("x-backup-cron") ?? "";
  if (cronKey) {
    const [k] = await sql`select decrypted_secret as v from vault.decrypted_secrets where name = 'backup_cron_key'`;
    if (!k?.v || k.v !== cronKey) return json({ error: "Kunci cron salah." }, 401);
    const all = await accounts({});
    if (body.job === "posts") return json(await Promise.all(all.map(async a => ({ username: a.username, ...await (await posts(a, "")).json() }))));
    if (body.job === "check") return json(await Promise.all(all.map(async a => { const { verifyToken: _v, adminWa: _w, ...r } = await check(a, a.ws); return r; })));
    return json(await Promise.all(all.map(async a => { try { return [a.username, await poll(a)]; } catch (e) { console.error("poll", a.username, e); return [a.username, "error"]; } })));
  }
  const auth = createClient(Deno.env.get("SUPABASE_URL")!, JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS")!).default);
  const { data: who } = await auth.auth.getUser(req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "");
  if (!who.user) return json({ error: "Sesi login tidak valid. Masuk ulang." }, 401);
  const ws = String(body.workspaceId ?? "");
  if (!["check", "posts", "settings", "test", "starters"].includes(String(body.action)) || !/^[0-9a-f-]{36}$/i.test(ws)) return json({ error: "Permintaan tidak dikenal." }, 400);
  const [m] = await sql`select 1 from public.workspace_members where workspace_id = ${ws}::uuid and user_id = ${who.user.id}::uuid and role = 'owner'`;
  if (!m) return json({ error: "Hanya Owner yang bisa mengatur Auto DM." }, 403);
  if (body.action === "settings") {
    const raw = String(body.adminWa ?? "").trim(), phone = raw ? findPhone(raw) : null;
    if (raw && !phone) return json({ error: "Nomor WhatsApp tidak valid. Contoh: 0812 3456 7890." }, 400);
    await sql`insert into public.ig_accounts (workspace_id, admin_wa, alert_since) values (${ws}::uuid, ${phone}, ${body.alert ? new Date().toISOString() : null}::timestamptz)
      on conflict (workspace_id) do update set admin_wa = excluded.admin_wa, alert_since = case when excluded.alert_since is null then null else coalesce(ig_accounts.alert_since, excluded.alert_since) end`;
    return json({ ok: true, adminWa: phone });
  }
  if (body.action === "test") { const err = await tellAdmin(ws, "🔔 Tes dari FORIOR Workspace: pemberitahuan lead Instagram akan masuk ke sini."); return err ? json({ error: err }, 502) : json({ ok: true }); }
  const [acct] = await accounts({ ws });
  if (body.action === "starters") return await starters(acct, body.replace === true);
  return body.action === "posts" ? await posts(acct, String(body.after ?? "")) : json(await check(acct, ws));
}

Deno.serve(async req => {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method === "GET") {
    const token = url.searchParams.get("hub.verify_token") ?? "";
    if (url.searchParams.get("hub.mode") === "subscribe" && /^[0-9a-f]{32}$/.test(token)) {
      const [row] = await sql`select 1 from public.ig_accounts where verify_token = ${token}`;
      if (row) return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
    }
    return new Response("forbidden", { status: 403 });
  }
  if (req.method !== "POST") return new Response("method", { status: 405 });
  const raw = await req.text();
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return new Response("bad json", { status: 400 }); }
  const signature = req.headers.get("x-hub-signature-256");
  if (!signature && (req.headers.get("x-backup-cron") || (body as { action?: unknown })?.action)) {
    try { return await own(req, body as Record<string, unknown>); } catch (e) { console.error(e); return json({ error: "Terjadi kesalahan di server. Coba lagi." }, 500); }
  }
  const byAccount = new Map<string, WebhookEvent[]>();
  for (const e of parseWebhook(body)) byAccount.set(e.igId, [...(byAccount.get(e.igId) ?? []), e]);
  try {
    for (const [igId, list] of byAccount) {
      const [acct] = await accounts({ igId });
      if (!acct) continue;
      const appSecret = await secret(acct.ws, "meta_app_secret");
      if (!appSecret || !(await signatureOk(raw, signature, appSecret))) return new Response("bad signature", { status: 401 });
      await sql`update public.ig_accounts set last_event_at = now() where workspace_id = ${acct.ws}::uuid`;
      const autos = await automations(acct.ws);
      if (autos.length) await later(each({ ...acct, autos }, list)); // Meta wants its answer before the slow work
    }
  } catch (err) { console.error(err); }
  return new Response("ok", { status: 200 }); // Meta retries anything else
});
