// Photo Delivery rules, shared by the admin page (browser) and the public client API (Edge Function).
// Ported from the FORIOR Workspace delivery module; the gallery shape is kept identical so data can move over as-is.
// Dependency-free on purpose: imported by Next.js, Deno and node:test.

export const PHASES = ["Preview", "Client Selection", "Editing Progress", "Client Review", "Revision", "Done"] as const;
export type Phase = (typeof PHASES)[number];
export const PHASE_SHORT: Record<Phase, string> = { Preview: "Preview", "Client Selection": "Pemilihan", "Editing Progress": "Editing", "Client Review": "Review", Revision: "Revisi", Done: "Selesai" };
export const PHASE_LABEL: Record<Phase, string> = {
  Preview: "Preview — Persiapan",
  "Client Selection": "Client Selection — Klien memilih foto",
  "Editing Progress": "Editing Progress — Sedang diedit",
  "Client Review": "Client Review — Klien me-review hasil",
  Revision: "Revision — Mengerjakan revisi",
  Done: "Done — Selesai & terkirim"
};
/** Extra edit-photo quota the client can take now and pay for at the end. */
export type AddonPackage = { photos: number; price: number };
/** Default add-on packages; a workspace can set its own (Projects › Harga add-on, app_state key "addonPackages"). */
export const ADDON_PACKAGES: AddonPackage[] = [{ photos: 5, price: 500000 }, { photos: 10, price: 750000 }, { photos: 20, price: 1500000 }, { photos: 30, price: 2200000 }, { photos: 40, price: 3000000 }];
export const ADDON_KEY = "addonPackages";
/** A saved package list made safe: whole positive numbers, one row per photo count, sorted, at most 12; falls back to the defaults. */
export function normalizeAddons(raw: unknown): AddonPackage[] {
  if (!Array.isArray(raw)) return ADDON_PACKAGES;
  const seen = new Set<number>(), out: AddonPackage[] = [];
  for (const r of raw) {
    const photos = Math.round(Number((r as AddonPackage)?.photos)), price = Math.round(Number((r as AddonPackage)?.price));
    if (!(photos > 0 && photos <= 1000 && price >= 0 && price <= 1e10) || seen.has(photos)) continue;
    seen.add(photos); out.push({ photos, price });
  }
  return out.length ? out.sort((a, b) => a.photos - b.photos).slice(0, 12) : ADDON_PACKAGES;
}
/** Price per photo for each package, the saving against the dearest per-photo package (whole %), and which is cheapest per photo. */
export function addonValue(packages: AddonPackage[]): { perPhoto: number; savePct: number; best: boolean }[] {
  const per = packages.map(p => p.price / p.photos), top = Math.max(...per), low = Math.min(...per);
  const lowCount = per.filter(x => x === low).length;
  return per.map(x => ({ perPhoto: Math.round(x), savePct: top > 0 ? Math.floor((1 - x / top) * 100) : 0, best: packages.length > 1 && lowCount === 1 && x === low && x < top }));
}

/* ---------- Edit turnaround: standard working days per package size, plus paid priority options ---------- */
/** A package size: up to `photos` edited photos take `minDays`–`maxDays` working days. */
export type EditTier = { name: string; photos: number; minDays: number; maxDays: number };
/** A paid priority option: done `days` working days after it is taken (0 = same day). prices[i] is for tiers[i]; null = not offered there. */
export type RushOption = { id: string; name: string; desc: string; days: number; prices: (number | null)[] };
export type Turnaround = { tiers: EditTier[]; rush: RushOption[]; holidays: string[] };
/** app_state key (Projects › Durasi edit). */
export const TURNAROUND_KEY = "editTurnaround";
export const TURNAROUND: Turnaround = {
  tiers: [{ name: "Basic", photos: 10, minDays: 5, maxDays: 7 }, { name: "Pro", photos: 15, minDays: 7, maxDays: 10 }, { name: "Max", photos: 25, minDays: 7, maxDays: 10 }, { name: "Ultra", photos: 40, minDays: 7, maxDays: 10 }],
  // No prices until the owner sets them: an option without a price is not offered.
  rush: [
    { id: "sameday", name: "Same day edit", desc: "Selesai di hari yang sama", days: 0, prices: [null, null, null, null] },
    { id: "nextday", name: "Next day edit", desc: "Selesai 1×24 jam", days: 1, prices: [null, null, null, null] },
    { id: "express", name: "Express", desc: "Selesai dalam 2 hari kerja", days: 2, prices: [null, null, null, null] }
  ],
  holidays: []
};
const whole = (v: unknown, max: number) => { const n = Math.round(Number(v)); return n >= 0 && n <= max ? n : null; };
/** A saved turnaround setting made safe; anything missing falls back to the defaults. */
export function normalizeTurnaround(raw: unknown): Turnaround {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Turnaround>;
  const tiers = (Array.isArray(r.tiers) ? r.tiers : []).flatMap(t => {
    const photos = whole(t?.photos, 1000), minDays = whole(t?.minDays, 60), maxDays = whole(t?.maxDays, 60);
    return photos && minDays !== null && maxDays !== null ? [{ name: String(t.name ?? "").trim().slice(0, 40) || `${photos} foto`, photos, minDays: Math.min(minDays, maxDays), maxDays: Math.max(minDays, maxDays) }] : [];
  }).slice(0, 8);
  if (!tiers.length) return TURNAROUND;
  const order = tiers.map((t, i) => [t, i] as const).sort((a, b) => a[0].photos - b[0].photos);
  const rush = (Array.isArray(r.rush) ? r.rush : TURNAROUND.rush).flatMap(o => {
    const days = whole(o?.days, 30), id = String(o?.id ?? "").replace(/[^\w-]/g, "").slice(0, 30);
    if (days === null || !id) return [];
    const prices = Array.isArray(o.prices) ? o.prices : [];
    return [{ id, name: String(o.name ?? "").trim().slice(0, 40) || id, desc: String(o.desc ?? "").trim().slice(0, 80), days, prices: order.map(([, i]) => { const p = prices[i] == null || prices[i] === "" as unknown ? null : whole(prices[i], 1e10); return p ? p : null; }) }];
  }).slice(0, 6);
  const holidays = [...new Set((Array.isArray(r.holidays) ? r.holidays : []).map(String).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort().slice(0, 200);
  return { tiers: order.map(([t]) => t), rush, holidays };
}
/** The package size for this many edited photos: the smallest that covers them, else the largest. */
export const tierFor = (t: Turnaround, count: number) => { const i = t.tiers.findIndex(x => count <= x.photos); return i < 0 ? t.tiers.length - 1 : i; };
/** Jakarta calendar date of a moment. */
export const jakartaDate = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Asia/Jakarta" });
/** The date `n` working days after `ymd`, skipping Saturdays, Sundays and holidays. n = 0: that day, or the next working day. */
export function addWorkdays(ymd: string, n: number, holidays: string[] = []): string {
  const off = new Set(holidays), d = new Date(`${ymd}T00:00:00Z`);
  const working = () => d.getUTCDay() % 6 !== 0 && !off.has(d.toISOString().slice(0, 10));
  if (n <= 0) { while (!working()) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }
  for (let left = n; left > 0;) { d.setUTCDate(d.getUTCDate() + 1); if (working()) left--; }
  return d.toISOString().slice(0, 10);
}
/** When the client finished choosing (Edit, and RAW when the package has RAW), or null. */
export const selectionDoneAt = (g: Pick<Gallery, "rawSelectionLimit" | "previewSubmittedAt" | "rawSubmittedAt">) => (Number(g.rawSelectionLimit) || 0) > 0 ? g.rawSubmittedAt : g.previewSubmittedAt;
/** Priority can be taken until the edits are out, and dropped only before editing starts. */
export const rushOpen = (g: Pick<Gallery, "phase" | "rawSelectionLimit" | "previewSubmittedAt" | "rawSubmittedAt">, cancel = false) =>
  !!selectionDoneAt(g) && (cancel ? ["Preview", "Client Selection"] : ["Preview", "Client Selection", "Editing Progress"]).includes(g.phase);
/** The edit timeline for the client: standard range from submit, the priority options for their package size, and the one taken. */
export function editEstimate(g: Gallery, t: Turnaround, now = new Date()) {
  const done = selectionDoneAt(g);
  if (!done || !t.tiers.length) return null;
  const count = g.previewPhotos.filter(p => p.selected).length, tier = t.tiers[tierFor(t, count)], start = jakartaDate(done);
  const today = jakartaDate(now.toISOString());
  const offers = t.rush.flatMap(o => { const price = o.prices[tierFor(t, count)]; return price ? [{ id: o.id, name: o.name, desc: o.desc, days: o.days, price, due: addWorkdays(today < start ? start : today, o.days, t.holidays) }] : []; });
  return { count, tier, start, from: addWorkdays(start, tier.minDays, t.holidays), to: addWorkdays(start, tier.maxDays, t.holidays), offers, rush: g.rush ?? null };
}

export type Photo = { id: string; name: string; section: string | null; thumbnailUrl: string; url: string; selected?: boolean; rawSelected?: boolean; note?: string };
export type Revision = { id: string; text: string; photoNotes: { name: string; note: string }[]; status: "Open" | "Resolved"; createdAt: string };
export type Addon = { id: string; photos: number | null; price: number | null; custom?: boolean; at: string };
/** The project brief, usually filled by Photo Planner, so a project never has to be typed twice. */
export type ProjectPlan = { source: "planner" | "manual"; propertyType?: string; propertyName?: string; size?: string; areas?: string[]; details?: string; estimatedPhotos?: number; packageName?: string; packagePrice?: string };
/* ---------- Video: own flow, no preview/selection: Draft → (1 revision) → Approved → Final ---------- */
export type VideoNote = { id: string; t: number | null; text: string; at: string };
export type VideoVersion = { id: string; url: string; at: string; notes: VideoNote[]; decidedAt?: string | null };
export type VideoStatus = "review" | "revision" | "approved" | "final";
export type Video = {
  id: string; title: string; orientation: "landscape" | "portrait";
  versions: VideoVersion[]; status: VideoStatus;
  /** How many revision rounds the client may ask for (FORIOR: 1). */ maxRevisions: number;
  approvedAt?: string | null; finalUrl?: string; finalAt?: string | null; createdAt: string;
};
export const VIDEO_STATUS: Record<VideoStatus, string> = { review: "Menunggu review", revision: "Revisi diminta", approved: "Disetujui", final: "Final" };
export const revisionsUsed = (v: Video) => Math.max(0, v.versions.length - 1) + (v.status === "revision" ? 1 : 0);
export const revisionsLeft = (v: Video) => Math.max(0, (v.maxRevisions ?? 1) - revisionsUsed(v));

export type Gallery = {
  id: string; slug: string; title: string; projectName?: string;
  client: { company?: string; contact?: string; whatsapp?: string; email?: string };
  phase: Phase; selectionLimit: number; rawSelectionLimit: number;
  previewFolderUrl: string; previewPhotos: Photo[]; previewSubmittedAt: string | null; rawSubmittedAt: string | null;
  draftFolderUrl: string; draftPhotos: Photo[]; draftApprovedAt: string | null;
  revisionFolderUrl: string; revisionPhotos: Photo[]; revisions: Revision[];
  finalFolderUrl: string; finalPhotos: Photo[];
  selectByDate: string; feedbackByDate: string; downloadExpiry: string;
  quotaAddons?: Addon[]; notes?: string; createdAt: string; importedFrom?: string; importedAt?: string;
  /** Planned shoot, local time "YYYY-MM-DDTHH:mm". */ shootDate?: string; plan?: ProjectPlan;
  videos?: Video[];
  /** Thread code: PH foto, VID video, FULL foto + video, DRO drone. */ kind?: ProjectKind;
  /** Shoot city as typed (its 3-letter code comes from cityCode). */ city?: string;
  /** Google Maps link to the property, as pasted (see mapsLink). */ mapsUrl?: string;
  /** The project's Discord thread; notifications go there through the bot. */ discord?: DiscordThread;
  /** When the client was sent each stage's WhatsApp message through the gateway (ISO time). */ waSent?: Partial<Record<WaStage, string>>;
  /** Its portfolio on showcase.forior.id: Firestore doc id, page URL, and the Drive photo → Firebase copy already made. */ showcase?: { id: string; at: string; url: string; files: Record<string, string> };
  /** Set when the DP is paid and the shoot date is known (Jadwal Shoot shows it as confirmed). */ shootConfirmedAt?: string;
  /** Paid priority edit the client took after choosing; `due` is the Jakarta date it is promised for. */ rush?: Rush | null;
};
export type Rush = { id: string; name: string; days: number; price: number; at: string; due: string };
export const PROJECT_KINDS = ["PH", "VID", "FULL", "DRO"] as const;
export type ProjectKind = (typeof PROJECT_KINDS)[number];
export const KIND_LABEL: Record<ProjectKind, string> = { PH: "Foto", VID: "Video", FULL: "Foto + Video", DRO: "Drone" };
export type DiscordThread = { id: string; name: string; guild?: string };

/** Where a video link plays: Drive and YouTube/Vimeo embed; anything else opens in a new tab. */
export function videoSource(url: string): { kind: "drive" | "youtube" | "vimeo" | "link"; embed: string | null } {
  const u = String(url || "").trim();
  let m = /drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]{10,})/.exec(u);
  if (m) return { kind: "drive", embed: `https://drive.google.com/file/d/${m[1]}/preview` };
  m = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/.exec(u);
  if (m) return { kind: "youtube", embed: `https://www.youtube.com/embed/${m[1]}?enablejsapi=1&rel=0&playsinline=1` };
  m = /vimeo\.com\/(?:video\/)?(\d{6,})(?:\/([\da-f]{6,}))?/.exec(u);
  if (m) return { kind: "vimeo", embed: `https://player.vimeo.com/video/${m[1]}${m[2] ? `?h=${m[2]}` : ""}` };
  return { kind: "link", embed: null };
}
/** 65 → "1:05", 3725 → "1:02:05". */
export const fmtTime = (t: number) => { const s = Math.max(0, Math.round(t)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, "0"); return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`; };
/** "1:05" / "01:05" / "1.05" / "1:02:05" → seconds; null when it is not a time. */
export function parseTime(text: string): number | null {
  const m = /^\s*(?:(\d{1,2})[:.])?(\d{1,3})[:.](\d{2})\s*$/.exec(String(text || ""));
  if (!m || Number(m[3]) > 59) return null;
  return (Number(m[1] ?? 0) * 3600) + Number(m[2]) * 60 + Number(m[3]);
}

/* Admin edits (Hub). */
export function addVideo(g: Gallery, input: { id: string; title: string; orientation: Video["orientation"]; url: string; maxRevisions?: number }, now = new Date()): Gallery {
  const at = now.toISOString();
  const v: Video = { id: input.id, title: input.title.trim() || "Video", orientation: input.orientation, versions: [{ id: `${input.id}-v1`, url: input.url.trim(), at, notes: [] }], status: "review", maxRevisions: input.maxRevisions ?? 1, createdAt: at };
  return { ...g, videos: [...(g.videos ?? []), v] };
}
const mapVideo = (g: Gallery, id: string, f: (v: Video) => Video): Gallery => ({ ...g, videos: (g.videos ?? []).map(v => (v.id === id ? f(v) : v)) });
/** Next version after the client asked for a revision. */
export const addVideoVersion = (g: Gallery, id: string, url: string, now = new Date()) => mapVideo(g, id, v => ({ ...v, status: "review", versions: [...v.versions, { id: `${v.id}-v${v.versions.length + 1}`, url: url.trim(), at: now.toISOString(), notes: [] }] }));
export const setVideoFinal = (g: Gallery, id: string, url: string, now = new Date()) => mapVideo(g, id, v => ({ ...v, status: "final", approvedAt: v.approvedAt ?? now.toISOString(), finalUrl: url.trim(), finalAt: now.toISOString() }));
export const editVideo = (g: Gallery, id: string, patch: Partial<Pick<Video, "title" | "orientation" | "maxRevisions">>) => mapVideo(g, id, v => ({ ...v, ...patch }));
export const removeVideo = (g: Gallery, id: string): Gallery => ({ ...g, videos: (g.videos ?? []).filter(v => v.id !== id) });
/** Replace the link of the version under review (a wrong link), keeping the client's notes. */
export const replaceVideoLink = (g: Gallery, id: string, url: string) => mapVideo(g, id, v => ({ ...v, versions: v.versions.map((x, i) => (i === v.versions.length - 1 ? { ...x, url: url.trim() } : x)) }));
/** A project with videos but no photo folder shows only the video steps. */
export const isVideoOnly = (g: Gallery) => (g.videos?.length ?? 0) > 0 && !g.previewFolderUrl && !g.previewPhotos.length && !g.draftPhotos.length && !g.finalPhotos.length;
/** One line for cards: what the videos need. */
export function videoSummary(g: Gallery): { text: string; tone: "amber" | "purple" | "green" } | null {
  const vs = g.videos ?? []; if (!vs.length) return null;
  const n = (s: VideoStatus) => vs.filter(v => v.status === s).length;
  if (n("revision")) return { text: `Video · ${n("revision")} revisi diminta`, tone: "amber" };
  if (n("approved")) return { text: `Video · ${n("approved")} perlu file final`, tone: "amber" };
  if (n("review")) return { text: `Video · ${n("review")} menunggu review`, tone: "purple" };
  return { text: "Video · semua final", tone: "green" };
}
export type FolderType = "preview" | "draft" | "revision" | "final";

export const daysFromNow = (n: number, now = new Date()) => new Date(now.getTime() + n * 864e5).toISOString().slice(0, 10);
export const driveThumb = (id: string, size: number) => `https://drive.google.com/thumbnail?id=${id}&sz=w${size}`;

export function slugify(text: string): string {
  return String(text || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "galeri";
}

/** Appends -2, -3, … until the slug is not taken. */
export function uniqueSlug(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

export function newGallery(input: { id: string; slug: string; title: string; projectName?: string; client?: Gallery["client"]; selectionLimit?: number; rawSelectionLimit?: number; previewFolderUrl?: string; notes?: string }, now = new Date()): Gallery {
  return {
    id: input.id, slug: input.slug, title: input.title || "Project", projectName: input.projectName ?? "",
    client: input.client ?? {}, phase: "Preview",
    selectionLimit: Math.max(0, Number(input.selectionLimit) || 0), rawSelectionLimit: Math.max(0, Number(input.rawSelectionLimit) || 0),
    previewFolderUrl: input.previewFolderUrl ?? "", previewPhotos: [], previewSubmittedAt: null, rawSubmittedAt: null,
    draftFolderUrl: "", draftPhotos: [], draftApprovedAt: null, revisionFolderUrl: "", revisionPhotos: [], revisions: [],
    finalFolderUrl: "", finalPhotos: [],
    selectByDate: daysFromNow(7, now), feedbackByDate: daysFromNow(14, now), downloadExpiry: daysFromNow(30, now),
    quotaAddons: [], notes: input.notes ?? "", createdAt: now.toISOString()
  };
}

/** Turns Drive files into gallery photos, keeping the client's picks and notes across folder reloads. */
export function photosFrom(files: { id: string; name?: string; section?: string | null }[], prior: Photo[] = []): Photo[] {
  const old = new Map(prior.map(p => [p.id, p]));
  return files.map((f, i) => ({
    id: f.id, name: f.name || `Photo ${String(i + 1).padStart(2, "0")}`, section: f.section || null,
    thumbnailUrl: driveThumb(f.id, 400), url: driveThumb(f.id, 1600),
    selected: old.get(f.id)?.selected || false, rawSelected: old.get(f.id)?.rawSelected || false, note: old.get(f.id)?.note || ""
  }));
}

export function withFolder(g: Gallery, type: FolderType, folderUrl: string, files: { id: string; name?: string; section?: string | null }[]): Gallery {
  if (type === "preview") return { ...g, previewFolderUrl: folderUrl, previewPhotos: photosFrom(files, g.previewPhotos) };
  if (type === "draft") return { ...g, draftFolderUrl: folderUrl, draftPhotos: photosFrom(files) };
  if (type === "final") return { ...g, finalFolderUrl: folderUrl, finalPhotos: photosFrom(files) };
  return { ...g, revisionFolderUrl: folderUrl, revisionPhotos: photosFrom(files) };
}

/** Admin moves the gallery through the workflow. Going back to Preview reopens the client's selection (picks are kept). */
export function setPhase(g: Gallery, phase: string): Gallery {
  const next = (PHASES as readonly string[]).includes(phase) ? (phase as Phase) : "Preview";
  return next === "Preview" ? { ...g, phase: next, previewSubmittedAt: null, rawSubmittedAt: null } : { ...g, phase: next };
}

export function groupBySection(photos: Photo[] = []): { section: string | null; items: Photo[] }[] {
  const groups: { section: string | null; items: Photo[] }[] = [];
  for (const p of photos) {
    const key = p.section || null;
    const last = groups.find(x => x.section === key);
    if (last) last.items.push(p); else groups.push({ section: key, items: [p] });
  }
  return groups;
}

/** What the public link may see: everything except internal notes. */
export const forClient = (g: Gallery) => { const { notes: _notes, ...rest } = g; return rest; };

export type ClientAction =
  | { action: "photo"; photoId: string; selected?: boolean; rawSelected?: boolean; note?: string }
  | { action: "draft-note" | "revision-note"; photoId: string; note: string }
  | { action: "addon"; photos?: number; custom?: boolean }
  | { action: "rush"; id: string | null }
  | { action: "submit" | "submit-raw" | "approve" }
  | { action: "revision"; text?: string }
  | { action: "video-note"; videoId: string; text: string; t?: number | null }
  | { action: "video-note-del"; videoId: string; noteId: string }
  | { action: "video-revision" | "video-approve"; videoId: string };

export class DeliveryError extends Error { code: string; constructor(code: string, message: string) { super(message); this.code = code; } }

/** Applies one action from the client's gallery page. Throws DeliveryError when the rules forbid it. */
export function applyClientAction(g: Gallery, a: ClientAction, makeId: () => string, now = new Date(), packages: AddonPackage[] = ADDON_PACKAGES, turnaround: Turnaround = TURNAROUND): Gallery {
  const at = now.toISOString();
  switch (a.action) {
    case "photo": {
      const rawOp = a.rawSelected !== undefined;
      if (rawOp ? g.rawSubmittedAt : g.previewSubmittedAt) throw new DeliveryError("locked", rawOp ? "Pilihan RAW sudah dikirim." : "Pilihan sudah dikirim.");
      const photo = g.previewPhotos.find(p => p.id === a.photoId);
      if (!photo) throw new DeliveryError("not_found", "Foto tidak ditemukan.");
      const limit = Number(g.selectionLimit) || 0, rawLimit = Number(g.rawSelectionLimit) || 0;
      if (a.selected === true && limit > 0 && !photo.selected && g.previewPhotos.filter(p => p.selected).length >= limit) throw new DeliveryError("limit", `Batas paket tercapai. Maksimal ${limit} foto.`);
      if (a.rawSelected === true && rawLimit > 0 && !photo.rawSelected && g.previewPhotos.filter(p => p.rawSelected).length >= rawLimit) throw new DeliveryError("raw_limit", `Batas RAW tercapai. Maksimal ${rawLimit} foto.`);
      const patch: Partial<Photo> = {};
      // Edit and RAW picks are mutually exclusive.
      if (a.selected !== undefined) { patch.selected = !!a.selected; if (a.selected) patch.rawSelected = false; }
      if (a.rawSelected !== undefined) { patch.rawSelected = !!a.rawSelected; if (a.rawSelected) patch.selected = false; }
      if (a.note !== undefined) patch.note = String(a.note).slice(0, 1000);
      return { ...g, previewPhotos: g.previewPhotos.map(p => (p.id === a.photoId ? { ...p, ...patch } : p)) };
    }
    case "draft-note":
    case "revision-note": {
      if (g.draftApprovedAt) throw new DeliveryError("locked", "Sudah disetujui.");
      const key = a.action === "draft-note" ? "draftPhotos" : "revisionPhotos";
      return { ...g, [key]: g[key].map(p => (p.id === a.photoId ? { ...p, note: String(a.note).slice(0, 1000) } : p)) };
    }
    case "addon": {
      if (g.previewSubmittedAt) throw new DeliveryError("locked", "Pilihan sudah dikirim.");
      if (a.custom) return { ...g, selectionLimit: 0, quotaAddons: [...(g.quotaAddons ?? []), { id: makeId(), custom: true, photos: null, price: null, at }] };
      const pkg = packages.find(p => p.photos === Number(a.photos));
      if (!pkg) throw new DeliveryError("input", "Paket tidak valid.");
      return { ...g, selectionLimit: (Number(g.selectionLimit) || 0) + pkg.photos, quotaAddons: [...(g.quotaAddons ?? []), { id: makeId(), photos: pkg.photos, price: pkg.price, at }] };
    }
    case "rush": {
      if (!a.id) {
        if (!g.rush) return g;
        if (!rushOpen(g, true)) throw new DeliveryError("locked", "Editing sudah berjalan. Hubungi admin untuk membatalkan prioritas.");
        return { ...g, rush: null };
      }
      if (!rushOpen(g)) throw new DeliveryError("locked", selectionDoneAt(g) ? "Prioritas edit sudah tidak bisa diambil di tahap ini." : "Kirim pilihan foto dulu.");
      if (g.rush && !rushOpen(g, true)) throw new DeliveryError("locked", "Editing sudah berjalan. Hubungi admin untuk mengganti prioritas.");
      const o = editEstimate(g, turnaround, now)?.offers.find(x => x.id === a.id);
      if (!o) throw new DeliveryError("input", "Pilihan prioritas tidak tersedia untuk paket ini.");
      return { ...g, rush: { id: o.id, name: o.name, days: o.days, price: o.price, at, due: o.due } };
    }
    case "submit":
      // With a RAW quota the client stays in Preview for the RAW step; otherwise selection is done.
      return (Number(g.rawSelectionLimit) || 0) > 0 ? { ...g, previewSubmittedAt: at } : { ...g, previewSubmittedAt: at, phase: "Client Selection" };
    case "submit-raw":
      if (!g.previewSubmittedAt) throw new DeliveryError("order", "Pilih foto Edit dulu.");
      return { ...g, rawSubmittedAt: at, phase: "Client Selection" };
    case "approve":
      return { ...g, draftApprovedAt: at, phase: "Done" };
    case "revision": {
      const photoNotes = [...g.draftPhotos, ...g.revisionPhotos].filter(p => p.note).map(p => ({ name: p.name, note: p.note! }));
      const rev: Revision = { id: makeId(), text: String(a.text ?? "").slice(0, 4000), photoNotes, status: "Open", createdAt: at };
      return { ...g, revisions: [...g.revisions, rev], draftApprovedAt: null, phase: "Revision" };
    }
    case "video-note":
    case "video-note-del":
    case "video-revision":
    case "video-approve": {
      const v = (g.videos ?? []).find(x => x.id === a.videoId);
      if (!v) throw new DeliveryError("not_found", "Video tidak ditemukan.");
      if (v.status !== "review") throw new DeliveryError("locked", v.status === "revision" ? "Revisi sedang dikerjakan." : "Video sudah disetujui.");
      const cur = v.versions[v.versions.length - 1];
      const put = (next: Video) => mapVideo(g, v.id, () => next);
      const withNotes = (notes: VideoNote[]) => ({ ...v, versions: v.versions.map(x => (x.id === cur.id ? { ...x, notes } : x)) });
      if (a.action === "video-note") {
        const text = String(a.text ?? "").trim().slice(0, 1000);
        if (!text) throw new DeliveryError("input", "Catatan masih kosong.");
        if (cur.notes.length >= 60) throw new DeliveryError("limit", "Catatan sudah terlalu banyak untuk satu video.");
        const t = a.t == null ? null : Math.round(Number(a.t));
        if (t !== null && !(t >= 0 && t <= 36000)) throw new DeliveryError("input", "Waktu catatan tidak valid.");
        return put(withNotes([...cur.notes, { id: makeId(), t, text, at }].sort((x, y) => (x.t ?? 1e9) - (y.t ?? 1e9))));
      }
      if (a.action === "video-note-del") return put(withNotes(cur.notes.filter(n => n.id !== a.noteId)));
      if (a.action === "video-revision") {
        if (revisionsLeft(v) <= 0) throw new DeliveryError("limit", "Kesempatan revisi untuk video ini sudah terpakai. Hubungi admin untuk perubahan lain.");
        if (!cur.notes.length) throw new DeliveryError("input", "Tambahkan catatan revisi dulu.");
        return put({ ...v, status: "revision", versions: v.versions.map(x => (x.id === cur.id ? { ...x, decidedAt: at } : x)) });
      }
      return put({ ...v, status: "approved", approvedAt: at, versions: v.versions.map(x => (x.id === cur.id ? { ...x, decidedAt: at } : x)) });
    }
    default:
      throw new DeliveryError("input", "Aksi tidak dikenal.");
  }
}

/* ---------- Discord threads: one per project, in a channel per month ---------- */
/** Cities picked often; the form suggests these so the same city always gets the same code. */
export const CITIES = ["Jakarta", "Bogor", "Bandung", "Bekasi", "Depok", "Tangerang", "Tangerang Selatan", "Puncak", "Sukabumi", "Cianjur", "Bali", "Yogyakarta", "Semarang", "Surabaya", "Malang", "Lombok", "Labuan Bajo"];
/** Where the rule reads badly, the usual code wins. */
const CITY_OVERRIDE: Record<string, string> = { tangerang: "TGR", semarang: "SMG", yogyakarta: "JOG", jogja: "JOG", surabaya: "SBY", "labuan bajo": "LBJ" };
/**
 * City code, 3 letters: the first, middle and last consonant of the name (Bogor BGR, Jakarta JKT, Bandung BDG).
 * Two or more words: first + middle consonant of the first word, then the first consonant of the second (Tangerang Selatan TGS).
 * A name starting with a vowel keeps that letter first (Ubud UBD); too few consonants are filled with the last letter (Bali BLI).
 */
export function cityCode(city?: string): string {
  const name = String(city ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z ]/g, "").trim().replace(/\s+/g, " ");
  if (!name) return "";
  if (CITY_OVERRIDE[name]) return CITY_OVERRIDE[name];
  const cons = (w: string) => [w[0], ...w.slice(1).replace(/[aeiou ]/g, "")];
  const pick = (c: string[]) => [c[0], c[Math.floor((c.length - 1) / 2)], c[c.length - 1]];
  const words = name.split(" ");
  let out: string[];
  if (words.length > 1) { const c = cons(words[0]); out = [c[0], c.length > 2 ? c[Math.floor((c.length - 1) / 2)] : c[c.length - 1], cons(words[1])[0]]; }
  else { const c = cons(name); out = c.length >= 3 ? pick(c) : [...c, name[name.length - 1], name[name.length - 1]].slice(0, 3); }
  return out.join("").toUpperCase();
}
const BULAN = ["januari", "februari", "maret", "april", "mei", "juni", "juli", "agustus", "september", "oktober", "november", "desember"];
const BLN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const HARI = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const ymd = (d?: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d ?? ""); return m ? { y: +m[1], m: +m[2], d: +m[3] } : null; };
/** "[PH - Kam, 3 Des - BGR] Villa Kura Cisarua" (the team's naming); null without a shoot date. */
export function threadName(g: Pick<Gallery, "title" | "shootDate" | "kind" | "city">): string | null {
  const t = ymd(g.shootDate); if (!t) return null;
  const day = HARI[new Date(Date.UTC(t.y, t.m - 1, t.d)).getUTCDay()], code = cityCode(g.city);
  return cut(`[${g.kind ?? "PH"} - ${day}, ${t.d} ${BLN[t.m - 1]}${code ? ` - ${code}` : ""}] ${g.title}`, 100);
}
/** Month channel for a shoot date: category "Projects 2027" › #januari-2027. Before 2027 the team's old #project-desember channels are used. */
export function monthChannel(shootDate?: string): { category: string; name: string; legacy: string | null } | null {
  const t = ymd(shootDate); if (!t) return null;
  const b = BULAN[t.m - 1];
  return { category: `Projects ${t.y}`, name: `${b}-${t.y}`, legacy: t.y <= 2026 ? `project-${b}` : null };
}
/** A pasted Discord link (discord.com/channels/<server>/<channel or thread>[/<message>]) → server and thread id. */
export function parseThreadLink(link: string): { guild: string; id: string } | null {
  const m = /discord(?:app)?\.com\/channels\/(\d{15,21})\/(\d{15,21})(?:\/(\d{15,21}))?/.exec(String(link || ""));
  return m ? { guild: m[1], id: m[2] } : null;
}
export const threadUrl = (t: DiscordThread) => `https://discord.com/channels/${t.guild ?? "@me"}/${t.id}`;

/* ---------- Discord: one message per client action worth telling the team about ---------- */
export const DISCORD_WEBHOOK = /^https:\/\/(?:canary\.|ptb\.)?(?:discord|discordapp)\.com\/api\/webhooks\/\d{5,}\/[\w-]{20,}$/;
type Embed = { title: string; url?: string; description: string; color: number; fields?: { name: string; value: string; inline?: boolean }[]; footer: { text: string }; timestamp: string };
const rp = (n: number) => `Rp${Math.round(n).toLocaleString("id-ID")}`;
const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
type Buttons = { type: 1; components: ({ type: 2; style: 5; label: string; url: string } | { type: 2; style: 1 | 2 | 3 | 4; label: string; custom_id: string })[] }[];
export type DiscordPayload = { content?: string; flags?: number; embeds?: Embed[]; components?: Buttons; allowed_mentions?: { parse: string[]; users: string[] } };
/** Link buttons under a message (webhooks send them with ?with_components=true). */
export const discordButtons = (links: { hub: string; client: string }): Buttons => [{ type: 1, components: [{ type: 2, style: 5, label: "Buka project", url: links.hub }, { type: 2, style: 5, label: "Halaman klien", url: links.client }] }];
/** Discord user IDs from Settings › Integrasi (IDs or <@id>, separated by anything), at most 5. */
export const discordMentions = (raw: unknown) => [...new Set(String(raw ?? "").match(/\d{15,21}/g) ?? [])].slice(0, 5);
export const DISCORD_MENTION_KEY = "discordMention";
/** The Discord server the bot creates project threads in ({ id, name }, Settings › Integrasi). */
export const DISCORD_GUILD_KEY = "discordGuild";
const dateId = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00Z`).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "");
/** "Min, 6 Des 2026 · 13:30" from the project's local "YYYY-MM-DDTHH:mm"; "" without a date. */
export function shootLabel(d?: string): string {
  const t = ymd(d); if (!t) return "";
  const hm = /T(\d{2}:\d{2})/.exec(d ?? "")?.[1];
  return `${HARI[new Date(Date.UTC(t.y, t.m - 1, t.d)).getUTCDay()]}, ${t.d} ${BLN[t.m - 1]} ${t.y}${hm ? ` · ${hm}` : ""}`;
}
/** Thread note and client WhatsApp when the admin moves the shoot. */
export const rescheduleDiscord = (from: string | undefined, g: Gallery, by: string) =>
  `📅 Jadwal shoot diubah oleh **${by}**: ${shootLabel(from) || "belum dijadwalkan"} → **${shootLabel(g.shootDate) || "belum dijadwalkan"}**`;
export const rescheduleWa = (g: Gallery, clientLink: string, cfg: WaTemplates = {}) => {
  const custom = waCustom(cfg, "resched");
  return custom ? fillWa(custom, { ...waBaseVars(g, clientLink), jadwal_shoot: shootLabel(g.shootDate) })
    : `${waHello(g.client?.contact)}\n\nJadwal pemotretannya sudah kami ganti jadi ${shootLabel(g.shootDate)} ya. Detailnya bisa dicek di sini:\n${clientLink}\n\nTerima kasih!`;
};
/** First message in a new project thread. */
/** A Google Maps link (share link or google.com/maps), else "" — only these are shown or linked. */
export const mapsLink = (u?: string) => { const v = String(u ?? "").trim(); return /^https:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs|g\.page|share\.google|maps\.google\.[a-z.]+|(www\.)?google\.[a-z.]+\/(maps|travel|search)|(www\.)?waze\.com|maps\.apple(\.com)?)(\/|\?|$)/i.test(v) && v.length <= 500 && !/[\s()<>]/.test(v) ? v : ""; };
export function discordProjectMessage(g: Gallery, links: { hub: string; client: string }, ping: string[] | "everyone" = []): DiscordPayload {
  const when = shootLabel(g.shootDate);
  const who = [g.client?.company, g.client?.contact].filter(Boolean).join(" · ");
  const lines = [[when && `Shoot **${when}**`, g.city, `${KIND_LABEL[g.kind ?? "PH"]} (${g.kind ?? "PH"})`].filter(Boolean).join(" · ")];
  if (who) lines.push(`Klien: ${who}`);
  const wa = waNumber(g), maps = mapsLink(g.mapsUrl);
  if (wa) lines.push(`WA PIC: [${g.client!.whatsapp!.replace(/[^\d+ -]/g, "").trim()}](https://wa.me/${wa})`);
  if (maps) lines.push(`📍 [Lokasi di Google Maps](${maps})`);
  // Mentioning someone in a thread adds them to it, so the whole team gets its notifications.
  const content = ping === "everyone" ? "@everyone" : ping.map(id => `<@${id}>`).join(" ");
  return { ...(content ? { content, allowed_mentions: ping === "everyone" ? { parse: ["everyone"], users: [] } : { parse: [], users: ping } } : {}), embeds: [{ title: cut(`📁 Project baru · ${g.title}`, 250), url: links.hub, description: lines.join("\n"), color: 0x8756e8, footer: { text: "FORIOR Workspace · Projects" }, timestamp: new Date().toISOString() }], components: discordButtons(links) };
}
/** Channel webhooks only take link buttons, so the bot-only "send" buttons are dropped on the fallback. */
const linkOnly = (c?: Buttons) => c?.map(row => ({ ...row, components: row.components.filter(b => b.style === 5) })).filter(row => row.components.length);
/** Sends to the project's thread through the bot when it has one, else to the channel webhook (#lobby). Never throws. */
export async function sendDiscord(payload: DiscordPayload, to: { thread?: string | null; bot?: string | null; webhook?: string | null }, f: typeof fetch = fetch): Promise<"thread" | "webhook" | null> {
  try {
    if (to.thread && to.bot) {
      // Posting into an archived thread re-opens it.
      const r = await f(`https://discord.com/api/v10/channels/${to.thread}/messages`, { method: "POST", headers: { Authorization: `Bot ${to.bot}`, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      if (r.ok) return "thread";
      console.error("discord bot", r.status, await r.text().catch(() => ""));
    }
    if (to.webhook && DISCORD_WEBHOOK.test(to.webhook)) {
      const r = await f(`${to.webhook}?with_components=true`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "FORIOR Workspace", ...payload, components: linkOnly(payload.components) }) });
      if (r.ok) return "webhook";
      console.error("discord webhook", r.status, await r.text().catch(() => ""));
    }
  } catch (e) { console.error("discord", e); }
  return null;
}
export type WaStage = "preview" | "draft" | "revision" | "final";
/** Whether this stage's automatic WhatsApp is still to go out: once per stage, and for revisions once per round (after the client's latest request). */
export const waDue = (g: Gallery, stage: WaStage) => {
  const sent = g.waSent?.[stage];
  if (stage !== "revision") return !sent;
  const asked = g.revisions.reduce((m, r) => (r.createdAt > m ? r.createdAt : m), "");
  return !sent || sent < asked;
};
/** The client's WhatsApp number in international form (0812… → 62812…), or "" when missing. */
export const waNumber = (g: Gallery) => { const n = String(g.client?.whatsapp || "").replace(/[^0-9]/g, "").replace(/^0/, "62"); return n.length >= 8 ? n : ""; };
/** The message for the client at this stage (preview: pick, draft: review, final: download), with its deadline. Chatty on purpose: an admin sends it by hand. */
/** The client link for a photo stage: `?v=draft` makes its link preview that stage's photo instead of an open invoice's card. */
export const stageLink = (clientLink: string, stage: WaStage) => `${clientLink}${clientLink.includes("?") ? "&" : "?"}v=${stage}`;
export function waText(g: Gallery, clientLink: string, stage: WaStage, cfg: WaTemplates = {}): string {
  const custom = waCustom(cfg, stage);
  if (custom) return fillWa(custom, { ...waBaseVars(g, stageLink(clientLink, stage)), batas_pilih: dateId(g.selectByDate), batas_revisi: dateId(g.feedbackByDate), link_aktif_sampai: dateId(g.downloadExpiry) });
  const by = (d: string, w: string) => (dateId(d) ? ` ${w} ${dateId(d)}` : "");
  return `${waHello(g.client?.contact)}\n\n${{
    preview: `Foto preview-nya sudah bisa dilihat ya 😊 Silakan pilih foto-foto favoritnya${by(g.selectByDate, "sebelum")} di sini:`,
    draft: `Hasil editnya sudah jadi nih 🙌 Boleh dicek dulu ya. Kalau ada yang mau direvisi, tinggal kasih catatan${by(g.feedbackByDate, "sebelum")} di sini:`,
    revision: "Revisinya sudah selesai nih 🙌 Boleh dicek lagi ya. Kalau sudah oke tinggal klik setuju, kalau masih ada yang perlu diubah kasih catatan di sini:",
    final: `Foto final-nya sudah siap diunduh 🎉 Link-nya aktif${by(g.downloadExpiry, "sampai") || " untuk sementara"}, jangan lupa disimpan ya:`
  }[stage]}\n${stageLink(clientLink, stage)}\n\nKalau ada pertanyaan, kabari aja ya.`;
}
/** "Halo Kak Emrand," — keeps a greeting the admin already typed ("Bu Rina", "Pak Andi"). */
export const waHello = (name?: string) => { const n = (name ?? "").trim(); return !n ? "Halo," : /^(kak|bu|ibu|pak|bapak|mas|mbak)\b/i.test(n) ? `Halo ${n},` : `Halo Kak ${n},`; };
/** wa.me link with that message (opens WhatsApp for the admin to send); null without a number. */
export const waLink = (g: Gallery, clientLink: string, stage: WaStage, cfg: WaTemplates = {}): string | null => (waNumber(g) ? `https://wa.me/${waNumber(g)}?text=${encodeURIComponent(waText(g, clientLink, stage, cfg))}` : null);
/** Sends a WhatsApp text through Fonnte (the workspace's gateway). Returns null when sent, else Fonnte's reason. */
export async function fonnteSend(token: string, target: string, message: string, f: typeof fetch = fetch): Promise<string | null> {
  try {
    const r = await f("https://api.fonnte.com/send", { method: "POST", headers: { Authorization: token }, body: new URLSearchParams({ target, message, countryCode: "62" }) });
    const data = await r.json().catch(() => ({}));
    return r.ok && data?.status === true ? null : String(data?.reason ?? `HTTP ${r.status}`);
  } catch (e) { return e instanceof Error ? e.message : String(e); }
}
/** Client WhatsApp only goes out 08:00–21:30 WIB. Returns the next 08:00 WIB when `now` is outside that, else null. */
export function waQuietUntil(now: Date): Date | null {
  const wib = new Date(now.getTime() + 7 * 3600_000), m = wib.getUTCHours() * 60 + wib.getUTCMinutes();
  if (m >= 8 * 60 && m < 21 * 60 + 30) return null;
  return new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate() + (m >= 8 * 60 ? 1 : 0), 1)); // 01:00 UTC = 08:00 WIB
}
type Sql = (s: TemplateStringsArray, ...v: unknown[]) => PromiseLike<unknown>;
/** Sends a client WhatsApp now, or outside sending hours queues it for 08:00 WIB (private.wa_queue, flushed by the gcal cron).
 *  `err` is Fonnte's reason when sending failed; `later` is the queued send time. */
export async function waDeliver(sql: Sql, ws: string, token: string, target: string, message: string, now = new Date(), f: typeof fetch = fetch): Promise<{ err: string | null; later: Date | null }> {
  const later = waQuietUntil(now);
  if (!later) return { err: await fonnteSend(token, target, message, f), later: null };
  await sql`insert into private.wa_queue (workspace_id, target, message, send_at) values (${ws}::uuid, ${target}, ${message}, ${later.toISOString()}::timestamptz)`;
  return { err: null, later };
}
export type DiscordStage = "editing" | "preview" | "draft" | "revision" | "final";
/** Team message for the editor's steps: started editing (FYI, no ping); preview, draft or final ready (ping the admin, client link on its own line to copy).
 *  With `sendRowId` (WhatsApp gateway set up, message goes through the bot) the WhatsApp button sends from the server; otherwise it opens wa.me. */
export function discordPhaseMessage(g: Gallery, stage: DiscordStage, links: { hub: string; client: string }, mentions: string[], editor = "", sendRowId = "", cfg: WaTemplates = {}): DiscordPayload {
  const who = [g.client?.company, g.client?.contact].filter(Boolean).join(" · ");
  if (stage === "editing") {
    const n = g.previewPhotos.filter(p => p.selected).length;
    const line = [`**${cut(g.title, 120)}**`, who && cut(who, 120), n ? `${n} foto pilihan` : ""].filter(Boolean).join(" · ");
    return { content: `✂️ ${editor ? `**${cut(editor, 60)}** mulai` : "Mulai"} edit foto — status **Editing Progress**.\n${line}`, flags: 4, components: discordButtons(links), allowed_mentions: { parse: [], users: [] } };
  }
  const t = {
    preview: { n: g.previewPhotos.length, until: g.selectByDate, head: "🖼️ Foto **preview** siap dikirim ke klien untuk dipilih.", by: "pilih sampai" },
    draft: { n: g.draftPhotos.length, until: g.feedbackByDate, head: "📤 Foto **draft** siap dikirim ke klien untuk review.", by: "review sampai" },
    revision: { n: g.revisionPhotos.length, until: g.feedbackByDate, head: "🔁 Hasil **revisi** siap dikirim ke klien untuk review ulang.", by: "review sampai" },
    final: { n: g.finalPhotos.length, until: g.downloadExpiry, head: "📦 File **final** sudah siap diunduh klien.", by: "unduhan sampai" }
  }[stage];
  const until = dateId(t.until), ping = mentions.map(id => `<@${id}>`).join(" ");
  const lines = [
    `${ping ? `${ping} ` : ""}${t.head}`,
    [`**${cut(g.title, 120)}**`, who && cut(who, 120), t.n ? `${t.n} foto ${stage}` : "", until ? `${t.by} ${until}` : ""].filter(Boolean).join(" · "),
    "", "Link untuk klien:", stageLink(links.client, stage)
  ];
  // flags 4 = no link preview, so the message stays short and the link is easy to copy.
  const buttons = discordButtons(links), wa = waLink(g, links.client, stage, cfg);
  if (wa && sendRowId) buttons[0].components.push({ type: 2, style: 1, label: "Kirim WA ke klien", custom_id: `wa:${sendRowId}:${stage}` });
  else if (wa && wa.length <= 512) buttons[0].components.push({ type: 2, style: 5, label: "Kirim WA ke klien", url: wa }); // Discord refuses button URLs over 512 chars
  return { content: lines.join("\n"), flags: 4, components: buttons, allowed_mentions: { parse: [], users: mentions } };
}
/** The Discord message for a client action, or null for actions the team need not hear about (picks, notes). */
export function discordMessage(before: Gallery, after: Gallery, a: ClientAction, links: { hub: string; client: string }, now = new Date()): DiscordPayload | null {
  let head = "", color = 0x8756e8; const lines: string[] = [];
  const picked = after.previewPhotos.filter(p => p.selected).length, limit = Number(after.selectionLimit) || 0;
  switch (a.action) {
    case "submit":
      // Edit + RAW picks are one package: with a RAW quota the single message goes out on submit-raw.
      if ((Number(after.rawSelectionLimit) || 0) > 0) return null;
      head = "📸 Klien mengirim pilihan foto"; lines.push(`**${picked}** foto Edit dipilih${limit ? ` dari kuota ${limit}` : ""}.`, "Siap masuk editing.");
      break;
    case "submit-raw":
      head = "📸 Klien mengirim pilihan foto";
      lines.push(`**${picked}** foto Edit${limit ? ` (kuota ${limit})` : ""} · **${after.previewPhotos.filter(p => p.rawSelected).length}** foto RAW${after.rawSelectionLimit ? ` (kuota ${after.rawSelectionLimit})` : ""}.`, "Pemilihan selesai, siap masuk editing."); break;
    case "addon": {
      const ad = (after.quotaAddons ?? [])[(after.quotaAddons ?? []).length - 1]; color = 0xf59e0b;
      head = "➕ Klien menambah kuota foto edit";
      lines.push(ad?.custom ? "**Bebas pilih** — jumlah & harga perlu dikonfirmasi admin." : `**+${ad?.photos} foto** · tagihan tambahan **${rp(ad?.price ?? 0)}** (dibayar di akhir).`);
      if (!ad?.custom) lines.push(`Kuota sekarang ${limit} foto.`);
      break;
    }
    case "rush":
      color = 0xef4444;
      if (!after.rush) { if (!before.rush) return null; head = "⏱️ Klien membatalkan prioritas edit"; lines.push(`**${before.rush.name}** dibatalkan, kembali ke durasi standar.`); break; }
      head = "⏱️ Klien mengambil prioritas edit";
      lines.push(`**${after.rush.name}** · tagihan tambahan **${rp(after.rush.price)}** (dibayar di akhir).`, `Target selesai: **${new Date(`${after.rush.due}T00:00:00Z`).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}**.`);
      break;
    case "approve": head = "✅ Klien menyetujui hasil edit foto"; color = 0x16a36a; lines.push("Siapkan dan pasang foto final."); break;
    case "revision": {
      const r = after.revisions[after.revisions.length - 1]; head = "✏️ Klien minta revisi foto"; color = 0xf59e0b;
      if (r?.text) lines.push(`> ${cut(r.text, 500).replace(/\n/g, "\n> ")}`);
      (r?.photoNotes ?? []).slice(0, 10).forEach(n => lines.push(`• **${cut(n.name, 60)}** — ${cut(n.note, 200)}`));
      if ((r?.photoNotes.length ?? 0) > 10) lines.push(`…dan ${(r!.photoNotes.length) - 10} catatan lain.`);
      break;
    }
    case "video-revision":
    case "video-approve": {
      const v = (after.videos ?? []).find(x => x.id === a.videoId); if (!v) return null;
      const ver = v.versions[v.versions.length - 1], label = v.versions.length === 1 ? "Draft" : `Revisi ${v.versions.length - 1}`;
      if (a.action === "video-approve") { head = `✅ Klien menyetujui video · ${v.title}`; color = 0x16a36a; lines.push(`${label} disetujui. Pasang link file final.`); break; }
      head = `🎬 Klien minta revisi video · ${v.title}`; color = 0xf59e0b; lines.push(`${label} · ${ver.notes.length} catatan:`);
      ver.notes.slice(0, 15).forEach(n => lines.push(`\`${n.t !== null ? fmtTime(n.t) : "—"}\` ${cut(n.text, 200)}`));
      if (ver.notes.length > 15) lines.push(`…dan ${ver.notes.length - 15} catatan lain.`);
      break;
    }
    default: return null;
  }
  void before;
  const who = [after.client?.company, after.client?.contact].filter(Boolean).join(" · ");
  return { embeds: [{ title: cut(`${after.title} — ${head}`, 250), url: links.hub, description: cut(lines.join("\n"), 3900), color, ...(who ? { fields: [{ name: "Klien", value: cut(who, 200), inline: true }] } : {}), footer: { text: "FORIOR Workspace · Projects" }, timestamp: now.toISOString() }], components: discordButtons(links) };
}

/** Turns a gallery document from the Workspace app (MongoDB) into this app's shape; missing fields get defaults. */
/** Workspace's own creation date (never in the future); unknown dates go to the bottom of the list. */
export function importedCreatedAt(v: unknown, now = Date.now()): string {
  const t = Date.parse(String(v ?? ""));
  return new Date(Number.isFinite(t) ? Math.min(t, now) : 0).toISOString();
}

export function fromWorkspace(doc: Record<string, unknown>, slug: string, now = new Date()): Gallery {
  const base = newGallery({ id: String(doc.id ?? ""), slug, title: String(doc.title ?? "Project") }, now);
  const { _id: _ignored, ...rest } = doc as Record<string, unknown> & { _id?: unknown };
  const merged = { ...base, ...(rest as Partial<Gallery>), slug };
  const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  return {
    ...merged,
    phase: (PHASES as readonly string[]).includes(merged.phase) ? merged.phase : "Preview",
    client: merged.client && typeof merged.client === "object" ? merged.client : {},
    selectionLimit: Number(merged.selectionLimit) || 0, rawSelectionLimit: Number(merged.rawSelectionLimit) || 0,
    previewPhotos: arr<Photo>(merged.previewPhotos), draftPhotos: arr<Photo>(merged.draftPhotos), revisionPhotos: arr<Photo>(merged.revisionPhotos),
    finalPhotos: arr<Photo>(merged.finalPhotos), revisions: arr<Revision>(merged.revisions), quotaAddons: arr<Addon>(merged.quotaAddons)
  };
}

/**
 * Re-import from Workspace without losing work done in Hub. Photos are matched by Drive id:
 * a photo keeps Hub's note and picks when Hub has them, otherwise takes Workspace's; photos only
 * one side has are kept. Gallery fields (phase, client, deadlines…) stay as in Hub when Hub was
 * edited after the last import, else follow Workspace. Revisions are joined by id.
 */
export function mergeImport(hub: Gallery, ws: Gallery, hubEdited: boolean): Gallery {
  const photos = (h: Photo[], w: Photo[]): Photo[] => {
    const byId = new Map(h.map(p => [p.id, p]));
    const merged = w.map(p => {
      const o = byId.get(p.id);
      if (!o) return p;
      const picks = o.selected || o.rawSelected ? { selected: !!o.selected, rawSelected: !!o.rawSelected } : { selected: !!p.selected, rawSelected: !!p.rawSelected };
      return { ...p, ...picks, note: o.note || p.note || "" };
    });
    const seen = new Set(w.map(p => p.id));
    return [...merged, ...h.filter(p => !seen.has(p.id))];
  };
  const revIds = new Set(hub.revisions.map(r => r.id));
  return {
    ...(hubEdited ? { ...ws, ...hub } : { ...hub, ...ws }),
    id: hub.id, slug: hub.slug,
    previewPhotos: photos(hub.previewPhotos, ws.previewPhotos), draftPhotos: photos(hub.draftPhotos, ws.draftPhotos),
    revisionPhotos: photos(hub.revisionPhotos, ws.revisionPhotos), finalPhotos: photos(hub.finalPhotos, ws.finalPhotos),
    revisions: [...hub.revisions, ...ws.revisions.filter(r => !revIds.has(r.id))]
  };
}

/** File names for Lightroom Classic's filename filter: no extension (so RAW files match too), no duplicates, one line separated by spaces. */
export const lightroomList = (names: string[]) => [...new Set(names.map(n => n.trim().replace(/\.[A-Za-z0-9]{2,5}$/, "")).filter(Boolean))].join(" ");

/* ---------- client WhatsApp templates (Settings › Notifikasi, Owner/Admin) ---------- */
/** app_state key: { [id]: { on?: boolean; text?: string } }. Missing = the built-in message, on unless `on: false` below. */
export const WA_TEMPLATES_KEY = "waTemplates";
export type WaId = "preview" | "draft" | "revision" | "final" | "inv_dp" | "inv_final" | "proof" | "dp_paid" | "final_paid" | "final_paid_wait" | "rejected" | "resched";
export type WaTemplates = Partial<Record<WaId, { on?: boolean; text?: string }>>;
export const WA_TAGS: Record<string, string> = {
  "{sapaan}": "Halo Kak + nama kontak klien", "{nama_klien}": "Nama kontak klien", "{link}": "Link halaman klien",
  "{batas_pilih}": "Batas pilih foto", "{batas_revisi}": "Batas kirim revisi", "{link_aktif_sampai}": "Masa aktif link unduhan",
  "{no_invoice}": "Nomor invoice", "{nominal}": "Jumlah tagihan", "{jadwal_shoot}": "Tanggal & jam shoot", "{tahap}": "DP / pelunasan", "{alasan}": "Alasan penolakan dari admin"
};
/** Every client message: when it goes out, the tags it can use and its built-in text (the same words the code sends by default). */
export const WA_EVENTS: { id: WaId; group: string; name: string; when: string; on: boolean; tags: string[]; text: string }[] = [
  { id: "preview", group: "Photo delivery", name: "Foto preview siap", when: "saat foto preview selesai dimuat", on: true, tags: ["{sapaan}", "{link}", "{batas_pilih}"],
    text: "{sapaan}\n\nFoto preview-nya sudah bisa dilihat ya 😊 Silakan pilih foto-foto favoritnya sebelum {batas_pilih} di sini:\n{link}\n\nKalau ada pertanyaan, kabari aja ya." },
  { id: "draft", group: "Photo delivery", name: "Hasil edit (draft) siap", when: "saat foto draft dimuat", on: true, tags: ["{sapaan}", "{link}", "{batas_revisi}"],
    text: "{sapaan}\n\nHasil editnya sudah jadi nih 🙌 Boleh dicek dulu ya. Kalau ada yang mau direvisi, tinggal kasih catatan sebelum {batas_revisi} di sini:\n{link}\n\nKalau ada pertanyaan, kabari aja ya." },
  { id: "revision", group: "Photo delivery", name: "Hasil revisi siap", when: "saat hasil revisi dimuat (sekali per putaran revisi)", on: true, tags: ["{sapaan}", "{link}", "{batas_revisi}"],
    text: "{sapaan}\n\nRevisinya sudah selesai nih 🙌 Boleh dicek lagi ya. Kalau sudah oke tinggal klik setuju, kalau masih ada yang perlu diubah kasih catatan di sini:\n{link}\n\nKalau ada pertanyaan, kabari aja ya." },
  { id: "final", group: "Photo delivery", name: "File final siap diunduh", when: "saat file final dimuat (dan sudah lunas, kalau dikunci invoice)", on: true, tags: ["{sapaan}", "{link}", "{link_aktif_sampai}"],
    text: "{sapaan}\n\nFoto final-nya sudah siap diunduh 🎉 Link-nya aktif sampai {link_aktif_sampai}, jangan lupa disimpan ya:\n{link}\n\nKalau ada pertanyaan, kabari aja ya." },
  { id: "inv_dp", group: "Invoice & pembayaran", name: "Invoice DP terbit", when: "saat invoice DP diterbitkan", on: true, tags: ["{sapaan}", "{link}", "{no_invoice}", "{nominal}"],
    text: "{sapaan}\n\nIni invoice DP-nya ya ({no_invoice}), totalnya {nominal}. Invoice dan info pembayarannya bisa dilihat di sini:\n{link}\n\nKalau sudah transfer, bukti transfernya bisa langsung diunggah di link yang sama. Terima kasih!" },
  { id: "inv_final", group: "Invoice & pembayaran", name: "Invoice pelunasan terbit", when: "saat invoice pelunasan terbit (klien approve hasil edit)", on: true, tags: ["{sapaan}", "{link}", "{no_invoice}", "{nominal}"],
    text: "{sapaan}\n\nTerima kasih sudah approve hasil editnya 🙏 Invoice pelunasannya ({no_invoice}) sebesar {nominal} sudah bisa dilihat di sini:\n{link}\n\nBegitu pembayarannya kami terima, file final langsung bisa diunduh." },
  { id: "proof", group: "Invoice & pembayaran", name: "Bukti transfer diterima", when: "saat klien mengunggah bukti transfer", on: false, tags: ["{sapaan}", "{tahap}"],
    text: "{sapaan}\n\nBukti transfer {tahap}-nya sudah kami terima, terima kasih! Kami cek dulu ya, nanti kami kabari lagi." },
  { id: "dp_paid", group: "Invoice & pembayaran", name: "DP diterima", when: "saat DP dikonfirmasi lunas", on: true, tags: ["{sapaan}", "{jadwal_shoot}"],
    text: "{sapaan}\n\nDP-nya sudah masuk ya, terima kasih banyak 🙏\n\nJadwal pemotretannya sudah fix: {jadwal_shoot}. Sampai ketemu nanti!" },
  { id: "final_paid", group: "Invoice & pembayaran", name: "Pelunasan diterima", when: "saat pelunasan dikonfirmasi dan file final sudah ada", on: true, tags: ["{sapaan}", "{link}"],
    text: "{sapaan}\n\nPelunasannya sudah kami terima, terima kasih banyak 🙏 File final sudah bisa diunduh di sini ya:\n{link}\n\nSenang bisa kerja bareng, semoga suka sama hasilnya!" },
  { id: "final_paid_wait", group: "Invoice & pembayaran", name: "Pelunasan diterima (final belum siap)", when: "saat pelunasan dikonfirmasi tapi file final belum dimuat", on: true, tags: ["{sapaan}"],
    text: "{sapaan}\n\nPelunasannya sudah kami terima, terima kasih banyak 🙏 File final-nya sedang kami siapkan, nanti kami kabari lagi begitu sudah bisa diunduh ya." },
  { id: "rejected", group: "Invoice & pembayaran", name: "Bukti transfer ditolak", when: "saat admin menolak bukti transfer", on: true, tags: ["{sapaan}", "{link}", "{tahap}", "{alasan}"],
    text: "{sapaan}\n\nMaaf, bukti transfer {tahap}-nya belum bisa kami verifikasi ({alasan}). Boleh minta tolong unggah ulang lewat link ini?\n{link}" },
  { id: "resched", group: "Jadwal", name: "Jadwal shoot diubah", when: "saat jadwal diganti dan admin mencentang “Kabari klien”", on: true, tags: ["{sapaan}", "{link}", "{jadwal_shoot}"],
    text: "{sapaan}\n\nJadwal pemotretannya sudah kami ganti jadi {jadwal_shoot} ya. Detailnya bisa dicek di sini:\n{link}\n\nTerima kasih!" }
];
/** Stored value from app_state, cleaned: only known ids, a boolean switch and a text of at most 2000 characters. */
export function waTemplates(raw: unknown): WaTemplates {
  const out: WaTemplates = {}, src = raw && typeof raw === "object" ? raw as Record<string, { on?: unknown; text?: unknown }> : {};
  for (const e of WA_EVENTS) {
    const v = src[e.id]; if (!v || typeof v !== "object") continue;
    const t: { on?: boolean; text?: string } = {};
    if (typeof v.on === "boolean") t.on = v.on;
    if (typeof v.text === "string" && v.text.trim()) t.text = v.text.slice(0, 2000);
    out[e.id] = t;
  }
  return out;
}
/** Whether this message is sent automatically. */
export const waOn = (cfg: WaTemplates, id: WaId) => cfg[id]?.on ?? WA_EVENTS.find(e => e.id === id)!.on;
/** The admin's own text, or null when it is missing or the same as the built-in one (the code's message is used then). */
export const waCustom = (cfg: WaTemplates, id: WaId) => { const t = cfg[id]?.text?.trim(); return t && t !== WA_EVENTS.find(e => e.id === id)!.text ? t : null; };
/** Tags common to every message. */
export const waBaseVars = (g: Pick<Gallery, "client">, link: string): Record<string, string> => ({ sapaan: waHello(g.client?.contact), nama_klien: (g.client?.contact ?? "").trim(), link });
/** Fills {tags}. An empty value also drops the words that only make sense with it: "sebelum {batas_pilih}", "({alasan})". */
export function fillWa(tpl: string, vars: Record<string, string | null | undefined>): string {
  let out = tpl;
  for (const [k, raw] of Object.entries(vars)) {
    const v = String(raw ?? "").trim(), tag = `{${k}}`;
    if (!v) out = out.replace(new RegExp(`\\s*\\(\\{${k}\\}\\)|\\s+(sebelum|sampai|pada|tanggal)\\s+\\{${k}\\}`, "g"), "");
    out = out.split(tag).join(v);
  }
  return out.trim();
}

/* ---------- team Discord notifications on/off (Settings › Notifikasi, Owner/Admin) ---------- */
/** app_state key: { [id]: false } for each switched-off message. Missing = sent (the behaviour before this setting existed). */
export const DISCORD_EVENTS_KEY = "discordEvents";
export type DcId = "client_submit" | "client_addon" | "client_rush" | "client_revision" | "client_approve" | "video_revision" | "video_approve"
  | "phase_editing" | "phase_preview" | "phase_draft" | "phase_revision" | "phase_final" | "inv_issued" | "inv_proof" | "inv_paid" | "inv_rejected" | "project_new" | "resched";
export const DISCORD_EVENTS: { id: DcId; group: string; name: string; when: string }[] = [
  { id: "client_submit", group: "Aksi klien di galeri", name: "Klien mengirim pilihan foto", when: "saat klien menekan Kirim pilihan (Edit / RAW)" },
  { id: "client_addon", group: "Aksi klien di galeri", name: "Klien menambah kuota foto", when: "saat klien membeli paket tambahan foto edit" },
  { id: "client_rush", group: "Aksi klien di galeri", name: "Klien mengambil prioritas edit", when: "saat klien memilih / membatalkan Same day, Next day atau Express" },
  { id: "client_revision", group: "Aksi klien di galeri", name: "Klien minta revisi foto", when: "saat klien mengirim catatan revisi" },
  { id: "client_approve", group: "Aksi klien di galeri", name: "Klien menyetujui hasil edit", when: "saat klien approve foto draft" },
  { id: "video_revision", group: "Aksi klien di galeri", name: "Klien minta revisi video", when: "saat klien mengirim catatan revisi video" },
  { id: "video_approve", group: "Aksi klien di galeri", name: "Klien menyetujui video", when: "saat klien approve video" },
  { id: "phase_editing", group: "Progres project", name: "Mulai edit", when: "saat editor menandai mulai edit" },
  { id: "phase_preview", group: "Progres project", name: "Foto preview siap", when: "saat foto preview dimuat (dengan tombol Kirim WA)" },
  { id: "phase_draft", group: "Progres project", name: "Foto draft siap", when: "saat foto draft dimuat (dengan tombol Kirim WA)" },
  { id: "phase_revision", group: "Progres project", name: "Hasil revisi siap", when: "saat hasil revisi dimuat (dengan tombol Kirim WA)" },
  { id: "phase_final", group: "Progres project", name: "File final siap", when: "saat file final dimuat (dengan tombol Kirim WA)" },
  { id: "project_new", group: "Progres project", name: "Ringkasan project baru", when: "pesan pertama di thread saat thread project dibuat" },
  { id: "resched", group: "Progres project", name: "Jadwal shoot diubah", when: "saat jadwal shoot diganti lewat Edit detail" },
  { id: "inv_issued", group: "Invoice & pembayaran", name: "Invoice terbit", when: "saat invoice DP / pelunasan diterbitkan" },
  { id: "inv_proof", group: "Invoice & pembayaran", name: "Bukti transfer masuk", when: "saat klien unggah bukti — berisi tombol Konfirmasi / Tolak" },
  { id: "inv_paid", group: "Invoice & pembayaran", name: "Pembayaran lunas", when: "saat DP / pelunasan dikonfirmasi" },
  { id: "inv_rejected", group: "Invoice & pembayaran", name: "Bukti transfer ditolak", when: "saat admin menolak bukti transfer" }
];
/** Whether this team message is posted. Anything but an explicit false counts as on. */
export const discordOn = (raw: unknown, id: DcId) => !(raw && typeof raw === "object" && (raw as Record<string, unknown>)[id] === false);
/** The switch for a client action in the gallery (null = that action posts nothing). */
export const clientActionDc = (action: string): DcId | null =>
  ({ submit: "client_submit", "submit-raw": "client_submit", addon: "client_addon", rush: "client_rush", revision: "client_revision", approve: "client_approve", "video-revision": "video_revision", "video-approve": "video_approve" } as Record<string, DcId>)[action] ?? null;
