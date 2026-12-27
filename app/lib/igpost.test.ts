import assert from "node:assert/strict";
import { test } from "node:test";
import { containerState, createContainer, GraphError, isToken, kindOf, MAYBE_LIVE, pickAccount, publish, type Call } from "../../supabase/functions/ig-publish/publish.ts";

const fake = (answer: (m: string, p: string, q: Record<string, string>) => Record<string, unknown>) => {
  const log: [string, string, Record<string, string>][] = [];
  const call: Call = async (m, p, q = {}) => { log.push([m, p, q]); return answer(m, p, q); };
  return { log, call };
};

test("files decide the post type; mixed or oversized sets are refused", () => {
  assert.deepEqual(kindOf(["image/png"]), { kind: "feed" });
  assert.deepEqual(kindOf(["video/mp4"]), { kind: "reels" });
  assert.deepEqual(kindOf(["image/png", "image/jpeg"]), { kind: "carousel" });
  for (const bad of [[], ["video/mp4", "image/png"], ["video/quicktime"], ["application/pdf"], Array(11).fill("image/png")]) assert.ok("error" in kindOf(bad), bad.join());
});

test("carousel keeps slide order and puts the caption on the parent only", async () => {
  let n = 0;
  const { log, call } = fake(() => ({ id: `c${++n}` }));
  assert.equal(await createContainer(call, "77", { kind: "carousel", caption: "Halo", urls: ["a", "b", "c"] }), "c4");
  assert.deepEqual(log.slice(0, 3).map(l => [l[2].image_url, l[2].caption]), [["a", undefined], ["b", undefined], ["c", undefined]]);
  assert.deepEqual(log[3][2], { media_type: "CAROUSEL", children: "c1,c2,c3", caption: "Halo" });
});

test("container states", async () => {
  const s = (code: string) => containerState(fake(() => ({ status_code: code, status: "rusak" })).call, "x");
  assert.equal((await s("FINISHED")).state, "ready");
  assert.equal((await s("IN_PROGRESS")).state, "wait");
  assert.deepEqual(await s("ERROR"), { state: "bad", why: "rusak" });
});

test("publish: refusal keeps Instagram's words, an unclear outcome says to check first, a missing permalink is fine", async () => {
  await assert.rejects(publish(fake(() => { throw new GraphError("limit"); }).call, "77", "c"), /^Error: limit$|limit/);
  await assert.rejects(publish(fake(() => { throw new TypeError("fetch failed"); }).call, "77", "c"), new RegExp(MAYBE_LIVE.slice(0, 20)));
  const { call, log } = fake((m) => { if (m === "GET") throw new Error("x"); return { id: "9" }; });
  assert.deepEqual(await publish(call, "77", "c"), { id: "9", permalink: null });
  assert.equal(log.filter(l => l[1].endsWith("media_publish")).length, 1);
});

test("only Unified Login tokens are accepted", () => {
  assert.ok(isToken("EAAG" + "x".repeat(60)));
  assert.ok(!isToken("IGAA" + "x".repeat(60)) && !isToken("EAA short"));
});

test("a token with several accounts never picks one by itself", () => {
  const a = { id: "1", username: "satu" }, b = { id: "2", username: "dua" };
  assert.deepEqual(pickAccount([a], ""), { account: a });
  assert.deepEqual(pickAccount([a, b], ""), { choose: [a, b] });
  assert.deepEqual(pickAccount([a, b], "2"), { account: b });
  assert.ok("error" in pickAccount([a, b], "3") && "error" in pickAccount([], ""));
});

test("feed images must be between 4:5 and 1.91:1", async () => {
  const { fitsFeed } = await import("../../supabase/functions/ig-publish/publish.ts");
  assert.ok(fitsFeed(1080, 1350) && fitsFeed(1439, 1799) && fitsFeed(1, 1) && fitsFeed(6000, 4000));
  assert.ok(!fitsFeed(1080, 1920) && !fitsFeed(3, 4) && !fitsFeed(3000, 1000));
});
