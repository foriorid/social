// Feed Creator history: every design with its original photo, so it can be reopened and edited.
// Kept in this browser (IndexedDB) because the photos are full-size originals and never leave the device.
import type { FeedDesign } from "./feedtext";

export type FeedItem = { id: string; ws: string; name: string; design: FeedDesign; at: number; thumb: Blob; sent?: boolean };
export const MAX_ITEMS = 24;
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

/** The designs beyond the newest MAX_ITEMS of a workspace. */
export const overflow = (list: Pick<FeedItem, "id" | "at">[], max = MAX_ITEMS) => [...list].sort((a, b) => b.at - a.at).slice(max).map(i => i.id);

export async function listFeed(ws: string): Promise<FeedItem[]> {
  const all = await tx("readonly", items => ask(items.getAll() as IDBRequest<FeedItem[]>));
  return all.filter(i => i.ws === ws).sort((a, b) => b.at - a.at);
}
export const photoOf = (id: string) => tx("readonly", (_, photos) => ask(photos.get(id) as IDBRequest<Blob | undefined>));
export const removeFeed = (id: string) => tx("readwrite", async (items, photos) => { items.delete(id); photos.delete(id); });

/** Saves a design (and, the first time, its photo), then drops the oldest ones over the limit. */
export const saveFeed = (item: FeedItem, photo?: Blob) => tx("readwrite", async (items, photos) => {
  items.put(item); if (photo) photos.put(photo, item.id);
  const all = await ask(items.getAll() as IDBRequest<FeedItem[]>);
  for (const id of overflow(all.filter(i => i.ws === item.ws))) { items.delete(id); photos.delete(id); }
});

/** Sign-out on a shared device removes the photos too. */
export const clearFeed = () => { try { indexedDB.deleteDatabase(DB); } catch { /* storage blocked */ } };
