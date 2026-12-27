// Carousel rules for Feed Creator, and the hand-off of a planned post from Content Plan. Pure, so it is unit-tested.
import type { Scene } from "../plan-data";
import type { FeedDesign } from "./feedtext";

/** Instagram takes at most 10 slides. */
export const MAX_SLIDES = 10;

/** Ready-made carousel structures (label, title, subtitle); text is a starting point to edit. */
export const SLIDE_PRESETS: { name: string; hint: string; slides: [string, string, string][] }[] = [
  { name: "Facilities Highlight", hint: "fitur unggulan berurutan", slides: [["Cover", "5 Fasilitas Favorit", "Yang bikin tamu betah"], ["Fasilitas 1", "Private Pool", "Kolam renang pribadi"], ["Fasilitas 2", "Ruang Keluarga", "Luas untuk kumpul"], ["Fasilitas 3", "Dapur Lengkap", "Siap masak bersama"], ["Fasilitas 4", "Playroom", "Anak-anak senang"], ["Penutup", "Cek tanggal tersedia", "DM atau klik link di bio"]] },
  { name: "Room Tour", hint: "tur ruang demi ruang", slides: [["Cover", "Room Tour", "Lihat setiap sudutnya"], ["Living", "Living Room", ""], ["Dining", "Dining Area", ""], ["Kamar", "Master Bedroom", ""], ["Kamar mandi", "Bathroom", ""], ["Outdoor", "Outdoor & View", ""], ["Penutup", "Siap menginap?", "Booking sekarang"]] },
  { name: "Tips & Insight", hint: "edukasi bernomor", slides: [["Cover", "4 Tips Staycation Hemat", "Simpan untuk liburan berikutnya"], ["Tip 1", "Pilih hari kerja", ""], ["Tip 2", "Ajak rombongan", ""], ["Tip 3", "Masak sendiri", ""], ["Tip 4", "Booking jauh hari", ""], ["Penutup", "Mau coba?", "Tanya tanggal kosong"]] },
  { name: "Promo & Offer", hint: "penawaran + CTA", slides: [["Cover", "Promo Akhir Tahun", "Terbatas"], ["Penawaran", "Diskon menginap", "Syarat berlaku"], ["Benefit", "Gratis sarapan", ""], ["Penutup", "Klaim sekarang", "DM kami"]] },
  { name: "Lifestyle & Experience", hint: "suasana & momen", slides: [["Cover", "Slow Morning", "Satu hari di villa"], ["Pagi", "Kopi dengan view", ""], ["Siang", "Berenang santai", ""], ["Malam", "BBQ bersama", ""], ["Penutup", "Rencanakan momenmu", ""]] }
];

/** Title and subtitle for each of `n` photos: the first stays the cover, the last the closing; photos beyond the structure stay empty. */
export function structureTexts(preset: (typeof SLIDE_PRESETS)[number], n: number): { headline: string; body: string }[] {
  const s = preset.slides, at = (i: number) => (n > 1 && i === n - 1 ? s[s.length - 1] : i < s.length - 1 ? s[i] : null);
  return Array.from({ length: n }, (_, i) => { const x = at(i); return { headline: x?.[1] ?? "", body: x?.[2] ?? "" }; });
}

/** Look and layout of `from`, words and crop of `to`. */
export const sameLook = (from: FeedDesign, to: FeedDesign): FeedDesign => ({
  ...from, headline: to.headline, body: to.body, tagline: to.tagline, label: to.label, big: to.big, slide: to.slide, cropX: to.cropX, cropY: to.cropY
});
const COUNT = /^\d{1,2} \/ \d{1,2}$/;
/**
 * What every slide of one post shares: the ratio (Instagram crops all slides to the first one's shape, so a carousel
 * cannot stay "Asli") and the "02 / 05" counter, unless someone typed their own.
 */
export function alignSlides<T extends { d: FeedDesign }>(slides: T[], ratio = slides[0]?.d.ratio): T[] {
  const many = slides.length > 1, r = many && ratio === "asli" ? "4:5" : ratio, pad = (n: number) => String(n).padStart(2, "0");
  return slides.map((s, i) => {
    const slide = s.d.slide && !COUNT.test(s.d.slide) ? s.d.slide : many ? `${pad(i + 1)} / ${pad(slides.length)}` : "";
    return s.d.ratio === r && s.d.slide === slide ? s : { ...s, d: { ...s.d, ratio: r, slide } };
  });
}

/* ---------- From Content Plan ---------- */
export type PlanRef = { campaignId: string; day: number };
export type Handoff = { ref: PlanRef; title: string; caption: string; handle?: string; brand?: string; board: Scene[] };
let waiting: Handoff | null = null;
/** Content Plan puts a post here and opens Feed Creator, which takes it once. */
export const handOff = (h: Handoff) => { waiting = h; };
export const takeHandoff = () => { const h = waiting; waiting = null; return h; };

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
export const sceneText = (s: Scene, max: { headline: number; body: number }) => ({ headline: clean(clean(s.text || s.label).slice(0, max.headline)), body: clean(clean(s.sub ?? "").slice(0, max.body)) });
/** The designed slides as the plan's slide list. Words nobody changed keep the plan's own (possibly longer) version. */
export const toScenes = (slides: { d: FeedDesign; scene?: Scene }[], max: { headline: number; body: number }): Scene[] => slides.map(({ d, scene }, i) => {
  const was = scene && sceneText(scene, max), text = clean(d.headline), sub = clean(d.body);
  return { ...(scene ?? { label: `Slide ${i + 1}`, visual: "", audio: "" }), text: was?.headline === text ? scene!.text : text, sub: was?.body === sub ? scene!.sub : sub };
});
