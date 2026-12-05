import type { Metadata } from "next";
import { PublicGalleryPage } from "../../gallery-view";
import { descriptionOf, galleryFor, invoiceMeta, viewOf } from "./meta";

// Always look the gallery up fresh: a cached miss (new gallery, or a slow first call) would show the generic preview.
export const dynamic = "force-dynamic";

// The page itself is the same client gallery; this server wrapper only adds the link-preview tags.
export async function generateMetadata({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }): Promise<Metadata> {
  const { slug } = await params, view = viewOf((await searchParams).v);
  const g = await galleryFor(slug);
  if (!g) return { title: "FORIOR — Galeri foto", robots: { index: false } };
  // The invoice in the image URL so previewers that cache by image URL fetch a fresh card per invoice stage.
  // A stage link (?v=draft, sent with photos) previews that stage's photo even while an invoice is open.
  const inv = view ? null : invoiceMeta(g), image = `/gallery/${slug}/og/${view ? `?v=${view}` : inv ? `?i=${encodeURIComponent(inv.key)}` : ""}`;
  const title = inv?.title ?? `${g.title} — FORIOR`, description = inv?.description ?? descriptionOf(g), size = inv ? { width: 1200, height: 630 } : { width: 1200, height: 800 };
  return {
    title, description, robots: { index: false, follow: false },
    openGraph: { type: "website", siteName: "FORIOR", title, description, url: `/gallery/${slug}/${view ? `?v=${view}` : ""}`, images: [{ url: image, ...size, alt: g.title }] },
    twitter: { card: "summary_large_image", title, description, images: [image] }
  };
}

export default function GallerySlugPage() {
  return <PublicGalleryPage />;
}
