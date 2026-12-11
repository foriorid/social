// Public API for a client's Photo Delivery page. No login: the client only knows the gallery slug,
// and can only do what the delivery rules allow (pick photos, notes, submit, approve, ask for revision, pay).
// verify_jwt is off for this function; every change goes through applyClientAction or the invoice rules.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import postgres from "npm:postgres@3.4.9";
import { ADDON_KEY, applyClientAction, normalizeTurnaround, TURNAROUND_KEY, clientActionDc, discordOn, DISCORD_EVENTS_KEY, type DcId, DeliveryError, discordMessage, forClient, normalizeAddons, sendDiscord, type ClientAction, type DiscordPayload, type Gallery } from "./delivery.ts";
import { announce, teamInvoiceOp } from "./invoice-server.ts";
import { addProof, billingOf, clientInvoice, dueOf, midtransHosts, midtransOrder, midtransPaid, openStage, parseMidtransOrder, finalLocked, InvoiceError, invoiceTotal, issueStage, lockFinals, type InvoiceData, type InvoiceEvent, type InvoiceState, type PayStage } from "./invoice.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const fail = (code: string, error: string, status = 400) => json({ code, error }, status);
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 2 });
type Q = typeof sql;
const SB = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default ?? "";
/** The workspace's add-on price list (falls back to the defaults). */
const packagesFor = async (q: Q, ws: string) => { const [r] = await q`select value from public.app_state where workspace_id = ${ws}::uuid and key = ${ADDON_KEY} limit 1`; return normalizeAddons(r?.value); };
/** The workspace's edit durations, priority prices and holidays (falls back to the defaults). */
const turnaroundFor = async (q: Q, ws: string) => { const [r] = await q`select value from public.app_state where workspace_id = ${ws}::uuid and key = ${TURNAROUND_KEY} limit 1`; return normalizeTurnaround(r?.value); };
const APP = Deno.env.get("APP_ORIGIN") ?? "https://app.forior.id";
const linksOf = (rowId: string, g: Gallery) => ({ hub: `${APP}/#/photo-delivery/${rowId}`, client: `${APP}/gallery/${g.slug}/` });
/** A workspace key saved by its first owner (Settings › Integrasi). */
const secret = async (ws: string, name: string): Promise<string | null> => {
  const [r] = await sql`select private.get_secret(m.user_id, ${name}) as v from public.workspace_members m where m.workspace_id = ${ws}::uuid and m.role = 'owner' and private.get_secret(m.user_id, ${name}) is not null order by m.created_at limit 1`;
  return r?.v ?? null;
};
const later = (job: Promise<unknown>) => { const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime; if (rt) rt.waitUntil(job); else return job; };
/** Posts to the project's Discord thread (bot) or the team channel (webhook). Never fails the client's request. */
async function tellDiscord(ws: string, g: Gallery, msg: DiscordPayload | null, id: DcId | null) {
  try {
    if (!msg) return;
    const [cfg] = id ? await sql`select value from public.app_state where workspace_id = ${ws}::uuid and key = ${DISCORD_EVENTS_KEY} limit 1` : [];
    if (id && !discordOn(cfg?.value, id)) return;
    const [hook, bot] = await Promise.all([secret(ws, "discord_webhook"), g.discord?.id ? secret(ws, "discord_bot") : null]);
    await sendDiscord(msg, { thread: g.discord?.id, bot, webhook: hook });
  } catch (e) { console.error("discord", e); }
}
/** Invoice event: the team on Discord, the client on WhatsApp (when Fonnte is set up and the number is known). */
const tellInvoice = (ws: string, rowId: string, g: Gallery, number: string, e: InvoiceEvent) => announce({ sql, secret, app: APP }, ws, rowId, g, number, e);
type Inv = { data: InvoiceData; state: InvoiceState } | null;
const invoiceOf = async (q: Q, rowId: string, lock = false): Promise<Inv> => {
  const [r] = lock ? await q`select data, state from public.invoices where gallery_id = ${rowId}::uuid for update` : await q`select data, state from public.invoices where gallery_id = ${rowId}::uuid`;
  return r?.data?.items ? { data: r.data as InvoiceData, state: { ...(r.state as InvoiceState), payments: (r.state as InvoiceState)?.payments ?? [] } } : null;
};
/** What the client's page receives: final files hidden while the invoice is unpaid, plus the invoice itself. */
async function view(q: Q, ws: string, rowId: string, g: Gallery, inv: Inv, packages?: unknown, turnaround?: unknown) {
  const [b] = inv ? await q`select data from public.billing_settings where workspace_id = ${ws}::uuid` : [null];
  return { ...forClient(lockFinals(g, finalLocked(inv?.data, inv?.state, g))), addonPackages: packages ?? await packagesFor(q, ws), turnaround: turnaround ?? await turnaroundFor(q, ws), invoice: inv ? { ...clientInvoice(inv.data, inv.state, g, billingOf(b?.data)), online: !!(openStage(inv.data, inv.state, g) && await secret(ws, "midtrans_server")) } : null };
}
const sha512 = async (text: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-512", new TextEncoder().encode(text)))].map(b => b.toString(16).padStart(2, "0")).join("");
const basic = (key: string) => `Basic ${btoa(`${key}:`)}`;
/**
 * Midtrans payment notification (Settings › Integrasi › Midtrans shows this URL). The body is only a hint:
 * its signature must match the workspace's server key, and the status is then read back from Midtrans itself.
 */
async function midtransNotify(body: Record<string, unknown>) {
  const orderId = String(body.order_id ?? ""), o = parseMidtransOrder(orderId);
  if (!o) return json({ ok: true, ignored: "order" }); // e.g. the dashboard's test notification
  const [row] = await sql`select workspace_id from public.galleries where id = ${o.rowId}::uuid`;
  const key = row ? await secret(row.workspace_id, "midtrans_server") : null;
  if (!row || !key) return json({ ok: true, ignored: "project" });
  if (await sha512(`${orderId}${body.status_code ?? ""}${body.gross_amount ?? ""}${key}`) !== String(body.signature_key ?? "")) return fail("signature", "Signature tidak cocok.", 401);
  const st = await fetch(`${midtransHosts(key).api}/v2/${orderId}/status`, { headers: { Authorization: basic(key), Accept: "application/json" } }).then(r => r.json()).catch(() => null);
  if (!st || st.order_id !== orderId) return fail("upstream", "Status Midtrans tidak terbaca.", 502);
  if (!midtransPaid(st)) return json({ ok: true, status: st.transaction_status });
  const r = await teamInvoiceOp({ sql, secret, app: APP }, row.workspace_id, o.rowId, { op: "online", stage: o.stage, orderId, amount: Number(st.gross_amount) }, "Midtrans");
  if (r) await later(tellInvoice(row.workspace_id, o.rowId, r.g, r.number, r.event));
  return json({ ok: true, recorded: !!r });
}
const ACTIONS = new Set(["photo", "draft-note", "revision-note", "addon", "rush", "submit", "submit-raw", "approve", "revision", "video-note", "video-note-del", "video-revision", "video-approve"]);
const PROOF_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "application/pdf": "pdf" };

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return fail("method", "Gunakan POST.", 405);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return fail("input", "Body harus JSON."); }
  if (typeof body.order_id === "string" && typeof body.signature_key === "string") {
    try { return await midtransNotify(body); } catch (e) { console.error("midtrans", e); return fail("server", "Gagal memproses notifikasi.", 500); }
  }
  const slug = String(body.slug ?? "").toLowerCase();
  if (!/^[a-z0-9-]{1,90}$/.test(slug)) return fail("not_found", "Galeri tidak ditemukan.", 404);
  const action = String(body.action ?? "get");

  try {
    if (action === "get") {
      const [row] = await sql`select id, data, workspace_id from public.galleries where slug = ${slug}`;
      return row ? json(await view(sql, row.workspace_id, row.id, row.data as Gallery, await invoiceOf(sql, row.id))) : fail("not_found", "Galeri tidak ditemukan.", 404);
    }
    if (action === "pay-proof") {
      // Manual transfer: the client uploads the receipt for the stage they are paying now; an Owner/Admin confirms it.
      const stage = String(body.stage ?? "") as PayStage, mime = String(body.mime ?? ""), data = String(body.data ?? ""), name = String(body.name ?? "bukti").slice(0, 120);
      if (!["dp", "final"].includes(stage)) return fail("input", "Tagihan tidak dikenal.");
      if (!PROOF_TYPES[mime]) return fail("input", "Unggah foto (JPG/PNG) atau PDF bukti transfer.");
      if (!data || data.length > 7_000_000 || !/^[A-Za-z0-9+/=]+$/.test(data)) return fail("input", "File terlalu besar (maks. 5 MB).");
      const done = await sql.begin(async tx => {
        const [row] = await tx`select id, data, workspace_id from public.galleries where slug = ${slug}`;
        if (!row) throw new DeliveryError("not_found", "Galeri tidak ditemukan.");
        const inv = await invoiceOf(tx as unknown as Q, row.id, true);
        if (!inv) throw new InvoiceError("input", "Belum ada invoice untuk project ini.");
        const id = crypto.randomUUID(), path = `${row.workspace_id}/${row.id}/${id}.${PROOF_TYPES[mime]}`;
        const next = addProof(inv.data, inv.state, row.data as Gallery, stage, { id, path, name }, new Date());
        const up = await fetch(`${SB}/storage/v1/object/payment-proofs/${path}`, { method: "POST", headers: { Authorization: `Bearer ${SERVICE}`, apikey: SERVICE, "Content-Type": mime }, body: Uint8Array.from(atob(data), c => c.charCodeAt(0)) });
        if (!up.ok) { console.error("storage", up.status, await up.text().catch(() => "")); throw new InvoiceError("server", "Gagal mengunggah bukti. Coba lagi."); }
        await tx`update public.invoices set state = ${tx.json(next.state as never)}, updated_at = now() where gallery_id = ${row.id}`;
        return { g: row.data as Gallery, ws: row.workspace_id as string, rowId: row.id as string, inv: { ...inv, state: next.state }, payment: next.payment };
      });
      const signed = await fetch(`${SB}/storage/v1/object/sign/payment-proofs/${done.payment.proof}`, { method: "POST", headers: { Authorization: `Bearer ${SERVICE}`, apikey: SERVICE, "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: 60 * 60 * 24 * 7 }) }).then(r => r.json()).catch(() => ({}));
      const [b] = await sql`select data from public.billing_settings where workspace_id = ${done.ws}::uuid`;
      const job = tellInvoice(done.ws, done.rowId, done.g, done.inv.data.number, { kind: "proof", stage, amount: done.payment.amount, rowId: done.rowId, paymentId: done.payment.id, proofUrl: signed?.signedURL ? `${SB}/storage/v1${signed.signedURL}` : undefined, bank: billingOf(b?.data).bank });
      await later(job);
      return json(await view(sql, done.ws, done.rowId, done.g, done.inv));
    }
    if (action === "pay-online") {
      // Midtrans Snap: a payment page for exactly what is due now; the notification above records it.
      const [row] = await sql`select id, data, workspace_id from public.galleries where slug = ${slug}`;
      if (!row) return fail("not_found", "Galeri tidak ditemukan.", 404);
      const g = row.data as Gallery, inv = await invoiceOf(sql, row.id), key = await secret(row.workspace_id, "midtrans_server");
      if (!key) return fail("input", "Pembayaran online belum tersedia. Silakan transfer manual.");
      const stage = inv && openStage(inv.data, inv.state, g), amount = stage ? dueOf(inv!.data, inv!.state, g, stage) : 0;
      if (!stage || amount <= 0) return fail("input", "Tidak ada tagihan yang perlu dibayar.");
      const orderId = midtransOrder(row.id, stage, new Date()), c = g.client ?? {};
      const res = await fetch(`${midtransHosts(key).snap}/snap/v1/transactions`, { method: "POST", headers: { Authorization: basic(key), "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({
        transaction_details: { order_id: orderId, gross_amount: Math.round(amount) },
        item_details: [{ id: stage, price: Math.round(amount), quantity: 1, name: `${stage === "dp" ? "DP" : "Pelunasan"} ${inv!.data.number}`.slice(0, 50) }],
        customer_details: { first_name: String(c.contact || c.company || "Klien").slice(0, 50), ...(c.email ? { email: c.email } : {}), ...(c.whatsapp ? { phone: String(c.whatsapp).replace(/[^\d+]/g, "").slice(0, 19) } : {}) },
        callbacks: { finish: `${APP}/gallery/${g.slug}/` }
      }) });
      const snap = await res.json().catch(() => ({}));
      if (!res.ok || !snap.redirect_url) { console.error("midtrans snap", res.status, JSON.stringify(snap).slice(0, 300)); return fail("upstream", "Halaman pembayaran gagal dibuat. Coba lagi atau transfer manual.", 502); }
      return json({ url: snap.redirect_url });
    }
    if (!ACTIONS.has(action)) return fail("input", "Aksi tidak dikenal.");
    // Row lock so two quick taps on different photos never overwrite each other.
    const updated = await sql.begin(async tx => {
      const [row] = await tx`select id, data, workspace_id from public.galleries where slug = ${slug} for update`;
      if (!row) throw new DeliveryError("not_found", "Galeri tidak ditemukan.");
      const [packages, turnaround] = await Promise.all([packagesFor(tx as unknown as Q, row.workspace_id), turnaroundFor(tx as unknown as Q, row.workspace_id)]);
      const next = applyClientAction(row.data as Gallery, { ...body, action } as ClientAction, () => crypto.randomUUID(), new Date(), packages, turnaround);
      await tx`update public.galleries set data = ${tx.json(next as never)}, updated_at = now() where id = ${row.id}`;
      let inv = await invoiceOf(tx as unknown as Q, row.id, action === "approve"), issued = false;
      // Approving the edits issues the final invoice (add-ons included).
      if (action === "approve" && inv && !inv.state.final && invoiceTotal(inv.data, next) > 0) {
        inv = { ...inv, state: issueStage(inv.data, inv.state, next, "final", new Date()) }; issued = true;
        await tx`update public.invoices set state = ${tx.json(inv.state as never)}, updated_at = now() where gallery_id = ${row.id}`;
      }
      return { next, packages, turnaround, before: row.data as Gallery, ws: row.workspace_id as string, rowId: row.id as string, inv, issued };
    });
    // After the commit: tell the team on Discord (and the client on WhatsApp for a new invoice) without making the client wait.
    const { next, ws, rowId, inv } = updated;
    const job = Promise.all([
      tellDiscord(ws, next, discordMessage(updated.before, next, { ...body, action } as ClientAction, linksOf(rowId, next)), clientActionDc(action)),
      updated.issued && inv ? tellInvoice(ws, rowId, next, inv.data.number, { kind: "issued", stage: "final", amount: dueOf(inv.data, inv.state, next, "final") }) : null
    ]);
    await later(job);
    return json(await view(sql, ws, rowId, next, inv, updated.packages, updated.turnaround));
  } catch (e) {
    if (e instanceof DeliveryError || e instanceof InvoiceError) return fail(e.code, e.message, e.code === "not_found" ? 404 : e.code === "server" ? 500 : 400);
    console.error(e);
    return fail("server", "Terjadi kesalahan. Coba lagi.", 500);
  }
});
