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
};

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
  | { action: "submit" | "submit-raw" | "approve" }
  | { action: "revision"; text?: string }
  | { action: "video-note"; videoId: string; text: string; t?: number | null }
  | { action: "video-note-del"; videoId: string; noteId: string }
  | { action: "video-revision" | "video-approve"; videoId: string };

export class DeliveryError extends Error { code: string; constructor(code: string, message: string) { super(message); this.code = code; } }

/** Applies one action from the client's gallery page. Throws DeliveryError when the rules forbid it. */
export function applyClientAction(g: Gallery, a: ClientAction, makeId: () => string, now = new Date(), packages: AddonPackage[] = ADDON_PACKAGES): Gallery {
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

/* ---------- Discord: one message per client action worth telling the team about ---------- */
export const DISCORD_WEBHOOK = /^https:\/\/(?:canary\.|ptb\.)?(?:discord|discordapp)\.com\/api\/webhooks\/\d{5,}\/[\w-]{20,}$/;
type Embed = { title: string; url?: string; description: string; color: number; fields?: { name: string; value: string; inline?: boolean }[]; footer: { text: string }; timestamp: string };
const rp = (n: number) => `Rp${Math.round(n).toLocaleString("id-ID")}`;
const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
/** The Discord message for a client action, or null for actions the team need not hear about (picks, notes). */
type Buttons = { type: 1; components: { type: 2; style: 5; label: string; url: string }[] }[];
export type DiscordPayload = { content?: string; flags?: number; embeds?: Embed[]; components?: Buttons; allowed_mentions?: { parse: string[]; users: string[] } };
/** Link buttons under a message (webhooks send them with ?with_components=true). */
export const discordButtons = (links: { hub: string; client: string }): Buttons => [{ type: 1, components: [{ type: 2, style: 5, label: "Buka project", url: links.hub }, { type: 2, style: 5, label: "Halaman klien", url: links.client }] }];
/** Discord user IDs from Settings › Integrasi (IDs or <@id>, separated by anything), at most 5. */
export const discordMentions = (raw: unknown) => [...new Set(String(raw ?? "").match(/\d{15,21}/g) ?? [])].slice(0, 5);
export const DISCORD_MENTION_KEY = "discordMention";
const dateId = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00Z`).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "");
/** Team message when the editor moves a project to Draft (Client Review) or Done: pings the admin, with the client link on its own line to copy. */
export function discordPhaseMessage(g: Gallery, links: { hub: string; client: string }, mentions: string[]): DiscordPayload | null {
  const draft = g.phase === "Client Review";
  if (!draft && g.phase !== "Done") return null;
  const n = draft ? g.draftPhotos.length : g.finalPhotos.length, until = dateId(draft ? g.feedbackByDate : g.downloadExpiry);
  const who = [g.client?.company, g.client?.contact].filter(Boolean).join(" · ");
  const ping = mentions.map(id => `<@${id}>`).join(" ");
  const lines = [
    `${ping ? `${ping} ` : ""}${draft ? "📤 Foto **draft** siap dikirim ke klien untuk review." : "🎉 Foto **final** siap dikirim ke klien."}`,
    [`**${cut(g.title, 120)}**`, who && cut(who, 120), n ? `${n} foto ${draft ? "draft" : "final"}` : "", until ? `${draft ? "review sampai" : "unduhan sampai"} ${until}` : ""].filter(Boolean).join(" · "),
    "", "Link untuk klien:", links.client
  ];
  // flags 4 = no link preview, so the message stays short and the link is easy to copy.
  return { content: lines.join("\n"), flags: 4, components: discordButtons(links), allowed_mentions: { parse: [], users: mentions } };
}
export function discordMessage(before: Gallery, after: Gallery, a: ClientAction, links: { hub: string; client: string }, now = new Date()): DiscordPayload | null {
  let head = "", color = 0x8756e8; const lines: string[] = [];
  const picked = after.previewPhotos.filter(p => p.selected).length, limit = Number(after.selectionLimit) || 0;
  switch (a.action) {
    case "submit":
      head = "📸 Klien mengirim pilihan foto Edit"; lines.push(`**${picked}** foto dipilih${limit ? ` dari kuota ${limit}` : ""}.`);
      if ((Number(after.rawSelectionLimit) || 0) > 0) lines.push("Berikutnya klien memilih foto RAW."); else lines.push("Siap masuk editing.");
      break;
    case "submit-raw":
      head = "📸 Klien mengirim pilihan foto RAW"; lines.push(`**${after.previewPhotos.filter(p => p.rawSelected).length}** foto RAW · **${picked}** foto Edit. Pemilihan selesai.`); break;
    case "addon": {
      const ad = (after.quotaAddons ?? [])[(after.quotaAddons ?? []).length - 1]; color = 0xf59e0b;
      head = "➕ Klien menambah kuota foto edit";
      lines.push(ad?.custom ? "**Bebas pilih** — jumlah & harga perlu dikonfirmasi admin." : `**+${ad?.photos} foto** · tagihan tambahan **${rp(ad?.price ?? 0)}** (dibayar di akhir).`);
      if (!ad?.custom) lines.push(`Kuota sekarang ${limit} foto.`);
      break;
    }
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
