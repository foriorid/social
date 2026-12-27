import assert from "node:assert/strict";
import { test } from "node:test";
import { overflow } from "./feedhistory.ts";

test("feed history keeps the newest designs", () => {
  const l = [{ id: "old", at: 1 }, { id: "new", at: 9 }, { id: "mid", at: 5 }];
  assert.deepEqual(overflow(l, 2), ["old"]);
  assert.deepEqual(overflow(l, 3), []);
});
