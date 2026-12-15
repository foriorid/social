// Server side of invoice changes made by the team (issue a stage, confirm / reject a receipt, record a payment),
// shared by creator-api (the app) and discord-interact (buttons in the project's thread). Callers check the role.
import type postgres from "npm:postgres@3.4.9";
import { discordOn, DISCORD_EVENTS_KEY, fillWa, waDeliver, sendDiscord, waBaseVars, waCustom, waNumber, waOn, waTemplates, WA_TEMPLATES_KEY, type Gallery, type WaTemplates } from "./delivery.ts";
import { decidePayment, dueOf, invoiceDiscord, InvoiceError, invoiceWa, invoiceWaId, invoiceWaVars, issueStage, markPaid, onlinePaid, shootText, type InvoiceData, type InvoiceEvent, type InvoiceState, type PayStage } from "./invoice.ts";

type Sql = ReturnType<typeof postgres>;
export type TeamOp = { op: "issue"; stage: PayStage } | { op: "decide"; paymentId: string; ok: boolean; reason?: string } | { op: "mark"; stage: PayStage } | { op: "online"; stage: PayStage; orderId: string; amount: number };
export type Deps = { sql: Sql; secret: (ws: string, name: string) => Promise<string | null>; app: string };

/** Applies the change in one transaction; a confirmed DP also confirms the shoot date. Returns the event to announce. */
export async function teamInvoiceOp(d: Deps, ws: string, rowId: string, op: TeamOp, by: string) {
  const now = new Date();
  return await d.sql.begin(async tx => {
    // Same lock order as the client's actions (gallery, then invoice), so the two never deadlock.
    await tx`select 1 from public.galleries where id = ${rowId}::uuid for update`;
    const [row] = await tx`select g.data as g, i.data, i.state from public.invoices i join public.galleries g on g.id = i.gallery_id where i.gallery_id = ${rowId}::uuid and i.workspace_id = ${ws}::uuid for update of i`;
    if (!row) throw new InvoiceError("not_found", "Invoice tidak ditemukan. Simpan invoice dulu.");
    let g = row.g as Gallery;
    const inv = row.data as InvoiceData, s: InvoiceState = { ...(row.state as InvoiceState), payments: (row.state as InvoiceState)?.payments ?? [] };
    let state: InvoiceState, event: InvoiceEvent;
    if (op.op === "issue") {
      state = issueStage(inv, s, g, op.stage, now);
      event = { kind: "issued", stage: op.stage, amount: dueOf(inv, state, g, op.stage), by };
    } else {
      const r = op.op === "decide" ? decidePayment(s, op.paymentId, op.ok, by, op.reason ?? "", now) : op.op === "online" ? onlinePaid(s, op.stage, op.orderId, op.amount, now) : markPaid(inv, s, g, op.stage, by, crypto.randomUUID(), now);
      if (!r) return null; // a repeated online notification: already recorded
      state = r.state;
      if (r.payment.status === "paid") {
        let shoot: string | null = null;
        if (r.payment.stage === "dp" && g.shootDate) {
          g = { ...g, shootConfirmedAt: now.toISOString() };
          await tx`update public.galleries set data = data || jsonb_build_object('shootConfirmedAt', ${now.toISOString()}::text), updated_at = now() where id = ${rowId}::uuid`;
          shoot = shootText(g.shootDate);
        }
        event = { kind: "paid", stage: r.payment.stage, amount: r.payment.amount, by, shoot };
      } else event = { kind: "rejected", stage: r.payment.stage, by, reason: r.payment.reason };
    }
    await tx`update public.invoices set state = ${tx.json(state as never)}, updated_at = now() where gallery_id = ${rowId}::uuid`;
    return { g, number: inv.number, state, event };
  });
}

/** The client's WhatsApp for an invoice event per Settings › Notifikasi: null when switched off, else the admin's text or the built-in one. */
export function clientInvoiceWa(cfg: WaTemplates, g: Gallery, number: string, e: InvoiceEvent, clientLink: string): string | null {
  const id = invoiceWaId(g, e);
  if (!waOn(cfg, id)) return null;
  const custom = waCustom(cfg, id);
  return custom ? fillWa(custom, { ...waBaseVars(g, clientLink), ...invoiceWaVars(number, e, clientLink) }) : invoiceWa(g, number, e, clientLink);
}

/** Discord thread (bot) or team channel (webhook), and the client's WhatsApp through Fonnte when set up. Never throws. */
export async function announce(d: Deps, ws: string, rowId: string, g: Gallery, number: string, e: InvoiceEvent) {
  const links = { hub: `${d.app}/#/photo-delivery/${rowId}`, client: `${d.app}/gallery/${g.slug}/` };
  try {
    const [on] = await d.sql`select value from public.app_state where workspace_id = ${ws}::uuid and key = ${DISCORD_EVENTS_KEY} limit 1`;
    const [hook, bot] = !discordOn(on?.value, `inv_${e.kind}`) ? [null, null] : await Promise.all([d.secret(ws, "discord_webhook"), g.discord?.id ? d.secret(ws, "discord_bot") : null]);
    if (hook || bot) await sendDiscord(invoiceDiscord(g, number, e, links), { thread: g.discord?.id, bot, webhook: hook });
  } catch (err) { console.error("discord", err); }
  try {
    const [t] = await d.sql`select value from public.app_state where workspace_id = ${ws}::uuid and key = ${WA_TEMPLATES_KEY} limit 1`;
    const text = clientInvoiceWa(waTemplates(t?.value), g, number, e, links.client);
    const token = text && waNumber(g) ? await d.secret(ws, "fonnte") : null;
    if (text && token) {
      const { err } = await waDeliver(d.sql, ws, token, waNumber(g), text);
      if (err) console.error("fonnte", err);
      // That message already sent the download link: no separate "final ready" WhatsApp later.
      else if (e.kind === "paid" && e.stage === "final" && g.finalPhotos?.length) await d.sql`update public.galleries set data = data || jsonb_build_object('waSent', coalesce(data->'waSent', '{}'::jsonb) || jsonb_build_object('final', ${new Date().toISOString()}::text)), updated_at = now() where id = ${rowId}::uuid`;
    }
  } catch (err) { console.error("fonnte", err); }
}
