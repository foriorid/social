// Public API for a client's Photo Delivery page. No login: the client only knows the gallery slug,
// and can only do what the delivery rules allow (pick photos, notes, submit, approve, ask for revision, pay).
// verify_jwt is off for this function; every change goes through applyClientAction or the invoice rules.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import postgres from "npm:postgres@3.4.9";
import { ADDON_KEY, applyClientAction, normalizeTurnaround, TURNAROUND_KEY, clientActionDc, discordOn, DISCORD_EVENTS_KEY, type DcId, DeliveryError, discordMessage, forClient, normalizeAddons, sendDiscord, type ClientAction, type DiscordPayload, type Gallery } from "./delivery.ts";
import { announce, teamInvoiceOp } from "./invoice-server.ts";
import { addCheckout, addProof, billingOf, checkoutsToVerify, clientInvoice, dueOf, DOKU_OFF_KEY, DOKU_SANDBOX_KEY, dokuHost, dokuOrder, dokuSign, openStage, parseDokuOrder, finalLocked, InvoiceError, invoiceTotal, issueStage, lockFinals, type InvoiceData, type InvoiceEvent, type InvoiceState, type PayStage } from "./invoice.ts";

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
  return { ...forClient(lockFinals(g, finalLocked(inv?.data, inv?.state, g))), addonPackages: packages ?? await packagesFor(q, ws), turnaround: turnaround ?? await turnaroundFor(q, ws), invoice: inv ? { ...clientInvoice(inv.data, inv.state, g, billingOf(b?.data)), online: !!(openStage(inv.data, inv.state, g) && await secret(ws, "doku_secret") && !await dokuOff(ws)) } : null };
}
/** The workspace's DOKU account: Client ID + Secret Key (Settings › Integrasi), sandbox or production. */
async function dokuOff(ws: string) {
  const [r] = await sql`select value from public.app_state where workspace_id = ${ws}::uuid and key = ${DOKU_OFF_KEY} limit 1`;
  return r?.value === true;
}
async function dokuOf(ws: string) {
  const [clientId, key, [mode]] = await Promise.all([secret(ws, "doku_client"), secret(ws, "doku_secret"), sql`select value from public.app_state where workspace_id = ${ws}::uuid and key = ${DOKU_SANDBOX_KEY} limit 1`]);
  return clientId && key ? { clientId, key, host: dokuHost(mode?.value === true) } : null;
}
/** A signed call to DOKU's API (GET without body, POST with a JSON body). */
async function dokuCall(d: { clientId: string; key: string; host: string }, target: string, body?: unknown) {
  const raw = body === undefined ? undefined : JSON.stringify(body), requestId = crypto.randomUUID(), timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const res = await fetch(d.host + target, { method: raw ? "POST" : "GET", body: raw, headers: { "Client-Id": d.clientId, "Request-Id": requestId, "Request-Timestamp": timestamp, Signature: await dokuSign({ clientId: d.clientId, requestId, timestamp, target, body: raw }, d.key), ...(raw ? { "Content-Type": "application/json" } : {}) } });
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
}
/** The amount DOKU's status API reports as paid for this order, or null when it is not paid (yet). */
async function dokuPaid(d: { clientId: string; key: string; host: string }, invoice: string) {
  const st = await dokuCall(d, `/orders/v1/status/${invoice}`);
  return st.ok && st.data?.order?.invoice_number === invoice && st.data?.transaction?.status === "SUCCESS" ? Number(st.data.order.amount) : null;
}
/**
 * Fallback for a lost notification: when the client's page loads (DOKU sends them back here after paying),
 * orders they opened for the stage still due are read back from DOKU and recorded if paid. Never fails the page.
 */
async function verifyCheckouts(row: { id: string; workspace_id: string; data: unknown }, inv: Inv): Promise<Inv> {
  const todo = inv ? checkoutsToVerify(inv.state, openStage(inv.data, inv.state, row.data as Gallery), new Date()) : [];
  if (!todo.length) return inv;
  try {
    const d = await dokuOf(row.workspace_id);
    if (!d) return inv;
    let changed = false;
    for (const c of todo) {
      const amount = await dokuPaid(d, c.id);
      if (amount === null) continue;
      const r = await teamInvoiceOp({ sql, secret, app: APP }, row.workspace_id, row.id, { op: "online", stage: c.stage, orderId: c.id, amount }, "DOKU");
      if (r) { changed = true; await later(tellInvoice(row.workspace_id, row.id, r.g, r.number, r.event)); }
      break; // one payment per stage
    }
    return changed ? await invoiceOf(sql, row.id) : inv;
  } catch (e) { console.error("doku verify", e); return inv; }
}
/**
 * DOKU HTTP Notification (Settings › Integrasi › DOKU shows this URL). Trusted when its signature matches the
 * workspace's Secret Key; otherwise the payment is read back from DOKU's status API before anything is recorded.
 */
async function dokuNotify(req: Request, raw: string, body: { order?: { invoice_number?: string; amount?: number }; transaction?: { status?: string } }) {
  const invoice = String(body.order?.invoice_number ?? ""), o = parseDokuOrder(invoice);
  if (!o) return json({ ok: true, ignored: "order" });
  const rows = await sql`select id, workspace_id from public.galleries where replace(id::text, '-', '') like ${o.prefix + "%"} limit 2`;
  const d = rows.length === 1 ? await dokuOf(rows[0].workspace_id) : null;
  if (!d) return json({ ok: true, ignored: "project" });
  const h = (n: string) => req.headers.get(n) ?? "", path = new URL(req.url).pathname;
  let signed = false;
  for (const target of new Set(["/functions/v1/gallery", path, `/functions/v1${path}`])) if (h("Client-Id") === d.clientId && await dokuSign({ clientId: d.clientId, requestId: h("Request-Id"), timestamp: h("Request-Timestamp"), target, body: raw }, d.key) === h("Signature")) signed = true;
  let status = body.transaction?.status, amount = Number(body.order?.amount);
  if (!signed) {
    const paid = await dokuPaid(d, invoice);
    if (paid === null) return fail("signature", "Signature tidak cocok.", 401);
    status = "SUCCESS"; amount = paid;
  }
  if (status !== "SUCCESS") return json({ ok: true, status });
  const r = await teamInvoiceOp({ sql, secret, app: APP }, rows[0].workspace_id, rows[0].id, { op: "online", stage: o.stage, orderId: invoice, amount }, "DOKU");
  if (r) await later(tellInvoice(rows[0].workspace_id, rows[0].id, r.g, r.number, r.event));
  return json({ ok: true, recorded: !!r });
}
const ACTIONS = new Set(["photo", "draft-note", "revision-note", "addon", "rush", "submit", "submit-raw", "approve", "revision", "video-note", "video-note-del", "video-revision", "video-approve"]);
const PROOF_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "application/pdf": "pdf" };

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return fail("method", "Gunakan POST.", 405);
  let body: Record<string, unknown>;
  const raw = await req.text();
  try { body = JSON.parse(raw); } catch { return fail("input", "Body harus JSON."); }
  if (req.headers.get("Signature")?.startsWith("HMACSHA256=") && typeof (body.order as { invoice_number?: unknown })?.invoice_number === "string") {
    try { return await dokuNotify(req, raw, body as never); } catch (e) { console.error("doku", e); return fail("server", "Gagal memproses notifikasi.", 500); }
  }
  const slug = String(body.slug ?? "").toLowerCase();
  if (!/^[a-z0-9-]{1,90}$/.test(slug)) return fail("not_found", "Galeri tidak ditemukan.", 404);
  const action = String(body.action ?? "get");

  try {
    if (action === "get") {
      const [row] = await sql`select id, data, workspace_id from public.galleries where slug = ${slug}`;
      if (!row) return fail("not_found", "Galeri tidak ditemukan.", 404);
      const inv = await verifyCheckouts(row as never, await invoiceOf(sql, row.id));
      // A payment recorded just now may also have confirmed the shoot (shootConfirmedAt), so read the gallery again.
      const [g] = inv === null ? [row] : await sql`select data from public.galleries where id = ${row.id}::uuid`;
      return json(await view(sql, row.workspace_id, row.id, g.data as Gallery, inv));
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
      // DOKU Checkout: a payment page for exactly what is due now; the notification above records it.
      const [row] = await sql`select id, data, workspace_id from public.galleries where slug = ${slug}`;
      if (!row) return fail("not_found", "Galeri tidak ditemukan.", 404);
      const g = row.data as Gallery, inv = await invoiceOf(sql, row.id), d = await dokuOf(row.workspace_id);
      if (!d || await dokuOff(row.workspace_id)) return fail("input", "Pembayaran online belum tersedia. Silakan transfer manual.");
      const stage = inv && openStage(inv.data, inv.state, g), amount = Math.round(stage ? dueOf(inv!.data, inv!.state, g, stage) : 0);
      if (!stage || amount <= 0) return fail("input", "Tidak ada tagihan yang perlu dibayar.");
      const c = g.client ?? {}, back = `${APP}/gallery/${g.slug}/`, orderId = dokuOrder(row.id, stage, new Date());
      const res = await dokuCall(d, "/checkout/v1/payment", {
        order: { amount, invoice_number: orderId, callback_url: back, callback_url_result: back, auto_redirect: true, line_items: [{ id: stage, name: `${stage === "dp" ? "DP" : "Pelunasan"} ${inv!.data.number}`.slice(0, 50), price: amount, quantity: 1 }] },
        payment: { payment_due_date: 1440 },
        // One DOKU account serves app.forior.id, guidebook.id and smartlisting.id. DOKU only honours an override with the
        // same path as the Notification URL in its Back Office, which is this function's: /functions/v1/gallery.
        // Renaming this function or changing that path breaks the other apps' notifications too.
        additional_info: { override_notification_url: `${SB}/functions/v1/gallery` },
        customer: { name: String(c.contact || c.company || "Klien").slice(0, 50), ...(c.email ? { email: c.email } : {}), ...(c.whatsapp ? { phone: String(c.whatsapp).replace(/[^\d]/g, "").replace(/^0/, "62").slice(0, 16) } : {}) }
      });
      const url = res.data?.response?.payment?.url;
      if (!res.ok || !url) { console.error("doku checkout", res.status, JSON.stringify(res.data).slice(0, 400)); return fail("upstream", "Halaman pembayaran gagal dibuat. Coba lagi atau transfer manual.", 502); }
      // Remembered so the page can ask DOKU about it later if the notification never arrives.
      try {
        await sql.begin(async tx => {
          const cur = await invoiceOf(tx as unknown as Q, row.id, true);
          if (cur) await tx`update public.invoices set state = ${tx.json(addCheckout(cur.state, orderId, stage, new Date()) as never)}, updated_at = now() where gallery_id = ${row.id}`;
        });
      } catch (e) { console.error("doku checkout save", e); }
      return json({ url });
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
