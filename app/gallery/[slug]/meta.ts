// Server-side look-up of a client gallery for link previews (WhatsApp, Discord, Telegram…), which never run the page's JavaScript.
import type { Gallery } from "../../../supabase/functions/gallery/delivery";
import { rp, shootText, STAGE_LABEL, type ClientInvoice, type PayStage } from "../../../supabase/functions/gallery/invoice";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://ojfezodyjvlzexxqbgak.supabase.co";
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "sb_publishable_UVGsfzjQRv9mbBPdOOgAnQ_RhQdbL0R";
export const SLUG = /^[a-z0-9][a-z0-9-]{0,80}$/;

/** The public copy of the gallery (same call the client page makes), or null. Never throws. */
export async function galleryFor(slug: string): Promise<Omit<Gallery, "notes"> | null> {
  if (!SLUG.test(slug)) return null;
  try {
    const r = await fetch(`${SUPABASE_URL}/functions/v1/gallery`, {
      method: "POST", // x-region: run next to the database (Singapore); from Vercel's US servers the default region made previews take 2–3 s, and link previewers (Fonnte) give up.
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, "Content-Type": "application/json", "x-region": "ap-southeast-1" },
      body: JSON.stringify({ slug, action: "get" }), signal: AbortSignal.timeout(7000), cache: "no-store"
    });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

export const VIEWS = ["preview", "draft", "revision", "final"] as const;
export type View = (typeof VIEWS)[number];
/** `?v=` of a stage link (see stageLink), else null. */
export const viewOf = (v: unknown): View | null => (VIEWS as readonly unknown[]).includes(v) ? (v as View) : null;
/** The photo that represents the gallery: the asked stage's first photo, else a final, else a draft, else a preview. */
export const coverIdOf = (g: Omit<Gallery, "notes">, view: View | null = null) =>
  ((view && g[`${view}Photos`]?.[0]) ?? g.finalPhotos?.[0] ?? g.draftPhotos?.[0] ?? g.previewPhotos?.[0])?.id ?? null;

const LINE: Record<string, string> = {
  "Preview": "Silakan pilih foto favorit Anda.",
  "Client Selection": "Foto pilihan Anda sedang kami siapkan untuk diedit.",
  "Editing Progress": "Foto pilihan Anda sedang diedit.",
  "Client Review": "Hasil edit siap direview.",
  "Revision": "Revisi foto sedang dikerjakan.",
  "Done": "Foto final siap diunduh."
};
export const descriptionOf = (g: Omit<Gallery, "notes">) =>
  [g.client?.company && `Galeri foto ${g.client.company} dari FORIOR.`, LINE[g.phase] ?? ""].filter(Boolean).join(" ") || "Galeri foto dari FORIOR.";

/** The invoice the client still has to pay (DP or pelunasan), or null. */
export const openInvoice = (g: Omit<Gallery, "notes">) => { const inv = (g as { invoice?: ClientInvoice | null }).invoice; return inv?.open ? (inv as ClientInvoice & { open: PayStage }) : null; };
/** Preview title and line for an unpaid invoice: "Invoice DP FOR/DEC/198 — FORIOR", "Villa X · Rp 750.000 · Shoot Min, 6 Des 2026 · 13:30". */
export function invoiceMeta(g: Omit<Gallery, "notes">) {
  const inv = openInvoice(g); if (!inv) return null;
  const shoot = inv.open === "dp" ? shootText(g.shootDate) : "";
  return { key: `${inv.number}-${inv.open}`, title: `Invoice ${STAGE_LABEL[inv.open]} ${inv.number} — FORIOR`, description: [inv.location || g.title, rp(inv.due), shoot && `Shoot ${shoot}`].filter(Boolean).join(" · ") };
}
