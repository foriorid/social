// Full-size photo of a project (Google Drive) or the showcase, for the signed-in team. Those hosts do not let the
// browser read their files, and a design or a post needs the actual file. Only these two sources are allowed.
import { SUPABASE_KEY, SUPABASE_URL } from "../../lib/public-page";

export const dynamic = "force-dynamic";
const SHOWCASE = "https://firebasestorage.googleapis.com/v0/b/forior-showcase.firebasestorage.app/o/";
const fail = (status: number, error: string) => Response.json({ error }, { status });

export async function GET(req: Request) {
  const auth = req.headers.get("authorization") ?? "", q = new URL(req.url).searchParams, id = q.get("drive"), src = q.get("showcase");
  const url = id && /^[\w-]{10,100}$/.test(id) ? `https://drive.google.com/thumbnail?id=${id}&sz=w2400` : src?.startsWith(SHOWCASE) && !src.includes("..") ? src : "";
  if (!url) return fail(400, "Foto tidak dikenal.");
  try {
    const who = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_KEY, Authorization: auth }, cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!auth || !who.ok) return fail(401, "Sesi login tidak valid. Masuk ulang.");
    const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(25_000) }), type = r.headers.get("content-type") ?? "";
    if (!r.ok || !/^image\/(jpeg|png|webp)/.test(type)) return fail(502, id ? "Foto tidak bisa diambil dari Google Drive. Pastikan folder finalnya bisa dibuka siapa saja yang punya link." : "Foto tidak bisa diambil dari Showcase.");
    return new Response(r.body, { headers: { "Content-Type": type, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
  } catch { return fail(502, "Foto belum bisa diambil. Coba lagi."); }
}
