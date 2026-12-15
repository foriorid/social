// Discord interactions endpoint for the FORIOR bot. Public (verify_jwt off): Discord calls it, and every request must carry
// a valid Ed25519 signature made with a workspace's Discord app public key (Settings › Integrasi › Discord).
// Handles the "Kirim WA ke klien" button on project notices (sends the client's WhatsApp message through Fonnte) and the
// "Konfirmasi lunas" / "Tolak" buttons on transfer receipts (only Discord users listed in Settings › Integrasi › Invoice & Pembayaran may press them).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import postgres from "npm:postgres@3.4.9";
import { waDeliver, waNumber, waTemplates, waText, WA_TEMPLATES_KEY, type Gallery, type WaStage } from "./delivery.ts";
import { announce, teamInvoiceOp } from "./invoice-server.ts";
import { billingOf, InvoiceError } from "./invoice.ts";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1 });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
/** Interaction reply visible in the thread (type 4); `quiet` shows it only to whoever pressed the button. */
const reply = (content: string, quiet = false) => json({ type: 4, data: { content, flags: quiet ? 64 : 4, allowed_mentions: { parse: [] } } });
const hex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], b => parseInt(b, 16));

async function secret(ws: string, name: string): Promise<string | null> {
  const [row] = await sql`
    select private.get_secret(m.user_id, ${name}) as v from public.workspace_members m
    where m.workspace_id = ${ws}::uuid and m.role = 'owner' and private.get_secret(m.user_id, ${name}) is not null
    order by m.created_at limit 1`;
  return row?.v ?? null;
}
/** The saved public key that signed this request, or null. */
async function signer(sig: string, ts: string, body: string): Promise<string | null> {
  if (!/^[0-9a-f]{128}$/i.test(sig) || !ts) return null;
  const rows = await sql`select distinct private.get_secret(m.user_id, 'discord_public_key') as v from public.workspace_members m where m.role = 'owner' and private.get_secret(m.user_id, 'discord_public_key') is not null`;
  for (const { v } of rows) {
    try {
      const key = await crypto.subtle.importKey("raw", hex(v), { name: "Ed25519" }, false, ["verify"]);
      if (await crypto.subtle.verify("Ed25519", key, hex(sig), new TextEncoder().encode(ts + body))) return v;
    } catch { /* malformed key: try the next */ }
  }
  return null;
}

const APP = "https://app.forior.id";
const later = (job: Promise<unknown>) => { const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime; if (rt) rt.waitUntil(job); else return job; };
/** Edits the receipt message: keeps its text and link buttons, drops Confirm / Reject, adds who decided. */
function decided(i: { message?: { content?: string; components?: { components: { style: number }[] }[] } }, line: string) {
  const rows = (i.message?.components ?? []).map(r => ({ ...r, components: r.components.filter(c => c.style === 5) })).filter(r => r.components.length);
  return json({ type: 7, data: { content: `${i.message?.content ?? ""}\n${line}`.slice(0, 2000), components: rows, allowed_mentions: { parse: [] } } });
}
/** Confirm / reject a transfer receipt from Discord. Reject first opens a form for the reason (sent to the client). */
// deno-lint-ignore no-explicit-any
async function payment(i: Record<string, any>, key: string, ok: boolean, rowId: string, paymentId: string, reason: string | null) {
  const [row] = await sql`select g.workspace_id, b.data as billing from public.galleries g left join public.billing_settings b on b.workspace_id = g.workspace_id where g.id = ${rowId}::uuid`;
  if (!row) return reply("Project tidak ditemukan — mungkin sudah dihapus.", true);
  const ws = String(row.workspace_id);
  if (await secret(ws, "discord_public_key") !== key) return reply("Bot ini tidak terhubung ke workspace project tersebut.", true);
  const u = i.member?.user ?? i.user ?? {}, by = String(u.global_name || u.username || "tim");
  const approvers: string[] = String(billingOf(row.billing).approvers).match(/\d{15,21}/g) ?? [];
  if (!approvers.includes(String(u.id))) return reply("Hanya Owner/Admin yang terdaftar di Settings › Integrasi › Invoice & Pembayaran yang bisa memproses pembayaran. Buka project di app.", true);
  if (!ok && reason === null) return json({ type: 9, data: { custom_id: `payr:${rowId}:${paymentId}`, title: "Tolak bukti transfer", components: [{ type: 1, components: [{ type: 4, custom_id: "reason", label: "Alasan (dikirim ke klien lewat WhatsApp)", style: 2, required: false, max_length: 300, placeholder: "mis. nominal belum sesuai / transfer belum masuk" }] }] } });
  const deps = { sql, secret, app: APP };
  const r = (await teamInvoiceOp(deps, ws, rowId, { op: "decide", paymentId, ok, reason: reason ?? "" }, by))!;
  await later(announce(deps, ws, rowId, r.g, r.number, r.event));
  return decided(i, ok ? `→ ✅ Dikonfirmasi lunas oleh **${by}**` : `→ ❌ Ditolak oleh **${by}**${reason ? `: ${reason}` : ""}`);
}

Deno.serve(async req => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const body = await req.text();
  const key = await signer(req.headers.get("x-signature-ed25519") ?? "", req.headers.get("x-signature-timestamp") ?? "", body);
  if (!key) return new Response("invalid request signature", { status: 401 });
  const i = JSON.parse(body);
  if (i.type === 1) return json({ type: 1 }); // Discord's endpoint check
  try {
    if (i.type === 5) { // reject form submitted
      const f = /^payr:([0-9a-f-]{36}):([0-9a-f-]{36})$/.exec(String(i.data?.custom_id ?? ""));
      if (!f) return reply("Form tidak dikenal.", true);
      return await payment(i, key, false, f[1], f[2], String(i.data?.components?.[0]?.components?.[0]?.value ?? "").trim());
    }
    if (i.type !== 3) return reply("Aksi tidak dikenal.", true);
    const p = /^pay:(ok|no):([0-9a-f-]{36}):([0-9a-f-]{36})$/.exec(String(i.data?.custom_id ?? ""));
    if (p) return await payment(i, key, p[1] === "ok", p[2], p[3], p[1] === "ok" ? "" : null);
    const m = /^wa:([0-9a-f-]{36}):(preview|draft|revision|final)$/.exec(String(i.data?.custom_id ?? ""));
    if (!m) return reply("Tombol tidak dikenal.", true);
    const [, rowId, stage] = m as unknown as [string, string, WaStage];
    const [row] = await sql`select workspace_id, data from public.galleries where id = ${rowId}::uuid`;
    if (!row) return reply("Project tidak ditemukan — mungkin sudah dihapus.", true);
    const ws = String(row.workspace_id), g = row.data as Gallery;
    if (await secret(ws, "discord_public_key") !== key) return reply("Bot ini tidak terhubung ke workspace project tersebut.", true);
    const token = await secret(ws, "fonnte");
    if (!token) return reply("Token Fonnte belum disimpan. Buka Settings › Integrasi › WhatsApp.", true);
    if (!waNumber(g)) return reply("Nomor WhatsApp klien belum diisi. Isi lewat Edit detail di project.", true);
    // Fonnte (with the picture) takes longer than Discord's 3-second window: acknowledge now ("thinking…"), finish later.
    const u = i.member?.user ?? i.user ?? {}, by = String(u.global_name || u.username || "tim");
    const edit = (content: string) => fetch(`https://discord.com/api/v10/webhooks/${i.application_id}/${i.token}/messages/@original`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content, allowed_mentions: { parse: [] } }) }).then(r => { if (!r.ok) console.error("discord edit", r.status); });
    later((async () => {
      try {
        const [t] = await sql`select value from public.app_state where workspace_id = ${ws}::uuid and key = ${WA_TEMPLATES_KEY} limit 1`;
        const { err, later } = await waDeliver(sql, ws, token, waNumber(g), waText(g, `${APP}/gallery/${g.slug}/`, stage, waTemplates(t?.value)));
        if (err) return await edit(`⚠️ WhatsApp tidak terkirim (Fonnte: ${err}).`);
        const at = new Date().toISOString();
        await sql`update public.galleries set data = data || jsonb_build_object('waSent', coalesce(data->'waSent', '{}'::jsonb) || jsonb_build_object(${stage}::text, ${at}::text)), updated_at = now() where id = ${rowId}::uuid`;
        await edit(`📲 WhatsApp **${stage}** ${later ? "dijadwalkan pukul 08.00 WIB (di luar jam kirim)" : "terkirim"} ke klien oleh **${by}**${g.waSent?.[stage] ? " (kirim ulang)" : ""}.`);
      } catch (e) { console.error(e); await edit("Terjadi kesalahan di server. Coba lagi.").catch(() => {}); }
    })());
    return json({ type: 5 });
  } catch (e) {
    if (e instanceof InvoiceError) return reply(e.message, true);
    console.error(e);
    return reply("Terjadi kesalahan di server. Coba lagi.", true);
  }
});
