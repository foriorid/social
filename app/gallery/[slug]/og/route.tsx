// Link-preview image for /gallery/<slug>/: while an invoice waits for payment, a card of that invoice; otherwise
// the gallery's cover photo from Google Drive, served from this domain (previewers handle a plain image URL here
// more reliably than Drive's redirecting thumbnail links).
import { ImageResponse } from "next/og";
import { rp, shootText, STAGE_LABEL } from "../../../../supabase/functions/gallery/invoice";
import { coverIdOf, galleryFor, openInvoice, viewOf } from "../meta";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  // Served, not redirected: Fonnte (WhatsApp attachments) wants the image itself at this URL.
  const fallback = async () => { const stock = new URL(`${process.env.VERCEL ? "" : "/social"}/stock/japanese-restaurant.jpg`, req.url); try { const r = await fetch(stock); if (r.ok && r.body) return new Response(r.body, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=3600" } }); } catch { /* below */ } return Response.redirect(stock, 302); };
  const g = await galleryFor(slug), view = viewOf(new URL(req.url).searchParams.get("v"));
  const inv = g && !view && openInvoice(g);
  if (g && inv) return invoiceCard(g.title, g.shootDate, inv);
  const id = g && coverIdOf(g, view);
  if (!id || !/^[A-Za-z0-9_-]{10,}$/.test(id)) return fallback();
  try {
    const r = await fetch(`https://drive.google.com/thumbnail?id=${id}&sz=w1200`, { redirect: "follow", signal: AbortSignal.timeout(5000) });
    const type = r.headers.get("content-type") ?? "";
    if (!r.ok || !type.startsWith("image/") || !r.body) return fallback();
    return new Response(r.body, { headers: { "Content-Type": type, "Cache-Control": "public, max-age=600, s-maxage=3600" } });
  } catch { return fallback(); }
}

/** Inter (the invoice's typeface) in the weights the card uses; none when Google Fonts is unreachable (built-in font). */
let inter: Promise<{ name: string; data: ArrayBuffer; weight: 400 | 700 | 800 }[]> | null = null;
const fonts = () => (inter ??= (async () => {
  const css = await (await fetch("https://fonts.googleapis.com/css2?family=Inter:wght@400;700;800", { signal: AbortSignal.timeout(4000) })).text();
  const faces = [...css.matchAll(/font-weight: (\d+);\s*src: url\(([^)]+\.ttf)\)/g)];
  return Promise.all(faces.map(async ([, w, url]) => ({ name: "Inter", weight: Number(w) as 400 | 700 | 800, data: await (await fetch(url, { signal: AbortSignal.timeout(4000) })).arrayBuffer() })));
})().catch(() => { inter = null; return []; }));

/** 1200×630, the size WhatsApp shows as a large preview: the invoice header, what is due, and the shoot. */
async function invoiceCard(title: string, shootDate: string | undefined, inv: NonNullable<ReturnType<typeof openInvoice>>) {
  const b = inv.billing, shoot = inv.open === "dp" ? shootText(shootDate) : "", purple = "#5b21d6";
  const label = inv.open === "dp" ? `Down Payment (${inv.dpPct}%)` : "Pelunasan";
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#fff", color: "#374151", fontSize: 26, fontFamily: "Inter" }}>
      <div style={{ display: "flex", flex: 1, padding: "56px 64px 0", gap: 48 }}>
        <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
          <div style={{ display: "flex", fontSize: 84, fontWeight: 800, color: "#111", lineHeight: 1 }}>Invoice</div>
          <div style={{ display: "flex", marginTop: 14, fontSize: 30, color: "#6d28d9" }}>{inv.number}</div>
          <div style={{ display: "flex", marginTop: 40, fontSize: 22, color: "#6b7280" }}>Bill to</div>
          <div style={{ display: "flex", fontSize: 34, fontWeight: 700, color: "#1f2937" }}>{inv.billTo || "—"}</div>
          <div style={{ display: "flex", marginTop: 24, fontSize: 22, color: "#6b7280" }}>Project</div>
          <div style={{ display: "flex", fontSize: 30, fontWeight: 700, color: "#1f2937", lineHeight: 1.25 }}>{inv.location || title}</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", width: 470, background: "#ede7fd", borderRadius: 28, padding: "36px 40px", marginBottom: 48 }}>
          <div style={{ display: "flex", fontSize: 24, color: "#6d28d9" }}>{label}</div>
          <div style={{ display: "flex", fontSize: 66, fontWeight: 800, color: "#6d28d9", marginTop: 6 }}>{rp(inv.due)}</div>
          <div style={{ display: "flex", fontSize: 22, color: "#4b5563", marginTop: 8 }}>{`Total ${rp(inv.total)}`}</div>
          {shoot && <div style={{ display: "flex", flexDirection: "column", marginTop: 28, fontSize: 22, color: "#4b5563" }}><span>Jadwal shoot</span><b style={{ fontSize: 28, color: "#1f2937" }}>{shoot}</b></div>}
        </div>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", background: purple, color: "#fff", padding: "22px 64px", fontSize: 24 }}>
        <b>{b.company || "FORIOR"}</b><span>{`Invoice ${STAGE_LABEL[inv.open]} · belum lunas`}</span>
      </div>
    </div>,
    { width: 1200, height: 630, fonts: await fonts(), headers: { "Cache-Control": "public, max-age=300, s-maxage=300" } }
  );
}
