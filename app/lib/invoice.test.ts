import assert from "node:assert/strict";
import { test } from "node:test";
import { newGallery, type Gallery } from "../../supabase/functions/gallery/delivery.ts";
import { clientInvoiceWa } from "../../supabase/functions/gallery/invoice-server.ts";
import { addProof, billingOf, clientInvoice, decidePayment, dueOf, finalLocked, invoiceDiscord, invoiceNumber, invoiceTotal, invoiceWa, issueStage, markPaid, newInvoice, openStage, type InvoiceState } from "../../supabase/functions/gallery/invoice.ts";

const now = new Date("2026-12-05T03:00:00Z");
let n = 0; const id = () => `id${++n}`;
const g: Gallery = { ...newGallery({ id: "g1", slug: "kemang", title: "Apartment Kemang Village", client: { contact: "Amelia", whatsapp: "0812345678" } }), quotaAddons: [{ id: "ad1", photos: 5, price: 500000, at: "x" }, { id: "ad2", photos: null, price: null, custom: true, at: "x" }] };
const b = billingOf({ prefix: "FOR", nextNumber: 197, dpPct: 50, bank: "BCA", account: "0700459993" });
const inv = { ...newInvoice(g, b, "2026-12-05", id), items: [{ id: "i1", title: "Interior Photo - Basic Package", qty: 1, price: 1500000 }] };
const empty: InvoiceState = { payments: [] };

test("invoice number and total include priced add-ons", () => {
  assert.equal(invoiceNumber("FOR", 197, "2026-12-05"), "FOR/DEC/197");
  assert.equal(inv.number, "FOR/DEC/197");
  assert.equal(invoiceTotal(inv, g), 2000000);
});

test("DP, receipt, confirm, then final unlocks the files", () => {
  let s = issueStage(inv, empty, g, "dp", now);
  assert.equal(s.dp?.amount, 1000000);
  assert.equal(openStage(inv, s, g), "dp");
  assert.equal(finalLocked(inv, s, g), true);
  const proof = addProof(inv, s, g, "dp", { id: "p1", path: "ws/g1/p1.jpg", name: "bukti.jpg" }, now);
  assert.throws(() => addProof(inv, proof.state, g, "dp", { id: "p2", path: "x", name: "x" }, now), /masih dicek/);
  s = decidePayment(proof.state, "p1", true, "Alvian", "", now).state;
  assert.equal(openStage(inv, s, g), null);
  assert.throws(() => decidePayment(s, "p1", false, "Alvian", "", now), /sudah dikonfirmasi/);
  s = issueStage(inv, s, g, "final", now);
  assert.equal(dueOf(inv, s, g, "final"), 1000000);
  const view = clientInvoice(inv, s, g, b)!;
  assert.equal(view.open, "final"); assert.equal(view.due, 1000000);
  assert.ok(!JSON.stringify(view).includes("ws/g1"), "receipt path stays private");
  s = markPaid(inv, s, g, "final", "Shafa", "p3", now).state;
  assert.equal(finalLocked(inv, s, g), false);
});

test("rejected receipt asks the client to upload again", () => {
  const s0 = issueStage(inv, empty, g, "dp", now);
  const p = addProof(inv, s0, g, "dp", { id: "p9", path: "x", name: "x" }, now);
  const s = decidePayment(p.state, "p9", false, "Alvian", "Nominal kurang", now).state;
  const view = clientInvoice(inv, s, g, b)!;
  assert.equal(view.rejected, "Nominal kurang"); assert.equal(view.review, false); assert.equal(view.open, "dp");
});

test("notifications: receipt has confirm buttons, DP paid mentions the shoot", () => {
  const links = { hub: "https://app/x", client: "https://app/gallery/kemang/" };
  const d = invoiceDiscord(g, inv.number, { kind: "proof", stage: "dp", amount: 1000000, rowId: "r1", paymentId: "p1", proofUrl: "https://s/x" }, links);
  const ids = d.components![0].components.map(c => ("custom_id" in c ? c.custom_id : c.label));
  assert.deepEqual(ids, ["Lihat bukti", "pay:ok:r1:p1", "pay:no:r1:p1", "Buka project"]);
  assert.match(invoiceDiscord(g, inv.number, { kind: "paid", stage: "dp", amount: 1, by: "A", shoot: null }, links).content!, /belum diatur/);
  assert.match(invoiceWa(g, inv.number, { kind: "paid", stage: "dp", amount: 1000000, by: "A", shoot: "Rab, 9 Des 2026 · 12:00" }, links.client), /sudah fix: Rab, 9 Des 2026/);
  assert.match(invoiceWa(g, inv.number, { kind: "issued", stage: "final", amount: 1000000 }, links.client), /file final langsung bisa diunduh/);
  const paidFinal = { kind: "paid", stage: "final", amount: 1, by: "A", shoot: null } as const;
  assert.match(invoiceWa({ ...g, finalPhotos: [] }, inv.number, paidFinal, links.client), /sedang kami siapkan/, "no download link before the finals are up");
  assert.match(invoiceWa({ ...g, finalPhotos: [{ id: "f", name: "f.jpg" }] as typeof g.finalPhotos }, inv.number, paidFinal, links.client), /sudah bisa diunduh di sini ya:\nhttps/);
  assert.equal(invoiceWa(g, inv.number, { kind: "issued", stage: "dp", amount: 750000 }, links.client),
    `Halo Kak Amelia,\n\nIni invoice DP-nya ya (${inv.number}), totalnya Rp 750.000. Invoice dan info pembayarannya bisa dilihat di sini:\nhttps://app/gallery/kemang/\n\nKalau sudah transfer, bukti transfernya bisa langsung diunggah di link yang sama. Terima kasih!`);
  assert.match(invoiceWa({ ...g, client: { contact: "Bu Rina" } }, inv.number, { kind: "issued", stage: "dp", amount: 1 }, links.client) ?? "", /^Halo Bu Rina,\n/);
  const proofEv = { kind: "proof" as const, stage: "dp" as const, amount: 1, rowId: "r", paymentId: "p" };
  assert.equal(clientInvoiceWa({}, g, inv.number, proofEv, links.client), null, "no WhatsApp for a received receipt unless switched on");
  assert.match(clientInvoiceWa({ proof: { on: true } }, g, inv.number, proofEv, links.client) ?? "", /Bukti transfer DP-nya sudah kami terima/);
  assert.equal(clientInvoiceWa({ inv_dp: { on: false } }, g, inv.number, { kind: "issued", stage: "dp", amount: 1 }, links.client), null);
  assert.equal(clientInvoiceWa({ rejected: { text: "{sapaan} Ditolak ({alasan}) untuk {tahap}. {link}" } }, g, inv.number, { kind: "rejected", stage: "dp", by: "A" }, links.client),
    "Halo Kak Amelia, Ditolak untuk DP. https://app/gallery/kemang/", "an empty reason drops its brackets");
  assert.equal(clientInvoiceWa({ inv_dp: { text: "{sapaan} {no_invoice}: {nominal}" } }, g, inv.number, { kind: "issued", stage: "dp", amount: 750000 }, links.client), `Halo Kak Amelia, ${inv.number}: Rp 750.000`);
});

test("client invoice carries only an image data URL as the signature", () => {
  const s = issueStage(inv, empty, g, "dp", now);
  const ok = "data:image/png;base64,iVBORw0KGgo=";
  assert.equal(clientInvoice(inv, s, g, billingOf({ ...b, signature: ok }))?.billing.signature, ok);
  assert.equal(clientInvoice(inv, s, g, billingOf({ ...b, signature: "javascript:alert(1)" }))?.billing.signature, "");
});

test("discount by percent or rupiah lowers the total, DP and doc; list price only when higher", () => {
  const pct = { ...inv, discount: { type: "pct" as const, value: 10 } };
  assert.equal(invoiceTotal(pct, g), 1800000);
  const idr = { ...inv, discount: { type: "idr" as const, value: 300000 }, items: [{ ...inv.items[0], listPrice: 2000000 }, { id: "i2", title: "Transport", qty: 1, price: 300000, listPrice: 100000 }] };
  assert.equal(invoiceTotal(idr, g), 2000000); // 1.500.000 + 300.000 + add-on 500.000 − 300.000
  assert.equal(invoiceTotal({ ...inv, discount: { type: "idr", value: 9e9 } }, g), 0);
  const st = issueStage(pct, empty, g, "dp", now);
  assert.equal(st.dp?.amount, 900000);
  const doc = clientInvoice(idr, st, g, b)!;
  assert.equal(doc.subtotal, 2300000); assert.equal(doc.discountAmount, 300000);
  assert.equal(doc.lines[0].listPrice, 2000000); assert.equal(doc.lines[1].listPrice, undefined);
});

test("doku: invoice number round-trips, signature matches DOKU's recipe, repeated notifications recorded once", async () => {
  const m = await import("../../supabase/functions/gallery/invoice.ts");
  const row = "0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b", id = m.dokuOrder(row, "final", new Date("2026-12-11T00:00:00Z"));
  assert.ok(id.length <= 30 && /^[0-9A-Za-z]+$/.test(id));
  assert.deepEqual(m.parseDokuOrder(id), { prefix: "0b6f1c2e3a4d", stage: "final" });
  assert.deepEqual(m.parseDokuOrder(m.dokuOrder(row, "dp", new Date()))?.stage, "dp");
  assert.equal(m.parseDokuOrder("INV-20210231-0001"), null);
  assert.equal(m.dokuHost(true), "https://api-sandbox.doku.com");
  // Same inputs through Node's own HMAC/SHA-256, built the way DOKU documents it.
  const { createHash, createHmac } = await import("node:crypto");
  const body = '{"order":{"amount":20000}}', h = { clientId: "BRN-0001-1", requestId: "r1", timestamp: "2026-12-11T00:00:00Z", target: "/checkout/v1/payment" };
  const digest = createHash("sha256").update(body).digest("base64");
  const want = "HMACSHA256=" + createHmac("sha256", "SK-secret").update(`Client-Id:BRN-0001-1\nRequest-Id:r1\nRequest-Timestamp:2026-12-11T00:00:00Z\nRequest-Target:/checkout/v1/payment\nDigest:${digest}`).digest("base64");
  assert.equal(await m.dokuSign({ ...h, body }, "SK-secret"), want);
  assert.equal(await m.dokuSign(h, "SK-secret"), "HMACSHA256=" + createHmac("sha256", "SK-secret").update("Client-Id:BRN-0001-1\nRequest-Id:r1\nRequest-Timestamp:2026-12-11T00:00:00Z\nRequest-Target:/checkout/v1/payment").digest("base64"));
  const s = { dp: { amount: 500000, issuedAt: "x" }, payments: [] } as never;
  const r = m.onlinePaid(s, "dp", id, 500000, new Date())!;
  assert.deepEqual([r.payment.method, r.payment.status, r.payment.amount], ["doku", "paid", 500000]);
  assert.equal(m.onlinePaid(r.state, "dp", id, 500000, new Date()), null);
  assert.throws(() => m.onlinePaid(s, "final", id, 1, new Date()), /belum terbit/);
});

test("doku checkouts: kept short, and only open, unrecorded, recent orders are re-checked", async () => {
  const m = await import("../../supabase/functions/gallery/invoice.ts");
  const now = new Date("2026-12-27T10:00:00Z"), ago = (h: number) => new Date(now.getTime() - h * 3600_000);
  let s = { dp: { amount: 500000, issuedAt: "x" }, payments: [] } as import("../../supabase/functions/gallery/invoice.ts").InvoiceState;
  for (let i = 0; i < 7; i++) s = m.addCheckout(s, `o${i}`, "dp", ago(7 - i));
  assert.deepEqual(s.checkouts!.map(c => c.id), ["o2", "o3", "o4", "o5", "o6"]);
  assert.deepEqual(m.checkoutsToVerify(s, "dp", now).map(c => c.id), ["o6", "o5"]);
  assert.deepEqual(m.checkoutsToVerify(s, "final", now), []);
  assert.deepEqual(m.checkoutsToVerify(s, null, now), []);
  const paid = m.onlinePaid(s, "dp", "o6", 500000, now)!.state;
  assert.deepEqual(m.checkoutsToVerify(paid, "dp", now).map(c => c.id), ["o5", "o4"]);
  assert.deepEqual(paid.checkouts?.length, 5, "recording a payment keeps the checkout list");
  assert.deepEqual(m.checkoutsToVerify(m.addCheckout({ ...s, checkouts: [] }, "old", "dp", ago(26)), "dp", now), []);
});
