// Feed Creator history: every design with its original photo, so it can be reopened and edited.
// Kept in this browser (IndexedDB) because the photos are full-size originals and never leave the device.
import type { Scene } from "../plan-data";
import type { FeedDesign } from "./feedtext";
import type { PlanRef } from "./slides";

export type FeedSlide = { id: string; name: string; design: FeedDesign; scene?: Scene };
/** `slides` is missing on designs from before carousels: one photo, stored under the item's own id. */
export type FeedItem = { id: string; ws: string; name: string; design: FeedDesign; at: number; thumb: Blob; sent?: boolean; slides?: FeedSlide[]; plan?: PlanRef & { title: string; caption: string } };
export const slidesOf = (i: Pick<FeedItem, "id" | "name" | "design" | "slides">): FeedSlide[] => i.slides ?? [{ id: i.id, name: i.name, design: i.design }];
export const MAX_ITEMS = 24, MAX_PHOTOS = 60;
const DB = "forior-feed-history";

const ask = <T>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const done = (t: IDBTransaction) => new Promise<void>((ok, no) => { t.oncomplete = () => ok(); t.onabort = t.onerror = () => no(t.error); });

/** Runs one transaction and closes the database again, so signing out can always delete it. */
async function tx<T>(mode: IDBTransactionMode, work: (items: IDBObjectStore, photos: IDBObjectStore) => Promise<T>): Promise<T> {
  const open = indexedDB.open(DB, 1);
  open.onupgradeneeded = () => { open.result.createObjectStore("items", { keyPath: "id" }); open.result.createObjectStore("photos"); };
  const db = await ask(open);
  try { const t = db.transaction(["items", "photos"], mode), end = done(t); end.catch(() => {}); const r = await work(t.objectStore("items"), t.objectStore("photos")); await end; return r; }
  finally { db.close(); }
}

/** The oldest designs beyond the limits of a workspace (photos are full-size, so they are counted too). The newest always stays. */
export function overflow<T extends { id: string; at: number; slides?: unknown[] }>(list: T[], max = MAX_ITEMS, maxPhotos = MAX_PHOTOS): T[] {
  let photos = 0;
  return [...list].sort((a, b) => b.at - a.at).filter((i, n) => { photos += i.slides?.length ?? 1; return n > 0 && (n >= max || photos > maxPhotos); });
}

export async function listFeed(ws: string): Promise<FeedItem[]> {
  const all = await tx("readonly", items => ask(items.getAll() as IDBRequest<FeedItem[]>));
  return all.filter(i => i.ws === ws).sort((a, b) => b.at - a.at);
}
export const photoOf = (id: string) => tx("readonly", (_, photos) => ask(photos.get(id) as IDBRequest<Blob | undefined>));
const drop = (items: IDBObjectStore, photos: IDBObjectStore, i: FeedItem) => { items.delete(i.id); for (const s of slidesOf(i)) photos.delete(s.id); };
export const removeFeed = (item: FeedItem) => tx("readwrite", async (items, photos) => drop(items, photos, item));

/** Saves a design with the photos that are new, forgets photos of removed slides, then drops the oldest designs over the limit. */
export const saveFeed = (item: FeedItem, added: { id: string; blob: Blob }[]) => tx("readwrite", async (items, photos) => {
  const before = await ask(items.get(item.id) as IDBRequest<FeedItem | undefined>), keep = new Set(slidesOf(item).map(s => s.id));
  if (before) for (const s of slidesOf(before)) if (!keep.has(s.id)) photos.delete(s.id);
  items.put(item); for (const p of added) photos.put(p.blob, p.id);
  const all = await ask(items.getAll() as IDBRequest<FeedItem[]>);
  for (const old of overflow(all.filter(i => i.ws === item.ws))) drop(items, photos, old);
});

/** Sign-out on a shared device removes the photos too. */
export const clearFeed = () => { try { indexedDB.deleteDatabase(DB); } catch { /* storage blocked */ } };
