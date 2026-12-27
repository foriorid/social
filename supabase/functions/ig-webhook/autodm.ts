// Auto DM rules (comment → DM → follow check → link), shared by the ig-webhook Edge Function and the app.
// Pure, so it is unit-tested. The function does the network calls; this file decides what to send.

/** One answer to the question in the opening DM, with what that answer gets. */
/** `also`: other words that mean this answer, comma-separated. `other`: also used for anything that fits no answer. */
export type Choice = { label: string; message: string; link_label: string; link_url: string; also?: string; other?: boolean };
export type Automation = {
  id: string; name: string; active: boolean;
  keywords: string[]; match_mode: "contains" | "exact"; media_ids: string[]; dm_keywords: boolean;
  public_replies: string[]; opening: string; button_label: string;
  require_follow: boolean; follow_prompt: string; follow_button: string;
  link_message: string; link_label: string; link_url: string;
  /** Two or more: the opening DM asks, and the answer decides the link. Empty: one link for everybody. */
  choices?: Choice[];
  /** After the link: ask for the place and a WhatsApp number, and tell the admin (texts in lead.ts). null: off. */
  lead?: { ask?: string; ask_phone?: string; thanks?: string; later?: string; greet?: string } | null;
  /** The question shown as a button in a new chat ("" = none). */
  starter?: string;
};

export type WebhookEvent =
  | { kind: "comment"; igId: string; commentId: string; text: string; fromId: string; fromUsername: string; mediaId: string }
  | { kind: "payload"; igId: string; sender: string; payload: string }
  /** `burst`: everything they wrote since our last message, when it came in several messages. */
  | { kind: "dm"; igId: string; sender: string; text: string; burst?: string; username?: string };

export type Message = { text: string; quick_replies?: { content_type: "text"; title: string; payload: string }[] } | { attachment: { type: "template"; payload: { template_type: "button"; text: string; buttons: { type: "web_url"; url: string; title: string }[] } } };

export const norm = (v: string) => v.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9#@]+/g, " ").trim();

/** Keyword hit: "contains" = the keyword appears as whole word(s) anywhere; "exact" = the whole comment is the keyword. */
export function hits(a: Pick<Automation, "keywords" | "match_mode">, text: string): boolean {
  const t = norm(text);
  if (!a.keywords.length) return true;
  return a.keywords.map(norm).filter(Boolean).some(k => a.match_mode === "exact" ? t === k : ` ${t} `.includes(` ${k} `));
}

/** The automation for a comment on this media: one made for this post wins from a general one (empty media list = every post and reel). */
export function matchComment(autos: Automation[], text: string, mediaId: string): Automation | null {
  const on = autos.filter(a => a.active && hits(a, text));
  return on.find(a => a.media_ids.includes(mediaId)) ?? on.find(a => !a.media_ids.length && a.keywords.length > 0) ?? null;
}

/** First active automation that also listens to the keyword in DMs. */
export function matchDm(autos: Automation[], text: string): Automation | null {
  return autos.find(a => a.active && a.dm_keywords && a.keywords.length > 0 && hits(a, text)) ?? null;
}

/** The automation whose chat button was tapped; without a webhook the tap is only seen as its text. */
export const matchStarter = (autos: Automation[], text: string) => autos.find(a => a.active && a.starter?.trim() && norm(a.starter) === norm(text)) ?? null;

const PREFIX = "FORIOR_LINK:";
export const payloadFor = (id: string, choice?: number | null) => PREFIX + id + (choice == null ? "" : `#${choice}`);
/** What Instagram should show in a new chat: the active automations' questions, oldest first, at most 4. */
export const starterButtons = (autos: Automation[]) => autos.filter(a => a.active && a.starter?.trim()).slice(0, 4).map(a => ({ question: a.starter!.trim().slice(0, 80), payload: payloadFor(a.id) }));
/** The buttons Instagram has now, and whether someone else (ManyChat, the Instagram app) made any of them. */
export function readStarters(data: unknown): { questions: string[]; foreign: boolean } {
  const all = ((Array.isArray((data as { data?: unknown })?.data) ? (data as { data: Record<string, any>[] }).data : []).flatMap(d => [d, ...(Array.isArray(d.ice_breakers) ? d.ice_breakers : [])]).flatMap(d => (Array.isArray(d.call_to_actions) ? d.call_to_actions : d.question ? [d] : []))) as { question?: string; payload?: string }[];
  return { questions: [...new Set(all.map(x => String(x.question ?? "")).filter(Boolean))], foreign: all.some(x => !String(x.payload ?? "").startsWith(PREFIX)) };
}
export const automationOf = (payload: string) => (payload.startsWith(PREFIX) ? payload.slice(PREFIX.length).split("#")[0] : null);
export const choiceOf = (payload: string) => { const n = /#(\d)$/.exec(payload)?.[1]; return n ? Number(n) : null; };
/** The automation as it is for one answer: that answer's message and link. */
export const withChoice = (a: Automation, i: number | null): Automation => { const c = i == null ? undefined : a.choices?.[i]; return c ? { ...a, link_message: c.message, link_label: c.link_label, link_url: c.link_url } : a; };
/** Which answer a text is: the button itself, or (loose) typed words that point to exactly one ("resort di Ubud kak" with "resort" under Hotel). */
export function matchChoice(a: Automation, text: string, loose: boolean): number | null {
  const t = norm(text), labels = (a.choices ?? []).map(c => norm(title(c.label, "")));
  const exact = labels.findIndex(l => l && l === t); if (exact >= 0) return exact;
  if (!loose) return null;
  const fits = labels.flatMap((l, i) => ([...l.split(" ").filter(w => w.length > 3), ...(a.choices![i].also ?? "").split(",").map(norm)].some(w => w && ` ${t} `.includes(` ${w} `)) ? [i] : []));
  return fits.length === 1 ? fits[0] : null;
}
/** Typed replies that mean "send me the link" (fallback when buttons are not shown). */
export const wantsLink = (a: Automation, text: string) => { const t = norm(text); return ["link", "kirim link", "mau", "sudah", "sudah follow", "done", norm(title(a.button_label, "Kirim link")), norm(title(a.follow_button, "Sudah follow"))].filter(Boolean).includes(t); };

const title = (v: string, d: string) => (v.trim() || d).slice(0, 20); // Instagram cuts button titles at 20 chars
const fill = (v: string, name: string) => v.replace(/\{nama\}|\{name\}|\{username\}/gi, name ? `@${name}` : "kak").trim();

export function pickReply(list: string[], rand = Math.random()): string | null {
  const l = list.map(s => s.trim()).filter(Boolean);
  return l.length ? l[Math.floor(rand * l.length) % l.length] : null;
}

export const openingMessage = (a: Automation, username = ""): Message => ({ text: fill(a.opening || "Hai {nama}! Terima kasih sudah komentar. Tekan tombol di bawah untuk dapat link-nya ya.", username), quick_replies: a.choices?.length ? a.choices.map((c, i) => ({ content_type: "text" as const, title: title(c.label, `Pilihan ${i + 1}`), payload: payloadFor(a.id, i) })) : [{ content_type: "text", title: title(a.button_label, "Kirim link"), payload: payloadFor(a.id) }] });
export const followGateMessage = (a: Automation, choice: number | null = null): Message => ({ text: fill(a.follow_prompt || "Sedikit lagi! Follow akun kami dulu ya, lalu tekan tombol di bawah untuk dapat link-nya.", ""), quick_replies: [{ content_type: "text", title: title(a.follow_button, "Sudah follow"), payload: payloadFor(a.id, choice) }] });
export const linkMessage = (a: Automation): Message => ({ attachment: { type: "template", payload: { template_type: "button", text: (a.link_message || "Ini link-nya. Terima kasih sudah follow!").slice(0, 640), buttons: [{ type: "web_url", url: a.link_url, title: title(a.link_label, "Buka link") }] } } });
/** Plain-text versions for accounts where buttons/quick replies are refused. */
export const plain = (m: Message, a: Automation): Message => "text" in m ? { text: `${m.text}\n\n${(m.quick_replies?.length ?? 0) > 1 ? `Balas dengan salah satu: ${m.quick_replies!.map(q => q.title).join(", ")}.` : "Balas pesan ini dengan kata *LINK*."}` } : { text: `${a.link_message || "Ini link-nya:"}\n${a.link_url}` };

export function validate(a: Partial<Automation>): string | null {
  if (!a.name?.trim()) return "Isi nama automation.";
  if (!a.keywords?.length && !a.media_ids?.length) return "Isi minimal satu kata kunci (atau pilih post tertentu).";
  if (a.choices?.length) {
    if (a.choices.length < 2) return "Isi minimal dua pilihan jawaban.";
    if (a.choices.some(c => !c.label.trim())) return "Isi nama tiap pilihan jawaban.";
    if (new Set(a.choices.map(c => norm(c.label))).size < a.choices.length) return "Nama pilihan jawaban tidak boleh sama.";
    const bad = a.choices.find(c => !/^https:\/\/\S+$/.test(c.link_url)); if (bad) return `Link untuk “${bad.label}” harus diawali https://`;
    if (a.choices.some(c => c.message.length > 640)) return "Pesan terlalu panjang.";
  } else if (!/^https:\/\/\S+$/.test(a.link_url ?? "")) return "Link harus diawali https://";
  if ((a.opening ?? "").length > 900 || (a.link_message ?? "").length > 640) return "Pesan terlalu panjang.";
  return null;
}

/** Reads Meta's webhook body (object "instagram") into the events Auto DM cares about. Echoes are skipped. */
export function parseWebhook(body: unknown): WebhookEvent[] {
  const out: WebhookEvent[] = [];
  const b = (body ?? {}) as { object?: string; entry?: Record<string, unknown>[] };
  if (b.object !== "instagram" || !Array.isArray(b.entry)) return out;
  for (const e of b.entry) {
    const igId = String(e.id ?? "");
    for (const c of (Array.isArray(e.changes) ? e.changes : []) as { field?: string; value?: Record<string, unknown> }[]) {
      const v = c.value ?? {};
      const commentId = v.comment_id ?? v.id; // Unified login sends comment_id, Instagram login sends id
      if (c.field !== "comments" || !commentId) continue;
      const from = (v.from ?? {}) as { id?: string; username?: string }, media = (v.media ?? {}) as { id?: string };
      out.push({ kind: "comment", igId, commentId: String(commentId), text: String(v.text ?? ""), fromId: String(from.id ?? ""), fromUsername: String(from.username ?? ""), mediaId: String(media.id ?? "") });
    }
    for (const m of (Array.isArray(e.messaging) ? e.messaging : []) as Record<string, any>[]) {
      const sender = String(m.sender?.id ?? "");
      if (!sender || sender === igId || m.message?.is_echo) continue;
      const payload = m.postback?.payload ?? m.message?.quick_reply?.payload;
      if (payload) out.push({ kind: "payload", igId, sender, payload: String(payload) });
      else if (typeof m.message?.text === "string") out.push({ kind: "dm", igId, sender, text: m.message.text });
    }
  }
  return out;
}

/** Hex HMAC-SHA256 check of Meta's X-Hub-Signature-256 header, constant-time compare. */
export async function signatureOk(raw: string, header: string | null, appSecret: string): Promise<boolean> {
  if (!header?.startsWith("sha256=") || !appSecret) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const hex = [...mac].map(x => x.toString(16).padStart(2, "0")).join(""), got = header.slice(7);
  if (got.length !== hex.length) return false;
  let diff = 0; for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

/* ---------- Checking by ourselves (every minute), for accounts whose webhook is not set up ---------- */
type Obj = Record<string, any>;
const list = (v: unknown): Obj[] => (Array.isArray((v as Obj)?.data) ? (v as Obj).data : []);

/** From when to look: a little before the last check, or just now when the last one is long ago (so switching on never answers old comments). */
export function pollSince(last: Date | null, now: Date): Date {
  const age = last ? now.getTime() - last.getTime() : Infinity;
  return new Date(age <= 15 * 60_000 ? last!.getTime() - 2 * 60_000 : now.getTime() - 2 * 60_000);
}

/** New comments by others in `media` (each with its latest comments), oldest first. */
export function newComments(media: Obj[], me: { id: string; username: string }, since: Date): Extract<WebhookEvent, { kind: "comment" }>[] {
  const out = new Map<string, { at: number; e: Extract<WebhookEvent, { kind: "comment" }> }>();
  for (const m of media) for (const c of list(m.comments)) {
    const at = Date.parse(c.timestamp), user = String(c.from?.username ?? c.username ?? "");
    if (!c.id || !(at > since.getTime()) || user === me.username || String(c.from?.id ?? "") === me.id) continue;
    out.set(String(c.id), { at, e: { kind: "comment", igId: me.id, commentId: String(c.id), text: String(c.text ?? ""), fromId: String(c.from?.id ?? ""), fromUsername: user, mediaId: String(m.id) } });
  }
  return [...out.values()].sort((a, b) => a.at - b.at).map(x => x.e);
}

/** Conversations whose newest message is a new text from the other person. */
export function newDms(conversations: Obj[], me: { id: string; username: string }, since: Date): { at: Date; chat: Obj; event: Extract<WebhookEvent, { kind: "dm" }> }[] {
  return conversations.flatMap(c => {
    const all = list(c.messages).sort((a, b) => Date.parse(b.created_time) - Date.parse(a.created_time)), m = all[0], at = Date.parse(m?.created_time);
    if (!m?.message || !(at > since.getTime()) || !m.from?.id || String(m.from.id) === me.id || m.from.username === me.username) return [];
    const ours = all.findIndex(x => String(x.from?.id) === me.id || x.from?.username === me.username), theirs = (ours < 0 ? all : all.slice(0, ours)).filter(x => x.message && Date.parse(x.created_time) > since.getTime());
    return [{ at: new Date(at), chat: c, event: { kind: "dm" as const, igId: me.id, sender: String(m.from.id), text: String(m.message), burst: theirs.reverse().map(x => String(x.message)).join("\n"), username: String(m.from.username ?? "") } }];
  });
}

export const NEEDED = ["instagram_basic", "instagram_manage_comments", "instagram_manage_messages"];
export const WEBHOOK_FIELDS = ["comments", "messages", "messaging_postbacks"];

/** A post as the picker shows it. */
export type Pickable = { id: string; caption: string; thumb: string | null; kind: "Feed" | "Carousel" | "Reels"; at: string; url: string | null };
export const pickable = (media: unknown): Pickable[] => (Array.isArray(media) ? media as Obj[] : []).filter(m => m?.id).map(m => ({
  id: String(m.id), caption: String(m.caption ?? "").slice(0, 200), thumb: m.thumbnail_url ?? (m.media_type === "VIDEO" ? null : m.media_url) ?? null,
  kind: m.media_type === "CAROUSEL_ALBUM" ? "Carousel" : m.media_type === "VIDEO" ? "Reels" : "Feed", at: String(m.timestamp ?? ""), url: m.permalink ?? null
}));
