// Public API for a client's Photo Delivery page. No login: the client only knows the gallery slug,
// and can only do what the delivery rules allow (pick photos, notes, submit, approve, ask for revision).
// verify_jwt is off for this function; every change goes through applyClientAction.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import postgres from "npm:postgres@3.4.9";
import { ADDON_KEY, applyClientAction, DeliveryError, DISCORD_WEBHOOK, discordMessage, forClient, normalizeAddons, type ClientAction, type Gallery } from "./delivery.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const fail = (code: string, error: string, status = 400) => json({ code, error }, status);
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 2 });
/** The workspace's add-on price list (falls back to the defaults). */
const packagesFor = async (q: typeof sql, ws: string) => { const [r] = await q`select value from public.app_state where workspace_id = ${ws}::uuid and key = ${ADDON_KEY} limit 1`; return normalizeAddons(r?.value); };
const APP = Deno.env.get("APP_ORIGIN") ?? "https://app.forior.id";
/** Posts the action to the workspace's Discord channel (webhook saved by an owner in Settings › Integrasi). Never fails the client's request. */
async function tellDiscord(ws: string, rowId: string, before: Gallery, after: Gallery, a: ClientAction) {
  try {
    const msg = discordMessage(before, after, a, { hub: `${APP}/#/photo-delivery/${rowId}`, client: `${APP}/gallery/${after.slug}/` });
    if (!msg) return;
    const [r] = await sql`select private.get_secret(m.user_id, 'discord_webhook') as url from public.workspace_members m where m.workspace_id = ${ws}::uuid and m.role = 'owner' and private.get_secret(m.user_id, 'discord_webhook') is not null order by m.created_at limit 1`;
    if (!r?.url || !DISCORD_WEBHOOK.test(r.url)) return;
    const res = await fetch(`${r.url}?with_components=true`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "FORIOR Workspace", ...msg }), signal: AbortSignal.timeout(6000) });
    if (!res.ok) console.error("discord", res.status, await res.text().catch(() => ""));
  } catch (e) { console.error("discord", e); }
}
const ACTIONS = new Set(["photo", "draft-note", "revision-note", "addon", "submit", "submit-raw", "approve", "revision", "video-note", "video-note-del", "video-revision", "video-approve"]);

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return fail("method", "Gunakan POST.", 405);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return fail("input", "Body harus JSON."); }
  const slug = String(body.slug ?? "").toLowerCase();
  if (!/^[a-z0-9-]{1,90}$/.test(slug)) return fail("not_found", "Galeri tidak ditemukan.", 404);
  const action = String(body.action ?? "get");

  try {
    if (action === "get") {
      const [row] = await sql`select data, workspace_id from public.galleries where slug = ${slug}`;
      return row ? json({ ...forClient(row.data as Gallery), addonPackages: await packagesFor(sql, row.workspace_id) }) : fail("not_found", "Galeri tidak ditemukan.", 404);
    }
    if (!ACTIONS.has(action)) return fail("input", "Aksi tidak dikenal.");
    // Row lock so two quick taps on different photos never overwrite each other.
    const updated = await sql.begin(async tx => {
      const [row] = await tx`select id, data, workspace_id from public.galleries where slug = ${slug} for update`;
      if (!row) throw new DeliveryError("not_found", "Galeri tidak ditemukan.");
      const packages = await packagesFor(tx as unknown as typeof sql, row.workspace_id);
      const next = applyClientAction(row.data as Gallery, { ...body, action } as ClientAction, () => crypto.randomUUID(), new Date(), packages);
      await tx`update public.galleries set data = ${tx.json(next as never)}, updated_at = now() where id = ${row.id}`;
      return { next, packages, before: row.data as Gallery, ws: row.workspace_id as string, rowId: row.id as string };
    });
    // After the commit: tell the team on Discord without making the client wait.
    const job = tellDiscord(updated.ws, updated.rowId, updated.before, updated.next, { ...body, action } as ClientAction);
    const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
    if (rt) rt.waitUntil(job); else await job;
    return json({ ...forClient(updated.next), addonPackages: updated.packages });
  } catch (e) {
    if (e instanceof DeliveryError) return fail(e.code, e.message, e.code === "not_found" ? 404 : 400);
    console.error(e);
    return fail("server", "Terjadi kesalahan. Coba lagi.", 500);
  }
});
