// Public document link /dokumen/<slug>/ (made in Brand & Dokumen). The link stays the same when the content changes:
// a pricelist is rendered from the current prices, a file page points at the latest upload.
import { newQuote, renderFileHtml, renderQuoteHtml, type Quote } from "../../lib/quote";
import { absoluteImages, CAT_LABEL, DEFAULT_PRICELIST, withDefaultImages, type PricePackage } from "../../lib/pricelist";
import { BOT, BUILT, page, rpc, SLUG, SUPABASE_URL } from "../../lib/public-page";

export const dynamic = "force-dynamic";

type Doc = { title: string; kind: "pricelist" | "file"; level?: "corp" | "lux"; path: string | null; size: number; packages: PricePackage[] | null };

export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params, url = new URL(req.url);
  const notFound = () => page(404, "Dokumen tidak ditemukan", "Periksa kembali tautannya, atau hubungi FORIOR.");
  if (!SLUG.test(slug)) return notFound();
  let doc: Doc | null;
  try {
    const r = await rpc("open_document", { p_slug: slug, p_count: !url.searchParams.has("preview") && !BOT.test(req.headers.get("user-agent") ?? "") }, 5000);
    if (!r.ok) throw new Error(String(r.status));
    doc = await r.json();
  } catch { return page(502, "Dokumen sedang tidak bisa dibuka", "Coba lagi sebentar lagi, atau hubungi FORIOR."); }
  if (!doc) return notFound();
  const host = req.headers.get("x-forwarded-host") ?? url.host, base = process.env.NEXT_BASE_PATH ?? (process.env.VERCEL ? "" : "/social");
  const pageUrl = `https://${host}/dokumen/${slug}/`;
  if (doc.kind === "file") return new Response(renderFileHtml({ title: doc.title, size: doc.size, href: `${SUPABASE_URL}/storage/v1/object/public/quotes/${doc.path}` }, pageUrl), { status: 200, headers: BUILT });
  const origin = `https://${host}${base}`;
  const lux = doc.level === "lux";
  const q: Quote = { ...newQuote(), kind: "pricelist", open: true, number: "", date: "", validDays: 0, badge: "", eyebrow: "PRICELIST", title: doc.title, subtitle: lux ? "Paket khusus hotel, resort, dan properti luxury." : "Untuk rumah, apartemen, villa, dan bisnis umum.",
    cover: `${origin}/stock/japanese-restaurant.jpg`, client: { name: "", location: "" }, sections: [], operational: [], notes: [], questions: [],
    notice: `${lux ? "" : "Hotel, resort, dan properti luxury memakai harga berbeda. Silakan hubungi kami untuk pricelist-nya. "}Harga termasuk transport Jakarta Kota. Di luar Jakarta ada biaya transport yang kami konfirmasi lebih dulu.`,
    packages: absoluteImages(withDefaultImages(doc.packages ?? (lux ? [] : DEFAULT_PRICELIST)), origin).map(p => ({ ...p, cat: CAT_LABEL[p.cat] ?? p.cat })) };
  return new Response(renderQuoteHtml(q, { pageUrl }), { status: 200, headers: BUILT });
}
