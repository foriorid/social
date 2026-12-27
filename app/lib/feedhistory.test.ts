import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_DESIGN } from "./feedtext.ts";
import { overflow, slidesOf } from "./feedhistory.ts";

test("feed history keeps the newest designs, within the photo limit", () => {
  const l = [{ id: "old", at: 1 }, { id: "new", at: 9 }, { id: "mid", at: 5, slides: [1, 2, 3] }], ids = (x: { id: string }[]) => x.map(i => i.id);
  assert.deepEqual(ids(overflow(l, 2)), ["old"]);
  assert.deepEqual(overflow(l, 3), []);
  assert.deepEqual(ids(overflow(l, 9, 4)), ["old"]);
  assert.deepEqual(ids(overflow(l, 9, 2)), ["mid", "old"]);
  assert.deepEqual(overflow([l[2]], 9, 1), []);
});

test("a design saved before carousels opens as one slide", () => {
  assert.deepEqual(slidesOf({ id: "a", name: "Foto", design: DEFAULT_DESIGN }), [{ id: "a", name: "Foto", design: DEFAULT_DESIGN }]);
});
