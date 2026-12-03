import assert from "node:assert/strict";
import { test } from "node:test";
import { ctaFor, joinCaption, parseRef, splitCaption } from "./brief.ts";
import { photosFor, stockFile, type StockFile } from "./stock.ts";

test("the CTA follows the goal", () => {
  assert.match(ctaFor("Bookings"), /booking via link di bio/);
  assert.match(ctaFor("Sales conversion"), /DM/);
  assert.match(ctaFor("Brand building"), /Follow/);
  assert.equal(ctaFor(""), "");
});

test("only Instagram and TikTok links become references", () => {
  assert.deepEqual(parseRef("https://www.instagram.com/reel/C9xY2abc/?igsh=xyz"), { url: "https://www.instagram.com/reel/C9xY2abc/", platform: "Instagram", label: "Reel" });
  assert.equal(parseRef("https://instagram.com/villa.inspo")?.label, "@villa.inspo");
  assert.deepEqual(parseRef(" https://www.tiktok.com/@roomtour.id/video/7312345?lang=id "), { url: "https://www.tiktok.com/@roomtour.id/video/7312345", platform: "TikTok", label: "@roomtour.id · Video" });
  assert.equal(parseRef("https://vm.tiktok.com/ZSabc/")?.platform, "TikTok");
  assert.equal(parseRef("https://drive.google.com/x"), null);
  assert.equal(parseRef("javascript:alert(1)"), null);
  assert.equal(parseRef("bukan link"), null);
});

test("caption and hashtags edit as one text and split back", () => {
  const text = joinCaption("Bangun pagi di villa.\n\nBooking via bio.", "#Villa #Puncak");
  assert.equal(text, "Bangun pagi di villa.\n\nBooking via bio.\n\n#Villa #Puncak");
  assert.deepEqual(splitCaption(text), { caption: "Bangun pagi di villa.\n\nBooking via bio.", hashtags: "#Villa #Puncak" });
  assert.deepEqual(splitCaption("Promo #hemat hari ini"), { caption: "Promo #hemat hari ini", hashtags: "" });
  assert.deepEqual(splitCaption("Teks\n#a #b\n#c\n"), { caption: "Teks", hashtags: "#a #b #c" });
});

test("thumbnail picks the stock photo that matches the title", () => {
  const f = (id: string, name: string, mime: string, path: string[]) => stockFile({ id, name, mimeType: mime }, path)!;
  const files: StockFile[] = [f("p1", "a.jpg", "image/jpeg", ["Kolam Renang"]), f("b1", "b.jpg", "image/jpeg", ["Kamar"]), f("v1", "kamar.mp4", "video/mp4", ["Kamar"])];
  assert.equal(photosFor("Tur Kamar Utama dengan Pemandangan", files)[0].id, "b1");
  assert.ok(!photosFor("Kamar", files).some(x => x.kind !== "Foto"));
});
