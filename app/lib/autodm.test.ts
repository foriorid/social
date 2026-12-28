import assert from "node:assert/strict";
import { test } from "node:test";
import { automationOf, followGateMessage, hits, linkMessage, matchComment, matchDm, newComments, newDms, openingMessage, parseWebhook, payloadFor, pickable, pickReply, automationOf as idOf, choiceOf, matchChoice, withChoice, matchStarter, readStarters, starterButtons, plain, pollSince, signatureOk, validate, wantsLink, type Automation } from "../../supabase/functions/ig-webhook/autodm.ts";
import { createHmac } from "node:crypto";

const base: Automation = { id: "a1", name: "Pricelist", active: true, keywords: ["PRICELIST", "harga"], match_mode: "contains", media_ids: [], dm_keywords: false, public_replies: ["Cek DM ya!"], opening: "Hai {nama}!", button_label: "Kirim pricelist sekarang juga", require_follow: true, follow_prompt: "", follow_button: "", link_message: "Ini dia", link_label: "Buka", link_url: "https://forior.id/pricelist" };

test("keywords match whole words, any case and accents; exact mode needs the whole comment", () => {
  assert.ok(hits(base, "mau pricelist dong kak!!"));
  assert.ok(hits(base, "Hárga?"));
  assert.ok(!hits(base, "pricelistnya"));
  assert.ok(hits({ ...base, match_mode: "exact" }, " pricelist "));
  assert.ok(!hits({ ...base, match_mode: "exact" }, "pricelist dong"));
});

test("comment matching respects active flag and post scope; DM matching needs dm_keywords", () => {
  const off = { ...base, id: "a0", active: false };
  assert.equal(matchComment([off, base], "pricelist", "m1")?.id, "a1");
  assert.equal(matchComment([{ ...base, media_ids: ["m2"] }], "pricelist", "m1"), null);
  assert.equal(matchComment([{ ...base, keywords: [], media_ids: ["m1"] }], "apa saja", "m1")?.id, "a1");
  assert.equal(matchComment([base, { ...base, id: "post", media_ids: ["m1"] }], "pricelist", "m1")?.id, "post"); // the one for this post wins
  assert.equal(matchComment([{ ...base, id: "post", media_ids: ["m1"] }, base], "pricelist", "m2")?.id, "a1");
  assert.equal(matchComment([{ ...base, keywords: [] }], "apa saja", "m1"), null); // never reply to every comment everywhere
  assert.equal(matchDm([base], "pricelist"), null);
  assert.equal(matchDm([{ ...base, dm_keywords: true }], "pricelist")?.id, "a1");
});

test("messages: opening has the link button payload, titles capped at 20, link is a web button", () => {
  const o = openingMessage(base, "rina");
  assert.ok("text" in o && o.text === "Hai @rina!");
  assert.ok("text" in o && o.quick_replies![0].title.length <= 20 && automationOf(o.quick_replies![0].payload) === "a1");
  const g = followGateMessage(base);
  assert.ok("text" in g && g.quick_replies![0].title === "Sudah follow");
  const l = linkMessage(base);
  assert.ok("attachment" in l && l.attachment.payload.buttons[0].url === "https://forior.id/pricelist");
  assert.match((plain(l, base) as { text: string }).text, /forior\.id\/pricelist/);
  assert.equal(automationOf("other"), null);
  assert.equal(payloadFor("x"), "FORIOR_LINK:x");
  assert.ok(wantsLink(base, "Sudah Follow"));
  assert.ok(!wantsLink(base, "halo"));
});

test("pickReply and validation", () => {
  assert.equal(pickReply(["a", " ", "b"], 0.99), "b");
  assert.equal(pickReply([" "]), null);
  assert.equal(validate(base), null);
  assert.match(validate({ ...base, link_url: "http://x" })!, /https/);
  assert.match(validate({ ...base, keywords: [] })!, /kata kunci/);
});

test("parseWebhook reads comments, quick replies, postbacks and DMs; skips echoes and own messages", () => {
  const ev = parseWebhook({ object: "instagram", entry: [
    { id: "IG1", changes: [{ field: "comments", value: { id: "c9", text: "pricelist", from: { id: "U1", username: "rina" }, media: { id: "m1" } } }, { field: "mentions", value: { id: "x" } }],
      messaging: [
        { sender: { id: "U1" }, message: { text: "Kirim", quick_reply: { payload: "FORIOR_LINK:a1" } } },
        { sender: { id: "U2" }, postback: { payload: "FORIOR_LINK:a1" } },
        { sender: { id: "U3" }, message: { text: "halo" } },
        { sender: { id: "IG1" }, message: { text: "balasan kita", is_echo: true } }
      ] }
  ] });
  assert.deepEqual(ev.map(e => e.kind), ["comment", "payload", "payload", "dm"]);
  assert.equal(ev[0].kind === "comment" && ev[0].fromUsername, "rina");
  assert.deepEqual(parseWebhook({ object: "page", entry: [] }), []);
});

test("signature check matches Meta's sha256 HMAC", async () => {
  const raw = '{"object":"instagram"}', secret = "s3cret";
  const good = "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
  assert.ok(await signatureOk(raw, good, secret));
  assert.ok(!(await signatureOk(raw, good, "other")));
  assert.ok(!(await signatureOk(raw, null, secret)));
});

test("Unified login comments carry comment_id", () => {
  const [e] = parseWebhook({ object: "instagram", entry: [{ id: "IG1", changes: [{ field: "comments", value: { comment_id: "c1", text: "VILLA", from: { id: "U1", username: "rina" }, media: { id: "m1" } } }] }] });
  assert.ok(e.kind === "comment" && e.commentId === "c1" && e.mediaId === "m1");
});

test("polling: only new comments and DMs from other people, once, oldest first", () => {
  const me = { id: "IG1", username: "forior.id" }, now = new Date("2026-12-28T10:00:00Z");
  assert.equal(pollSince(new Date("2026-12-28T09:59:00Z"), now).toISOString(), "2026-12-28T09:57:00.000Z");
  assert.equal(pollSince(null, now).toISOString(), "2026-12-28T09:58:00.000Z");
  assert.equal(pollSince(new Date("2026-12-27T00:00:00Z"), now).toISOString(), "2026-12-28T09:58:00.000Z"); // never answers old comments
  const since = new Date("2026-12-28T09:58:00Z"), c = (id: string, min: string, username: string, uid = "U" + id) => ({ id, text: "villa", timestamp: `2026-12-28T09:${min}:00+0000`, from: { id: uid, username } });
  const m1 = { id: "m1", comments: { data: [c("2", "59", "b"), c("1", "58", "tepat"), c("3", "59", "forior.id"), c("4", "50", "old")] } };
  assert.deepEqual(newComments([m1, m1, { id: "m2" }], me, since).map(e => [e.commentId, e.mediaId, e.fromUsername]), [["2", "m1", "b"]]);
  assert.deepEqual(newComments([{ id: "m", comments: { data: [c("b", "59", "x"), { id: "a", text: "t", username: "y", timestamp: "2026-12-28T09:58:30+0000" }] } }], me, since).map(e => e.commentId), ["a", "b"]);
  const msg = (from: string, t: string, message = "Kirim link") => ({ id: "x", created_time: `2026-12-28T09:${t}+0000`, from: { id: from, username: from }, message });
  const d = newDms([
    { messages: { data: [msg("U1", "59:10"), msg("IG1", "59:00")] } },
    { messages: { data: [msg("IG1", "59:30"), msg("U2", "59:10")] } }, // already answered by us
    { messages: { data: [msg("U3", "10:00")] } }, {}
  ], me, since);
  assert.deepEqual(d.map(x => x.event.sender), ["U1"]);
  assert.ok(wantsLink({ ...base, button_label: "Kirim pricelist sekarang juga" }, "Kirim pricelist seka")); // Instagram shows 20 characters
});

test("templates are complete, fit Instagram's limits, and only ask for links we cannot know", async () => {
  const { DM_TEMPLATES } = await import("./autodm-templates.ts");
  for (const [kind, list] of Object.entries(DM_TEMPLATES)) for (const { id, fields: f } of list) {
    assert.ok(f.button_label.length <= 20 && f.link_label.length <= 20 && f.follow_button.length <= 20, `${kind}/${id}`);
    const err = validate(f); assert.ok(err === null || (f.link_url === "" && /https/.test(err)), `${kind}/${id}: ${err}`);
    for (const c of f.choices ?? []) assert.ok(c.label.length <= 20 && c.link_label.length <= 20 && c.message.length <= 640, `${kind}/${id}/${c.label}`);
  }
});

test("pickable: thumbnail and kind for each type of post", () => {
  const p = pickable([{ id: "1", media_type: "IMAGE", media_url: "i.jpg", caption: "Halo" }, { id: "2", media_type: "VIDEO", media_url: "v.mp4", thumbnail_url: "t.jpg" }, { id: "3", media_type: "CAROUSEL_ALBUM", media_url: "c.jpg" }, { id: "4", media_type: "VIDEO", media_url: "v.mp4" }, {}]);
  assert.deepEqual(p.map(x => [x.id, x.kind, x.thumb]), [["1", "Feed", "i.jpg"], ["2", "Reels", "t.jpg"], ["3", "Carousel", "c.jpg"], ["4", "Reels", null]]);
  assert.deepEqual(pickable(undefined), []);
});

test("asking first: one button per answer, and each answer has its own link", () => {
  const link = (label: string, url: string) => ({ label, message: `Untuk ${label}`, link_label: "Buka", link_url: url });
  const a: Automation = { ...base, choices: [link("Rumah", "https://f.id/corp"), link("Villa", "https://f.id/corp"), link("Hotel", "https://wa.me/1")] };
  const o = openingMessage(a); assert.ok("text" in o);
  assert.deepEqual(o.quick_replies?.map(q => q.title), ["Rumah", "Villa", "Hotel"]);
  assert.equal(idOf(o.quick_replies![2].payload), "a1"); assert.equal(choiceOf(o.quick_replies![2].payload), 2); assert.equal(choiceOf(payloadFor("a1")), null);
  assert.match((plain(o, a) as { text: string }).text, /salah satu: Rumah, Villa, Hotel/);
  assert.equal(withChoice(a, 2).link_url, "https://wa.me/1"); assert.equal(withChoice(a, null).link_url, base.link_url);
  assert.equal(matchChoice(a, "Hotel", false), 2); assert.equal(matchChoice(a, "hotel kak", true), 2); assert.equal(matchChoice(a, "hotel kak", false), null);
  assert.equal(matchChoice(a, "villa atau hotel", true), null); assert.equal(matchChoice(a, "saya mau tanya soal hotel", true), 2);
  const wide: Automation = { ...a, choices: a.choices!.map((c, i) => ({ ...c, also: ["kost, kos, ruko", "vila, guest house", "resort"][i] })) };
  assert.equal(matchChoice(wide, "Kost\nTolong kirim paket dan harga nya", true), 0); assert.equal(matchChoice(wide, "ada guest house di Jogja", true), 1); assert.equal(matchChoice(wide, "kantor", true), null); assert.equal(matchChoice(wide, "resort", false), null);
  assert.equal(validate(a), null);
  assert.match(validate({ ...a, choices: a.choices!.slice(0, 1) })!, /dua pilihan/);
  assert.match(validate({ ...a, choices: [a.choices![0], { ...a.choices![0], label: "rumah" }] })!, /sama/);
  assert.match(validate({ ...a, choices: [a.choices![0], link("Hotel", "")] })!, /Hotel.*https/);
});

test("chat buttons: which automations get one, whose tap it is, and buttons made elsewhere", () => {
  const l: Automation[] = [{ ...base, starter: " Minta pricelist " }, { ...base, id: "off", active: false, starter: "Portofolio" }, { ...base, id: "none" }, ...["a", "b", "c", "d"].map(x => ({ ...base, id: x, starter: `Tanya ${x}` }))];
  assert.deepEqual(starterButtons(l).map(x => x.question), ["Minta pricelist", "Tanya a", "Tanya b", "Tanya c"]);
  assert.equal(starterButtons(l)[0].payload, payloadFor("a1"));
  assert.equal(matchStarter(l, "minta pricelist")?.id, "a1"); assert.equal(matchStarter(l, "Portofolio"), null); assert.equal(matchStarter(l, "👍"), null); assert.equal(matchStarter([base], ""), null);
  const ours = { data: [{ call_to_actions: starterButtons(l), locale: "default" }] };
  assert.deepEqual(readStarters(ours), { questions: ["Minta pricelist", "Tanya a", "Tanya b", "Tanya c"], foreign: false });
  assert.deepEqual(readStarters({ data: [{ ice_breakers: [{ call_to_actions: [{ question: "Info", payload: "mc_1" }] }] }] }), { questions: ["Info"], foreign: true });
  assert.deepEqual(readStarters({ data: [] }), { questions: [], foreign: false }); assert.deepEqual(readStarters(null), { questions: [], foreign: false });
});
