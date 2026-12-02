import test from "node:test";
import assert from "node:assert/strict";
import { cropRect, outputSize, positionPreset, wrap, maxCanvasArea } from "./feedtext.ts";

test("cropRect keeps the full photo for Asli and never enlarges", () => {
  assert.deepEqual(cropRect(6000, 4000, "asli"), { sx: 0, sy: 0, sw: 6000, sh: 4000 });
  // Landscape to 4:5: full height, width cut, centred.
  assert.deepEqual(cropRect(6000, 4000, "4:5"), { sx: 1400, sy: 0, sw: 3200, sh: 4000 });
  // Portrait to 1:1, crop moved to the top.
  assert.deepEqual(cropRect(3000, 4500, "1:1", 0.5, 0), { sx: 0, sy: 0, sw: 3000, sh: 3000 });
  // Out-of-range crop positions are clamped.
  assert.equal(cropRect(6000, 4000, "9:16", 2, 0.5).sx, 6000 - 2250);
});

test("outputSize only shrinks past the browser limit", () => {
  assert.deepEqual(outputSize(3024, 3780, 16_777_216), { w: 3024, h: 3780, reduced: false });
  const big = outputSize(8192, 5464, 16_777_216);
  assert.ok(big.reduced && big.w * big.h <= 16_777_216 && Math.abs(big.w / big.h - 8192 / 5464) < 0.01);
  assert.equal(maxCanvasArea("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", true), 16_777_216);
  assert.equal(maxCanvasArea("Mozilla/5.0 (Windows NT 10.0)", false), 120_000_000);
});

test("positionPreset aligns text to its column", () => {
  assert.deepEqual(positionPreset(0, 0, 60), { x: 36, y: 22, align: "left" });
  assert.deepEqual(positionPreset(2, 2, 60), { x: 64, y: 76, align: "right" });
  assert.equal(positionPreset(1, 1, 60).x, 50);
});

test("wrap keeps manual line breaks and fits the width", () => {
  const m = (s: string) => s.length * 10;
  assert.deepEqual(wrap(m, "Raw\nSophistication", 1000), ["Raw", "Sophistication"]);
  assert.deepEqual(wrap(m, "one two three four", 90), ["one two", "three", "four"]);
  assert.deepEqual(wrap(m, "trailing\n", 1000), ["trailing"]);
});

test("normalizeDesign upgrades an old draft and keeps the user's text", async () => {
  const { normalizeDesign, DEFAULT_DESIGN } = await import("./feedtext.ts");
  const old = { headline: "Mine", headlineFont: "Cinzel", align: "left", size: { headline: 80 } };
  const d = normalizeDesign(old);
  assert.equal(d.headline, "Mine");
  assert.deepEqual(d.el.body, DEFAULT_DESIGN.el.body);
  assert.equal(normalizeDesign(null), DEFAULT_DESIGN);
  assert.equal(normalizeDesign({ el: { headline: { size: 90 } } }).el.headline.font, DEFAULT_DESIGN.el.headline.font);
});

test("placeAt aligns the text elements to the column, not the handle", async () => {
  const { placeAt, DEFAULT_DESIGN, snap, applyPreset, PRESETS } = await import("./feedtext.ts");
  const d = placeAt(DEFAULT_DESIGN, 2, 0);
  assert.equal(d.el.headline.align, "right"); assert.equal(d.el.tagline.align, "right");
  assert.equal(d.el.handle.align, DEFAULT_DESIGN.el.handle.align);
  assert.equal(snap(49.2), 50); assert.equal(snap(47), 47);
  const e = applyPreset(DEFAULT_DESIGN, PRESETS[1]);
  assert.equal(e.el.headline.font, "Playfair Display"); assert.equal(e.el.body.font, "Plus Jakarta Sans"); assert.equal(e.el.headline.size, DEFAULT_DESIGN.el.headline.size);
});

test("applyTemplate swaps styles, keeps typed extras, and Bebas clears it", async () => {
  const { applyTemplate, DEFAULT_DESIGN, TEMPLATES } = await import("./feedtext.ts");
  const a = { id: "t-a", set: "lux", name: "A", fields: ["label"], label: "Now Open", big: "14", els: { headline: { font: "Italiana", size: 90 }, body: {}, tagline: {}, handle: {} }, draw() {} } as const;
  const b = { ...a, id: "t-b", label: "Last Call", big: "20%" };
  TEMPLATES.push(a as never, b as never);
  const d1 = applyTemplate(DEFAULT_DESIGN, a as never);
  assert.equal(d1.template, "t-a"); assert.equal(d1.el.headline.font, "Italiana"); assert.equal(d1.el.headline.align, DEFAULT_DESIGN.el.headline.align);
  assert.equal(d1.label, "Now Open"); assert.equal(d1.big, "14");
  assert.equal(applyTemplate(d1, b as never).label, "Last Call"); // untouched default follows the template
  assert.equal(applyTemplate({ ...d1, label: "Grand Opening" }, b as never).label, "Grand Opening"); // typed text is kept
  assert.equal(applyTemplate(d1, null).template, "");
  TEMPLATES.length = 0;
});
