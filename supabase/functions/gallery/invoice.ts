// Project invoices: a DP stage (before the shoot) and a final stage (issued when the client approves the edits,
// add-ons included). Shared by the app, the client's gallery page and the Edge Functions.
import type { DiscordPayload, Gallery, WaId } from "./delivery.ts";
/** What on a project changes the bill: the client's add-ons and priority edit. */
type Billed = Pick<Gallery, "quotaAddons" | "rush">;

export type InvoiceItem = { id: string; title: string; desc?: string; qty: number; price: number; /** Harga coret: the normal unit price, shown struck through when above `price`. */ listPrice?: number };
export type InvoiceDiscount = { type: "pct" | "idr"; value: number };
/** What the admin edits. */
export type InvoiceData = {
  number: string; /** YYYY-MM-DD */ date: string; billTo: string; billAddress?: string;
  /** Property name shown above the items, e.g. "Apartment Kemang Village". */ location?: string;
  items: InvoiceItem[]; /** DP percent of the total at the time the DP invoice is issued (0 = no DP). */ dpPct: number;
  /** Hide the final files from the client until the invoice is paid in full. */ lockFinal: boolean;
  /** Discount on the subtotal of all lines (add-ons included). */ discount?: InvoiceDiscount;
};
export type PayStage = "dp" | "final";
export type PayStatus = "review" | "paid" | "rejected";
export type Payment = {
  id: string; stage: PayStage; amount: number; method: "manual" | "doku" | "admin"; status: PayStatus; at: string;
  /** Storage path of the transfer receipt (never sent to the client). */ proof?: string; proofName?: string;
  decidedAt?: string; by?: string; reason?: string;
};
/** Changed only by the Edge Functions. */
export type InvoiceState = { dp?: { amount: number; issuedAt: string }; final?: { issuedAt: string }; payments: Payment[];
  /** DOKU checkout pages opened by the client (newest last), checked against DOKU's status API when a notification never came. */
  checkouts?: Checkout[] };
export type Checkout = { id: string; stage: PayStage; at: string };
export type BillingSettings = { company: string; address: string; contact: string; bank: string; account: string; accountName: string; prefix: string; nextNumber: number; dpPct: number; terms: string; /** Discord user IDs allowed to confirm payments from Discord. */ approvers: string;
  /** Signature + stamp as one image (data URL), shown at the bottom of the invoice. */ signature: string };
export const BILLING_DEFAULT: BillingSettings = { company: "", address: "", contact: "", bank: "", account: "", accountName: "", prefix: "INV", nextNumber: 1, dpPct: 50, terms: "", approvers: "", signature: "" };
export const billingOf = (raw: unknown): BillingSettings => ({ ...BILLING_DEFAULT, ...(raw && typeof raw === "object" ? raw as Partial<BillingSettings> : {}) });
/** Only a base64 PNG / JPEG / WebP data URL is shown on the invoice. */
export const SIGNATURE_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
export const STAGE_LABEL: Record<PayStage, string> = { dp: "DP", final: "pelunasan" };

export class InvoiceError extends Error { code: string; constructor(code: string, message: string) { super(message); this.code = code; } }

const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
/** "FOR/DEC/197" */
export const invoiceNumber = (prefix: string, n: number, date: string) => `${prefix || "INV"}/${MON[(Number(date.slice(5, 7)) || 1) - 1]}/${n}`;
export const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");

/** A new invoice for a project: the planner's package as the first line, the client as "bill to". */
export function newInvoice(g: Gallery, b: BillingSettings, today: string, makeId: () => string): InvoiceData {
  const plan = (g as Gallery & { plan?: { packageName?: string; packagePrice?: number } }).plan;
  return {
    number: invoiceNumber(b.prefix, b.nextNumber, today), date: today,
    billTo: g.client?.contact || g.client?.company || "", billAddress: g.city ? `${g.city}, Indonesia` : "", location: g.title,
    items: [{ id: makeId(), title: plan?.packageName || "Interior Photo Package", desc: "", qty: 1, price: Number(plan?.packagePrice) || 0 }],
    dpPct: b.dpPct, lockFinal: true
  };
}

/** Invoice lines: the admin's items, then each priced add-on the client took in the gallery. */
export function invoiceLines(inv: InvoiceData, g: Billed): (InvoiceItem & { auto?: boolean })[] {
  const addons = (g.quotaAddons ?? []).filter(a => !a.custom && a.price).map(a => ({ id: a.id, title: "Additional Edited Photos", desc: `+${a.photos} edited photos (client add-on)`, qty: 1, price: Number(a.price), auto: true }));
  if (g.rush?.price) addons.push({ id: `rush-${g.rush.id}`, title: "Priority Edit", desc: `${g.rush.name} (client add-on)`, qty: 1, price: Number(g.rush.price), auto: true });
  return [...inv.items, ...addons];
}
/** Add-ons the client took as "bebas pilih": the admin still has to price them as an item. */
export const customAddons = (g: Billed) => (g.quotaAddons ?? []).filter(a => a.custom).length;
export const invoiceSubtotal = (inv: InvoiceData, g: Billed) => invoiceLines(inv, g).reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.price) || 0), 0);
/** The discount in rupiah, never more than the subtotal. */
export function invoiceDiscount(inv: InvoiceData, g: Billed): number {
  const sub = invoiceSubtotal(inv, g), v = Number(inv.discount?.value) || 0;
  if (!inv.discount || v <= 0 || sub <= 0) return 0;
  return Math.min(sub, Math.round(inv.discount.type === "pct" ? sub * Math.min(100, v) / 100 : v));
}
export const invoiceTotal = (inv: InvoiceData, g: Billed) => invoiceSubtotal(inv, g) - invoiceDiscount(inv, g);
/** "Discount 10%" or "Discount". */
export const discountText = (d?: InvoiceDiscount) => (d?.type === "pct" ? `Discount ${+(Number(d.value) || 0).toFixed(2)}%` : "Discount");
export const paidOf = (s: InvoiceState, stage?: PayStage) => s.payments.filter(p => p.status === "paid" && (!stage || p.stage === stage)).reduce((a, p) => a + p.amount, 0);
/** DP amount: fixed once issued, else the preview from the DP percent. */
export const dpAmount = (inv: InvoiceData, s: InvoiceState, g: Billed) => s.dp?.amount ?? Math.round(invoiceTotal(inv, g) * (Number(inv.dpPct) || 0) / 100);
/** What the client still owes for a stage (the final stage owes everything not yet paid). */
export function dueOf(inv: InvoiceData, s: InvoiceState, g: Billed, stage: PayStage): number {
  return Math.max(0, stage === "dp" ? (s.dp ? s.dp.amount - paidOf(s, "dp") : 0) : invoiceTotal(inv, g) - paidOf(s));
}
export const isPaid = (inv: InvoiceData, s: InvoiceState, g: Billed, stage: PayStage) => (stage === "dp" ? !!s.dp : !!s.final) && dueOf(inv, s, g, stage) === 0;
export const inReview = (s: InvoiceState, stage: PayStage) => s.payments.find(p => p.stage === stage && p.status === "review");
/** The stage the client should pay now, if any. */
export function openStage(inv: InvoiceData, s: InvoiceState, g: Billed): PayStage | null {
  if (s.final && !isPaid(inv, s, g, "final")) return "final";
  if (s.dp && !isPaid(inv, s, g, "dp")) return "dp";
  return null;
}
/** The final files stay hidden once an invoice stage is issued (with the lock on) until the final stage is paid. */
export const finalLocked = (inv: InvoiceData | null | undefined, s: InvoiceState | null | undefined, g: Billed) =>
  !!inv?.lockFinal && !!s && !!(s.dp || s.final) && !(s.final && isPaid(inv, s, g, "final"));

export function issueStage(inv: InvoiceData, s: InvoiceState, g: Billed, stage: PayStage, now: Date): InvoiceState {
  if (!invoiceLines(inv, g).length || invoiceTotal(inv, g) <= 0) throw new InvoiceError("input", "Isi item invoice dan harganya dulu.");
  if (stage === "dp") {
    if (s.dp) throw new InvoiceError("input", "Invoice DP sudah terbit.");
    const amount = dpAmount(inv, s, g);
    if (amount <= 0) throw new InvoiceError("input", "DP 0%: langsung terbitkan invoice pelunasan.");
    return { ...s, dp: { amount, issuedAt: now.toISOString() } };
  }
  if (s.final) throw new InvoiceError("input", "Invoice pelunasan sudah terbit.");
  return { ...s, final: { issuedAt: now.toISOString() } };
}
/** The client uploaded a receipt for the stage they are paying now. */
export function addProof(inv: InvoiceData, s: InvoiceState, g: Billed, stage: PayStage, proof: { id: string; path: string; name: string }, now: Date): { state: InvoiceState; payment: Payment } {
  if (openStage(inv, s, g) !== stage) throw new InvoiceError("input", "Tagihan ini tidak sedang menunggu pembayaran.");
  if (inReview(s, stage)) throw new InvoiceError("input", "Bukti transfer sebelumnya masih dicek admin.");
  const payment: Payment = { id: proof.id, stage, amount: dueOf(inv, s, g, stage), method: "manual", status: "review", at: now.toISOString(), proof: proof.path, proofName: proof.name.slice(0, 120) };
  return { state: { ...s, payments: [...s.payments, payment] }, payment };
}
/** Owner/Admin confirms or rejects a receipt. */
export function decidePayment(s: InvoiceState, paymentId: string, ok: boolean, by: string, reason: string, now: Date): { state: InvoiceState; payment: Payment } {
  const p = s.payments.find(x => x.id === paymentId);
  if (!p) throw new InvoiceError("not_found", "Pembayaran tidak ditemukan.");
  if (p.status !== "review") throw new InvoiceError("input", p.status === "paid" ? "Pembayaran ini sudah dikonfirmasi." : "Bukti ini sudah ditolak.");
  const payment: Payment = { ...p, status: ok ? "paid" : "rejected", decidedAt: now.toISOString(), by: by.slice(0, 80), ...(ok ? {} : { reason: reason.trim().slice(0, 300) }) };
  return { state: { ...s, payments: s.payments.map(x => (x.id === paymentId ? payment : x)) }, payment };
}
/** Admin records a payment received some other way (cash, transfer seen in the bank without a receipt). */
export function markPaid(inv: InvoiceData, s: InvoiceState, g: Billed, stage: PayStage, by: string, id: string, now: Date): { state: InvoiceState; payment: Payment } {
  const amount = dueOf(inv, s, g, stage);
  if (!(stage === "dp" ? s.dp : s.final) || amount <= 0) throw new InvoiceError("input", "Tidak ada tagihan yang belum dibayar di tahap ini.");
  const review = inReview(s, stage);
  if (review) return decidePayment(s, review.id, true, by, "", now);
  const payment: Payment = { id, stage, amount, method: "admin", status: "paid", at: now.toISOString(), decidedAt: now.toISOString(), by: by.slice(0, 80) };
  return { state: { ...s, payments: [...s.payments, payment] }, payment };
}

/* ---------- DOKU Checkout: the client pays online, DOKU calls back, the payment is recorded as paid ---------- */
/** app_state key: true while the workspace uses DOKU's sandbox (test) account. */
export const DOKU_SANDBOX_KEY = "dokuSandbox";
/** Workspace switch that hides "Bayar online" while keys stay saved (notifications still process). */
export const DOKU_OFF_KEY = "dokuOff";
/**
 * Invoice number DOKU shows and sends back: <first 12 hex of the project id><D|F><time base36>.
 * Letters and digits only, 21 chars: DOKU allows 30 when card payments are on, no symbols for some channels.
 */
export const dokuOrder = (rowId: string, stage: PayStage, now: Date) => `${rowId.replace(/-/g, "").slice(0, 12)}${stage === "dp" ? "D" : "F"}${now.getTime().toString(36)}`;
export function parseDokuOrder(id: string): { prefix: string; stage: PayStage } | null {
  const m = /^([0-9a-f]{12})([DF])[0-9a-z]{6,10}$/.exec(String(id ?? ""));
  return m ? { prefix: m[1], stage: m[2] === "D" ? "dp" : "final" } : null;
}
export const dokuHost = (sandbox: boolean) => sandbox ? "https://api-sandbox.doku.com" : "https://api.doku.com";
/** DOKU's request/notification signature (HMAC-SHA256 over the headers; Digest only when there is a body). */
export async function dokuSign(h: { clientId: string; requestId: string; timestamp: string; target: string; body?: string }, secretKey: string) {
  const enc = new TextEncoder(), b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));
  const lines = [`Client-Id:${h.clientId}`, `Request-Id:${h.requestId}`, `Request-Timestamp:${h.timestamp}`, `Request-Target:${h.target}`];
  if (h.body) lines.push(`Digest:${b64(await crypto.subtle.digest("SHA-256", enc.encode(h.body)))}`);
  const key = await crypto.subtle.importKey("raw", enc.encode(secretKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `HMACSHA256=${b64(await crypto.subtle.sign("HMAC", key, enc.encode(lines.join("\n"))))}`;
}
/** Remembers a DOKU order the client opened; only the last few are kept. */
export const addCheckout = (s: InvoiceState, id: string, stage: PayStage, now: Date): InvoiceState => ({ ...s, checkouts: [...(s.checkouts ?? []), { id, stage, at: now.toISOString() }].slice(-5) });
/**
 * Orders worth asking DOKU about: for the stage still open, not recorded yet, and younger than the 24-hour
 * payment window plus an hour. Newest first, at most two, so a page load costs at most two status calls.
 */
export function checkoutsToVerify(s: InvoiceState, open: PayStage | null, now: Date): Checkout[] {
  if (!open) return [];
  const paid = new Set(s.payments.map(p => p.id)), since = now.getTime() - 25 * 3600_000;
  return (s.checkouts ?? []).filter(c => c.stage === open && !paid.has(c.id) && Date.parse(c.at) > since).reverse().slice(0, 2);
}
/** Records an online payment; null when this order was already recorded (DOKU can repeat notifications). */
export function onlinePaid(s: InvoiceState, stage: PayStage, orderId: string, amount: number, now: Date): { state: InvoiceState; payment: Payment } | null {
  if (s.payments.some(p => p.id === orderId)) return null;
  if (!(stage === "dp" ? s.dp : s.final)) throw new InvoiceError("input", "Tagihan ini belum terbit.");
  const at = now.toISOString(), payment: Payment = { id: orderId, stage, amount: Math.round(amount), method: "doku", status: "paid", at, decidedAt: at, by: "DOKU" };
  return { state: { ...s, payments: [...s.payments, payment] }, payment };
}

/** What the client's page gets: no receipt paths, only issued stages. */
export type ClientInvoice = Omit<InvoiceData, "items"> & {
  lines: { title: string; desc?: string; qty: number; price: number; listPrice?: number }[]; subtotal: number; discountAmount: number; total: number;
  dp: { amount: number; issuedAt: string; paid: boolean } | null; final: { issuedAt: string; due: number; paid: boolean } | null;
  open: PayStage | null; due: number; review: boolean; rejected: string | null;
  /** The workspace takes online payments (DOKU); set by the gallery function. */ online?: boolean;
  payments: { stage: PayStage; amount: number; status: PayStatus; at: string; decidedAt?: string; method: Payment["method"] }[];
  billing: Pick<BillingSettings, "company" | "address" | "contact" | "bank" | "account" | "accountName" | "terms" | "signature">;
};
export function clientInvoice(inv: InvoiceData | null | undefined, s: InvoiceState | null | undefined, g: Gallery, b: BillingSettings): ClientInvoice | null {
  return inv && s && (s.dp || s.final) ? invoiceDoc(inv, s, g, b) : null;
}
/** The invoice as a document (also used for the admin's preview before anything is issued). */
export function invoiceDoc(inv: InvoiceData, s: InvoiceState, g: Gallery, b: BillingSettings): ClientInvoice {
  const open = openStage(inv, s, g), last = [...s.payments].reverse().find(p => p.stage === open);
  const { items: _items, ...head } = inv;
  return {
    ...head, lines: invoiceLines(inv, g).map(({ title, desc, qty, price, listPrice }) => ({ title, desc, qty, price, ...(Number(listPrice) > price ? { listPrice: Number(listPrice) } : {}) })), subtotal: invoiceSubtotal(inv, g), discountAmount: invoiceDiscount(inv, g), total: invoiceTotal(inv, g),
    dp: s.dp ? { ...s.dp, paid: isPaid(inv, s, g, "dp") } : null,
    final: s.final ? { ...s.final, due: dueOf(inv, s, g, "final"), paid: isPaid(inv, s, g, "final") } : null,
    open, due: open ? dueOf(inv, s, g, open) : 0, review: !!(open && inReview(s, open)),
    rejected: last?.status === "rejected" ? last.reason || "Bukti belum dapat diverifikasi." : null,
    payments: s.payments.map(({ stage, amount, status, at, decidedAt, method }) => ({ stage, amount, status, at, decidedAt, method })),
    billing: { company: b.company, address: b.address, contact: b.contact, bank: b.bank, account: b.account, accountName: b.accountName, terms: b.terms, signature: SIGNATURE_RE.test(b.signature) ? b.signature : "" }
  };
}
/** Gallery as the client may see it: no final files while the invoice locks them. */
export const lockFinals = (g: Gallery, locked: boolean): Gallery => (locked ? { ...g, finalPhotos: [], finalFolderUrl: "" } : g);

/* ---------- notifications ---------- */
export type InvoiceEvent =
  | { kind: "issued"; stage: PayStage; amount: number; by?: string }
  | { kind: "proof"; stage: PayStage; amount: number; rowId: string; paymentId: string; proofUrl?: string; bank?: string }
  | { kind: "paid"; stage: PayStage; amount: number; by: string; shoot?: string | null }
  | { kind: "rejected"; stage: PayStage; by: string; reason?: string };
const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
/** "Kam, 9 Des 2026 · 12:00" from the project's local "YYYY-MM-DDTHH:mm". */
export function shootText(d?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?/.exec(d ?? ""); if (!m) return "";
  const t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return `${t.toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}${m[4] ? ` · ${m[4]}` : ""}`;
}
/** Team message for an invoice event; the receipt message carries Confirm / Reject buttons (bot only). */
export function invoiceDiscord(g: Gallery, number: string, e: InvoiceEvent, links: { hub: string; client: string }): DiscordPayload {
  const title = `**${cut(g.title, 120)}** · ${number}`, st = STAGE_LABEL[e.stage];
  const open = [{ type: 2 as const, style: 5 as const, label: "Buka project", url: links.hub }];
  const quiet = { flags: 4, allowed_mentions: { parse: [], users: [] } };
  if (e.kind === "issued") return { ...quiet, content: `🧾 Invoice **${st}** terbit · **${rp(e.amount)}**${e.by ? ` · oleh ${cut(e.by, 60)}` : " · klien menyetujui hasil edit"}\n${title}`, components: [{ type: 1, components: open }] };
  if (e.kind === "proof") return { ...quiet, content: `📎 Bukti transfer **${st}** masuk · **${rp(e.amount)}**\n${title}\nCek mutasi${e.bank ? ` ${e.bank}` : ""}, lalu konfirmasi.`, components: [{ type: 1, components: [
    ...(e.proofUrl && e.proofUrl.length <= 512 ? [{ type: 2 as const, style: 5 as const, label: "Lihat bukti", url: e.proofUrl }] : []),
    { type: 2, style: 3, label: "Konfirmasi lunas", custom_id: `pay:ok:${e.rowId}:${e.paymentId}` },
    { type: 2, style: 4, label: "Tolak", custom_id: `pay:no:${e.rowId}:${e.paymentId}` }, ...open] }] };
  if (e.kind === "paid") {
    const shoot = e.stage !== "dp" ? "" : e.shoot ? `\n📅 Jadwal shoot terkonfirmasi: **${e.shoot}**` : "\n⚠️ Jadwal shoot belum diatur — hubungi klien untuk menjadwalkan.";
    return { ...quiet, content: `✅ **${st[0].toUpperCase()}${st.slice(1)} lunas** · ${rp(e.amount)} · dikonfirmasi ${cut(e.by, 60)}\n${title}${shoot}${e.stage === "final" ? "\n📦 File final sekarang terbuka untuk klien." : ""}`, components: [{ type: 1, components: open }] };
  }
  return { ...quiet, content: `❌ Bukti transfer **${st}** ditolak oleh ${cut(e.by, 60)}${e.reason ? `: ${cut(e.reason, 300)}` : ""}\n${title}`, components: [{ type: 1, components: open }] };
}
// Same as delivery.ts waHello (a value import between these shared files would break the app's type check).
const waHello = (name?: string) => { const n = (name ?? "").trim(); return !n ? "Halo," : /^(kak|bu|ibu|pak|bapak|mas|mbak)\b/i.test(n) ? `Halo ${n},` : `Halo Kak ${n},`; };
/** Which Settings › Notifikasi message an invoice event uses. */
export const invoiceWaId = (g: Gallery, e: InvoiceEvent): WaId =>
  e.kind === "issued" ? (e.stage === "dp" ? "inv_dp" : "inv_final") : e.kind === "proof" ? "proof" : e.kind === "rejected" ? "rejected"
    : e.stage === "dp" ? "dp_paid" : g.finalPhotos?.length ? "final_paid" : "final_paid_wait";
/** Tag values for an admin-written invoice message ({sapaan} and {nama_klien} come from delivery.ts). */
export const invoiceWaVars = (number: string, e: InvoiceEvent, clientLink: string): Record<string, string> => ({
  link: clientLink, no_invoice: number, nominal: "amount" in e ? rp(e.amount) : "", tahap: STAGE_LABEL[e.stage],
  alasan: e.kind === "rejected" ? e.reason ?? "" : "", jadwal_shoot: e.kind === "paid" ? e.shoot || "belum ditentukan" : ""
});
/** Built-in WhatsApp message to the client for an invoice event (Settings › Notifikasi can switch it off or replace it). */
export function invoiceWa(g: Gallery, number: string, e: InvoiceEvent, clientLink: string): string {
  const st = STAGE_LABEL[e.stage], link = `\n${clientLink}`;
  const body = (() => { switch (e.kind) {
    case "issued": return e.stage === "dp"
      ? `Ini invoice DP-nya ya (${number}), totalnya ${rp(e.amount)}. Invoice dan info pembayarannya bisa dilihat di sini:${link}\n\nKalau sudah transfer, bukti transfernya bisa langsung diunggah di link yang sama. Terima kasih!`
      : `Terima kasih sudah approve hasil editnya 🙏 Invoice pelunasannya (${number}) sebesar ${rp(e.amount)} sudah bisa dilihat di sini:${link}\n\nBegitu pembayarannya kami terima, file final langsung bisa diunduh.`;
    case "proof": return `Bukti transfer ${st}-nya sudah kami terima, terima kasih! Kami cek dulu ya, nanti kami kabari lagi.`;
    case "paid": return e.stage === "dp"
      ? `DP-nya sudah masuk ya, terima kasih banyak 🙏\n\n${e.shoot ? `Jadwal pemotretannya sudah fix: ${e.shoot}. Sampai ketemu nanti!` : "Untuk jadwal pemotretannya, nanti kita atur bareng ya."}`
      : g.finalPhotos?.length
        ? `Pelunasannya sudah kami terima, terima kasih banyak 🙏 File final sudah bisa diunduh di sini ya:${link}\n\nSenang bisa kerja bareng, semoga suka sama hasilnya!`
        : `Pelunasannya sudah kami terima, terima kasih banyak 🙏 File final-nya sedang kami siapkan, nanti kami kabari lagi begitu sudah bisa diunduh ya.`;
    case "rejected": return `Maaf, bukti transfer ${st}-nya belum bisa kami verifikasi${e.reason ? ` (${e.reason})` : ""}. Boleh minta tolong unggah ulang lewat link ini?${link}`;
  } })();
  return `${waHello(g.client?.contact)}\n\n${body}`;
}
