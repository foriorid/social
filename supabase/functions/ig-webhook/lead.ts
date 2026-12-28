// Auto DM leads: reading a WhatsApp number from a chat, what the admin is told, and which DMs still wait for a person.
// Pure, so it is unit-tested. The function does the network calls.
import { followGateMessage, linkMessage, norm, openingMessage, withChoice, type Automation } from "./autodm.ts";

/** Texts of the hand-over. `greet` (optional) is a first WhatsApp to the client; {nama} and {properti} are filled in. */
export type LeadTexts = { ask: string; ask_phone: string; thanks: string; later: string; greet: string };
export const LEAD_DEFAULTS: LeadTexts = {
  ask: "Supaya bisa kami bantu hitungkan, propertinya di mana ya Kak? Sekalian boleh minta nomor WhatsApp-nya, nanti admin kami lanjut bantu di sana 🙏",
  ask_phone: "Siap Kak, noted 🙏 Boleh minta nomor WhatsApp-nya? Admin kami lanjut bantu di sana supaya lebih cepat.",
  thanks: "Terima kasih Kak! Nomornya sudah kami terima. Admin FORIOR akan menghubungi Kakak lewat WhatsApp ya 😊",
  later: "Siap Kak, tidak apa-apa 🙏 Kalau ada yang mau ditanyakan, balas di sini saja ya. Tim kami bantu.",
  greet: ""
};
export const leadTexts = (l: Partial<LeadTexts> | null | undefined): LeadTexts | null => (l ? { ...LEAD_DEFAULTS, ...Object.fromEntries(Object.entries(l).filter(([k, v]) => typeof v === "string" && (v.trim() || k === "greet"))) } : null);

/** The first phone number in a text, in international digits ("0812-3456 789" → "628123456789"), or null. */
export function findPhone(text: string): string | null {
  for (const m of text.matchAll(/\+?\d(?:[\s().-]{0,2}\d){7,15}/g)) {
    const plus = m[0].startsWith("+"), n = m[0].replace(/\D/g, "").replace(/^620/, "62");
    if (plus) return n.length >= 9 && n.length <= 15 ? n : null;
    const id = /^0?8\d{7,11}$/.test(n) ? `62${n.replace(/^0/, "")}` : /^628\d{7,11}$/.test(n) ? n : null;
    if (id) return id;
  }
  return null;
}
export const localPhone = (n: string) => (n.startsWith("62") ? `0${n.slice(2)}` : `+${n}`);

const FILLER = new Set("minta mau dong kak ka min admin ya yah boleh info infonya lihat liat kirim kirimin lagi halo hai hi hallo permisi pagi siang sore malam tanya untuk foto jasa berapa nya ada please pls tolong bisa dan paket paketnya harganya".split(" "));
/** A message that only asks for the keyword ("minta pricelist dong kak"), not one that merely contains it ("harga segini bisa nego?"). */
export function onlyAsks(text: string, keywords: string[]): boolean {
  let t = ` ${norm(text)} `;
  for (const k of [...keywords].map(norm).sort((a, b) => b.length - a.length)) t = t.replaceAll(` ${k} `, "  ");
  return t.split(" ").every(w => !w || FILLER.has(w));
}
/** Greets someone who already said what they have, so their pricelist does not arrive without a word. */
export const hello = (username: string) => `Hai ${username ? `@${username}` : "Kak"}! Terima kasih sudah menghubungi kami 🙏`;
/** What someone answered outside the buttons, short enough to name the lead ("Kost"); a whole sentence is just "Lainnya". */
export const answerName = (said: string) => { const l = said.split("\n").map(x => x.trim()).find(x => x && !isAck(x)) ?? ""; return l && l.split(/\s+/).length <= 4 && l.length <= 40 && !/\d{5}/.test(l) ? l[0].toUpperCase() + l.slice(1) : "Lainnya"; };
/** They would rather not give a number (now): then it is not asked a second time. */
export const isDecline = (text: string) => /\b(nanti|(ga|gak|nggak|ngga|tidak|tak|ndak) (usah|perlu|dulu|mau|jadi)|jangan|(lihat|liat) (lihat|liat)|lewat (sini|dm|ig)|via (dm|ig)|(di sini|disini|dm) (aja|saja)|pikir pikir)\b/.test(norm(text));
/** "ok", "makasih kak", an emoji: nothing to answer. */
export const isAck = (text: string) => { const w = norm(text).split(" ").filter(Boolean), ok = new Set("ok oke okay okey siap sip baik noted thanks thank you thx tq terima kasih makasih makasi trims kak ka ya min banyak".split(" ")); return w.length <= 5 && w.every(x => ok.has(x)); };

/** Whether one of our own messages was written by an automation. Anything else means a person is in the chat. */
export function isBotText(autos: (Automation & { lead?: Partial<LeadTexts> | null })[], text: string): boolean {
  const t = norm(text), mark = "zznamezz";
  if (/^hai \S+( \S+)? terima kasih sudah menghubungi kami\b/.test(t)) return true; // hello()
  return autos.some(a => {
    const l = leadTexts(a.lead), o = openingMessage(a, mark), g = followGateMessage(a);
    const links = [null, ...(a.choices ?? []).map((_, i) => i)].map(i => { const m = linkMessage(withChoice(a, i)); return "attachment" in m ? m.attachment.payload.text : ""; });
    return ["text" in o ? o.text : "", "text" in g ? g.text : "", ...links, ...(l ? [l.ask, l.ask_phone, l.thanks, l.later] : [])].some(s => {
      const [head, ...rest] = norm(s).split(`@${mark}`).map(x => x.trim()); // the name was filled in, so compare around it
      if (!norm(s)) return false;
      if (!t.startsWith(head)) return false;
      let at = head.length; for (const r of rest) { const i = t.indexOf(r, at); if (i < 0) return false; at = i + r.length; }
      return true;
    });
  });
}

type Obj = Record<string, any>;
const messagesOf = (c: Obj): Obj[] => (Array.isArray(c.messages?.data) ? [...c.messages.data] : []).filter(m => m?.created_time).sort((a, b) => Date.parse(b.created_time) - Date.parse(a.created_time));
const mine = (m: Obj, me: { id: string; username: string }) => String(m.from?.id ?? "") === me.id || m.from?.username === me.username;
/** Whether a person of ours wrote in this chat during the last 24 hours. */
export const personInChat = (c: Obj, me: { id: string; username: string }, autos: Automation[], now: Date) =>
  messagesOf(c).some(m => mine(m, me) && String(m.message ?? "").trim() && now.getTime() - Date.parse(m.created_time) < 24 * 3600_000 && !isBotText(autos, m.message));

export type Waiting = { sender: string; username: string; text: string; at: Date };
/** Chats whose last message is theirs, 15 minutes to 24 hours old, after alerts were switched on, and not a mere "ok". */
export function waitingDms(conversations: Obj[], me: { id: string; username: string }, since: Date, now: Date): Waiting[] {
  return conversations.flatMap(c => {
    const m = messagesOf(c)[0], at = Date.parse(m?.created_time), age = now.getTime() - at;
    if (!m || mine(m, me) || !m.from?.id || !(at > since.getTime()) || age < 15 * 60_000 || age > 24 * 3600_000) return [];
    const text = String(m.message ?? "").trim(); if (text && isAck(text)) return [];
    return [{ sender: String(m.from.id), username: String(m.from.username ?? ""), text: text || "(foto, video, atau pesan suara)", at: new Date(at) }];
  });
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const who = (username: string) => (username ? `@${username}` : "Akun Instagram");
/** What the admin gets for a lead. With a number: one tap to start the chat. */
export function leadNotice(l: { username: string; answer: string; messages: string; phone: string | null }): string {
  const hi = `Halo Kak, saya admin FORIOR. Saya lanjutkan dari Instagram soal foto${l.answer ? ` ${l.answer.toLowerCase()}` : " properti"}-nya ya.`;
  return [`🔔 Lead baru dari Instagram${l.phone ? "" : " (belum memberi nomor)"}`, `${who(l.username)}${l.answer ? ` · ${l.answer}` : ""}`, l.messages && `“${cut(l.messages.replace(/\s*\n\s*/g, " / "), 300)}”`,
    l.phone && `WhatsApp: ${localPhone(l.phone)}\nChat: https://wa.me/${l.phone}?text=${encodeURIComponent(hi)}`, !l.phone && `Lanjutkan di DM Instagram${l.username ? `: https://instagram.com/${l.username}` : ""}`].filter(Boolean).join("\n");
}
export const waitingNotice = (list: Waiting[]) => [`⏰ ${list.length} DM Instagram belum dibalas lebih dari 15 menit`, ...list.slice(0, 8).map(w => `• ${who(w.username)}: “${cut(w.text.replace(/\s+/g, " "), 120)}”`), "Buka: https://instagram.com/direct/inbox"].join("\n");
export const greeting = (t: string, l: { username: string; answer: string }) => t.replace(/\{nama\}/gi, l.username ? `@${l.username}` : "").replace(/\{properti\}/gi, l.answer ? l.answer.toLowerCase() : "properti").replace(/ {2,}/g, " ").replace(/ ([,.])/g, "$1").trim();

/** Client WhatsApp only goes out 08:00–21:30 WIB (same rule as delivery.ts): the next 08:00 when `now` is outside that, else null. */
export function quietUntil(now: Date): Date | null {
  const wib = new Date(now.getTime() + 7 * 3600_000), m = wib.getUTCHours() * 60 + wib.getUTCMinutes();
  return m >= 480 && m < 1290 ? null : new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate() + (m >= 480 ? 1 : 0), 1));
}
