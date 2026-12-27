import assert from "node:assert/strict";
import { test } from "node:test";
import { openingMessage, plain, type Automation } from "../../supabase/functions/ig-webhook/autodm.ts";
import { answerName, findPhone, greeting, hello, isAck, isBotText, isDecline, LEAD_DEFAULTS, leadNotice, leadTexts, localPhone, onlyAsks, personInChat, quietUntil, waitingDms } from "../../supabase/functions/ig-webhook/lead.ts";

const a: Automation = { id: "a", name: "P", active: true, keywords: ["PRICELIST", "PRICE LIST", "HARGA"], match_mode: "contains", media_ids: [], dm_keywords: true, public_replies: [], opening: "Hai {nama}! Makasih 🙏\n\nPropertinya apa?", button_label: "", require_follow: false, follow_prompt: "", follow_button: "", link_message: "Ini pricelist", link_label: "", link_url: "https://f.id", lead: {} };
const me = { id: "1", username: "forior.id" }, now = new Date("2026-12-29T05:00:00Z"), ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
const chat = (...m: [string, string, number][]) => ({ messages: { data: m.map(([who, message, min]) => ({ from: who === "me" ? me : { id: "9", username: "rina" }, message, created_time: ago(min) })) } });

test("phone numbers people type in a chat", () => {
  for (const [t, n] of [["0812-3456 789", "628123456789"], ["di Ubud kak, wa saya +62 812 3456 7890 ya", "6281234567890"], ["62812 3456 7890", "6281234567890"], ["8123456789", "628123456789"], ["+65 9123 4567", "6591234567"], ["(0812) 345.678.90", "6281234567890"], ["Villa 3 kamar, 0812345678901", "62812345678901"]]) assert.equal(findPhone(t!), n, t!);
  for (const t of ["villa 3 kamar di ubud", "budget 2500000", "tanggal 29-12-2026", "12345678901234567890", "harga 1.500.000 - 2.500.000"]) assert.equal(findPhone(t), null, t);
  assert.equal(localPhone("628123456789"), "08123456789");
});

test("a bare request starts again, a question about the price does not", () => {
  for (const t of ["pricelist", "minta pricelist dong kak", "Halo kak\nmau price list ya", "berapa harga jasa foto?"]) assert.ok(onlyAsks(t, a.keywords), t);
  for (const t of ["harga segini bisa nego?", "harga untuk hotel di bali 20 kamar"]) assert.ok(!onlyAsks(t, a.keywords), t);
  for (const t of ["nanti aja kak, mau lihat-lihat dulu", "gak usah, lewat sini aja", "via DM aja ya"]) assert.ok(isDecline(t), t);
  for (const t of ["di Ubud kak", "villa 3 kamar Seminyak", "bisa minggu depan?"]) assert.ok(!isDecline(t), t);
  assert.ok(isAck("oke makasih kak 🙏")); assert.ok(isAck("👍")); assert.ok(!isAck("oke jadi kapan bisa foto"));
});

test("naming an answer outside the buttons", () => {
  assert.equal(answerName("kantor\nTolong kirim harga nya"), "Kantor"); assert.equal(answerName("ok\ngudang 2 lantai"), "Gudang 2 lantai");
  assert.equal(answerName("saya punya bangunan tua di Semarang"), "Lainnya"); assert.equal(answerName("0812 345 67890"), "Lainnya"); assert.equal(answerName("🙏"), "Lainnya");
});

test("our own automatic texts are recognised, a person's are not", () => {
  const o = openingMessage(a, "rina.travel"); assert.ok("text" in o);
  assert.ok(isBotText([a], o.text)); assert.ok(isBotText([a], (plain(o, a) as { text: string }).text)); assert.ok(isBotText([a], LEAD_DEFAULTS.ask));
  assert.ok(isBotText([a], `${hello("budi.villa")}\n\nIni pricelist`)); assert.ok(isBotText([a], hello("")));
  assert.ok(!isBotText([a], "Hai kak, propertinya di mana?")); assert.ok(!isBotText([{ ...a, lead: null }], LEAD_DEFAULTS.ask));
  assert.ok(!personInChat(chat(["me", o.text, 5], ["9", "Villa", 1]), me, [a], now));
  assert.ok(personInChat(chat(["9", "berapa?", 1], ["me", "Halo kak, saya Alvian", 60]), me, [a], now));
  assert.ok(!personInChat(chat(["9", "berapa?", 1], ["me", "Halo kak, saya Alvian", 1500]), me, [a], now));
});

test("waiting DMs: 15 minutes to a day old, theirs last, after alerts were switched on", () => {
  const since = new Date(ago(600)), w = (...m: Parameters<typeof chat>) => waitingDms([chat(...m)], me, since, now).length;
  assert.equal(w(["9", "Bisa foto besok?", 20]), 1); assert.equal(w(["9", "Bisa foto besok?", 5]), 0); assert.equal(w(["9", "Lama", 700]), 0);
  assert.equal(w(["9", "Bisa?", 30], ["me", "Bisa kak", 20]), 0); assert.equal(w(["9", "makasih kak", 20]), 0); assert.equal(w(["9", "", 20]), 1);
});

test("what the admin and the client get", () => {
  const n = leadNotice({ username: "rina", answer: "Hotel", messages: "Ubud\n0812", phone: "628123456789" });
  assert.match(n, /@rina · Hotel/); assert.match(n, /08123456789/); assert.match(n, /wa\.me\/628123456789\?text=Halo%20Kak/); assert.match(n, /“Ubud \/ 0812”/);
  assert.match(leadNotice({ username: "rina", answer: "", messages: "", phone: null }), /belum memberi nomor[^]*instagram\.com\/rina/);
  assert.equal(greeting("Halo {nama}, soal foto {properti} ya", { username: "", answer: "Villa" }), "Halo, soal foto villa ya");
  assert.equal(leadTexts(null), null); assert.equal(leadTexts({ ask: " ", thanks: "Ok" })!.ask, LEAD_DEFAULTS.ask); assert.equal(leadTexts({ greet: "" })!.greet, "");
  assert.equal(quietUntil(new Date("2026-12-29T05:00:00Z")), null); assert.equal(quietUntil(new Date("2026-12-28T20:00:00Z"))!.toISOString(), "2026-12-29T01:00:00.000Z");
  assert.equal(quietUntil(new Date("2026-12-29T15:00:00Z"))!.toISOString(), "2026-12-30T01:00:00.000Z");
});
