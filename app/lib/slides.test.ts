import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_DESIGN } from "./feedtext.ts";
import { alignSlides, sameLook, sceneText, SLIDE_PRESETS, structureTexts, toScenes } from "./slides.ts";

const max = { headline: 60, body: 120 }, s = (p = {}) => ({ d: { ...DEFAULT_DESIGN, ...p } });

test("structure: cover first, closing last, extra photos stay empty", () => {
  const p = SLIDE_PRESETS[0];
  assert.deepEqual(structureTexts(p, 3).map(x => x.headline), ["5 Fasilitas Favorit", "Private Pool", "Cek tanggal tersedia"]);
  const nine = structureTexts(p, 9);
  assert.equal(nine[8].headline, "Cek tanggal tersedia"); assert.equal(nine[6].headline, "");
  assert.equal(structureTexts(p, 1)[0].headline, "5 Fasilitas Favorit");
});

test("one post shares its ratio and counts its slides; a typed counter stays", () => {
  assert.equal(alignSlides([s()])[0].d.ratio, "asli");
  const two = alignSlides([s(), s({ ratio: "1:1", slide: "Bagian B" })]);
  assert.deepEqual(two.map(x => x.d.ratio), ["4:5", "4:5"]);
  assert.deepEqual(two.map(x => x.d.slide), ["01 / 02", "Bagian B"]);
  assert.equal(alignSlides([two[0]])[0].d.slide, "");
  assert.equal(alignSlides([s({ ratio: "1:1" }), s()])[1].d.ratio, "1:1");
});

test("same look keeps each slide's words and crop", () => {
  const r = sameLook({ ...DEFAULT_DESIGN, preset: "minimal", template: "x", headline: "A", cropX: 0 }, { ...DEFAULT_DESIGN, headline: "B", cropX: 0.9 });
  assert.equal(r.preset, "minimal"); assert.equal(r.template, "x"); assert.equal(r.headline, "B"); assert.equal(r.cropX, 0.9);
});

test("back to the plan: changed words are written, untouched long text is not cut", () => {
  const long = "Kata ".repeat(30).trim(), scene = { label: "Cover", visual: "Pool", text: long, audio: "", image: "x", sub: "Sub" };
  const d = { ...DEFAULT_DESIGN, ...sceneText(scene, max) };
  assert.deepEqual(toScenes([{ d, scene }], max)[0], scene);
  const [a, b] = toScenes([{ d: { ...d, headline: "Baru\nsekali" }, scene }, { d: { ...d, headline: "Dua", body: "" } }], max);
  assert.equal(a.text, "Baru sekali"); assert.equal(a.visual, "Pool"); assert.equal(b.label, "Slide 2");
});
