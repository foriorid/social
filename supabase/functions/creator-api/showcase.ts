// Publish a project's photos to showcase.forior.id (Firebase project "forior-showcase").
// Signs in as the Firebase service account saved in Settings, copies each photo from Drive into the showcase's
// Firebase Storage, then writes one doc in Firestore `showcase_projects` in the shape the showcase admin writes.
export const SHOWCASE = { project: "forior-showcase", bucket: "forior-showcase.firebasestorage.app", site: "https://showcase.forior.id" };
/** Same list (minus "Semua") as CATEGORIES in the showcase's index.html. */
export const SHOWCASE_CATEGORIES = ["Rumah", "Apartemen", "Hotel", "Vila", "Kost", "Co-Living", "Resto", "Store", "Gym Studio", "Klinik", "Office", "Lainnya"];

export type ServiceAccount = { client_email: string; private_key: string; project_id: string };
export class ShowcaseError extends Error {}

/** The JSON from Firebase › Project settings › Service accounts › Generate new private key; null when it is not one. */
export function parseServiceAccount(raw: string): ServiceAccount | null {
  try {
    const j = JSON.parse(raw);
    return j?.type === "service_account" && typeof j.client_email === "string" && typeof j.project_id === "string" && /-----BEGIN PRIVATE KEY-----/.test(j.private_key ?? "")
      ? { client_email: j.client_email, private_key: j.private_key, project_id: j.project_id } : null;
  } catch { return null; }
}

/** Same as the showcase's slugifyTitle: its photo pages live at /foto/<slug>. */
export const showcaseSlug = (s: string) => s.toLowerCase().trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);

type FsValue = { stringValue: string } | { integerValue: string } | { nullValue: null } | { arrayValue: { values: FsValue[] } };
const fsValue = (v: unknown): FsValue => v === null || v === undefined ? { nullValue: null } : typeof v === "number" ? { integerValue: String(Math.round(v)) } : Array.isArray(v) ? { arrayValue: { values: v.map(fsValue) } } : { stringValue: String(v) };
export const toFields = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fsValue(v)]));

const b64url = (b: ArrayBuffer | Uint8Array | string) => btoa(typeof b === "string" ? b : String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b)))).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const tokens = new Map<string, { token: string; exp: number }>();

/** OAuth access token for the service account (JWT bearer grant), cached until a minute before it expires. */
export async function googleToken(sa: ServiceAccount, f: typeof fetch = fetch): Promise<string> {
  const hit = tokens.get(sa.client_email), now = Math.floor(Date.now() / 1000);
  if (hit && hit.exp - 60 > now) return hit.token;
  const der = Uint8Array.from(atob(sa.private_key.replace(/-----[^-]+-----|\s/g, "")), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/cloud-platform", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }))}`;
  const jwt = `${unsigned}.${b64url(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)))}`;
  const r = await f("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new ShowcaseError(`Google menolak service account (${j.error_description ?? j.error ?? r.status}). Simpan ulang file JSON-nya di Settings.`);
  tokens.set(sa.client_email, { token: j.access_token, exp: now + (Number(j.expires_in) || 3600) });
  return j.access_token;
}

/** Copies one Drive photo (resized to 2400px by Drive) into the showcase bucket; returns its public Firebase download URL. */
export async function copyPhoto(token: string, driveId: string, f: typeof fetch = fetch): Promise<string> {
  const src = await f(`https://drive.google.com/thumbnail?id=${encodeURIComponent(driveId)}&sz=w2400`, { redirect: "follow" });
  const type = src.headers.get("content-type") ?? "";
  if (!src.ok || !type.startsWith("image/")) throw new ShowcaseError("Foto tidak bisa diambil dari Google Drive. Pastikan foldernya bisa dibuka siapa saja yang punya link.");
  const bytes = new Uint8Array(await src.arrayBuffer());
  const name = `galleries/${Date.now()}_${crypto.randomUUID().slice(0, 8)}.jpg`, dl = crypto.randomUUID(), boundary = `b${crypto.randomUUID()}`;
  const meta = JSON.stringify({ name, contentType: type, cacheControl: "public, max-age=31536000, immutable", metadata: { firebaseStorageDownloadTokens: dl } });
  const enc = new TextEncoder(), head = enc.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${type}\r\n\r\n`), tail = enc.encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(head.length + bytes.length + tail.length);
  body.set(head); body.set(bytes, head.length); body.set(tail, head.length + bytes.length);
  const up = await f(`https://storage.googleapis.com/upload/storage/v1/b/${SHOWCASE.bucket}/o?uploadType=multipart`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${boundary}` }, body });
  if (!up.ok) throw new ShowcaseError(`Upload ke Firebase Storage ditolak (${up.status}): ${(await up.text().catch(() => "")).slice(0, 200)}`);
  return `https://firebasestorage.googleapis.com/v0/b/${SHOWCASE.bucket}/o/${encodeURIComponent(name)}?alt=media&token=${dl}`;
}

export type ShowcaseDoc = { title: string; brand: string; caption: string; location: string; categories: string[]; image: string; gallery: string[] };

/** Creates or updates the showcase doc; only the fields set here are touched, so edits made in the showcase admin to other fields stay. */
export async function writeShowcase(token: string, id: string, d: ShowcaseDoc, now: number, f: typeof fetch = fetch): Promise<void> {
  const data = { type: "foto", subtype: null, title: d.title, brand: d.brand, caption: d.caption, category: d.categories.join(", "), categories: d.categories, location: d.location, link: "", image: d.image, gallery: d.gallery, timestamp: now };
  const mask = Object.keys(data).map(k => `updateMask.fieldPaths=${k}`).join("&");
  const r = await f(`https://firestore.googleapis.com/v1/projects/${SHOWCASE.project}/databases/(default)/documents/showcase_projects/${encodeURIComponent(id)}?${mask}`, { method: "PATCH", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ fields: toFields(data) }) });
  if (!r.ok) throw new ShowcaseError(`Firestore menolak (${r.status}): ${(await r.text().catch(() => "")).slice(0, 200)}`);
}

const OURS = `https://firebasestorage.googleapis.com/v0/b/${SHOWCASE.bucket}/o/`;
/** Checks what the client sends before it is written to the public site. */
export function cleanDoc(b: Record<string, unknown>): ShowcaseDoc {
  const s = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);
  const urls = (Array.isArray(b.gallery) ? b.gallery : []).map(String).filter(u => u.startsWith(OURS)).slice(0, 80);
  const image = String(b.image ?? "");
  const categories = (Array.isArray(b.categories) ? b.categories : []).map(String).filter(c => SHOWCASE_CATEGORIES.includes(c));
  const d = { title: s(b.title, 140), brand: s(b.brand, 140), caption: s(b.caption, 3000), location: s(b.location, 140), categories, image, gallery: urls };
  if (!d.title) throw new ShowcaseError("Isi judul portofolio.");
  if (!image.startsWith(OURS)) throw new ShowcaseError("Pilih foto cover.");
  if (!categories.length) throw new ShowcaseError("Pilih minimal satu kategori.");
  return d;
}
