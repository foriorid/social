// Feed Creator engine: text on a photo, drawn on a canvas at the photo's own resolution.
// One draw function serves both the preview (small canvas) and the HD export, so what you see is what you save.
// Sizes in a design are "points at 1080 px" on the photo's short side, so text looks the same in portrait and landscape.

export type Align = "left" | "center" | "right";
export type Ratio = "asli" | "4:5" | "1:1" | "3:4" | "9:16";
export type Divider = "leaf" | "line" | "sparkle" | "star" | "none";
export type Field = "headline" | "body" | "tagline" | "handle";
/** Each text element has its own look. */
export type ElStyle = { font: string; size: number; align: Align; color: string; weight: number };

export type FeedDesign = {
  headline: string; body: string; tagline: string; handle: string;
  show: Record<Field, boolean>;
  preset: string;
  el: Record<Field, ElStyle>;
  shadow: number; divider: Divider; taglineSpacing: number;
  /** Text block centre and width, in % of the output. */
  x: number; y: number; width: number;
  ratio: Ratio;
  /** Where the crop sits inside the photo, 0..1 on each axis (only matters when a ratio cuts the photo). */
  cropX: number; cropY: number;
  /** Layout template id ("" = Bebas: free text block, draggable). */
  template: string;
  /** Extra texts some templates use: small label, villa/brand name, big number, slide counter. */
  label: string; villa: string; big: string; slide: string;
};

/** A layout template. Registered by feedtpl.ts (kept apart so this file stays testable without a canvas). */
export type Template = {
  id: string; set: "hosp" | "lux"; name: string;
  /** Extra inputs this template shows in Konten. */
  fields: ("label" | "villa" | "big" | "slide")[];
  /** Defaults applied when the template is picked. */
  label?: string; big?: string;
  els: Record<Field, Partial<ElStyle>>;
  draw(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, w: number, h: number, d: FeedDesign): void;
};
export const TEMPLATES: Template[] = [];

/** Picks a template: its type styles replace the current ones; a label or big number the user typed is kept. */
export function applyTemplate(d: FeedDesign, t: Template | null): FeedDesign {
  if (!t) return { ...d, template: "" };
  const el = { ...d.el };
  for (const f of ["headline", "body", "tagline", "handle"] as const) el[f] = { ...el[f], ...t.els[f] };
  const wasDefault = (v: string, key: "label" | "big") => !v || TEMPLATES.some(x => x[key] === v);
  return { ...d, template: t.id, el, label: wasDefault(d.label, "label") ? t.label ?? "" : d.label, big: wasDefault(d.big, "big") ? t.big ?? "" : d.big };
}

export type Preset = { id: string; name: string; headlineFont: string; bodyFont: string; headlineWeight: number; color: string; shadow: number; divider: Divider; taglineSpacing: number };

// The five looks from FORIOR's own Feed Creator HTML.
export const PRESETS: Preset[] = [
  { id: "signature", name: "Signature", headlineFont: "Cinzel", bodyFont: "Montserrat", headlineWeight: 500, color: "#FFFFFF", shadow: 45, divider: "leaf", taglineSpacing: 0.14 },
  { id: "editorial", name: "Editorial", headlineFont: "Playfair Display", bodyFont: "Plus Jakarta Sans", headlineWeight: 700, color: "#FFFFFF", shadow: 50, divider: "line", taglineSpacing: 0.18 },
  { id: "sanctuary", name: "Sanctuary", headlineFont: "Cormorant Garamond", bodyFont: "Inter", headlineWeight: 600, color: "#FFF8F0", shadow: 40, divider: "sparkle", taglineSpacing: 0.12 },
  { id: "minimal", name: "Minimal", headlineFont: "Montserrat", bodyFont: "Plus Jakarta Sans", headlineWeight: 800, color: "#FFFFFF", shadow: 55, divider: "none", taglineSpacing: 0.22 },
  { id: "italiana", name: "Italiana", headlineFont: "Italiana", bodyFont: "Montserrat", headlineWeight: 400, color: "#FFFFFF", shadow: 40, divider: "star", taglineSpacing: 0.16 }
];

/** Google Fonts on offer, each with the weights it really has (a wrong weight makes Google refuse the request). */
export const FONTS: { name: string; kind: "Serif" | "Sans" | "Script"; spec: string }[] = [
  { name: "Cinzel", kind: "Serif", spec: "wght@400..900" },
  { name: "Playfair Display", kind: "Serif", spec: "ital,wght@0,400..900;1,400..900" },
  { name: "Cormorant Garamond", kind: "Serif", spec: "ital,wght@0,300..700;1,300..700" },
  { name: "Italiana", kind: "Serif", spec: "" },
  { name: "Bodoni Moda", kind: "Serif", spec: "wght@400..900" },
  { name: "DM Serif Display", kind: "Serif", spec: "" },
  { name: "Libre Baskerville", kind: "Serif", spec: "wght@400;700" },
  { name: "Marcellus", kind: "Serif", spec: "" },
  { name: "Prata", kind: "Serif", spec: "" },
  { name: "Lora", kind: "Serif", spec: "wght@400..700" },
  { name: "Montserrat", kind: "Sans", spec: "wght@100..900" },
  { name: "Plus Jakarta Sans", kind: "Sans", spec: "wght@200..800" },
  { name: "Inter", kind: "Sans", spec: "wght@100..900" },
  { name: "Poppins", kind: "Sans", spec: "wght@300;400;500;600;700;800" },
  { name: "Raleway", kind: "Sans", spec: "wght@100..900" },
  { name: "Josefin Sans", kind: "Sans", spec: "wght@100..700" },
  { name: "Jost", kind: "Sans", spec: "wght@100..900" },
  { name: "Lato", kind: "Sans", spec: "wght@300;400;700;900" },
  { name: "Work Sans", kind: "Sans", spec: "wght@100..900" },
  { name: "Great Vibes", kind: "Script", spec: "" },
  { name: "Allura", kind: "Script", spec: "" },
  { name: "Pinyon Script", kind: "Script", spec: "" }
];
export const fontUrl = (f: { name: string; spec: string }) => `https://fonts.googleapis.com/css2?family=${f.name.replace(/ /g, "+")}${f.spec ? `:${f.spec}` : ""}&display=swap`;
const SERIF = new Set(FONTS.filter(f => f.kind !== "Sans").map(f => f.name));
export const cssFont = (name: string) => `"${name}", ${SERIF.has(name) ? "serif" : "sans-serif"}`;

/** Normal weight per element; "Tebal" switches to 700. */
export const BASE_WEIGHT: Record<Field, number> = { headline: 500, body: 300, tagline: 500, handle: 500 };

export function applyPreset(d: FeedDesign, p: Preset): FeedDesign {
  const el = { ...d.el };
  el.headline = { ...el.headline, font: p.headlineFont, weight: p.headlineWeight, color: p.color };
  for (const f of ["body", "tagline", "handle"] as const) el[f] = { ...el[f], font: p.bodyFont, weight: BASE_WEIGHT[f], color: p.color };
  return { ...d, preset: p.id, el, shadow: p.shadow, divider: p.divider, taglineSpacing: p.taglineSpacing };
}

const style = (size: number, align: Align): ElStyle => ({ font: "Montserrat", size, align, color: "#FFFFFF", weight: 400 });
export const DEFAULT_DESIGN: FeedDesign = applyPreset({
  headline: "Raw\nSophistication", body: "Where industrial textures meet ultimate modern comfort.", tagline: "Raw • Bold • Refined", handle: "@forior.id",
  show: { headline: true, body: true, tagline: true, handle: true },
  preset: "", el: { headline: style(64, "center"), body: style(20, "center"), tagline: style(15, "center"), handle: style(17, "left") },
  shadow: 45, divider: "leaf", taglineSpacing: 0.14,
  x: 50, y: 24, width: 70, ratio: "asli", cropX: 0.5, cropY: 0.5,
  template: "", label: "", villa: "", big: "", slide: ""
}, PRESETS[0]);

/** A saved draft (possibly from an older version) made whole again. */
export function normalizeDesign(raw: unknown): FeedDesign {
  if (!raw || typeof raw !== "object") return DEFAULT_DESIGN;
  const r = raw as Partial<FeedDesign> & Record<string, unknown>;
  const el = { ...DEFAULT_DESIGN.el };
  for (const f of ["headline", "body", "tagline", "handle"] as const) el[f] = { ...el[f], ...(r.el && typeof r.el === "object" ? r.el[f] : {}) };
  const d: FeedDesign = { ...DEFAULT_DESIGN, ...r, show: { ...DEFAULT_DESIGN.show, ...(r.show ?? {}) }, el } as FeedDesign;
  for (const k of ["headline", "body", "tagline", "handle", "template", "label", "villa", "big", "slide"] as const) if (typeof d[k] !== "string") d[k] = DEFAULT_DESIGN[k];
  return d;
}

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

/** Moves the text block to a grid cell and aligns headline, description and tagline to that column. */
export function placeAt(d: FeedDesign, col: 0 | 1 | 2, row: 0 | 1 | 2): FeedDesign {
  const p = positionPreset(col, row, d.width), el = { ...d.el };
  for (const f of ["headline", "body", "tagline"] as const) el[f] = { ...el[f], align: p.align };
  return { ...d, x: p.x, y: p.y, el };
}

/** Snaps the block centre to the middle of the photo when it is close, like design apps do. */
export const snap = (v: number, to = 50, within = 1.5) => (Math.abs(v - to) < within ? to : v);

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
  if (d.template) { const t = TEMPLATES.find(x => x.id === d.template); if (t) { t.draw(ctx, canvas, w, h, d); return; } }
  const k = Math.min(w, h) / 1080, maxW = (d.width / 100) * w, cx = (d.x / 100) * w;
  ctx.shadowColor = `rgba(0,0,0,${d.shadow / 100})`; ctx.shadowBlur = 14 * k; ctx.shadowOffsetY = 3 * k;
  const ls = (px: number) => { if ("letterSpacing" in ctx) (ctx as Ctx & { letterSpacing: string }).letterSpacing = `${px}px`; };
  // Anchor x for an alignment inside the block.
  const ax = (a: Align) => (a === "left" ? cx - maxW / 2 : a === "right" ? cx + maxW / 2 : cx);
  const font = (s: ElStyle) => `${s.weight} ${s.size * k}px ${cssFont(s.font)}`;
  const use = (s: ElStyle) => { ctx.font = font(s); ctx.fillStyle = s.color; ctx.strokeStyle = s.color; ctx.textAlign = s.align; ctx.textBaseline = "alphabetic"; };
  const H = d.el.headline, B = d.el.body, T = d.el.tagline, hs = H.size * k, bs = B.size * k, ts = T.size * k;

  ctx.font = font(H); ls(0);
  const hLines = d.show.headline && d.headline.trim() ? wrap(s => ctx.measureText(s).width, d.headline, maxW) : [];
  ctx.font = font(B);
  const bLines = d.show.body && d.body.trim() ? wrap(s => ctx.measureText(s).width, d.body, maxW) : [];
  const tagline = d.show.tagline ? d.tagline.trim().toUpperCase() : "";
  const hasDiv = hLines.length > 0 && d.divider !== "none";
  const gapAfterHead = hLines.length ? (hasDiv ? 34 * k : 14 * k) : 0;
  const total = hLines.length * hs * 1.15 + gapAfterHead + bLines.length * bs * 1.4 + (tagline ? ts * 1.2 + 12 * k : 0);
  let y = (d.y / 100) * h - total / 2;

  use(H);
  for (const line of hLines) { y += hs * 1.15; ctx.fillText(line, ax(H.align), y - hs * 0.2); }
  if (hasDiv) {
    const my = y + 15 * k, span = 70 * k, gap = 16 * k, a = ax(H.align);
    ctx.save(); ctx.globalAlpha = 0.85; ctx.lineWidth = 1.2 * k; ctx.shadowBlur = 6 * k;
    const c = H.align === "left" ? a + span : H.align === "right" ? a - span : a;
    ctx.beginPath(); ctx.moveTo(c - span, my); ctx.lineTo(c - gap, my); ctx.moveTo(c + gap, my); ctx.lineTo(c + span, my); ctx.stroke();
    ctx.font = `${16 * k}px serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(SYMBOL[d.divider], c, my);
    ctx.restore();
  }
  y += gapAfterHead;
  use(B);
  for (const line of bLines) { y += bs * 1.4; ctx.fillText(line, ax(B.align), y - bs * 0.3); }
  if (tagline) { y += 12 * k + ts * 1.2; use(T); ls(d.taglineSpacing * ts); ctx.fillText(tagline, ax(T.align), y - ts * 0.2); ls(0); }

  const Hd = d.el.handle;
  if (d.show.handle && d.handle.trim()) {
    use(Hd); ctx.textBaseline = "middle";
    ctx.fillText(d.handle.trim(), Hd.align === "left" ? 0.06 * w : Hd.align === "right" ? 0.94 * w : w / 2, h - 0.05 * Math.min(w, h));
  }
}
