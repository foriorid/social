// Rules for publishing one post through the Instagram API with Unified Login. No I/O of its own: `call` does the request.
export type Kind = "feed" | "carousel" | "reels";
export type Post = { kind: Kind; caption: string; urls: string[] };
/** Performs a Graph request and returns its JSON; throws GraphError when Instagram refuses, any other error when the outcome is unknown. */
export type Call = (method: "GET" | "POST", path: string, params?: Record<string, string>) => Promise<Record<string, unknown>>;
export class GraphError extends Error {}

export const GRAPH = "https://graph.facebook.com/v26.0";
export const MAX_FILE = 50 * 1024 * 1024;

export const isToken = (t: string) => /^EAA[A-Za-z0-9_-]{40,}$/.test(t);

export type Account = { id: string; username: string };
/** The Instagram account this token should post to. One token can hold several accounts, then the user has to pick. */
export function pickAccount(list: Account[], wanted: string): { account: Account } | { choose: Account[] } | { error: string } {
  if (!list.length) return { error: "Token ini tidak punya akses ke akun Instagram mana pun. Saat membuat token, centang akun Instagram-nya." };
  if (!wanted) return list.length === 1 ? { account: list[0] } : { choose: list };
  const account = list.find(a => a.id === wanted);
  return account ? { account } : { error: "Akun itu tidak ada di token ini." };
}

/** What the picked files make: one video = reels, one image = feed, 2–10 images = carousel. Returns an error text otherwise. */
export function kindOf(types: string[]): { kind: Kind } | { error: string } {
  const video = types.filter(t => t.startsWith("video/")).length;
  if (!types.length) return { error: "Pilih file dulu." };
  if (types.some(t => !/^(image\/|video\/mp4$)/.test(t))) return { error: "Hanya gambar dan video MP4." };
  // shortcut: carousel is images only; allow video slides when someone needs them (each video must finish processing first)
  if (video) return types.length === 1 ? { kind: "reels" } : { error: "Carousel hanya bisa berisi gambar. Video diposting sendiri sebagai Reels." };
  return types.length === 1 ? { kind: "feed" } : types.length <= 10 ? { kind: "carousel" } : { error: "Carousel maksimal 10 gambar." };
}

/** Instagram's API only takes feed images between 4:5 and 1.91:1 (half a percent off is rounding, not a different shape). */
export const fitsFeed = (w: number, h: number) => w / h >= 0.8 * 0.995 && w / h <= 1.91 * 1.005;

const idOf = (r: Record<string, unknown>) => { const id = r.id; if (typeof id !== "string" || !id) throw new GraphError("Instagram tidak mengembalikan ID."); return id; };

/** Hands the files to Instagram; returns the container to publish once it is ready. */
export async function createContainer(call: Call, ig: string, p: Post): Promise<string> {
  if (p.kind === "reels") return idOf(await call("POST", `${ig}/media`, { media_type: "REELS", video_url: p.urls[0], caption: p.caption, share_to_feed: "true" }));
  if (p.kind === "feed") return idOf(await call("POST", `${ig}/media`, { image_url: p.urls[0], caption: p.caption }));
  const children: string[] = []; // one by one: the slide order must hold
  for (const u of p.urls) children.push(idOf(await call("POST", `${ig}/media`, { image_url: u, is_carousel_item: "true" })));
  return idOf(await call("POST", `${ig}/media`, { media_type: "CAROUSEL", children: children.join(","), caption: p.caption }));
}

export async function containerState(call: Call, id: string): Promise<{ state: "ready" | "wait" } | { state: "bad"; why: string }> {
  const r = await call("GET", id, { fields: "status_code,status" });
  if (r.status_code === "FINISHED" || r.status_code === "PUBLISHED") return { state: "ready" };
  if (r.status_code === "ERROR" || r.status_code === "EXPIRED") return { state: "bad", why: String(r.status || "File ditolak Instagram.") };
  return { state: "wait" };
}

export const MAYBE_LIVE = "Koneksi terputus saat menayangkan. Posting mungkin sudah tayang: cek Instagram dulu sebelum mencoba lagi.";
/** Publishes exactly once. An unclear outcome is reported, never retried, so a post cannot go out twice. */
export async function publish(call: Call, ig: string, container: string): Promise<{ id: string; permalink: string | null }> {
  let id: string;
  try { id = idOf(await call("POST", `${ig}/media_publish`, { creation_id: container })); }
  catch (e) { throw e instanceof GraphError ? e : new Error(MAYBE_LIVE); }
  const link = await call("GET", id, { fields: "permalink" }).catch(() => ({} as Record<string, unknown>));
  return { id, permalink: typeof link.permalink === "string" ? link.permalink : null };
}
