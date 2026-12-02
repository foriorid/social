// Feed Creator layout templates: 10 "Hospitality" + 15 "Luxury" (villa launch series), drawn on top of the photo.
// Original designs inspired by SmartListing's full-photo posters. Each text role (headline, body, tagline, handle)
// reads its font, size, weight and colour from the design, so the Desain tab still works; layout is the template's.
// Sizes are points at 1080 px on the photo's short side (k), like the rest of the engine.
import { TEMPLATES, type ElStyle, type FeedDesign, type Field, type Template } from "./feedtext";

type Txt = { f?: string; size?: number; w?: number; i?: boolean; color?: string; align?: CanvasTextAlign; base?: CanvasTextBaseline; ls?: number; shadow?: number; h?: number; pad?: number; glass?: string; bg?: string };

function wrapLines(c: CanvasRenderingContext2D, text: string, max: number): string[] {
  const out: string[] = [];
  for (const p of String(text).split("\n")) {
    let cur = "";
    for (const w of p.split(/\s+/).filter(Boolean)) { const t = cur ? `${cur} ${w}` : w; if (cur && c.measureText(t).width > max) { out.push(cur); cur = w; } else cur = t; }
    if (cur) out.push(cur);
  }
  return out;
}
const setLs = (c: CanvasRenderingContext2D, px: number) => { if ("letterSpacing" in c) (c as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${px}px`; };

/** Drawing helpers shared by the templates. The photo is already on the canvas. */
export function kit(c: CanvasRenderingContext2D, cv: HTMLCanvasElement, W: number, H: number) {
  const k = Math.min(W, H) / 1080, M = 64 * k;
  const round = (x: number, y: number, w: number, h: number, r: number) => { c.beginPath(); c.roundRect(x, y, w, h, r); };
  const K = {
    c, W, H, k, M,
    vgrad(y0: number, y1: number, stops: [number, string][]) { const g = c.createLinearGradient(0, y0, 0, y1); stops.forEach(([o, col]) => g.addColorStop(o, col)); c.fillStyle = g; c.fillRect(0, y0, W, y1 - y0); },
    shade(a: number) { c.fillStyle = `rgba(0,0,0,${a})`; c.fillRect(0, 0, W, H); },
    font(f: string, size: number, weight = 400, italic = false) { c.font = `${italic ? "italic " : ""}${weight} ${size * k}px "${f}"`; },
    text(str: string, x: number, y: number, o: Txt = {}) {
      if (!str) return 0;
      K.font(o.f ?? "Plus Jakarta Sans", o.size ?? 30, o.w ?? 400, o.i); c.fillStyle = o.color ?? "#fff"; c.textAlign = o.align ?? "left"; c.textBaseline = o.base ?? "alphabetic";
      setLs(c, (o.ls ?? 0) * k); if (o.shadow) { c.shadowColor = `rgba(0,0,0,${o.shadow})`; c.shadowBlur = 16 * k; c.shadowOffsetY = 2 * k; }
      c.fillText(str, x, y); const w = c.measureText(str).width; c.shadowColor = "transparent"; c.shadowBlur = 0; c.shadowOffsetY = 0; setLs(c, 0); return w;
    },
    lines(str: string, max: number, o: Txt) { if (!str.trim()) return []; K.font(o.f ?? "Plus Jakarta Sans", o.size ?? 30, o.w ?? 400, o.i); setLs(c, (o.ls ?? 0) * k); const l = wrapLines(c, str, max); setLs(c, 0); return l; },
    /** Draws lines from baseline y; returns the last baseline. */
    block(lines: string[], x: number, y: number, lh: number, o: Txt) { lines.forEach((l, i) => K.text(l, x, y + i * lh * k, o)); return y + Math.max(0, lines.length - 1) * lh * k; },
    measure(str: string, o: Txt) { K.font(o.f ?? "Plus Jakarta Sans", o.size ?? 30, o.w ?? 400, o.i); setLs(c, (o.ls ?? 0) * k); const w = c.measureText(str).width; setLs(c, 0); return w; },
    /** Frosted glass: the photo under the card, blurred by down- and up-scaling (works in every browser, Safari included). */
    frost(x: number, y: number, w: number, h: number, r: number, tint: string, line = "rgba(255,255,255,.28)") {
      if (w <= 0 || h <= 0) return;
      const t = document.createElement("canvas"), q = 1 / 22; t.width = Math.max(1, Math.round(w * q)); t.height = Math.max(1, Math.round(h * q));
      t.getContext("2d")!.drawImage(cv, x, y, w, h, 0, 0, t.width, t.height);
      c.save(); round(x, y, w, h, r); c.clip(); c.imageSmoothingQuality = "high"; c.drawImage(t, x, y, w, h); c.fillStyle = tint; c.fillRect(x, y, w, h); c.restore();
      round(x, y, w, h, r); c.lineWidth = 1.5 * k; c.strokeStyle = line; c.stroke();
    },
    card(x: number, y: number, w: number, h: number, r: number, fill: string, shadow = .25) { c.save(); c.shadowColor = `rgba(0,0,0,${shadow})`; c.shadowBlur = 40 * k; c.shadowOffsetY = 12 * k; round(x, y, w, h, r); c.fillStyle = fill; c.fill(); c.restore(); },
    pill(str: string, x: number, y: number, o: Txt = {}) {
      const size = o.size ?? 22, tw = K.measure(str, { ...o, size }), ph = (o.h ?? 50) * k, pw = tw + (o.pad ?? 22) * 2 * k;
      const px = o.align === "center" ? x - pw / 2 : o.align === "right" ? x - pw : x;
      if (o.glass) K.frost(px, y, pw, ph, ph / 2, o.glass); else { round(px, y, pw, ph, ph / 2); c.fillStyle = o.bg ?? "#fff"; c.fill(); }
      K.text(str, px + pw / 2, y + ph / 2 + k, { ...o, size, align: "center", base: "middle", color: o.color ?? "#111", shadow: 0 }); return pw;
    },
    rule(x: number, y: number, w: number, col: string, t = 1.5) { c.fillStyle = col; c.fillRect(x, y, w, t * k); },
    pin(cx: number, cy: number, r: number, col: string) { c.save(); c.translate(cx, cy); c.strokeStyle = col; c.lineWidth = 2.4 * k; c.beginPath(); c.arc(0, -r * .2, r * .42, 0, Math.PI * 2); c.stroke();
      c.beginPath(); c.moveTo(-r * .6, -r * .05); c.quadraticCurveTo(-r * .62, -r * .95, 0, -r); c.quadraticCurveTo(r * .62, -r * .95, r * .6, -r * .05); c.lineTo(0, r * .8); c.closePath(); c.stroke(); c.restore(); },
    arrow(cx: number, cy: number, r: number, col: string) { c.strokeStyle = col; c.lineWidth = 2.2 * k; c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.stroke(); c.beginPath(); c.moveTo(cx - r * .38, cy); c.lineTo(cx + r * .38, cy); c.moveTo(cx + r * .08, cy - r * .3); c.lineTo(cx + r * .38, cy); c.lineTo(cx + r * .08, cy + r * .3); c.stroke(); },
    star(cx: number, cy: number, r: number, col: string) { c.fillStyle = col; c.beginPath(); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, rr = i % 2 ? r * .32 : r; c.lineTo(cx + Math.sin(a) * rr, cy - Math.cos(a) * rr); } c.closePath(); c.fill(); },
    diamond(cx: number, cy: number, s: number, col: string, fill = true) { c.save(); c.translate(cx, cy); c.rotate(Math.PI / 4); if (fill) { c.fillStyle = col; c.fillRect(-s / 2, -s / 2, s, s); } else { c.strokeStyle = col; c.lineWidth = 1.4 * k; c.strokeRect(-s / 2, -s / 2, s, s); } c.restore(); },
    play(cx: number, cy: number, r: number, col: string) { c.fillStyle = "rgba(10,8,6,.35)"; c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill(); c.strokeStyle = col; c.lineWidth = 1.6 * k; c.stroke(); c.fillStyle = col; c.beginPath(); c.moveTo(cx - r * .22, cy - r * .32); c.lineTo(cx + r * .36, cy); c.lineTo(cx - r * .22, cy + r * .32); c.closePath(); c.fill(); },
    round
  };
  return K;
}
type Kit = ReturnType<typeof kit>;
/** Texts after the "show" toggles, plus the template extras. */
type V = { headline: string; body: string; tagline: string; handle: string; label: string; villa: string; big: string; slide: string; items: string[] };

const S = (s: ElStyle, extra: Txt = {}): Txt => ({ f: s.font, size: s.size, w: s.weight, color: s.color, ...extra });
const e = (font: string, size: number, weight: number, color = "#FFFFFF"): Partial<ElStyle> => ({ font, size, weight, color });
const GOLD = "#CDB07A", LGOLD = "#C9A96E", IVORY = "#F6F1E8", INK = "#1A1612";
const toV = (d: FeedDesign): V => {
  const t = d.show.tagline ? d.tagline : "";
  return { headline: d.show.headline ? d.headline : "", body: d.show.body ? d.body : "", tagline: t, handle: d.show.handle ? d.handle : "", label: d.label, villa: d.villa, big: d.big, slide: d.slide, items: t.split(/\s*[•·|]\s*/).filter(Boolean).slice(0, 3) };
};
const reg = (t: Omit<Template, "draw"> & { paint(K: Kit, v: V, el: FeedDesign["el"]): void }) => {
  const { paint, ...meta } = t;
  TEMPLATES.push({ ...meta, draw: (ctx, cv, w, h, d) => paint(kit(ctx, cv, w, h), toV(d), d.el) });
};

/* ================= HOSPITALITY (10) ================= */
const PJS = "Plus Jakarta Sans";
reg({ id: "h-cover", set: "hosp", name: "Cover", fields: ["label"], label: "Featured Stay",
  els: { headline: e(PJS, 74, 800), body: e(PJS, 30, 400, "#EDEAE4"), tagline: e(PJS, 25, 600), handle: e(PJS, 22, 600, "#E6E3EE") },
  paint(K, v, el) { const { W, H, M, k } = K, h = el.headline, b = el.body;
    K.vgrad(0, H * .3, [[0, "rgba(0,0,0,.42)"], [1, "rgba(0,0,0,0)"]]); K.vgrad(H * .4, H, [[0, "rgba(0,0,0,0)"], [.5, "rgba(0,0,0,.5)"], [1, "rgba(0,0,0,.88)"]]);
    const bot = H - M, barH = v.items.length ? 92 * k : 0, barY = bot - 56 * k - barH;
    const body = K.lines(v.body, W - 2 * M, S(b)), bodyY = barY - 40 * k - Math.max(0, body.length - 1) * b.size * 1.4 * k;
    const head = K.lines(v.headline.toUpperCase(), W - 2 * M, S(h)), headY = bodyY - (body.length ? b.size * 2 : 0) * k - Math.max(0, head.length - 1) * h.size * 1.08 * k;
    K.text(v.label.toUpperCase(), M, headY - h.size * 1.25 * k, { f: el.tagline.font, size: 20, w: 700, ls: 4, color: GOLD });
    K.block(head, M, headY, h.size * 1.08, S(h)); K.block(body, M, bodyY, b.size * 1.4, S(b));
    if (barH) { K.frost(M, barY, W - 2 * M, barH, barH / 2, "rgba(20,20,24,.35)"); const cw = (W - 2 * M) / v.items.length;
      v.items.forEach((s, i) => { K.text(s, M + cw * i + cw / 2, barY + barH / 2, S(el.tagline, { align: "center", base: "middle" })); if (i) K.rule(M + cw * i, barY + barH * .3, 1.5 * k, "rgba(255,255,255,.35)", barH * .4 / k); }); }
    K.text(v.handle, M, bot, S(el.handle)); } });

reg({ id: "h-serene", set: "hosp", name: "Serene", fields: [],
  els: { headline: e("Cormorant Garamond", 96, 500), body: e("Cormorant Garamond", 36, 500, "#F1EEE8"), tagline: e("Montserrat", 19, 600, GOLD), handle: e("Montserrat", 17, 600, "#E2DED6") },
  paint(K, v, el) { const { W, H, M, k, c } = K, h = el.headline, b = el.body, cx = W / 2;
    K.vgrad(0, H, [[0, "rgba(0,0,0,.18)"], [.45, "rgba(0,0,0,.1)"], [1, "rgba(0,0,0,.78)"]]);
    c.strokeStyle = "rgba(205,176,122,.8)"; c.lineWidth = 1.5 * k; c.strokeRect(M * .55, M * .55, W - M * 1.1, H - M * 1.1);
    const head = K.lines(v.headline, W * .78, S(h)), bot = H - M * 1.6, body = K.lines(v.body, W * .7, S(b, { i: true }));
    const bodyY = bot - 70 * k - Math.max(0, body.length - 1) * b.size * 1.22 * k, ornY = bodyY - b.size * 1.7 * k, headY = ornY - 46 * k - Math.max(0, head.length - 1) * h.size * 1.02 * k;
    K.text(v.tagline.toUpperCase(), cx, headY - h.size * 1.08 * k, S(el.tagline, { ls: 6, align: "center" }));
    K.block(head, cx, headY, h.size * 1.02, S(h, { align: "center", shadow: .3 }));
    if (head.length) { K.rule(cx - 90 * k, ornY, 66 * k, GOLD); K.rule(cx + 24 * k, ornY, 66 * k, GOLD); K.star(cx, ornY + k, 9 * k, GOLD); }
    K.block(body, cx, bodyY, b.size * 1.22, S(b, { i: true, align: "center" }));
    K.text(v.handle.toUpperCase(), cx, bot + 4 * k, S(el.handle, { ls: 5, align: "center" })); } });

reg({ id: "h-majalah", set: "hosp", name: "Majalah", fields: ["label"], label: "Vol. 01",
  els: { headline: e("Playfair Display", 150, 700), body: e("Playfair Display", 44, 400), tagline: e(PJS, 17, 700), handle: e(PJS, 20, 600) },
  paint(K, v, el) { const { W, H, M, k } = K, h = el.headline, b = el.body;
    K.vgrad(0, H * .42, [[0, "rgba(0,0,0,.5)"], [1, "rgba(0,0,0,0)"]]); K.vgrad(H * .62, H, [[0, "rgba(0,0,0,0)"], [1, "rgba(0,0,0,.72)"]]);
    const first = v.headline.split("\n")[0] || " ", mw = K.measure(first, S(h)), size = Math.min(h.size, h.size * (W - 2 * M) / Math.max(1, mw));
    const head = K.lines(v.headline, W - 2 * M, S(h, { size })), y0 = M + size * .82 * k;
    const yEnd = head.length ? K.block(head, W / 2, y0, size * 1.02, S(h, { size, align: "center", shadow: .25 })) : M;
    const ry = yEnd + 30 * k; K.rule(M, ry, W - 2 * M, "rgba(255,255,255,.85)", 2); K.rule(M, ry + 7 * k, W - 2 * M, "rgba(255,255,255,.5)", 1);
    K.text(v.tagline.toUpperCase(), M, ry + 42 * k, S(el.tagline, { ls: 3 })); K.text(v.label.toUpperCase(), W - M, ry + 42 * k, S(el.tagline, { ls: 3, align: "right" }));
    const body = K.lines(v.body, W * .62, S(b, { i: true })), bot = H - M;
    K.block(body, M, bot - 64 * k - Math.max(0, body.length - 1) * b.size * 1.18 * k, b.size * 1.18, S(b, { i: true, shadow: .3 }));
    if (v.handle) { K.rule(M, bot - 32 * k, 60 * k, el.handle.color, 2); K.text(v.handle, M + 76 * k, bot - 24 * k, S(el.handle)); } } });

reg({ id: "h-kaca", set: "hosp", name: "Kaca", fields: [],
  els: { headline: e("Inter", 56, 700), body: e("Inter", 26, 400, "#E8E8EC"), tagline: e("Inter", 20, 600), handle: e("Inter", 20, 600) },
  paint(K, v, el) { const { W, H, M, k } = K, h = el.headline, b = el.body, pad = 40 * k;
    if (v.handle) K.pill(v.handle, M, M, S(el.handle, { glass: "rgba(20,20,24,.3)", h: 48 }));
    const head = K.lines(v.headline, W - 2 * M - 2 * pad, S(h)), body = K.lines(v.body, W - 2 * M - 2 * pad, S(b)), chips = v.items.length ? 54 * k + 34 * k : 0;
    const ch = pad + head.length * h.size * 1.1 * k + (body.length ? 10 * k + body.length * b.size * 1.38 * k : 0) + chips + pad, cy = H - M - ch;
    K.frost(M, cy, W - 2 * M, ch, 44 * k, "rgba(18,18,22,.38)");
    let y = cy + pad + h.size * .9 * k; y = K.block(head, M + pad, y, h.size * 1.1, S(h)) + (body.length ? b.size * 1.75 * k : 0);
    if (body.length) y = K.block(body, M + pad, y, b.size * 1.38, S(b)) + 34 * k; else y += 10 * k;
    let x = M + pad; v.items.forEach(s => { x += K.pill(s, x, y - 18 * k, S(el.tagline, { glass: "rgba(255,255,255,.16)", h: 50, pad: 20 })) + 10 * k; }); } });

reg({ id: "h-frosted", set: "hosp", name: "Frosted", fields: ["label"], label: "Stay With Us",
  els: { headline: e(PJS, 54, 700, "#1D1A24"), body: e(PJS, 26, 400, "#4A4556"), tagline: e(PJS, 23, 600, "#1D1A24"), handle: e(PJS, 22, 700) },
  paint(K, v, el) { const { W, H, M, k } = K, h = el.headline, b = el.body, pad = 38 * k, pw = W - 2 * M - 2 * pad;
    K.vgrad(0, H * .25, [[0, "rgba(0,0,0,.3)"], [1, "rgba(0,0,0,0)"]]); K.text(v.handle, M, M + 22 * k, S(el.handle, { shadow: .4 }));
    const head = K.lines(v.headline, pw, S(h)), body = K.lines(v.body, pw, S(b)), feat = v.items.length ? 74 * k : 0;
    const ch = pad + (v.label ? 46 * k : 0) + head.length * h.size * 1.1 * k + (body.length ? 8 * k + body.length * b.size * 1.38 * k : 0) + feat + pad, cy = H - M - ch;
    K.frost(M, cy, W - 2 * M, ch, 40 * k, "rgba(255,255,255,.72)", "rgba(255,255,255,.7)");
    let y = cy + pad + 18 * k; if (v.label) { K.text(v.label.toUpperCase(), M + pad, y, { f: el.tagline.font, size: 18, w: 700, ls: 3, color: "#9A7B45" }); y += 46 * k; }
    y += h.size * .75 * k; y = K.block(head, M + pad, y, h.size * 1.1, S(h)) + b.size * 1.6 * k; if (body.length) y = K.block(body, M + pad, y, b.size * 1.38, S(b));
    if (feat) { y += 30 * k; K.rule(M + pad, y, pw, "rgba(0,0,0,.12)", 1.5); y += 44 * k; const cw = pw / v.items.length; v.items.forEach((s, i) => K.text(s, M + pad + cw * i, y, S(el.tagline))); } } });

reg({ id: "h-statement", set: "hosp", name: "Statement", fields: [],
  els: { headline: e("Montserrat", 112, 800), body: e("Montserrat", 28, 500, "#EFECE6"), tagline: e("Montserrat", 22, 600, "#26222E"), handle: e("Montserrat", 20, 600, "#E6E3EE") },
  paint(K, v, el) { const { W, H, M, k } = K, h = el.headline, b = el.body, cx = W / 2;
    K.shade(.18); K.vgrad(H * .35, H, [[0, "rgba(0,0,0,0)"], [1, "rgba(0,0,0,.7)"]]);
    const head = K.lines(v.headline.toUpperCase(), W - 2 * M, S(h)), stripH = v.items.length ? 116 * k : 0, stripY = H - M - 46 * k - stripH, body = K.lines(v.body, W * .76, S(b));
    const bodyY = stripY - 56 * k - Math.max(0, body.length - 1) * b.size * 1.42 * k, headY = bodyY - (body.length ? b.size * 2.5 : 0) * k - Math.max(0, head.length - 1) * h.size * k;
    K.block(head, cx, headY, h.size, S(h, { align: "center", shadow: .3 })); K.block(body, cx, bodyY, b.size * 1.42, S(b, { align: "center" }));
    if (stripH) { K.card(M, stripY, W - 2 * M, stripH, 26 * k, "#fff", .2); const cw = (W - 2 * M) / v.items.length;
      v.items.forEach((s, i) => { K.star(M + cw * i + cw / 2, stripY + 38 * k, 9 * k, GOLD); K.text(s, M + cw * i + cw / 2, stripY + 84 * k, S(el.tagline, { align: "center" })); if (i) K.rule(M + cw * i, stripY + 28 * k, 1.5 * k, "rgba(0,0,0,.1)", 60); }); }
    K.text(v.handle, cx, H - M, S(el.handle, { align: "center" })); } });

reg({ id: "h-lokasi", set: "hosp", name: "Lokasi", fields: [],
  els: { headline: e("DM Serif Display", 84, 400), body: e("Jost", 28, 400, "#ECE9E3"), tagline: e("Jost", 19, 500, GOLD), handle: e("Jost", 20, 500, "#E2DED6") },
  paint(K, v, el) { const { W, H, M, k } = K, h = el.headline, b = el.body, cx = W / 2, bot = H - M;
    K.vgrad(H * .3, H, [[0, "rgba(0,0,0,0)"], [.55, "rgba(0,0,0,.45)"], [1, "rgba(0,0,0,.82)"]]);
    const body = K.lines(v.body, W * .7, S(b)), bodyY = bot - 74 * k - Math.max(0, body.length - 1) * b.size * 1.42 * k;
    const head = K.lines(v.headline, W * .82, S(h)), headY = bodyY - (body.length ? b.size * 2.3 : 0) * k - Math.max(0, head.length - 1) * h.size * 1.05 * k;
    const capY = headY - h.size * 1.05 * k; K.pin(cx, capY - 70 * k, 30 * k, el.tagline.color); K.text(v.tagline.toUpperCase(), cx, capY, S(el.tagline, { ls: 6, align: "center" }));
    K.block(head, cx, headY, h.size * 1.05, S(h, { align: "center", shadow: .3 })); K.block(body, cx, bodyY, b.size * 1.42, S(b, { align: "center" }));
    K.text(v.handle, cx, bot, S(el.handle, { ls: 2, align: "center" })); } });

reg({ id: "h-kartu", set: "hosp", name: "Kartu", fields: [],
  els: { headline: e(PJS, 50, 700, "#18151F"), body: e(PJS, 25, 400, "#615B70"), tagline: e(PJS, 19, 600, "#5B4A2C"), handle: e(PJS, 22, 700) },
  paint(K, v, el) { const { W, H, M, k } = K, h = el.headline, b = el.body, pad = 36 * k, pw = W - 2 * M - 2 * pad;
    K.vgrad(0, H * .22, [[0, "rgba(0,0,0,.35)"], [1, "rgba(0,0,0,0)"]]); K.text(v.handle, M, M + 24 * k, S(el.handle, { shadow: .4 }));
    const head = K.lines(v.headline, pw, S(h)), body = K.lines(v.body, pw, S(b)), chips = v.items.length ? 26 * k + 46 * k : 0;
    const ch = pad + head.length * h.size * 1.16 * k + (body.length ? 6 * k + body.length * b.size * 1.4 * k : 0) + chips + pad, cy = H - M - ch;
    K.card(M, cy, W - 2 * M, ch, 34 * k, "#fff", .28);
    let y = cy + pad + h.size * .88 * k; y = K.block(head, M + pad, y, h.size * 1.16, S(h)) + b.size * 1.7 * k; if (body.length) y = K.block(body, M + pad, y, b.size * 1.4, S(b)) + 26 * k; else y -= b.size * k;
    let x = M + pad; v.items.forEach(s => { x += K.pill(s, x, y - 14 * k, S(el.tagline, { bg: "#F3EFE7", h: 46, pad: 18 })) + 10 * k; }); } });

reg({ id: "h-notifikasi", set: "hosp", name: "Notifikasi", fields: ["label"], label: "sekarang",
  els: { headline: e(PJS, 32, 700, "#141118"), body: e(PJS, 26, 400, "#3F3A4A"), tagline: e(PJS, 22, 600), handle: e(PJS, 18, 700, "#6B6577") },
  paint(K, v, el) { const { W, H, M, k, c } = K, h = el.headline, b = el.body, pw = W - 2 * M, x0 = M + 30 * k, tx = x0 + 110 * k, tw = pw - 150 * k;
    K.vgrad(H * .6, H, [[0, "rgba(0,0,0,0)"], [1, "rgba(0,0,0,.55)"]]);
    const head = K.lines(v.headline.replace(/\n/g, " "), tw, S(h)), body = K.lines(v.body, tw, S(b));
    const ch = Math.max(144 * k, 60 * k + head.length * h.size * 1.25 * k + body.length * b.size * 1.3 * k + 34 * k); K.frost(M, M, pw, ch, 36 * k, "rgba(245,245,247,.72)", "rgba(255,255,255,.6)");
    K.round(x0, M + 30 * k, 84 * k, 84 * k, 20 * k); c.fillStyle = "#1D1A24"; c.fill(); K.star(x0 + 42 * k, M + 72 * k, 22 * k, GOLD);
    K.text(v.handle.replace(/^@/, "").toUpperCase(), tx, M + 50 * k, S(el.handle, { ls: 1.5 })); K.text(v.label, W - M - 30 * k, M + 50 * k, { f: el.handle.font, size: 18, color: "#8A8496", align: "right" });
    const y = K.block(head, tx, M + 92 * k, h.size * 1.25, S(h)) + b.size * 1.38 * k; K.block(body, tx, y, b.size * 1.3, S(b));
    const ws = v.items.map(s => K.measure(s, S(el.tagline)) + 44 * k), total = ws.reduce((a, x) => a + x, 0) + Math.max(0, v.items.length - 1) * 12 * k;
    let x = W / 2 - total / 2; v.items.forEach((s, i) => { K.pill(s, x, H - M - 54 * k, S(el.tagline, { glass: "rgba(255,255,255,.2)", h: 54 })); x += ws[i] + 12 * k; }); } });

reg({ id: "h-kampanye", set: "hosp", name: "Kampanye", fields: [],
  els: { headline: e(PJS, 70, 800), body: e(PJS, 27, 400, "#E8E6EE"), tagline: e(PJS, 18, 700), handle: e(PJS, 21, 700) },
  paint(K, v, el) { const { W, H, M, k, c } = K, h = el.headline, b = el.body;
    K.vgrad(H * .38, H, [[0, "rgba(20,14,40,0)"], [.6, "rgba(20,14,40,.6)"], [1, "rgba(20,14,40,.92)"]]);
    c.fillStyle = "rgba(205,176,122,.5)"; c.beginPath(); c.moveTo(0, H - 150 * k); c.quadraticCurveTo(W * .25, H - 40 * k, W * .62, H); c.lineTo(0, H); c.closePath(); c.fill();
    K.text(v.tagline.toUpperCase(), M, M + 20 * k, S(el.tagline, { ls: 4, shadow: .4 }));
    const head = K.lines(v.headline, W - 2 * M - 120 * k, S(h)), body = K.lines(v.body, W - 2 * M - 120 * k, S(b));
    const bot = H - M - 70 * k, bodyY = bot - Math.max(0, body.length - 1) * b.size * 1.4 * k, headY = bodyY - (body.length ? b.size * 2.15 : 0) * k - Math.max(0, head.length - 1) * h.size * 1.08 * k;
    K.block(head, M, headY, h.size * 1.08, S(h)); K.block(body, M, bodyY, b.size * 1.4, S(b));
    if (head.length) K.arrow(W - M - 40 * k, headY - 20 * k, 40 * k, h.color); K.text(v.handle, M, H - M, S(el.handle)); } });

/* ================= LUXURY (15) — villa launch series ================= */
const IT = "Italiana", JO = "Jost";
const lux = (head: number, body: number, label = 20): Record<Field, Partial<ElStyle>> => ({ headline: e(IT, head, 400), body: e(JO, body, 300, "#F2EEE7"), tagline: e(JO, label, 500, LGOLD), handle: e(JO, 16, 500, "#E8E3DA") });
const L = {
  mark(K: Kit, v: V, el: FeedDesign["el"], col?: string) { K.text(v.villa.toUpperCase(), K.W / 2, K.M * 1.45, { f: el.headline.font, size: 30, w: el.headline.weight, ls: 9, align: "center", color: col ?? "#fff", shadow: col ? 0 : .35 }); },
  foot(K: Kit, s: string, el: FeedDesign["el"], col?: string) { K.text(s.toUpperCase(), K.W / 2, K.H - K.M * 1.15, S(el.handle, { ls: 5, align: "center", color: col ?? el.handle.color })); },
  label(K: Kit, s: string, x: number, y: number, el: FeedDesign["el"], o: Txt = {}) { return K.text(s.toUpperCase(), x, y, S(el.tagline, { ls: 6, align: "center", shadow: o.color === INK || o.color === "#8A7350" ? 0 : .55, ...o })); },
  orn(K: Kit, cx: number, y: number, col = LGOLD) { const { k } = K; K.rule(cx - 84 * k, y, 70 * k, col, 1.2); K.rule(cx + 14 * k, y, 70 * k, col, 1.2); K.diamond(cx, y + .6 * k, 8 * k, col); },
  head(K: Kit, s: string, y: number, el: FeedDesign["el"], o: Txt = {}) { const st = S(el.headline, o), l = K.lines(s, K.W * .8, st); return { end: l.length ? K.block(l, K.W / 2, y, (st.size ?? 80) * 1.02, { ...st, align: "center", shadow: o.color ? 0 : .3 }) : y - (st.size ?? 80) * K.k, n: l.length }; },
  body(K: Kit, s: string, y: number, el: FeedDesign["el"], o: Txt = {}) { const st = S(el.body, o), l = K.lines(s, K.W * .72, st); return l.length ? K.block(l, K.W / 2, y, (st.size ?? 30) * 1.4, { ...st, align: "center", shadow: o.color ? 0 : .35 }) : y; },
  dark(K: Kit, a = .25, b = .85) { K.vgrad(0, K.H, [[0, `rgba(10,8,6,${a * .8})`], [.4, `rgba(10,8,6,${a * .4})`], [1, `rgba(10,8,6,${b})`]]); }
};
const luxReg = (id: string, name: string, fields: Template["fields"], els: Record<Field, Partial<ElStyle>>, paint: (K: Kit, v: V, el: FeedDesign["el"]) => void, extra: Partial<Template> = {}) =>
  reg({ id: `l-${id}`, set: "lux", name, fields: ["villa", ...fields], els, paint, ...extra });

luxReg("teaser", "Teaser", ["label"], lux(78, 30), (K, v, el) => { const { W, H, k } = K; K.shade(.48); L.mark(K, v, el); const y = H * .43;
  L.label(K, v.label, W / 2, y, el); const hd = L.head(K, v.headline, y + 86 * k, el); if (hd.n) L.orn(K, W / 2, hd.end + 52 * k); L.body(K, v.body, hd.end + 122 * k, el); L.foot(K, v.handle, el); }, { label: "Coming Soon" });
luxReg("countdown", "Hitung Mundur", ["label", "big"], lux(26, 30), (K, v, el) => { const { W, H, k } = K; K.shade(.42); L.mark(K, v, el); const y = H * .34;
  L.label(K, v.label, W / 2, y, el); K.text(v.big, W / 2, y + 250 * k, { f: el.headline.font, size: 260, w: el.headline.weight, align: "center", color: el.headline.color, shadow: .3 });
  L.label(K, v.headline, W / 2, y + 320 * k, el, { f: el.headline.font, size: el.headline.size, color: el.headline.color, ls: 10 }); L.orn(K, W / 2, y + 372 * k); L.body(K, v.body, y + 440 * k, el); L.foot(K, v.handle, el); }, { label: "Opening", big: "14" });
luxReg("location", "Lokasi", ["label"], lux(92, 30), (K, v, el) => { const { W, H, k } = K; K.shade(.22); L.dark(K); L.mark(K, v, el); const y = H * .6;
  K.pin(W / 2, y - 120 * k, 28 * k, el.tagline.color); L.label(K, v.label, W / 2, y - 50 * k, el); const hd = L.head(K, v.headline, y + 40 * k, el); if (hd.n) L.orn(K, W / 2, hd.end + 48 * k); L.body(K, v.body, hd.end + 110 * k, el); L.foot(K, v.handle, el); }, { label: "The Location" });
luxReg("bts", "Behind the Scenes", ["label"], lux(84, 30), (K, v, el) => { const { W, H, M, k } = K; K.shade(.22); L.dark(K, .2); L.mark(K, v, el); K.play(W / 2, H * .42, 58 * k, LGOLD);
  const x = M * 1.3, lines = K.lines(v.headline, W * .72, S(el.headline)), by = H - M * 2.4, hy = by - (v.body ? el.body.size * 2.1 : 0) * k - Math.max(0, lines.length - 1) * el.headline.size * 1.02 * k;
  L.label(K, v.label, x, hy - el.headline.size * 1.15 * k, el, { align: "left" }); K.block(lines, x, hy, el.headline.size * 1.02, S(el.headline, { shadow: .3 })); K.text(v.body, x, by, S(el.body, { shadow: .35 })); K.rule(x, by + 34 * k, 70 * k, LGOLD, 1.4); }, { label: "Behind The Scenes" });
luxReg("open", "Now Open", ["label"], lux(54, 28), (K, v, el) => { const { W, H, M, k } = K; K.vgrad(0, H * .45, [[0, "rgba(10,8,6,.55)"], [1, "rgba(10,8,6,0)"]]); K.vgrad(H * .55, H, [[0, "rgba(10,8,6,0)"], [1, "rgba(10,8,6,.85)"]]);
  L.label(K, v.label, W / 2, M * 1.7, el); const name = v.villa.toUpperCase(), mw = K.measure(name || " ", { f: el.headline.font, size: 120, w: el.headline.weight, ls: 6 }), size = Math.min(120, 120 * (W * .8) / Math.max(1, mw));
  const ny = M * 1.7 + size * 1.05 * k; K.text(name, W / 2, ny, { f: el.headline.font, size, w: el.headline.weight, ls: 6, align: "center", color: el.headline.color, shadow: .3 }); if (name) L.orn(K, W / 2, ny + 44 * k);
  const hd = L.head(K, v.headline, H - M * 2.9, el); L.body(K, v.body, hd.end + el.body.size * 2.1 * k, el); L.foot(K, v.tagline, el); }, { label: "Now Open" });
luxReg("tour", "House Tour", ["label"], lux(84, 30), (K, v, el) => { const { W, H, k } = K; K.shade(.3); L.mark(K, v, el); K.play(W / 2, H * .46, 70 * k, LGOLD);
  L.label(K, v.label, W / 2, H * .46 + 140 * k, el); const hd = L.head(K, v.headline, H * .46 + 230 * k, el); L.body(K, v.body, hd.end + 70 * k, el); L.foot(K, v.handle, el); }, { label: "House Tour" });
luxReg("rooms", "Kamar", ["label", "slide"], { ...lux(66, 26), headline: e(IT, 66, 400, INK), body: e(JO, 26, 300, "#5A5048"), tagline: e(JO, 17, 500, "#8A7350") }, (K, v, el) => { const { W, H, M, k } = K;
  K.vgrad(0, H * .25, [[0, "rgba(10,8,6,.4)"], [1, "rgba(10,8,6,0)"]]); L.mark(K, v, el); K.text(v.slide, W - M, M * 1.45, { f: el.handle.font, size: 18, w: 500, ls: 4, align: "right", color: "#fff", shadow: .4 });
  const ch = 330 * k, cy = H - M - ch; K.card(M, cy, W - 2 * M, ch, 4 * k, IVORY, .3); L.label(K, v.label, W / 2, cy + 70 * k, el, { color: LGOLD });
  const hd = L.head(K, v.headline, cy + 150 * k, el, { color: el.headline.color }); L.body(K, v.body, hd.end + 55 * k, el, { color: el.body.color }); L.label(K, v.items.join("   ·   "), W / 2, cy + ch - 46 * k, el, { ls: 4, color: el.tagline.color }); }, { label: "The Rooms" });
luxReg("amenities", "Fasilitas", ["label"], lux(54, 28, 18), (K, v, el) => { const { W, H, M, k } = K; L.dark(K, .2, .6); L.mark(K, v, el);
  const ch = 380 * k, cy = H - M * 1.3 - ch, x0 = M * 1.1, cw0 = W - M * 2.2; K.frost(x0, cy, cw0, ch, 6 * k, "rgba(14,11,8,.45)", "rgba(255,255,255,.22)");
  L.label(K, v.label, W / 2, cy + 64 * k, el); const st = S(el.headline), l = K.lines(v.headline, W * .7, st); K.block(l, W / 2, cy + 140 * k, el.headline.size * 1.05, { ...st, align: "center" });
  const y = cy + ch - 70 * k, cw = cw0 / Math.max(1, v.items.length); if (v.items.length) K.rule(W / 2 - 40 * k, y - 70 * k, 80 * k, LGOLD, 1.2);
  v.items.forEach((s, i) => { L.label(K, s, x0 + cw * i + cw / 2, y, el, { color: "#fff", ls: 3 }); if (i) K.rule(x0 + cw * i, y - 34 * k, 1.2 * k, LGOLD, 50); }); }, { label: "Amenities" });
luxReg("promo", "Promo", ["label", "big"], lux(54, 28, 18), (K, v, el) => { const { W, H, M, k } = K; K.shade(.5); L.mark(K, v, el); const y = H * .3;
  L.label(K, v.label, W / 2, y, el); K.text(v.big, W / 2, y + 230 * k, { f: el.headline.font, size: 250, w: el.headline.weight, align: "center", color: LGOLD });
  const hd = L.head(K, v.headline, y + 320 * k, el); L.orn(K, W / 2, hd.end + 60 * k); L.body(K, v.body, hd.end + 130 * k, el);
  L.label(K, v.items.join("   ·   "), W / 2, H - M * 2, el, { color: "#fff", ls: 4 }); L.foot(K, v.handle, el); }, { label: "Opening Rate", big: "20%" });
luxReg("madefor", "Untuk Siapa", ["label"], lux(88, 30, 18), (K, v, el) => { const { W, H, k } = K; K.shade(.22); L.dark(K, .3, .88); L.mark(K, v, el); const y = H * .56;
  L.label(K, v.label, W / 2, y - el.headline.size * 1.02 * k, el); const hd = L.head(K, v.headline, y, el); const be = L.body(K, v.body, hd.end + 74 * k, el);
  const cw = W * .8 / Math.max(1, v.items.length), ry = be + 110 * k; v.items.forEach((s, i) => { const cx = W * .1 + cw * i + cw / 2; K.diamond(cx, ry - 34 * k, 14 * k, LGOLD, false); L.label(K, s, cx, ry + 6 * k, el, { color: "#fff", ls: 3 }); });
  L.foot(K, v.handle, el); }, { label: "Made For" });
luxReg("mood", "Suasana", [], lux(96, 34, 18), (K, v, el) => { const { W, H, M, k } = K; K.shade(.22); L.dark(K, .15, .8); L.mark(K, v, el);
  const n = K.lines(v.headline, K.W * .8, S(el.headline)).length, by = H - M * 2.5, hy = by - el.body.size * 2.6 * k - Math.max(0, n - 1) * el.headline.size * 1.02 * k;
  L.label(K, v.tagline, W / 2, hy - el.headline.size * 1.08 * k, el); const hd = L.head(K, v.headline, hy, el); if (hd.n) L.orn(K, W / 2, hd.end + 44 * k); L.body(K, v.body, by, el); L.foot(K, v.handle, el); });
luxReg("itinerary", "Itinerary", ["label"], lux(84, 28, 18), (K, v, el) => { const { W, H, k } = K; K.shade(.42); L.dark(K, .3, .9); L.mark(K, v, el); const y = H * .42, R = ["I", "II", "III"];
  L.label(K, v.label, W / 2, y - 70 * k, el); const hd = L.head(K, v.headline, y + 20 * k, el); let ry = L.body(K, v.body, hd.end + 66 * k, el) + 104 * k;
  v.items.forEach((s, i) => { K.rule(W * .2, ry - 46 * k, W * .6, "rgba(201,169,110,.45)", 1); K.text(`Day ${R[i]}`, W * .2, ry, { f: el.headline.font, size: 34, color: LGOLD }); L.label(K, s, W * .8, ry - 4 * k, el, { align: "right", color: "#fff", ls: 4 }); ry += 76 * k; }); L.foot(K, v.handle, el); }, { label: "Local Guide" });
luxReg("review", "Ulasan Tamu", ["label"], lux(76, 18, 18), (K, v, el) => { const { W, H, k } = K; K.shade(.5); L.mark(K, v, el); const y = H * .36;
  K.text("“", W / 2, y + 60 * k, { f: "Cormorant Garamond", size: 220, align: "center", color: LGOLD }); L.label(K, v.label, W / 2, y + 120 * k, el);
  const hd = L.head(K, v.headline, y + 220 * k, el); for (let i = 0; i < 5; i++) K.star(W / 2 + (i - 2) * 30 * k, hd.end + 70 * k, 9 * k, LGOLD);
  L.label(K, v.body, W / 2, hd.end + 140 * k, el, { f: el.body.font, size: el.body.size, color: el.body.color, ls: 4 }); L.foot(K, v.handle, el); }, { label: "Guest Review" });
luxReg("faq", "FAQ", ["label"], { headline: e(IT, 72, 400, INK), body: e(JO, 28, 300, "#5A5048"), tagline: e(JO, 19, 500, INK), handle: e(JO, 16, 500, "#8A7350") }, (K, v, el) => { const { W, H, M, k, c } = K;
  K.vgrad(0, H * .25, [[0, "rgba(10,8,6,.4)"], [1, "rgba(10,8,6,0)"]]); L.mark(K, v, el); const ph = H * .5, py = H - ph; c.fillStyle = IVORY; c.fillRect(0, py, W, ph); K.rule(M, py + M * .6, W - 2 * M, LGOLD, 1.2);
  L.label(K, v.label, W / 2, py + M * 1.6, el, { color: LGOLD }); const hd = L.head(K, v.headline, py + M * 1.6 + 90 * k, el, { color: el.headline.color }); let ry = L.body(K, v.body, hd.end + 60 * k, el, { color: el.body.color }) + 90 * k;
  v.items.forEach(s => { K.rule(W * .18, ry - 40 * k, W * .64, "rgba(26,22,18,.14)", 1); L.label(K, s, W / 2, ry, el, { color: el.tagline.color, ls: 4 }); ry += 66 * k; }); L.foot(K, v.handle, el); }, { label: "Good To Know" });
luxReg("lastcall", "Ajakan Terakhir", ["label"], lux(92, 30, 18), (K, v, el) => { const { W, H, M, k, c } = K; K.shade(.22); L.dark(K, .3, .9); L.mark(K, v, el);
  const n = K.lines(v.headline, K.W * .8, S(el.headline)).length, by = H - M * 3.6, hy = by - 120 * k - Math.max(0, n - 1) * el.headline.size * 1.02 * k;
  L.label(K, v.label, W / 2, hy - el.headline.size * 1.08 * k, el); L.head(K, v.headline, hy, el); L.body(K, v.body, by - 40 * k, el);
  const t = v.tagline.toUpperCase(); if (t) { const tw = K.measure(t, S(el.tagline, { ls: 5 })) + 80 * k; c.strokeStyle = "rgba(255,255,255,.7)"; c.lineWidth = 1.2 * k; K.round(W / 2 - tw / 2, by + 20 * k, tw, 64 * k, 32 * k); c.stroke(); L.label(K, t, W / 2, by + 59 * k, el, { color: "#fff", ls: 5 }); }
  L.foot(K, v.handle, el); }, { label: "Last Call" });

/** Fonts the templates of a set use (to load before drawing thumbnails). */
export const templateFonts = (set: "hosp" | "lux") => [...new Set(TEMPLATES.filter(t => t.set === set).flatMap(t => Object.values(t.els).map(s => `${s.weight ?? 400} ${s.font}`)).concat(set === "lux" ? ["400 Cormorant Garamond"] : []))];
