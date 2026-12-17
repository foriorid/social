import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKeyPairSync } from "node:crypto";
import { cleanDoc, googleToken, parseServiceAccount, SHOWCASE, showcaseSlug, toFields, writeShowcase } from "../../supabase/functions/creator-api/showcase.ts";

const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const sa = { type: "service_account", project_id: "forior-showcase", client_email: "x@forior-showcase.iam.gserviceaccount.com", private_key: pem };
const ours = (n: string) => `https://firebasestorage.googleapis.com/v0/b/${SHOWCASE.bucket}/o/galleries%2F${n}.jpg?alt=media&token=t`;

test("showcase service account is recognised", () => {
  assert.equal(parseServiceAccount(JSON.stringify(sa))?.project_id, "forior-showcase");
  assert.equal(parseServiceAccount('{"type":"authorized_user"}'), null);
  assert.equal(parseServiceAccount("bukan json"), null);
});

test("showcase slug matches the site's /foto/ route", () => {
  assert.equal(showcaseSlug("Villa Ubud — Café Été!"), "villa-ubud-cafe-ete");
});

test("showcase doc is checked and written as Firestore fields", async () => {
  assert.throws(() => cleanDoc({ title: "A", image: "https://evil/x.jpg", categories: ["Vila"] }), /cover/);
  assert.throws(() => cleanDoc({ title: "A", image: ours("a"), categories: ["Kapal"] }), /kategori/);
  const d = cleanDoc({ title: " Villa ", image: ours("a"), gallery: [ours("b"), "https://elsewhere/c.jpg"], categories: ["Vila", "Kapal"] });
  assert.deepEqual([d.title, d.gallery.length, d.categories], ["Villa", 1, ["Vila"]]);
  assert.deepEqual(toFields({ a: "x", n: 5, z: null, l: ["y"] }), { a: { stringValue: "x" }, n: { integerValue: "5" }, z: { nullValue: null }, l: { arrayValue: { values: [{ stringValue: "y" }] } } });
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return url.includes("oauth2") ? Response.json({ access_token: "tok", expires_in: 3600 }) : Response.json({}); }) as typeof fetch;
  const token = await googleToken(parseServiceAccount(JSON.stringify(sa))!, f);
  assert.equal(token, "tok");
  assert.match(String(new URLSearchParams(String(calls[0].init.body)).get("assertion")), /^[\w-]+\.[\w-]+\.[\w-]+$/);
  await writeShowcase(token, "foto-1", d, 1700000000000, f);
  const w = calls[1];
  assert.match(w.url, /showcase_projects\/foto-1\?updateMask\.fieldPaths=type&/);
  const fields = JSON.parse(String(w.init.body)).fields;
  assert.deepEqual([fields.type.stringValue, fields.category.stringValue, fields.timestamp.integerValue], ["foto", "Vila", "1700000000000"]);
});
