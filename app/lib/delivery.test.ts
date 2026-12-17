import assert from "node:assert/strict";
import { test } from "node:test";
import { applyClientAction, clientActionDc, discordOn, DISCORD_EVENTS, DeliveryError, fillWa, groupBySection, newGallery, rescheduleWa, stageLink, waDue, waBaseVars, waOn, waTemplates, waText, WA_EVENTS, photosFrom, setPhase, slugify, uniqueSlug, withFolder, type Gallery } from "../../supabase/functions/gallery/delivery.ts";

let n = 0;
const id = () => `id${++n}`;
const base = (over: Partial<Gallery> = {}): Gallery => ({ ...withFolder(newGallery({ id: "g1", slug: "villa", title: "Villa", selectionLimit: 2 }, new Date("2026-11-12T00:00:00Z")), "preview", "url", [{ id: "a" }, { id: "b" }, { id: "c" }]), ...over });

test("slug helpers", () => {
  assert.equal(slugify("Nagomi House — Ubud!"), "nagomi-house-ubud");
  assert.equal(slugify("   "), "galeri");
  assert.equal(uniqueSlug("villa", ["villa", "villa-2"]), "villa-3");
});

test("new gallery defaults deadlines", () => {
  const g = base();
  assert.equal(g.phase, "Preview");
  assert.equal(g.selectByDate, "2026-11-19");
  assert.equal(g.downloadExpiry, "2026-12-12");
});

test("selection respects quota, and Edit/RAW are exclusive", () => {
  let g = applyClientAction(base(), { action: "photo", photoId: "a", selected: true }, id);
  g = applyClientAction(g, { action: "photo", photoId: "b", selected: true }, id);
  assert.throws(() => applyClientAction(g, { action: "photo", photoId: "c", selected: true }, id), (e: DeliveryError) => e.code === "limit");
  g = applyClientAction(g, { action: "photo", photoId: "a", rawSelected: true }, id);
  assert.deepEqual(g.previewPhotos.map(p => [p.selected, p.rawSelected]), [[false, true], [true, false], [false, false]]);
});

test("reloading the preview folder keeps picks and notes", () => {
  const g = applyClientAction(base(), { action: "photo", photoId: "b", selected: true, note: "cerahkan" }, id);
  const again = photosFrom([{ id: "b" }, { id: "d", section: "Lobby" }], g.previewPhotos);
  assert.equal(again[0].selected, true); assert.equal(again[0].note, "cerahkan"); assert.equal(again[1].section, "Lobby");
});

test("submit flow with and without RAW", () => {
  assert.equal(applyClientAction(base(), { action: "submit" }, id).phase, "Client Selection");
  const raw = applyClientAction(base({ rawSelectionLimit: 3 }), { action: "submit" }, id);
  assert.equal(raw.phase, "Preview");
  assert.throws(() => applyClientAction(base(), { action: "submit-raw" }, id));
  assert.equal(applyClientAction(raw, { action: "submit-raw" }, id).phase, "Client Selection");
  assert.throws(() => applyClientAction(raw, { action: "photo", photoId: "a", selected: true }, id), (e: DeliveryError) => e.code === "locked");
});

test("addon raises quota, custom removes it", () => {
  assert.equal(applyClientAction(base(), { action: "addon", photos: 10 }, id).selectionLimit, 12);
  assert.equal(applyClientAction(base(), { action: "addon", custom: true }, id).selectionLimit, 0);
  assert.throws(() => applyClientAction(base(), { action: "addon", photos: 7 }, id));
});

test("revision captures photo notes, approve finishes, reopen clears submit", () => {
  let g = withFolder(base({ phase: "Client Review" }), "draft", "d", [{ id: "x", name: "Lobby.jpg" }]);
  g = applyClientAction(g, { action: "draft-note", photoId: "x", note: "lebih hangat" }, id);
  g = applyClientAction(g, { action: "revision", text: "umum" }, id);
  assert.equal(g.phase, "Revision"); assert.deepEqual(g.revisions[0].photoNotes, [{ name: "Lobby.jpg", note: "lebih hangat" }]);
  g = applyClientAction(g, { action: "approve" }, id);
  assert.equal(g.phase, "Done");
  const reopened = setPhase({ ...g, previewSubmittedAt: "x", rawSubmittedAt: "y" }, "Preview");
  assert.equal(reopened.previewSubmittedAt, null);
  assert.equal(setPhase(g, "bogus").phase, "Preview");
});

test("groupBySection keeps order", () => {
  const groups = groupBySection(photosFrom([{ id: "1", section: "A" }, { id: "2", section: "B" }, { id: "3", section: "A" }]));
  assert.deepEqual(groups.map(x => [x.section, x.items.length]), [["A", 2], ["B", 1]]);
});

test("fromWorkspace keeps the Workspace document and fills gaps", async () => {
  const { fromWorkspace } = await import("../../supabase/functions/gallery/delivery.ts");
  const g = fromWorkspace({ _id: "mongo", id: "abc", title: "Nagomi House", phase: "Client Review", selectionLimit: "25", previewPhotos: [{ id: "p1", name: "a.jpg", selected: true }], client: { company: "PT A" } }, "nagomi-house");
  assert.equal(g.id, "abc"); assert.equal(g.slug, "nagomi-house"); assert.equal(g.phase, "Client Review"); assert.equal(g.selectionLimit, 25);
  assert.equal(g.previewPhotos[0].selected, true); assert.deepEqual(g.draftPhotos, []); assert.equal((g as Record<string, unknown>)._id, undefined);
  assert.equal(fromWorkspace({ id: "x", phase: "Weird" }, "x").phase, "Preview");
});

test("mergeImport keeps Hub notes and picks, adds Workspace notes written after the import", async () => {
  const { mergeImport } = await import("../../supabase/functions/gallery/delivery.ts");
  const ph = (id: string, over = {}) => ({ id, name: `${id}.jpg`, section: null, thumbnailUrl: "", url: "", selected: false, rawSelected: false, note: "", ...over });
  const hub = { ...base(), title: "Hub title", phase: "Client Review" as const, previewPhotos: [ph("a", { note: "hub note", selected: true }), ph("b"), ph("h")], revisions: [{ id: "r1", text: "x", photoNotes: [], status: "Open" as const, createdAt: "" }] };
  const ws = { ...base(), title: "WS title", phase: "Done" as const, previewPhotos: [ph("a", { note: "ws note", rawSelected: true }), ph("b", { note: "baru dari klien", selected: true }), ph("w")], revisions: [{ id: "r1", text: "x", photoNotes: [], status: "Open" as const, createdAt: "" }, { id: "r2", text: "y", photoNotes: [], status: "Open" as const, createdAt: "" }] };
  const g = mergeImport(hub, ws, true);
  assert.deepEqual(g.previewPhotos.map(p => [p.id, p.note, p.selected, p.rawSelected]), [["a", "hub note", true, false], ["b", "baru dari klien", true, false], ["w", "", false, false], ["h", "", false, false]]);
  assert.equal(g.title, "Hub title"); assert.equal(g.phase, "Client Review");
  assert.deepEqual(g.revisions.map(r => r.id), ["r1", "r2"]);
  const fresh = mergeImport(hub, ws, false);
  assert.equal(fresh.title, "WS title"); assert.equal(fresh.phase, "Done"); assert.equal(fresh.slug, hub.slug);
});

test("Lightroom list: no extensions, no duplicates, one line", async () => {
  const { lightroomList } = await import("../../supabase/functions/gallery/delivery.ts");
  assert.equal(lightroomList(["11F02785.jpg", "11F02791.JPG", "11F02785.jpeg", " IMG_0001.CR3 "]), "11F02785 11F02791 IMG_0001");
});

test("add-on prices: workspace list is validated and used by the client action", async () => {
  const { normalizeAddons, ADDON_PACKAGES, applyClientAction, newGallery } = await import("../../supabase/functions/gallery/delivery.ts");
  assert.deepEqual(normalizeAddons(null), ADDON_PACKAGES);
  assert.deepEqual(normalizeAddons([{ photos: 10, price: 900000 }, { photos: "5", price: "450000" }, { photos: 10, price: 1 }, { photos: 0, price: 5 }, { photos: 3, price: -1 }]),
    [{ photos: 5, price: 450000 }, { photos: 10, price: 900000 }]);
  assert.deepEqual(normalizeAddons([{ photos: -1, price: 1 }]), ADDON_PACKAGES);
  const g = { ...newGallery({ id: "g", slug: "g", title: "T", selectionLimit: 10 }, new Date("2026-12-01T00:00:00Z")), phase: "Preview" as const };
  const mine = [{ photos: 15, price: 1200000 }];
  const next = applyClientAction(g, { action: "addon", photos: 15 }, () => "a1", new Date(), mine);
  assert.equal(next.selectionLimit, 25); assert.equal(next.quotaAddons?.[0].price, 1200000);
  assert.throws(() => applyClientAction(g, { action: "addon", photos: 5 }, () => "a2", new Date(), mine), /Paket tidak valid/);
});

test("add-on value: price per photo, saving vs the dearest, single best deal", async () => {
  const { addonValue, ADDON_PACKAGES } = await import("../../supabase/functions/gallery/delivery.ts");
  assert.deepEqual(addonValue(ADDON_PACKAGES), [
    { perPhoto: 100000, savePct: 0, best: false }, { perPhoto: 75000, savePct: 25, best: false }, { perPhoto: 75000, savePct: 25, best: false },
    { perPhoto: 73333, savePct: 26, best: true }, { perPhoto: 75000, savePct: 25, best: false }]);
  assert.equal(addonValue([{ photos: 5, price: 500000 }]).some(v => v.best), false);
  assert.equal(addonValue([{ photos: 5, price: 500000 }, { photos: 10, price: 1000000 }]).some(v => v.best), false); // same per photo: no "best"
});

test("video: link sources, time format and parsing", async () => {
  const { videoSource, fmtTime, parseTime } = await import("../../supabase/functions/gallery/delivery.ts");
  assert.equal(videoSource("https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view?usp=sharing").embed, "https://drive.google.com/file/d/1AbCdEfGhIjKlMn/preview");
  assert.equal(videoSource("https://youtu.be/dQw4w9WgXcQ?t=3").kind, "youtube");
  assert.ok(videoSource("https://www.youtube.com/shorts/dQw4w9WgXcQ").embed?.startsWith("https://www.youtube.com/embed/dQw4w9WgXcQ"));
  assert.equal(videoSource("https://vimeo.com/123456789/abcdef1234").embed, "https://player.vimeo.com/video/123456789?h=abcdef1234");
  assert.deepEqual(videoSource("https://wetransfer.com/x"), { kind: "link", embed: null });
  assert.equal(fmtTime(65), "1:05"); assert.equal(fmtTime(3725), "1:02:05");
  assert.equal(parseTime("1:05"), 65); assert.equal(parseTime("0.42"), 42); assert.equal(parseTime("1:02:05"), 3725);
  assert.equal(parseTime("1:75"), null); assert.equal(parseTime("abc"), null);
});

test("video: one revision round, then approve only; notes sorted by time", async () => {
  const d = await import("../../supabase/functions/gallery/delivery.ts");
  let k = 0; const id = () => `n${++k}`;
  let g = d.addVideo(d.newGallery({ id: "g", slug: "g", title: "T" }), { id: "v", title: "Cinematic", orientation: "landscape", url: "https://youtu.be/dQw4w9WgXcQ" });
  assert.equal(d.revisionsLeft(g.videos![0]), 1);
  assert.throws(() => d.applyClientAction(g, { action: "video-revision", videoId: "v" }, id), /catatan/);
  g = d.applyClientAction(g, { action: "video-note", videoId: "v", text: "Musik keras", t: 65 }, id);
  g = d.applyClientAction(g, { action: "video-note", videoId: "v", text: "Logo kecil", t: 42 }, id);
  assert.deepEqual(g.videos![0].versions[0].notes.map(n => n.t), [42, 65]);
  g = d.applyClientAction(g, { action: "video-revision", videoId: "v" }, id);
  assert.equal(g.videos![0].status, "revision"); assert.equal(d.revisionsLeft(g.videos![0]), 0);
  assert.throws(() => d.applyClientAction(g, { action: "video-note", videoId: "v", text: "x" }, id), /dikerjakan/);
  g = d.addVideoVersion(g, "v", "https://youtu.be/aaaaaaaaaaa");
  assert.equal(g.videos![0].status, "review"); assert.equal(g.videos![0].versions.length, 2);
  g = d.applyClientAction(g, { action: "video-note", videoId: "v", text: "Satu lagi", t: 3 }, id);
  assert.throws(() => d.applyClientAction(g, { action: "video-revision", videoId: "v" }, id), /sudah terpakai/);
  g = d.applyClientAction(g, { action: "video-approve", videoId: "v" }, id);
  assert.equal(g.videos![0].status, "approved"); assert.equal(d.videoSummary(g)?.text, "Video · 1 perlu file final");
  g = d.setVideoFinal(g, "v", "https://drive.google.com/file/d/finalfile123/view");
  assert.equal(g.videos![0].status, "final"); assert.equal(d.videoSummary(g)?.tone, "green");
  assert.ok(d.isVideoOnly(g));
});

test("discord: messages only for client actions that matter, with notes and links", async () => {
  const d = await import("../../supabase/functions/gallery/delivery.ts");
  const links = { hub: "https://app.forior.id/#/photo-delivery/r1", client: "https://app.forior.id/gallery/villa/" };
  let g = d.addVideo({ ...d.newGallery({ id: "g", slug: "villa", title: "Villa Kirana", selectionLimit: 10 }), client: { company: "Kirana" } }, { id: "v", title: "Cinematic", orientation: "landscape", url: "https://youtu.be/dQw4w9WgXcQ" });
  assert.equal(d.discordMessage(g, g, { action: "photo", photoId: "x", selected: true }, links), null);
  assert.equal(d.discordMessage(g, g, { action: "video-note", videoId: "v", text: "x" }, links), null);
  let k = 0; const id = () => `n${++k}`;
  const withNotes = d.applyClientAction(d.applyClientAction(g, { action: "video-note", videoId: "v", text: "Logo kecil", t: 42 }, id), { action: "video-note", videoId: "v", text: "Musik keras", t: 65 }, id);
  const asked = d.applyClientAction(withNotes, { action: "video-revision", videoId: "v" }, id);
  const m = d.discordMessage(withNotes, asked, { action: "video-revision", videoId: "v" }, links)!;
  assert.match(m.embeds![0].title, /Villa Kirana — 🎬 Klien minta revisi video · Cinematic/);
  assert.match(m.embeds![0].description, /`0:42` Logo kecil\n`1:05` Musik keras/);
  assert.deepEqual(m.components?.[0].components.map(b => [b.label, b.url]), [["Buka project", links.hub], ["Halaman klien", links.client]]);
  assert.equal(m.embeds![0].fields?.[0].value, "Kirana");
  const add = d.applyClientAction(g, { action: "addon", photos: 10 }, id);
  assert.match(d.discordMessage(g, add, { action: "addon", photos: 10 }, links)!.embeds![0].description, /\+10 foto\*\* · tagihan tambahan \*\*Rp750\.000/);
  assert.ok(d.DISCORD_WEBHOOK.test("https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz_ABC-123"));
  assert.ok(!d.DISCORD_WEBHOOK.test("https://evil.example/api/webhooks/1/x"));
});

test("discord: editing is FYI, draft and final ping the admin with the client link on its own line", async () => {
  const d = await import("../../supabase/functions/gallery/delivery.ts");
  const links = { hub: "https://app.forior.id/#/photo-delivery/r1", client: "https://app.forior.id/gallery/villa/" };
  const g = { ...d.newGallery({ id: "g", slug: "villa", title: "Villa Kirana" }), client: { company: "Kirana" }, feedbackByDate: "2026-12-17" };
  const e = d.discordPhaseMessage(g, "editing", links, ["123456789012345678"], "Raka");
  assert.match(e.content!, /^✂️ \*\*Raka\*\* mulai edit foto/);
  assert.deepEqual(e.allowed_mentions, { parse: [], users: [] });
  assert.deepEqual(d.discordMentions("<@123456789012345678>, 223456789012345678 x 123456789012345678"), ["123456789012345678", "223456789012345678"]);
  const m = d.discordPhaseMessage(g, "draft", links, ["123456789012345678"]);
  assert.match(m.content!, /^<@123456789012345678> 📤 Foto \*\*draft\*\*/);
  assert.match(m.content!, /review sampai 17 Des 2026/);
  assert.ok(m.content!.endsWith("\nhttps://app.forior.id/gallery/villa/?v=draft"));
  assert.deepEqual(m.allowed_mentions, { parse: [], users: ["123456789012345678"] });
  assert.match(d.discordPhaseMessage(g, "final", links, [])!.content!, /^📦 File \*\*final\*\* sudah siap diunduh/);
  const pv = d.discordPhaseMessage(g, "preview", links, ["123456789012345678"]);
  assert.match(pv.content!, /^<@123456789012345678> 🖼️ Foto \*\*preview\*\* siap dikirim ke klien untuk dipilih/);
  assert.match(pv.content!, /pilih sampai /);
  assert.equal(pv.components![0].components.length, 2, "no WhatsApp button without a number");
  const wg = { ...g, client: { contact: "Ratna", whatsapp: "0812-3456 7890" } };
  const btn = d.discordPhaseMessage(wg, "draft", links, [])!.components![0].components[2];
  assert.equal(btn.label, "Kirim WA ke klien");
  assert.match(btn.url, /^https:\/\/wa\.me\/6281234567890\?text=Halo%20Kak%20Ratna%2C%0A%0AHasil%20edit/);
  assert.match(decodeURIComponent(d.waLink(wg, "L", "final")!), /Foto final-nya sudah siap diunduh 🎉 Link-nya aktif sampai \d+ \w+ \d{4}, jangan lupa disimpan ya:\nL\?v=final\n\nKalau ada pertanyaan/);
});

test("discord: Edit + RAW picks are one message; new project thread pings members", async () => {
  const d = await import("../../supabase/functions/gallery/delivery.ts");
  const links = { hub: "h", client: "c" };
  const g = { ...d.newGallery({ id: "g", slug: "villa", title: "Villa" }), rawSelectionLimit: 2 };
  const s1 = d.applyClientAction(g, { action: "submit" }, "x");
  assert.equal(d.discordMessage(g, s1, { action: "submit" }, links), null);
  const s2 = d.applyClientAction(s1, { action: "submit-raw" }, "x");
  assert.match(d.discordMessage(s1, s2, { action: "submit-raw" }, links)!.embeds![0].description, /foto Edit · \*\*0\*\* foto RAW \(kuota 2\)/);
  const plain = { ...g, rawSelectionLimit: 0 };
  assert.ok(d.discordMessage(plain, d.applyClientAction(plain, { action: "submit" }, "x"), { action: "submit" }, links));
  const p = d.discordProjectMessage(g, links, ["123456789012345678"]);
  assert.equal(p.content, "<@123456789012345678>");
  assert.deepEqual(d.discordProjectMessage(g, links, "everyone").allowed_mentions, { parse: ["everyone"], users: [] });
  assert.equal(d.discordProjectMessage(g, links).content, undefined);
  const withPic = d.discordProjectMessage({ ...g, client: { contact: "Emrand", whatsapp: "0815-4204 8268" }, mapsUrl: "https://maps.app.goo.gl/AbC123" }, links).embeds![0].description;
  assert.match(withPic, /WA PIC: \[0815-4204 8268\]\(https:\/\/wa\.me\/6281542048268\)/);
  assert.match(withPic, /📍 \[Lokasi di Google Maps\]\(https:\/\/maps\.app\.goo\.gl\/AbC123\)/);
  assert.equal(d.mapsLink("https://www.google.com/maps/place/Villa/@-8.5,115.2,17z"), "https://www.google.com/maps/place/Villa/@-8.5,115.2,17z");
  assert.equal(d.mapsLink("https://evil.com/maps.app.goo.gl"), "");
  assert.equal(d.mapsLink("javascript:alert(1)"), "");
  assert.equal(d.mapsLink("https://share.google/AbC123"), "https://share.google/AbC123");
  assert.equal(d.mapsLink("https://www.google.com/travel/hotels/entity/abc"), "https://www.google.com/travel/hotels/entity/abc");
  assert.equal(d.mapsLink("https://share.google.evil.com/x"), "");
  assert.doesNotMatch(d.discordProjectMessage({ ...g, mapsUrl: "https://evil.com" }, links).embeds![0].description, /Maps/);
});

test("discord threads: city codes, thread names, month channels, pasted links", async () => {
  const d = await import("../../supabase/functions/gallery/delivery.ts");
  assert.deepEqual(["Bogor", "Jakarta", "Bandung", "Bekasi", "Depok", "Tangerang Selatan", "Bali", "Ubud", "Tangerang", "Yogyakarta", " cisarua ", ""].map(c => d.cityCode(c)), ["BGR", "JKT", "BDG", "BKS", "DPK", "TGS", "BLI", "UBD", "TGR", "JOG", "CSR", ""]);
  assert.equal(d.threadName({ title: "Villa Kura Cisarua", shootDate: "2026-12-03T09:00", kind: "PH", city: "Bogor" }), "[PH - Kam, 3 Des - BGR] Villa Kura Cisarua");
  assert.equal(d.threadName({ title: "Rumah A", shootDate: "2027-01-10", kind: "DRO" }), "[DRO - Min, 10 Jan] Rumah A");
  assert.equal(d.threadName({ title: "X" }), null);
  assert.deepEqual(d.monthChannel("2027-01-10"), { category: "Projects 2027", name: "januari-2027", legacy: null });
  assert.equal(d.monthChannel("2026-12-03T09:00")?.legacy, "project-desember");
  assert.deepEqual(d.parseThreadLink("https://discord.com/channels/111111111111111111/222222222222222222"), { guild: "111111111111111111", id: "222222222222222222" });
  assert.equal(d.parseThreadLink("https://example.com/x"), null);
});

test("discord: sends to the thread through the bot, falls back to the webhook", async () => {
  const d = await import("../../supabase/functions/gallery/delivery.ts");
  const hook = "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz_ABC-123";
  const calls: string[] = [];
  const f = (ok: boolean) => (async (url: string) => { calls.push(url); return new Response("", { status: url.includes("/channels/") && !ok ? 403 : 200 }); }) as unknown as typeof fetch;
  assert.equal(await d.sendDiscord({ content: "x" }, { thread: "999", bot: "t", webhook: hook }, f(true)), "thread");
  assert.equal(await d.sendDiscord({ content: "x" }, { thread: "999", bot: "t", webhook: hook }, f(false)), "webhook");
  assert.equal(await d.sendDiscord({ content: "x" }, { webhook: null }, f(true)), null);
  assert.deepEqual(calls, ["https://discord.com/api/v10/channels/999/messages", "https://discord.com/api/v10/channels/999/messages", `${hook}?with_components=true`]);
});

test("whatsapp gateway: Fonnte send and the Discord button that triggers it", async () => {
  const d = await import("../../supabase/functions/gallery/delivery.ts");
  const g = { ...d.newGallery({ id: "g", slug: "villa", title: "Villa" }), client: { contact: "Ratna", whatsapp: "+62 812-3456-7890" } };
  assert.equal(d.waNumber(g), "6281234567890");
  assert.equal(d.waNumber({ ...g, client: {} }), "");
  let sent: { url: string; init: RequestInit } | null = null;
  const ok = (async (url: string, init: RequestInit) => { sent = { url, init }; return new Response(JSON.stringify({ status: true })); }) as unknown as typeof fetch;
  assert.equal(await d.fonnteSend("tok", "6281", "Halo", ok), null);
  assert.equal(sent!.url, "https://api.fonnte.com/send");
  assert.deepEqual((sent!.init.headers as Record<string, string>).Authorization, "tok");
  assert.equal(new URLSearchParams(String(sent!.init.body)).get("target"), "6281");
  const bad = (async () => new Response(JSON.stringify({ status: false, reason: "invalid token" }))) as unknown as typeof fetch;
  assert.equal(await d.fonnteSend("x", "6281", "Halo", bad), "invalid token");
  const links = { hub: "h", client: "https://app.forior.id/gallery/villa/" };
  const send = d.discordPhaseMessage(g, "final", links, [], "", "11111111-1111-4111-8111-111111111111")!.components![0].components[2];
  assert.deepEqual(send, { type: 2, style: 1, label: "Kirim WA ke klien", custom_id: "wa:11111111-1111-4111-8111-111111111111:final" });
  assert.equal((d.discordPhaseMessage(g, "final", links, [])!.components![0].components[2] as { style: number }).style, 5, "without the gateway it opens wa.me");
});

test("reschedule: thread note and client WhatsApp show the new shoot time", async () => {
  const d = await import("../../supabase/functions/gallery/delivery.ts");
  const g = { ...d.newGallery({ id: "r", slug: "villa", title: "Villa Kirana", client: { contact: "Ratna", whatsapp: "0812" } }), shootDate: "2026-12-09T10:00" };
  assert.equal(d.shootLabel("2026-12-06T13:30"), "Min, 6 Des 2026 · 13:30");
  assert.equal(d.rescheduleDiscord("2026-12-06T13:30", g, "Alvian"), "📅 Jadwal shoot diubah oleh **Alvian**: Min, 6 Des 2026 · 13:30 → **Rab, 9 Des 2026 · 10:00**");
  assert.equal(d.rescheduleWa(g, "L"), "Halo Kak Ratna,\n\nJadwal pemotretannya sudah kami ganti jadi Rab, 9 Des 2026 · 10:00 ya. Detailnya bisa dicek di sini:\nL\n\nTerima kasih!");
});

test("client WhatsApp templates: built-in texts match the code, admin text fills tags, switches", () => {
  const d = { fillWa, rescheduleWa, stageLink, waBaseVars, waOn, waTemplates, waText, WA_EVENTS };
  const g: Gallery = { ...newGallery({ id: "g", slug: "t", title: "T" }, new Date("2026-12-01T00:00:00Z")), client: { contact: "Amelia", whatsapp: "0812345678" }, selectByDate: "2026-12-12", feedbackByDate: "2026-12-19", downloadExpiry: "2027-01-31", shootDate: "2026-12-13T09:00" };
  const link = "https://app/gallery/t/";
  for (const stage of ["preview", "draft", "final"] as const) {
    const tpl = d.WA_EVENTS.find(e => e.id === stage)!.text;
    const vars = { ...d.waBaseVars(g, d.stageLink(link, stage)), batas_pilih: "12 Des 2026", batas_revisi: "19 Des 2026", link_aktif_sampai: "31 Jan 2027" };
    assert.equal(d.fillWa(tpl, vars), d.waText(g, link, stage), `${stage} built-in template = code text`);
    assert.equal(d.waText(g, link, stage, { [stage]: { text: tpl } }), d.waText(g, link, stage), "saving the built-in text changes nothing");
  }
  assert.equal(d.waText(g, link, "preview", { preview: { text: "{sapaan} pilih sebelum {batas_pilih}: {link}" } }), "Halo Kak Amelia, pilih sebelum 12 Des 2026: https://app/gallery/t/?v=preview");
  assert.equal(d.waText({ ...g, selectByDate: "" }, link, "preview", { preview: { text: "Pilih sebelum {batas_pilih} ya" } }), "Pilih ya", "an empty date drops 'sebelum'");
  assert.equal(d.rescheduleWa(g, link, { resched: { text: "Jadwal baru: {jadwal_shoot}" } }), "Jadwal baru: Min, 13 Des 2026 · 09:00");
  assert.equal(d.waOn({}, "proof"), false); assert.equal(d.waOn({}, "preview"), true); assert.equal(d.waOn({ preview: { on: false } }, "preview"), false);
  assert.deepEqual(d.waTemplates({ preview: { on: false, text: 5 }, bogus: { on: true }, draft: "x" }), { preview: { on: false } }, "only known ids and valid fields survive");
});

test("discord event switches: on unless explicitly false; client actions map to their switch", () => {
  assert.equal(discordOn(undefined, "inv_proof"), true);
  assert.equal(discordOn({ inv_proof: false }, "inv_proof"), false);
  assert.equal(discordOn({ inv_proof: false }, "inv_paid"), true);
  assert.equal(clientActionDc("submit-raw"), "client_submit");
  assert.equal(clientActionDc("photo"), null);
  assert.equal(new Set(DISCORD_EVENTS.map(e => e.id)).size, DISCORD_EVENTS.length);
});

test("revision WhatsApp goes out once per revision round", () => {
  const g = { ...newGallery({ id: "g1", slug: "villa", title: "Villa" }), revisions: [{ id: "r1", text: "x", photoNotes: [], status: "Open" as const, createdAt: "2026-12-01T00:00:00Z" }] };
  assert.equal(waDue(g, "revision"), true);
  const sent = { ...g, waSent: { revision: "2026-12-02T00:00:00Z" } };
  assert.equal(waDue(sent, "revision"), false);
  assert.equal(waDue({ ...sent, revisions: [...sent.revisions, { ...g.revisions[0], id: "r2", createdAt: "2026-12-03T00:00:00Z" }] }, "revision"), true);
  assert.equal(waDue({ ...g, waSent: { draft: "2026-12-02T00:00:00Z" } }, "draft"), false);
});

test("edit turnaround: working days, package by photo count, priority taken and billed", async () => {
  const d = await import("../../supabase/functions/gallery/delivery.ts");
  const { invoiceLines } = await import("../../supabase/functions/gallery/invoice.ts");
  // Fri 11 Dec 2026; 25 Dec is a holiday.
  assert.equal(d.addWorkdays("2026-12-11", 1), "2026-12-14");
  assert.equal(d.addWorkdays("2026-12-12", 0), "2026-12-14");
  assert.equal(d.addWorkdays("2026-12-11", 0), "2026-12-11");
  assert.equal(d.addWorkdays("2026-12-21", 5, ["2026-12-25"]), "2026-12-29");
  const t = d.normalizeTurnaround({ ...d.TURNAROUND, rush: d.TURNAROUND.rush.map(o => ({ ...o, prices: o.id === "sameday" ? [300000, 400000, null, null] : o.id === "nextday" ? [200000, 250000, 300000, null] : [100000, 150000, 200000, 250000] })), holidays: ["2026-12-25", "bad"] });
  assert.deepEqual(t.holidays, ["2026-12-25"]);
  assert.equal(t.tiers[d.tierFor(t, 12)].name, "Pro");
  assert.equal(t.tiers[d.tierFor(t, 99)].name, "Ultra");
  // Nothing before the client has sent their picks.
  const g0 = { ...base({ selectionLimit: 0 }), previewPhotos: base().previewPhotos.map(p => ({ ...p, selected: true })) };
  assert.equal(d.editEstimate(g0, t), null);
  assert.throws(() => d.applyClientAction(g0, { action: "rush", id: "express" }, id, new Date(), undefined, t), /Kirim pilihan/);
  const g = { ...g0, previewSubmittedAt: "2026-12-11T03:00:00Z", phase: "Client Selection" as const };
  const now = new Date("2026-12-11T04:00:00Z"), est = d.editEstimate(g, t, now)!;
  assert.deepEqual([est.count, est.tier.name, est.from, est.to], [3, "Basic", "2026-12-18", "2026-12-22"]);
  assert.deepEqual(est.offers.map(o => [o.id, o.price, o.due]), [["sameday", 300000, "2026-12-11"], ["nextday", 200000, "2026-12-14"], ["express", 100000, "2026-12-15"]]);
  // Ultra has no next day.
  const big = d.editEstimate({ ...g, previewPhotos: Array.from({ length: 30 }, (_, i) => ({ ...g.previewPhotos[0], id: `p${i}`, selected: true })) }, t, now)!;
  assert.deepEqual(big.offers.map(o => o.id), ["express"]);
  const r = d.applyClientAction(g, { action: "rush", id: "nextday" }, id, now, undefined, t);
  assert.deepEqual(r.rush && [r.rush.name, r.rush.price, r.rush.due], ["Next day edit", 200000, "2026-12-14"]);
  assert.deepEqual(invoiceLines({ items: [] } as never, r).map(l => [l.title, l.price]), [["Priority Edit", 200000]]);
  assert.throws(() => d.applyClientAction(g, { action: "rush", id: "nope" }, id, now, undefined, t), /tidak tersedia/);
  // Once editing has started it can't be dropped; after the edits are out it can't be taken.
  assert.equal(d.applyClientAction(r, { action: "rush", id: null }, id, now, undefined, t).rush, null);
  assert.throws(() => d.applyClientAction({ ...r, phase: "Editing Progress" }, { action: "rush", id: null }, id, now, undefined, t), /Editing sudah berjalan/);
  assert.throws(() => d.applyClientAction({ ...g, phase: "Client Review" }, { action: "rush", id: "express" }, id, now, undefined, t), /tidak bisa diambil/);
  assert.equal(clientActionDc("rush"), "client_rush");
});

test("client WhatsApp waits outside 08:00–21:30 WIB", async () => {
  const d = await import("../../supabase/functions/gallery/delivery.ts");
  const at = (iso: string) => d.waQuietUntil(new Date(iso))?.toISOString() ?? null;
  assert.equal(at("2026-12-15T01:00:00Z"), null); // 08:00 WIB
  assert.equal(at("2026-12-15T14:29:00Z"), null); // 21:29 WIB
  assert.equal(at("2026-12-15T14:30:00Z"), "2026-12-16T01:00:00.000Z"); // 21:30 WIB -> tomorrow 08:00
  assert.equal(at("2026-12-15T16:00:00Z"), "2026-12-16T01:00:00.000Z"); // 23:00 WIB
  assert.equal(at("2026-12-15T20:00:00Z"), "2026-12-16T01:00:00.000Z"); // 03:00 WIB next day -> same day 08:00
  assert.equal(at("2026-12-15T00:59:00Z"), "2026-12-15T01:00:00.000Z"); // 07:59 WIB
  const queued: unknown[][] = [];
  const sql = ((s: TemplateStringsArray, ...v: unknown[]) => { queued.push(v); return Promise.resolve([]); });
  const never = (async () => { throw new Error("must not send"); }) as unknown as typeof fetch;
  const r = await d.waDeliver(sql, "ws", "tok", "6281", "Halo", new Date("2026-12-15T16:00:00Z"), never);
  assert.deepEqual(r, { err: null, later: new Date("2026-12-16T01:00:00Z") });
  assert.deepEqual(queued[0], ["ws", "6281", "Halo", "2026-12-16T01:00:00.000Z"]);
  const ok = (async () => new Response(JSON.stringify({ status: true }))) as unknown as typeof fetch;
  assert.deepEqual(await d.waDeliver(sql, "ws", "tok", "6281", "Halo", new Date("2026-12-15T05:00:00Z"), ok), { err: null, later: null });
  assert.equal(queued.length, 1);
});

test("importedCreatedAt keeps Workspace's date so imports sort below new projects", async () => {
  const { importedCreatedAt } = await import("../../supabase/functions/gallery/delivery.ts");
  const now = Date.parse("2026-12-17T00:00:00Z");
  assert.equal(importedCreatedAt("2026-07-07T08:50:14.773Z", now), "2026-07-07T08:50:14.773Z");
  assert.equal(importedCreatedAt("2030-01-01T00:00:00Z", now), "2026-12-17T00:00:00.000Z");
  assert.equal(importedCreatedAt(undefined, now), "1970-01-01T00:00:00.000Z");
});
