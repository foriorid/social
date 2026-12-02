// Feed Creator engine: text on a photo, drawn on a canvas at the photo's own resolution.
// One draw function serves both the preview (small canvas) and the HD export, so what you see is what you save.
// Sizes in a design are "points at 1080 px" on the photo's short side, so text looks the same in portrait and landscape.

export type Align = "left" | "center" | "right";
export type Ratio = "asli" | "4:5" | "1:1" | "3:4" | "9:16";
export type Divider = "leaf" | "line" | "sparkle" | "star" | "none";
export type Field = "headline" | "body" | "tagline" | "handle";

export type FeedDesign = {
  headline: string; body: string; tagline: string; handle: string;
  show: Record<Field, boolean>;
  preset: string;
  headlineFont: string; bodyFont: string; headlineWeight: number;
  color: string; shadow: number; divider: Divider; taglineSpacing: number;
  align: Align;
  size: Record<Field, number>;
  /** Text block centre and width, in % of the output. */
  x: number; y: number; width: number;
  handleAlign: Align;
  ratio: Ratio;
  /** Where the crop sits inside the photo, 0..1 on each axis (only matters when a ratio cuts the photo). */
  cropX: number; cropY: number;
};

export type Preset = { id: string; name: string; headlineFont: string; bodyFont: string; headlineWeight: number; color: string; shadow: number; divider: Divider; taglineSpacing: number };

// The five looks from FORIOR's own Feed Creator HTML.
export const PRESETS: Preset[] = [
  { id: "signature", name: "Signature", headlineFont: "Cinzel", bodyFont: "Montserrat", headlineWeight: 500, color: "#FFFFFF", shadow: 45, divider: "leaf", taglineSpacing: 0.14 },
  { id: "editorial", name: "Editorial", headlineFont: "Playfair Display", bodyFont: "Plus Jakarta Sans", headlineWeight: 700, color: "#FFFFFF", shadow: 50, divider: "line", taglineSpacing: 0.18 },
  { id: "sanctuary", name: "Sanctuary", headlineFont: "Cormorant Garamond", bodyFont: "Inter", headlineWeight: 600, color: "#FFF8F0", shadow: 40, divider: "sparkle", taglineSpacing: 0.12 },
  { id: "minimal", name: "Minimal", headlineFont: "Montserrat", bodyFont: "Plus Jakarta Sans", headlineWeight: 800, color: "#FFFFFF", shadow: 55, divider: "none", taglineSpacing: 0.22 },
  { id: "italiana", name: "Italiana", headlineFont: "Italiana", bodyFont: "Montserrat", headlineWeight: 400, color: "#FFFFFF", shadow: 40, divider: "star", taglineSpacing: 0.16 }
];
export const HEADLINE_FONTS = ["Cinzel", "Playfair Display", "Cormorant Garamond", "Italiana", "Montserrat"];
export const BODY_FONTS = ["Montserrat", "Plus Jakarta Sans", "Inter"];
/** Google Fonts stylesheet for every font above (loaded once by the page; canvas waits for it before drawing). */
export const FONTS_URL = "https://fonts.googleapis.com/css2?family=Cinzel:wght@400;500;600;700&family=Cormorant+Garamond:wght@400;500;600;700&family=Inter:wght@300;400;500;600&family=Italiana&family=Montserrat:wght@300;400;500;600;700;800&family=Playfair+Display:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@300;400;500;600&display=swap";

export function applyPreset(d: FeedDesign, p: Preset): FeedDesign {
  return { ...d, preset: p.id, headlineFont: p.headlineFont, bodyFont: p.bodyFont, headlineWeight: p.headlineWeight, color: p.color, shadow: p.shadow, divider: p.divider, taglineSpacing: p.taglineSpacing };
}

export const DEFAULT_DESIGN: FeedDesign = applyPreset({
  headline: "Raw\nSophistication", body: "Where industrial textures meet ultimate modern comfort.", tagline: "Raw • Bold • Refined", handle: "@forior.id",
  show: { headline: true, body: true, tagline: true, handle: true },
  preset: "", headlineFont: "", bodyFont: "", headlineWeight: 500, color: "#FFFFFF", shadow: 45, divider: "leaf", taglineSpacing: 0.14,
  align: "center", size: { headline: 64, body: 20, tagline: 15, handle: 17 },
  x: 50, y: 24, width: 70, handleAlign: "left", ratio: "asli", cropX: 0.5, cropY: 0.5
}, PRESETS[0]);

const RATIO: Record<Exclude<Ratio, "asli">, number> = { "4:5": 4 / 5, "1:1": 1, "3:4": 3 / 4, "9:16": 9 / 16 };

/** The largest part of the photo with the chosen ratio, in the photo's own pixels. Never enlarges. */
export function cropRect(w: number, h: number, ratio: Ratio, cx = 0.5, cy = 0.5) {
  if (ratio === "asli") return { sx: 0, sy: 0, sw: w, sh: h };
  const r = RATIO[ratio];
  const sw = Math.min(w, Math.round(h * r)), sh = Math.min(h, Math.round(w / r));
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return { sx: Math.round((w - sw) * clamp(cx)), sy: Math.round((h - sh) * clamp(cy)), sw, sh };
}

/** iOS Safari refuses canvases over ~16.7 MP; desktop browsers allow far more. */
export function maxCanvasArea(ua = typeof navigator === "undefined" ? "" : navigator.userAgent, touch = typeof navigator !== "undefined" && navigator.maxTouchPoints > 1) {
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && touch) ? 16_777_216 : 120_000_000;
}

/** Output size: the crop at full resolution, scaled down only if the browser cannot hold it. */
export function outputSize(sw: number, sh: number, maxArea = maxCanvasArea()) {
  const k = Math.min(1, Math.sqrt(maxArea / (sw * sh)));
  return { w: Math.floor(sw * k), h: Math.floor(sh * k), reduced: k < 1 };
}

/** The 3×3 position grid: block centre and the text alignment that suits that column. */
export function positionPreset(col: 0 | 1 | 2, row: 0 | 1 | 2, width: number) {
  const half = Math.min(width, 90) / 2;
  return { x: [half + 6, 50, 100 - half - 6][col], y: [22, 50, 76][row], align: (["left", "center", "right"] as Align[])[col] };
}

const SYMBOL: Record<Divider, string> = { leaf: "❦", line: "•", sparkle: "✦", star: "★", none: "" };

type Ctx = CanvasRenderingContext2D;

/** Splits text into lines that fit `max` px, keeping the writer's own line breaks. */
export function wrap(measure: (s: string) => number, text: string, max: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let cur = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const test = cur ? `${cur} ${word}` : word;
      if (cur && measure(test) > max) { out.push(cur); cur = word; } else cur = test;
    }
    out.push(cur);
  }
  while (out.length && !out[out.length - 1]) out.pop();
  return out;
}

/** Draws photo + text on `canvas`, sized `w`×`h` (the crop scaled to that size). */
export function drawFeed(canvas: HTMLCanvasElement, img: CanvasImageSource, imgW: number, imgH: number, d: FeedDesign, w: number, h: number) {
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d") as Ctx;
  const { sx, sy, sw, sh } = cropRect(imgW, imgH, d.ratio, d.cropX, d.cropY);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  const k = Math.min(w, h) / 1080, maxW = (d.width / 100) * w, cx = (d.x / 100) * w;
  ctx.fillStyle = d.color; ctx.strokeStyle = d.color;
  ctx.shadowColor = `rgba(0,0,0,${d.shadow / 100})`; ctx.shadowBlur = 14 * k; ctx.shadowOffsetY = 3 * k;
  const ls = (px: number) => { if ("letterSpacing" in ctx) (ctx as Ctx & { letterSpacing: string }).letterSpacing = `${px}px`; };
  // Anchor x for the alignment inside the block.
  const ax = d.align === "left" ? cx - maxW / 2 : d.align === "right" ? cx + maxW / 2 : cx;
  ctx.textAlign = d.align; ctx.textBaseline = "alphabetic";

  const hs = d.size.headline * k, bs = d.size.body * k, ts = d.size.tagline * k;
  const hFont = `${d.headlineWeight} ${hs}px "${d.headlineFont}", serif`, bFont = `300 ${bs}px "${d.bodyFont}", sans-serif`, tFont = `500 ${ts}px "${d.bodyFont}", sans-serif`;
  ctx.font = hFont; ls(0);
  const hLines = d.show.headline && d.headline.trim() ? wrap(s => ctx.measureText(s).width, d.headline, maxW) : [];
  ctx.font = bFont;
  const bLines = d.show.body && d.body.trim() ? wrap(s => ctx.measureText(s).width, d.body, maxW) : [];
  const tagline = d.show.tagline ? d.tagline.trim().toUpperCase() : "";
  const hasDiv = hLines.length > 0 && d.divider !== "none";
  const gapAfterHead = hLines.length ? (hasDiv ? 34 * k : 14 * k) : 0;
  const total = hLines.length * hs * 1.15 + gapAfterHead + bLines.length * bs * 1.4 + (tagline ? ts * 1.2 + 12 * k : 0);
  let y = (d.y / 100) * h - total / 2;

  ctx.font = hFont;
  for (const line of hLines) { y += hs * 1.15; ctx.fillText(line, ax, y - hs * 0.2); }
  if (hasDiv) {
    const my = y + 15 * k, span = 70 * k, gap = 16 * k;
    ctx.save(); ctx.globalAlpha = 0.85; ctx.lineWidth = 1.2 * k; ctx.shadowBlur = 6 * k;
    const c = d.align === "left" ? ax + span : d.align === "right" ? ax - span : ax;
    ctx.beginPath(); ctx.moveTo(c - span, my); ctx.lineTo(c - gap, my); ctx.moveTo(c + gap, my); ctx.lineTo(c + span, my); ctx.stroke();
    ctx.font = `${16 * k}px serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(SYMBOL[d.divider], c, my);
    ctx.restore();
  }
  y += gapAfterHead;
  ctx.font = bFont;
  for (const line of bLines) { y += bs * 1.4; ctx.fillText(line, ax, y - bs * 0.3); }
  if (tagline) { y += 12 * k + ts * 1.2; ctx.font = tFont; ls(d.taglineSpacing * ts); ctx.fillText(tagline, ax, y - ts * 0.2); ls(0); }

  if (d.show.handle && d.handle.trim()) {
    ctx.font = `500 ${d.size.handle * k}px "${d.bodyFont}", sans-serif`; ctx.textBaseline = "middle"; ctx.textAlign = d.handleAlign;
    ctx.fillText(d.handle.trim(), d.handleAlign === "left" ? 0.06 * w : d.handleAlign === "right" ? 0.94 * w : w / 2, h - 0.05 * Math.min(w, h));
  }
}
