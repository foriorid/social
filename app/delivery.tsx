"use client";

// Photo Delivery (admin): client galleries fed from Google Drive folders. Copied from the FORIOR Workspace
// module with the same workflow and data shape; stored in Supabase `galleries` (owner-only via RLS).
import { confirmDialog } from "./lib/confirm";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpDown, Building2, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Clock, Copy, Download, ExternalLink, FileText, FolderOpen, Heart, History, Images, LayoutGrid, Link2, List, Mail, MessageCircle, MessageSquare, MoreHorizontal, Pencil, Plus, Receipt, RefreshCw, RotateCcw, Search, Sparkles, Star, Tag, Trash2, User, X, Film, Zap } from "lucide-react";
import { listDriveFolder } from "./assets";
import { driveFolderId } from "./lib/flow";
import { useDetail } from "./lib/hashnav";
import { activeWorkspace, callServer, readCloud, supabase, switchWorkspace } from "./lib/cloud";
import { BackButton, notify, useCloud } from "./modules";
import { useStored } from "./lib/store";
import { clientGuest, pushShoot, shootSyncOf } from "./lib/shootcal";
import { isEmail } from "../supabase/functions/gcal/gcal";
import { AdminVideos } from "./video-delivery";
import { SHOWCASE_CATEGORIES } from "../supabase/functions/creator-api/showcase";
import { InvoiceTab } from "./invoice";
import { CITIES, cityCode, mapsLink, KIND_LABEL, PROJECT_KINDS, threadName, threadUrl, type DiscordThread, type ProjectKind, videoSummary, ADDON_KEY, ADDON_PACKAGES, normalizeAddons, type AddonPackage, editEstimate, normalizeTurnaround, TURNAROUND, TURNAROUND_KEY, type Turnaround, PHASES, PHASE_LABEL, PHASE_SHORT, fromWorkspace, importedCreatedAt, lightroomList, mergeImport, newGallery, setPhase, slugify, uniqueSlug, waLink, waNumber, waOn, waTemplates, WA_TEMPLATES_KEY, withFolder, type FolderType, type WaStage, type Gallery, type Phase, type Photo } from "../supabase/functions/gallery/delivery";

type Row = { id: string; slug: string; data: Gallery; updated_at: string };
const FOLDER_MIME = "application/vnd.google-apps.folder";
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true });
/** "Sab, 21 Nov 2026 · 10:00" for a planned shoot (stored as local "YYYY-MM-DDTHH:mm"). */
export const fmtShoot = (d?: string) => { if (!d) return "—"; const t = new Date(d); return Number.isNaN(t.getTime()) ? d : `${t.toLocaleDateString("id-ID", { weekday: "short", day: "2-digit", month: "short", year: "numeric" })}${d.includes("T") ? ` · ${d.slice(11, 16)}` : ""}`; };
export const fmtDate = (d?: string | null) => (d ? new Date(d).toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" }) : "—");
export const PHASE_CLASS: Record<Phase, string> = { Preview: "dl-p-preview", "Client Selection": "dl-p-selection", "Editing Progress": "dl-p-editing", "Client Review": "dl-p-review", Revision: "dl-p-revision", Done: "dl-p-done" };

/** Public link for the client. Vercel rewrites /gallery/<slug>; other hosts use ?g=. */
export function galleryLink(slug: string) {
  if (typeof window === "undefined") return "";
  const root = window.location.pathname.replace(/\/(gallery\/.*)?$/, "");
  return window.location.hostname.endsWith("github.io") ? `${window.location.origin}${root}/gallery/?g=${slug}` : `${window.location.origin}${root}/gallery/${slug}`;
}

type Listed = { id: string; name: string; section: string | null };
/**
 * Lists a Drive folder with its sub-folders (up to 3 levels): photos at the top come first without a section,
 * then each sub-folder becomes a section named by its path, e.g. "Kamar / Deluxe".
 */
async function listSectioned(folderUrl: string) {
  const id = driveFolderId(folderUrl);
  if (!id) throw new Error("Link bukan folder Google Drive. Tempel link folder lengkap.");
  const walk = async (folderId: string, path: string, depth: number): Promise<Listed[]> => {
    const files = await listDriveFolder(folderId);
    const here = files.filter(f => f.mimeType.startsWith("image/")).sort(byName).map(f => ({ id: f.id, name: f.name, section: path || null }));
    const subs = depth < 3 ? files.filter(f => f.mimeType === FOLDER_MIME).sort(byName) : [];
    const nested = await Promise.all(subs.map(s => walk(s.id, path ? `${path} / ${s.name}` : s.name, depth + 1)));
    return [...here, ...nested.flat()];
  };
  return walk(id, "", 0);
}

/** Workflow steps. With onPick (admin), each step is a button that moves the gallery to that phase. */
export function PhaseTracker({ phase, onPick }: { phase: Phase; onPick?: (p: Phase) => void }) {
  const at = PHASES.indexOf(phase);
  return <ol className={`dl-tracker ${onPick ? "pickable" : ""}`}>{PHASES.map((p, i) => {
    const inner = <><span>{i < at ? <Check size={14} /> : i + 1}</span><small>{PHASE_SHORT[p]}</small></>;
    return <li key={p} className={i < at ? "done" : i === at ? "now" : ""}>{onPick ? <button onClick={() => p !== phase && onPick(p)} title={PHASE_LABEL[p]} aria-current={p === phase ? "step" : undefined}>{inner}</button> : inner}</li>;
  })}</ol>;
}

function useGalleries() {
  const [rows, setRows] = useState<Row[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const { data, error } = await supabase.from("galleries").select("id, slug, data, updated_at").eq("workspace_id", readCloud().workspaceId ?? "").order("created_at", { ascending: false });
    if (error) { setError(error.message); setState("error"); } else { setRows((data ?? []) as Row[]); setState("ready"); }
  }, []);
  useEffect(() => { load(); }, [load]);
  return { rows, setRows, state, error, load };
}

/** The one thing the team should do next for a gallery, and how urgent it is (lower = sooner). */
export function nextActionOf(g: Gallery): { text: string; rank: number } {
  const picked = g.previewPhotos.filter(p => p.selected).length;
  const openRev = g.revisions.filter(r => r.status === "Open").length;
  const days = (d?: string) => (d ? Math.ceil((new Date(d).getTime() - Date.now()) / 864e5) : 99);
  switch (g.phase) {
    case "Preview": return !g.previewPhotos.length ? (g.shootDate && new Date(g.shootDate).getTime() > Date.now() ? { text: `Shoot ${fmtShoot(g.shootDate)}`, rank: 4 } : { text: g.shootDate ? "Shoot selesai — muat folder foto preview" : "Muat folder foto preview", rank: 1 }) : g.previewSubmittedAt && g.rawSelectionLimit && !g.rawSubmittedAt ? { text: "Klien sedang memilih foto RAW", rank: 5 } : { text: days(g.selectByDate) < 0 ? "Tenggat pilih foto lewat — ingatkan klien" : "Menunggu klien memilih foto", rank: days(g.selectByDate) < 0 ? 2 : 6 };
    case "Client Selection": return { text: `Klien memilih ${picked} foto — mulai editing`, rank: 0 };
    case "Editing Progress": return { text: g.draftPhotos.length ? "Draft siap — kirim untuk review" : `Sedang diedit (${picked} foto) — muat draft`, rank: g.draftPhotos.length ? 1 : 3 };
    case "Client Review": return { text: "Menunggu review klien", rank: 6 };
    case "Revision": return { text: g.revisionPhotos.length ? "Hasil revisi menunggu review klien" : `Kerjakan revisi${openRev ? ` (${openRev} permintaan)` : ""}`, rank: g.revisionPhotos.length ? 6 : 0 };
    default: return !g.finalPhotos.length ? { text: "Disetujui — muat foto final", rank: 1 } : days(g.downloadExpiry) < 0 ? { text: "Masa unduh berakhir", rank: 9 } : { text: `Selesai · unduhan sampai ${fmtDate(g.downloadExpiry)}`, rank: 9 };
  }
}

export function DeliveryPage() {
  const [cloud] = useCloud();
  const ws = activeWorkspace(cloud);
  // Photo Delivery is client work, so it lives in the business workspace (FORIOR).
  if (ws?.kind !== "business") {
    const biz = cloud.workspaces.find(w => w.kind === "business");
    return <div className="module-page"><section className="panel dl-empty"><Images size={28} /><h3>Projects ada di workspace {biz?.name ?? "bisnis"}</h3><p>Galeri klien dikelola di workspace bisnis, terpisah dari workspace pribadi.</p>{biz ? <button className="primary-button" onClick={() => switchWorkspace(biz.id)}>Pindah ke {biz.name}</button> : <p>Anda belum menjadi anggota workspace bisnis.</p>}</section></div>;
  }
  return <DeliveryInner />;
}

function DeliveryInner() {
  const { rows, setRows, state, error, load } = useGalleries();
  const [openId, setOpenId] = useDetail("Photo Delivery");
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pricing, setPricing] = useState(false), [timing, setTiming] = useState(false);
  const canPrice = activeWorkspace()?.role !== "editor";
  const [query, setQuery] = useState(""), [status, setStatus] = useState<"" | "done" | "active">("");
  const open = rows.find(r => r.id === openId);
  // "+ Project / shoot" on the dashboard and bottom bar links to #/photo-delivery/new.
  useEffect(() => { if (openId === "new") { setCreating(true); setOpenId(null); } }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (row: Row, data: Gallery) => {
    const prev = rows;
    setRows(rs => rs.map(r => (r.id === row.id ? { ...r, slug: data.slug, data } : r)));
    const { error } = await supabase.from("galleries").update({ slug: data.slug, data, updated_at: new Date().toISOString() }).eq("id", row.id);
    if (error) { setRows(prev); notify(error.message.includes("duplicate") ? "Permalink sudah dipakai galeri lain." : `Gagal menyimpan: ${error.message}`); return false; }
    return true;
  };
  const remove = async (row: Row) => {
    if (!await confirmDialog(`Hapus galeri “${row.data.title}”? Link klien akan berhenti bekerja. Foto di Google Drive tidak terhapus.`)) return;
    const { error } = await supabase.from("galleries").delete().eq("id", row.id);
    if (error) return notify(`Gagal menghapus: ${error.message}`);
    setRows(rs => rs.filter(r => r.id !== row.id)); setOpenId(null); notify("Galeri dihapus.");
  };

  if (open) return <GalleryManage row={open} onBack={() => setOpenId(null)} onSave={data => save(open, data)} onLocal={data => setRows(rs => rs.map(r => (r.id === open.id ? { ...r, data } : r)))} onDelete={() => remove(open)} />;
  const shown = rows.filter(r => (!status || (r.data.phase === "Done") === (status === "done")) && `${r.data.title} ${r.data.client?.company ?? ""} ${r.data.client?.contact ?? ""}`.toLowerCase().includes(query.toLowerCase()));
  const count = (p: Phase[]) => rows.filter(r => p.includes(r.data.phase)).length;

  return <div className="module-page dl-page">
    <section className="dl-stats">
      <article className="panel"><small>Total galeri</small><b>{rows.length}</b></article>
      <article className="panel"><small>Menunggu klien</small><b>{count(["Preview", "Client Review"])}</b></article>
      <article className="panel"><small>Sedang dikerjakan</small><b>{count(["Client Selection", "Editing Progress", "Revision"])}</b></article>
      <article className="panel"><small>Selesai</small><b>{count(["Done"])}</b></article>
    </section>
    <section className="panel dl-list-panel">
      <div className="dl-toolbar">
        <div className="search-field"><Search size={15} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Cari galeri atau klien…" aria-label="Cari galeri" /></div>
        <div className="f-chips">{([["", "Semua"], ["done", "Selesai"], ["active", "Proses"]] as const).map(([v, label]) => <button key={v || "all"} className={status === v ? "active" : ""} onClick={() => setStatus(v)}>{label}</button>)}</div>
        <button className="outline-button" onClick={load} aria-label="Muat ulang"><RefreshCw size={15} /></button>
        {canPrice && <button className="outline-button" onClick={() => setPricing(true)}><Tag size={15} /> Harga add-on</button>}
        {canPrice && <button className="outline-button" onClick={() => setTiming(true)}><Clock size={15} /> Durasi edit</button>}
        <button className="outline-button" onClick={() => setImporting(true)}><Download size={15} /> Impor dari Workspace lama</button>
        <button className="primary-button" onClick={() => setCreating(true)}><Plus size={15} /> Galeri baru</button>
      </div>
      {state === "loading" && <p className="x-empty">Memuat galeri…</p>}
      {state === "error" && <p className="x-error">{error}</p>}
      {state === "ready" && !rows.length && <div className="dl-empty"><Images size={28} /><h3>Belum ada galeri</h3><p>Buat galeri, tempel link folder Google Drive berisi foto preview, lalu kirim link-nya ke klien untuk memilih foto.</p><button className="primary-button" onClick={() => setCreating(true)}><Plus size={15} /> Galeri baru</button></div>}
      <div className="dl-grid">{shown.map(r => { const g = r.data, picked = g.previewPhotos.filter(p => p.selected).length, cover = (g.finalPhotos[0] ?? g.draftPhotos[0] ?? g.previewPhotos[0])?.thumbnailUrl;
        return <button key={r.id} className="dl-card" onClick={() => setOpenId(r.id)}>
          <span className="dl-cover"><Images size={26} />{cover && <img src={cover} alt="" loading="lazy" referrerPolicy="no-referrer" onError={e => { e.currentTarget.style.display = "none"; }} />}<em className={`dl-phase ${PHASE_CLASS[g.phase]}`}>{PHASE_SHORT[g.phase]}</em></span>
          <span className="dl-card-body"><b>{g.title}</b><small>{[g.client?.company, g.client?.contact].filter(Boolean).join(" · ") || "Tanpa klien"}</small>
            <span className="dl-card-meta">{g.rush && <span className="dl-rush"><Zap size={13} /> {g.rush.name}</span>}<span><Images size={13} /> {g.previewPhotos.length} foto</span><span><Heart size={13} /> {picked}{g.selectionLimit ? ` / ${g.selectionLimit}` : ""} dipilih</span>{g.revisions.some(x => x.status === "Open") && <span className="dl-warn"><MessageSquare size={13} /> revisi</span>}</span>{(() => { const vs = videoSummary(g); return vs && <span className={`vd-cardchip ${vs.tone}`}><Film size={12} /> {vs.text}</span>; })()}</span>
        </button>; })}</div>
      {state === "ready" && rows.length > 0 && !shown.length && <p className="x-empty">Tidak ada galeri yang cocok.</p>}
    </section>
    {importing && <ImportModal rows={rows} onClose={() => setImporting(false)} onDone={load} />}
    {pricing && <AddonPriceModal onClose={() => setPricing(false)} />}
    {timing && <TurnaroundModal onClose={() => setTiming(false)} />}
    {creating && <NewGalleryModal onClose={() => setCreating(false)} onCreated={row => { setRows(rs => [row, ...rs]); setCreating(false); setOpenId(row.id); }} />}
  </div>;
}

type WsGallery = Record<string, unknown> & { id?: string; slug?: string; title?: string; phase?: string; createdAt?: string; client?: { company?: string; contact?: string }; previewPhotos?: unknown[] };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Copies galleries from the Workspace app (workspace.forior.id). Read-only on the Workspace side; the password is used once. */
function ImportModal({ rows, onClose, onDone }: { rows: Row[]; onClose: () => void; onDone: () => void }) {
  const [email, setEmail] = useState(""), [password, setPassword] = useState("");
  const [list, setList] = useState<WsGallery[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const existing = new Map(rows.map(r => [r.id, r]));
  const fetchList = async () => {
    setBusy(true); setError("");
    try {
      const { galleries } = await callServer<{ galleries: WsGallery[] }>("workspace.galleries", { email, password });
      const sorted = [...galleries].sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
      setList(sorted); setPassword("");
      setChosen(new Set(sorted.filter(g => !existing.has(String(g.id))).slice(0, 5).map(g => String(g.id))));
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const toggle = (id: string) => setChosen(old => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const run = async () => {
    if (!list) return;
    setBusy(true); setError("");
    const taken = new Set(rows.map(r => r.slug));
    let added = 0, updated = 0;
    try {
      for (const doc of list.filter(g => chosen.has(String(g.id)))) {
        const old = existing.get(String(doc.id));
        const id = old?.id ?? (UUID.test(String(doc.id)) ? String(doc.id) : crypto.randomUUID());
        const slug = old?.slug ?? uniqueSlug(slugify(String(doc.slug || doc.projectName || doc.title || "galeri")), taken);
        taken.add(slug);
        const fresh = fromWorkspace({ ...doc, id }, slug);
        // Re-import merges, so notes and picks made in Hub survive. "Edited" = changed over a minute after the last import.
        const edited = !!old && Date.parse(old.updated_at) - Date.parse(old.data.importedAt ?? old.data.createdAt) > 60_000;
        const data = { ...(old ? mergeImport(old.data, fresh, edited) : fresh), importedFrom: "workspace.forior.id", importedAt: new Date().toISOString() };
        // Keep the original creation date so imported galleries sort below projects made here.
        const { error } = old ? await supabase.from("galleries").update({ data, updated_at: new Date().toISOString() }).eq("id", id) : await supabase.from("galleries").insert({ id, slug, data, workspace_id: readCloud().workspaceId, created_at: importedCreatedAt(doc.createdAt) });
        if (error) throw new Error(`${doc.title}: ${error.message}`);
        if (old) updated++; else added++;
      }
      notify(`${added} galeri disalin${updated ? `, ${updated} diperbarui` : ""} dari Workspace lama.`);
      onDone(); onClose();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); onDone(); } finally { setBusy(false); }
  };
  return <div className="modal-backdrop" onClick={() => !busy && onClose()}><div className="quick-modal cp-modal" role="dialog" aria-label="Impor dari Workspace lama" onClick={e => e.stopPropagation()}>
    <button className="modal-close" onClick={onClose} aria-label="Tutup"><X size={18} /></button>
    <div className="cp-modal-head"><span className="modal-icon"><Download size={21} /></span><div><h2>Impor dari Workspace lama</h2><p>Salin galeri project dari workspace.forior.id ke sini. Galeri di Workspace lama tidak diubah atau dihapus.</p></div></div>
    {!list ? <>
      <div className="cp-form">
        <div className="settings-field full"><label htmlFor="ws-email">Email Workspace lama</label><input id="ws-email" type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} /></div>
        <div className="settings-field full"><label htmlFor="ws-pass">Kata sandi Workspace lama</label><input id="ws-pass" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && email && password) fetchList(); }} /><small className="dl-hint">Hanya dipakai sekali untuk membaca daftar galeri. Tidak disimpan.</small></div>
      </div>
      {error && <p className="x-error">{error}</p>}
      <div className="cp-modal-actions"><button className="outline-button" onClick={onClose}>Batal</button><button className="primary-button" disabled={busy || !email || !password} onClick={fetchList}>{busy ? "Membaca…" : "Lihat galeri Workspace"}</button></div>
    </> : <>
      <p className="dl-hint">{list.length} galeri di Workspace lama, terbaru di atas. 5 terbaru yang belum ada di sini sudah dicentang. Galeri yang sudah ada akan digabung: catatan dan pilihan klien yang baru di Workspace lama ikut masuk, yang sudah ada di sini tetap.{list.some(g => existing.has(String(g.id))) && <> <button type="button" className="link-button" onClick={() => setChosen(old => new Set([...old, ...list.filter(g => existing.has(String(g.id))).map(g => String(g.id))]))}>Centang semua yang sudah ada</button></>}</p>
      <div className="dl-import-list">{list.map(g => { const id = String(g.id), have = existing.has(id), photos = Array.isArray(g.previewPhotos) ? g.previewPhotos.length : 0;
        return <label key={id} className={`dl-import-row ${chosen.has(id) ? "on" : ""}`}><input type="checkbox" checked={chosen.has(id)} onChange={() => toggle(id)} />
          <span><b>{g.title || "Tanpa judul"}</b><small>{[g.client?.company, g.client?.contact].filter(Boolean).join(" · ") || "Tanpa klien"} · {photos} foto · {fmtDate(g.createdAt)}</small></span>
          <em className={`dl-phase ${PHASE_CLASS[(PHASES as readonly string[]).includes(String(g.phase)) ? (g.phase as Phase) : "Preview"]}`}>{PHASE_SHORT[(PHASES as readonly string[]).includes(String(g.phase)) ? (g.phase as Phase) : "Preview"]}</em>
          {have && <i className="dl-badge green">{chosen.has(id) ? "Sudah ada · akan digabung" : "Sudah ada di sini"}</i>}</label>; })}</div>
      {error && <p className="x-error">{error}</p>}
      <div className="cp-modal-actions"><button className="outline-button" onClick={() => setList(null)} disabled={busy}>Kembali</button><button className="primary-button" disabled={busy || !chosen.size} onClick={run}>{busy ? "Menyalin…" : `Salin ${chosen.size} galeri`}</button></div>
    </>}
  </div></div>;
}

export const PROPERTY_TYPES = ["Villa", "Rumah", "Apartemen", "Hotel", "Kantor", "Restoran / Cafe", "Kost", "Lainnya"];
/** Prefill for the new-project form, e.g. a date clicked on the calendar or an existing Google Calendar event. */
export type NewProjectInit = { title?: string; shootDate?: string; hours?: number; mapsUrl?: string; notes?: string; account?: string };

/** The one "Project baru" form, used from Projects, the dashboard, the bottom bar and Jadwal Shoot. */
export function NewGalleryModal({ init = {}, onClose, onCreated }: { init?: NewProjectInit; onClose: () => void; onCreated: (row: Row) => void }) {
  const [form, setForm] = useState({ title: init.title ?? "", company: "", contact: "", whatsapp: "", email: "", selectionLimit: "", rawSelectionLimit: "", previewFolderUrl: "", shootDate: init.shootDate ?? "", hours: init.hours ?? 2, kind: "PH" as ProjectKind, city: "", mapsUrl: init.mapsUrl ?? "", type: "", notes: init.notes ?? "" });
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [cloud] = useCloud(), [thread, setThread] = useState(true);
  const bot = !!cloud.keys.discord_bot, tname = threadName(form);
  const [accounts, setAccounts] = useState<{ id: string; email: string; is_default: boolean }[]>([]), [calAcct, setCalAcct] = useState(init.account ?? "");
  const [crew, setCrew] = useState<string[]>([]), [crewBook, setCrewBook] = useStored<string[]>("crewEmails", []);
  useEffect(() => {
    supabase.from("gcal_accounts").select("id, email, is_default").eq("workspace_id", readCloud().workspaceId ?? "").order("created_at").then(({ data }) => {
      const list = data ?? []; setAccounts(list);
      if (init.account === undefined) setCalAcct((list.find(a => a.is_default) ?? list[0])?.id ?? "");
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const invitee = clientGuest({ client: { email: form.email } } as Gallery)[0];
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm(f => ({ ...f, [k]: e.target.value }));
  const create = async () => {
    if (!form.title.trim()) return setError("Isi judul project.");
    if (form.mapsUrl.trim() && !mapsLink(form.mapsUrl)) return setError("Link lokasi belum dikenali. Di Google Maps: pilih lokasi › Bagikan › Salin link.");
    setBusy(true); setError("");
    try {
      const { data: slugs } = await supabase.from("galleries").select("slug");
      const taken = (slugs ?? []).map(r => r.slug as string);
      const plan = form.type || form.notes.trim() ? { propertyType: form.type || undefined, details: form.notes.trim() || undefined } : {};
      let id = "", g: Gallery | null = null, warning = "", row: Row | null = null;
      for (let attempt = 0; attempt < 4 && !row; attempt++) {
        id = crypto.randomUUID();
        g = newGallery({ id, slug: uniqueSlug(slugify(form.title), taken), title: form.title.trim(), client: { company: form.company, contact: form.contact, whatsapp: form.whatsapp, email: form.email }, selectionLimit: Number(form.selectionLimit), rawSelectionLimit: Number(form.rawSelectionLimit), previewFolderUrl: form.previewFolderUrl.trim() });
        if (form.shootDate || plan.propertyType || plan.details) g = { ...g, ...(form.shootDate ? { shootDate: form.shootDate } : {}), plan: { source: "manual", ...plan } };
        g = { ...g, kind: form.kind, ...(form.city.trim() ? { city: form.city.trim() } : {}), ...(mapsLink(form.mapsUrl) ? { mapsUrl: mapsLink(form.mapsUrl) } : {}) };
        if (attempt === 0 && g.previewFolderUrl) { try { g = withFolder(g, "preview", g.previewFolderUrl, await listSectioned(g.previewFolderUrl)); } catch (e) { warning = e instanceof Error ? e.message : String(e); } }
        const { data, error } = await supabase.from("galleries").insert({ id, slug: g.slug, data: g, workspace_id: readCloud().workspaceId }).select("id, slug, data, updated_at").single();
        if (!error) row = data as Row;
        else if (/duplicate/i.test(error.message)) taken.push(g.slug); // permalink used by another workspace: try the next suffix
        else throw new Error(error.message);
      }
      if (!row || !g) throw new Error("Gagal membuat permalink unik. Coba lagi.");
      if (bot && thread && tname) {
        try { const { discord } = await callServer<{ discord: DiscordThread }>("discord.thread.create", { rowId: id }); row = { ...row, data: { ...row.data, discord } }; }
        catch (e) { warning ||= `thread Discord belum dibuat (${e instanceof Error ? e.message : e}) — coba lagi dari halaman project`; }
      }
      if (crew.length) setCrewBook(b => [...new Set([...crew, ...b])].slice(0, 20));
      let calWarn = "";
      if (calAcct && g.shootDate) { try { await pushShoot(row, calAcct, { hours: form.hours, guests: [...new Set([...clientGuest(row.data), ...crew])] }); } catch (e) { calWarn = ` Belum masuk Google Calendar (${e instanceof Error ? e.message : e}) — coba lagi dari Jadwal Shoot.`; } }
      notify((warning ? `Project dibuat, tapi foto belum termuat: ${warning}` : `Project dibuat${g.previewPhotos.length ? ` dengan ${g.previewPhotos.length} foto` : ""}.`) + calWarn);
      onCreated(row);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return <div className="modal-backdrop" onClick={onClose}><div className="quick-modal cp-modal" role="dialog" aria-label="Project baru" onClick={e => e.stopPropagation()}>
    <button className="modal-close" onClick={onClose} aria-label="Tutup"><X size={18} /></button>
    <div className="cp-modal-head"><span className="modal-icon"><Images size={21} /></span><div><h2>Project baru</h2><p>Jadi project di Projects, jadwal di Jadwal Shoot{accounts.length ? " dan Google Calendar" : ""}. Klien membuka link galeri, memilih foto, lalu me-review hasil edit.</p></div></div>
    <div className="cp-form">
      <div className="settings-field full"><label htmlFor="g-title">Judul project / properti *</label><input id="g-title" autoFocus value={form.title} onChange={set("title")} placeholder="mis. Villa Ubud" /></div>
      <div className="settings-field"><label htmlFor="g-company">Perusahaan klien</label><input id="g-company" value={form.company} onChange={set("company")} /></div>
      <div className="settings-field"><label htmlFor="g-contact">Nama PIC</label><input id="g-contact" value={form.contact} onChange={set("contact")} /></div>
      <div className="settings-field"><label htmlFor="g-wa">WhatsApp</label><input id="g-wa" value={form.whatsapp} inputMode="tel" onChange={set("whatsapp")} placeholder="+62 …" /></div>
      <div className="settings-field"><label htmlFor="g-email">Email klien</label><input id="g-email" type="email" value={form.email} onChange={set("email")} /></div>
      <div className="settings-field"><label htmlFor="g-shoot">Jadwal shoot</label><input id="g-shoot" type="datetime-local" value={form.shootDate} onChange={set("shootDate")} /></div>
      <div className="settings-field"><label htmlFor="g-hours">Durasi (jam)</label><input id="g-hours" type="number" min={0.5} max={12} step={0.5} value={form.hours} onChange={e => setForm(f => ({ ...f, hours: Number(e.target.value) || 2 }))} /></div>
      {accounts.length > 0 && form.shootDate && <>
        <div className="settings-field"><label htmlFor="g-cal">Simpan ke Google Calendar</label><select id="g-cal" value={calAcct} onChange={e => setCalAcct(e.target.value)}><option value="">Jangan simpan ke Calendar</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.email}</option>)}</select>
          <small className="dl-hint">{!calAcct ? "Tidak dibuat event." : invitee ? <>Undangan dikirim ke <code>{invitee}</code>{crew.length ? ` + ${crew.length} tim` : ""}</> : "Isi email klien agar klien ikut diundang."}</small></div>
        <div className="settings-field"><label>Email fotografer / tim</label><EmailChips value={crew} onChange={setCrew} placeholder="fotografer@email.com" suggestions={crewBook} /></div>
      </>}
      <KindCity kind={form.kind} city={form.city} maps={form.mapsUrl} onKind={kind => setForm(f => ({ ...f, kind }))} onCity={city => setForm(f => ({ ...f, city }))} onMaps={mapsUrl => setForm(f => ({ ...f, mapsUrl }))} />
      {bot && <label className="settings-field full dl-thread-opt"><span><input type="checkbox" checked={thread} onChange={e => setThread(e.target.checked)} /> <b>Buat thread Discord otomatis</b></span>
        <small className="dl-hint">{tname ? <>Nama thread: <code>{tname}</code></> : "Isi jadwal shoot dulu — thread dibuat di channel bulan shoot."}</small></label>}
      <div className="settings-field"><label htmlFor="g-limit">Kuota foto Edit</label><input id="g-limit" type="number" min="0" value={form.selectionLimit} onChange={set("selectionLimit")} placeholder="mis. 30 (0 = tanpa batas)" /></div>
      <div className="settings-field"><label htmlFor="g-raw">Kuota foto RAW</label><input id="g-raw" type="number" min="0" value={form.rawSelectionLimit} onChange={set("rawSelectionLimit")} placeholder="0 = tanpa tahap RAW" /></div>
      <div className="settings-field"><label htmlFor="g-type">Tipe properti</label><select id="g-type" value={form.type} onChange={set("type")}><option value="">—</option>{PROPERTY_TYPES.map(t => <option key={t}>{t}</option>)}</select></div>
      <div className="settings-field"><label htmlFor="g-folder">Folder Google Drive — preview</label><input id="g-folder" value={form.previewFolderUrl} onChange={set("previewFolderUrl")} placeholder="https://drive.google.com/drive/folders/…" /><small className="dl-hint">Bagikan sebagai “Siapa saja yang memiliki link”. Bisa diisi nanti.</small></div>
      <div className="settings-field full"><label htmlFor="g-notes">Catatan / brief singkat</label><textarea id="g-notes" rows={3} value={form.notes} onChange={set("notes")} placeholder="Area: living, kamar, pool. Golden hour untuk eksterior." /></div>
    </div>
    {error && <p className="x-error">{error}</p>}
    <div className="cp-modal-actions"><button className="outline-button" onClick={onClose}>Batal</button><button className="primary-button" onClick={create} disabled={busy}>{busy ? "Membuat…" : "Buat project"}</button></div>
  </div></div>;
}

const FOLDERS: Record<FolderType, { label: string; hint: string; key: "previewFolderUrl" | "draftFolderUrl" | "revisionFolderUrl" | "finalFolderUrl" }> = {
  preview: { label: "Foto preview", key: "previewFolderUrl", hint: "Foto yang dipilih klien. Sub-folder (sampai 3 tingkat) tampil sebagai bagian. Memuat ulang tidak menghapus pilihan dan catatan klien." },
  draft: { label: "Draft (hasil edit)", key: "draftFolderUrl", hint: "Hasil edit foto pilihan, untuk di-review klien. Sub-folder tampil sebagai bagian." },
  revision: { label: "Hasil revisi", key: "revisionFolderUrl", hint: "Foto setelah revisi, agar klien bisa me-review lagi. Sub-folder tampil sebagai bagian." },
  final: { label: "Foto final (resolusi tinggi)", key: "finalFolderUrl", hint: "Foto final yang ditampilkan dan diunduh klien di tahap Selesai. Sub-folder tampil sebagai bagian." }
};
const SET_LABEL: Record<FolderType, string> = { preview: "Preview", draft: "Draft", revision: "Revisi", final: "Final" };
const photosOf = (g: Gallery, t: FolderType) => (t === "preview" ? g.previewPhotos : t === "draft" ? g.draftPhotos : t === "revision" ? g.revisionPhotos : g.finalPhotos);
/** The photo set that matches the phase (what the client is looking at), falling back to the newest set that exists. */
function stageSet(g: Gallery): FolderType {
  const order: FolderType[] = g.phase === "Done" ? ["final", "revision", "draft"] : g.phase === "Revision" ? ["revision", "draft"] : g.phase === "Client Review" ? ["draft"] : ["preview"];
  return order.find(t => photosOf(g, t).length) ?? order[0];
}
/** Default filter per phase: once the client has chosen (Selection, Editing), show the photos to edit. */
const stageFilter = (g: Gallery) => (g.phase === "Client Selection" || g.phase === "Editing Progress" ? "edit" : "all");
/** The deadline that matters for the current phase. */
function dueOf(g: Gallery): { label: string; date: string } {
  if (g.phase === "Preview" && !g.previewPhotos.length && g.shootDate) return { label: "Shoot", date: g.shootDate };
  if (g.phase === "Preview" || g.phase === "Client Selection") return { label: "Pilih sebelum", date: g.selectByDate };
  if (g.phase === "Done") return { label: "Unduhan sampai", date: g.downloadExpiry };
  return { label: "Feedback sebelum", date: g.feedbackByDate };
}

function FolderModal({ type, initial, onLoad, onClose }: { type: FolderType; initial: string; onLoad: (url: string) => Promise<boolean>; onClose: () => void }) {
  const [url, setUrl] = useState(initial), [busy, setBusy] = useState(false);
  const info = FOLDERS[type];
  return <div className="modal-backdrop" onClick={() => !busy && onClose()}><div className="quick-modal cp-modal dl-small-modal" role="dialog" aria-label={`Muat ${info.label}`} onClick={e => e.stopPropagation()}>
    <button className="modal-close" onClick={onClose} aria-label="Tutup"><X size={18} /></button>
    <div className="cp-modal-head"><span className="modal-icon"><FolderOpen size={21} /></span><div><h2>{info.label}</h2><p>{info.hint}</p></div></div>
    <div className="settings-field full"><label htmlFor="fm-url">Link folder Google Drive</label><input id="fm-url" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://drive.google.com/drive/folders/…" autoFocus /><small className="dl-hint">Bagikan folder sebagai “Siapa saja yang memiliki link”.</small></div>
    <div className="cp-modal-actions">{initial && <a className="outline-button" href={initial} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Buka folder</a>}<button className="outline-button" onClick={onClose} disabled={busy}>Batal</button><button className="primary-button" disabled={busy || !url.trim()} onClick={async () => { setBusy(true); const ok = await onLoad(url.trim()); setBusy(false); if (ok) onClose(); }}><RefreshCw size={15} /> {busy ? "Memuat…" : "Muat foto"}</button></div>
  </div></div>;
}

/** Copies chosen photos (any stage) to showcase.forior.id as one portfolio; publishing again updates the same entry. */
function ShowcaseModal({ rowId, g, onDone, onClose }: { rowId: string; g: Gallery; onDone: (g: Gallery) => void; onClose: () => void }) {
  const [cloud] = useCloud();
  const stages = (["final", "revision", "draft", "preview"] as FolderType[]).filter(t => g[`${t}Photos` as const].length);
  const known = g.showcase?.files ?? {};
  const all = stages.flatMap(t => g[`${t}Photos` as const]);
  const [stage, setStage] = useState<FolderType | undefined>(stages[0]);
  const [picked, setPicked] = useState<string[]>(() => all.filter(p => known[p.id]).map(p => p.id).filter((id, i, a) => a.indexOf(id) === i));
  const [cover, setCover] = useState(picked[0] ?? "");
  const guess = SHOWCASE_CATEGORIES.find(c => c.toLowerCase() === (g.plan?.propertyType ?? "").toLowerCase());
  const [f, setF] = useState({ title: g.title, brand: g.client?.company ?? "", location: g.city ?? "", caption: "", categories: guess ? [guess] : [] as string[] });
  const [busy, setBusy] = useState("");
  const photos = stage ? g[`${stage}Photos` as const] : [];
  const toggle = (id: string) => { setPicked(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id]); if (!cover) setCover(id); else if (cover === id) setCover(picked.find(x => x !== id) ?? ""); };
  const allOn = photos.length > 0 && photos.every(p => picked.includes(p.id));
  const publish = async () => {
    const order = [cover, ...picked.filter(id => id !== cover)], urls: Record<string, string> = { ...known };
    try {
      let done = 0;
      const todo = order.filter(id => !urls[id]);
      const work = async () => { for (let id = todo.shift(); id; id = todo.shift()) { setBusy(`Menyalin foto ${++done}/${order.filter(x => !known[x]).length}…`); urls[id] = (await callServer<{ url: string }>("showcase.upload", { rowId, fileId: id })).url; } };
      await Promise.all([work(), work(), work()]);
      setBusy("Menyimpan ke showcase…");
      const { showcase } = await callServer<{ showcase: NonNullable<Gallery["showcase"]> }>("showcase.publish", { rowId, ...f, image: urls[cover], gallery: order.slice(1).map(id => urls[id]), files: Object.fromEntries(order.map(id => [id, urls[id]])) });
      onDone({ ...g, showcase });
      notify(`Tampil di showcase: ${showcase.url}`); onClose();
    } catch (e) { notify(e instanceof Error ? e.message : String(e)); } finally { setBusy(""); }
  };
  const ready = f.title.trim() && f.categories.length && cover && picked.includes(cover);
  return <div className="modal-backdrop" onClick={() => !busy && onClose()}><div className="quick-modal cp-modal sc-modal" role="dialog" aria-label="Publish ke Showcase" onClick={e => e.stopPropagation()}>
    <button className="modal-close" onClick={onClose} aria-label="Tutup" disabled={!!busy}><X size={18} /></button>
    <div className="cp-modal-head"><span className="modal-icon"><Sparkles size={21} /></span><div><h2>{g.showcase ? "Update di Showcase" : "Publish ke Showcase"}</h2><p>Foto terpilih disalin ke showcase.forior.id sebagai satu portofolio.{g.showcase && <> Sudah tampil di <a href={g.showcase.url} target="_blank" rel="noreferrer">{g.showcase.url.replace("https://", "")}</a>; publish lagi akan memperbaruinya.</>}</p></div></div>
    {!cloud.keys.showcase_sa ? <p className="x-empty">Simpan dulu service account Firebase di Settings › Integrasi › Showcase.</p> : !stages.length ? <p className="x-empty">Project ini belum punya foto.</p> : <>
      <div className="dl-form">
        <div className="settings-field full"><label htmlFor="sc-title">Judul</label><input id="sc-title" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} maxLength={140} /></div>
        <div className="settings-field"><label htmlFor="sc-brand">Brand / properti</label><input id="sc-brand" value={f.brand} onChange={e => setF({ ...f, brand: e.target.value })} placeholder="Kosongkan bila tidak ingin ditampilkan" /></div>
        <div className="settings-field"><label htmlFor="sc-loc">Lokasi</label><input id="sc-loc" value={f.location} onChange={e => setF({ ...f, location: e.target.value })} /></div>
        <div className="settings-field full"><label>Kategori</label><div className="f-chips sc-cats">{SHOWCASE_CATEGORIES.map(c => <button type="button" key={c} className={f.categories.includes(c) ? "active" : ""} onClick={() => setF({ ...f, categories: f.categories.includes(c) ? f.categories.filter(x => x !== c) : [...f.categories, c] })}>{c}</button>)}</div></div>
        <div className="settings-field full"><label htmlFor="sc-cap">Caption (opsional)</label><textarea id="sc-cap" rows={2} value={f.caption} onChange={e => setF({ ...f, caption: e.target.value })} /></div>
      </div>
      <div className="sc-bar"><div className="f-chips">{stages.map(t => <button type="button" key={t} className={stage === t ? "active" : ""} onClick={() => setStage(t)}>{SET_LABEL[t]} <small>{g[`${t}Photos` as const].filter(p => picked.includes(p.id)).length}/{g[`${t}Photos` as const].length}</small></button>)}</div>
        <button type="button" className="outline-button" onClick={() => setPicked(p => allOn ? p.filter(id => !photos.some(x => x.id === id)) : [...p, ...photos.map(x => x.id).filter(id => !p.includes(id))])}>{allOn ? "Batal pilih semua" : "Pilih semua"}</button></div>
      <p className="dl-hint">{picked.length} foto dipilih. Ketuk foto untuk memilih, ketuk <Star size={12} /> untuk menjadikannya cover.</p>
      <div className="sc-grid">{photos.map(p => { const on = picked.includes(p.id); return <div key={p.id} className={`sc-ph ${on ? "on" : ""}`}><button type="button" className="sc-pick" onClick={() => toggle(p.id)} aria-pressed={on} aria-label={p.name}><img src={p.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />{on && <i><Check size={13} /></i>}</button><button type="button" className={`sc-star ${cover === p.id ? "on" : ""}`} aria-label={`Jadikan cover: ${p.name}`} onClick={() => { if (!on) setPicked(x => [...x, p.id]); setCover(p.id); }}><Star size={13} /></button></div>; })}</div>
    </>}
    <div className="cp-modal-actions">{g.showcase && <a className="outline-button" href={g.showcase.url} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Lihat</a>}<button className="outline-button" onClick={onClose} disabled={!!busy}>Batal</button><button className="primary-button" disabled={!!busy || !ready || !cloud.keys.showcase_sa} onClick={publish}><Sparkles size={15} /> {busy || (g.showcase ? "Update" : "Publish")}</button></div>
  </div></div>;
}

/** Jenis (thread code) and city; the city's 3-letter code shows as you type. */
function KindCity({ kind, city, maps, onKind, onCity, onMaps }: { kind: ProjectKind; city: string; maps: string; onKind: (k: ProjectKind) => void; onCity: (c: string) => void; onMaps: (m: string) => void }) {
  return <>
    <div className="settings-field"><label>Jenis project</label><div className="f-chips dl-kinds">{PROJECT_KINDS.map(k => <button type="button" key={k} className={kind === k ? "active" : ""} onClick={() => onKind(k)} title={KIND_LABEL[k]}>{k}</button>)}</div><small className="dl-hint">{KIND_LABEL[kind]}</small></div>
    <div className="settings-field"><label htmlFor="g-city">Kota shoot</label><input id="g-city" list="dl-cities" value={city} onChange={e => onCity(e.target.value)} placeholder="mis. Bogor" /><datalist id="dl-cities">{CITIES.map(c => <option key={c} value={c} />)}</datalist><small className="dl-hint">{city.trim() ? <>Kode kota: <b>{cityCode(city)}</b></> : "Kode 3 huruf dibuat otomatis (Bogor → BGR)."}</small></div>
    <div className="settings-field full"><label htmlFor="g-maps">Lokasi Google Maps</label><input id="g-maps" value={maps} onChange={e => onMaps(e.target.value)} placeholder="https://maps.app.goo.gl/…" /><small className="dl-hint">{maps.trim() && !mapsLink(maps) ? "Link belum dikenali — di Google Maps: pilih lokasi → Bagikan → Salin link." : "Tampil di notif Discord, halaman klien, dan Google Calendar."}</small></div>
  </>;
}

/** Where this project's Discord notifications go: its own thread (through the bot) or the team channel. */
function DiscordCard({ rowId, g, onSave }: { rowId: string; g: Gallery; onSave: (g: Gallery) => Promise<boolean> }) {
  const [cloud] = useCloud();
  const [busy, setBusy] = useState(""), [pasting, setPasting] = useState(false), [link, setLink] = useState("");
  if (!cloud.keys.discord_bot && !g.discord) return null;
  const run = (action: string, extra: Record<string, unknown> = {}) => async () => {
    setBusy(action);
    try {
      const { discord } = await callServer<{ discord: DiscordThread }>(action, { rowId, ...extra });
      if (await onSave({ ...g, discord })) { notify(action === "discord.thread.create" ? "Thread Discord dibuat." : "Thread Discord tersambung."); setPasting(false); setLink(""); }
    } catch (e) { notify(e instanceof Error ? e.message : String(e)); } finally { setBusy(""); }
  };
  const unlink = async () => { if (await confirmDialog("Lepas thread ini dari project? Thread di Discord tidak dihapus; notif kembali masuk ke channel tim.")) onSave({ ...g, discord: undefined }); };
  return <section className="panel dl-card-side dl-discord">
    <div className="dl-side-head"><h3>Discord</h3></div>
    {g.discord
      ? <><div className="dl-dc-thread"><span>#</span><div><b>{g.discord.name}</b><small>Notif project ini masuk ke thread ini</small></div></div>
        <div className="x-row"><a className="outline-button" href={threadUrl(g.discord)} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} /> Buka di Discord</a><button className="outline-button" onClick={() => setPasting(p => !p)}>Ganti thread</button><button className="outline-button x-danger" onClick={unlink}>Lepas</button></div></>
      : <><p className="dl-hint">Belum ada thread — notif project ini masuk ke channel tim.</p>
        <div className="x-row"><button className="primary-button" disabled={!!busy || !g.shootDate} onClick={run("discord.thread.create")}><Plus size={15} /> {busy === "discord.thread.create" ? "Membuat…" : "Buat thread Discord"}</button><button className="outline-button" onClick={() => setPasting(p => !p)}><Link2 size={14} /> Tempel link thread</button></div>
        {!g.shootDate && <small className="dl-hint">Isi jadwal shoot dulu (Edit detail) — thread dibuat di channel bulan shoot.</small>}</>}
    {pasting && <div className="x-row dl-dc-paste"><input value={link} onChange={e => setLink(e.target.value)} placeholder="https://discord.com/channels/…" aria-label="Link thread Discord" /><button className="primary-button" disabled={!link.trim() || !!busy} onClick={run("discord.thread.link", { link: link.trim() })}>{busy === "discord.thread.link" ? "Menyambung…" : "Sambungkan"}</button></div>}
    {pasting && <small className="dl-hint">Di Discord: tekan lama (atau klik kanan) thread project → Salin Link.</small>}
  </section>;
}

function EditDetailsModal({ rowId, g, link, onSave, onClose }: { rowId: string; g: Gallery; link: string; onSave: (g: Gallery) => Promise<boolean>; onClose: () => void }) {
  const [form, setForm] = useState(() => toForm(g)), [busy, setBusy] = useState(false), [tellClient, setTellClient] = useState(true);
  const [waCfg] = useStored<unknown>(WA_TEMPLATES_KEY, {}), canTell = waOn(waTemplates(waCfg), "resched");
  const moved = !!form.shootDate && form.shootDate !== (g.shootDate?.slice(0, 16) ?? "");
  const f = (k: keyof typeof form, label: string, type = "text") => <div className="settings-field"><label htmlFor={`e-${k}`}>{label}</label><input id={`e-${k}`} type={type} value={form[k]} onChange={e => setForm(x => ({ ...x, [k]: e.target.value }))} /></div>;
  const save = async () => {
    if (form.mapsUrl.trim() && !mapsLink(form.mapsUrl)) return notify("Link lokasi belum dikenali, jadi belum disimpan. Di Google Maps: pilih lokasi › Bagikan › Salin link.");
    setBusy(true);
    const next: Gallery = { ...g, title: form.title.trim() || g.title, slug: slugify(form.slug || form.title), client: { company: form.company, contact: form.contact, whatsapp: form.whatsapp, email: form.email }, selectionLimit: Math.max(0, Number(form.selectionLimit) || 0), rawSelectionLimit: Math.max(0, Number(form.rawSelectionLimit) || 0), selectByDate: form.selectByDate, feedbackByDate: form.feedbackByDate, downloadExpiry: form.downloadExpiry, shootDate: form.shootDate || undefined, kind: form.kind as ProjectKind, city: form.city.trim() || undefined, mapsUrl: mapsLink(form.mapsUrl) || undefined };
    const name = g.discord && threadName(next);
    if (g.discord && name) next.discord = { ...g.discord, name };
    const ok = await onSave(next);
    if (!ok) { setBusy(false); return; }
    let msg = "Detail galeri disimpan.";
    // The server renames the thread and, when the shoot moved, posts to it and messages the client.
    if (g.discord || moved) {
      try {
        const r = await callServer<{ renamed?: string; renameError?: string; wa?: string }>("project.changed", { rowId, ...(moved ? { from: g.shootDate ?? "", wa: canTell && tellClient && !!waNumber(next) } : {}) });
        if (r.renameError) msg += ` Nama thread Discord belum berubah (${r.renameError}).`;
        if (r.wa === "sent") msg += " Klien sudah dikabari via WA.";
        else if (r.wa === "queued") msg += " WA ke klien dijadwalkan pukul 08.00 WIB (di luar jam kirim).";
        else if (r.wa) msg += ` WA ke klien gagal: ${r.wa}.`;
      } catch (e) { msg += ` Notif jadwal gagal: ${e instanceof Error ? e.message : e}`; }
    }
    // Keep the Google Calendar event in step; Google emails its guests (the client) the change.
    const cal = shootSyncOf(rowId), guests = clientGuest(next, cal);
    if (cal?.eventId && next.shootDate && (moved || next.title !== g.title || next.mapsUrl !== g.mapsUrl || cal.page !== galleryLink(next.slug) || guests.length)) {
      try { await pushShoot({ id: rowId, data: next }, cal.accountId, { guests }); msg += guests.length ? " Undangan Google Calendar dikirim ke email klien." : " Google Calendar ikut diperbarui."; }
      catch (e) { msg += ` Google Calendar belum diperbarui: ${e instanceof Error ? e.message : e}`; }
    }
    setBusy(false); notify(msg); onClose();
  };
  return <div className="modal-backdrop" onClick={() => !busy && onClose()}><div className="quick-modal cp-modal" role="dialog" aria-label="Edit detail galeri" onClick={e => e.stopPropagation()}>
    <button className="modal-close" onClick={onClose} aria-label="Tutup"><X size={18} /></button>
    <div className="cp-modal-head"><span className="modal-icon"><Pencil size={20} /></span><div><h2>Edit detail galeri</h2><p>Perubahan langsung terlihat di halaman klien.</p></div></div>
    <div className="cp-form dl-form">
      <div className="settings-field full"><label htmlFor="e-title">Judul</label><input id="e-title" value={form.title} onChange={e => setForm(x => ({ ...x, title: e.target.value }))} /></div>
      <div className="settings-field full"><label htmlFor="e-slug">Permalink</label><div className="dl-slug"><span>{link.replace(/^https?:\/\//, "").replace(/[^/=]*$/, "")}</span><input id="e-slug" value={form.slug} onChange={e => setForm(x => ({ ...x, slug: e.target.value }))} placeholder="nama-proyek" /></div></div>
      {f("company", "Klien / perusahaan")}{f("contact", "Nama PIC")}{f("whatsapp", "WhatsApp")}{f("email", "Email")}
      {f("selectionLimit", "Kuota Edit (0 = tanpa batas)", "number")}{f("rawSelectionLimit", "Kuota RAW (0 = nonaktif)", "number")}
      {f("shootDate", "Jadwal shoot", "datetime-local")}{f("selectByDate", "Pilih foto sebelum", "date")}{f("feedbackByDate", "Feedback sebelum", "date")}{f("downloadExpiry", "Unduhan sampai", "date")}
      <KindCity kind={form.kind as ProjectKind} city={form.city} maps={form.mapsUrl} onKind={kind => setForm(x => ({ ...x, kind }))} onCity={city => setForm(x => ({ ...x, city }))} onMaps={mapsUrl => setForm(x => ({ ...x, mapsUrl }))} />
      {moved && canTell && waNumber({ ...g, client: { ...g.client, whatsapp: form.whatsapp } }) && <label className="settings-field full dl-wa-opt"><span><input type="checkbox" checked={tellClient} onChange={e => setTellClient(e.target.checked)} /> Kabari klien via WA tentang jadwal baru</span></label>}
    </div>
    <div className="cp-modal-actions"><button className="outline-button" onClick={onClose} disabled={busy}>Batal</button><button className="primary-button" onClick={save} disabled={busy}><Check size={15} /> {busy ? "Menyimpan…" : "Simpan"}</button></div>
  </div></div>;
}

function AdminLightbox({ photos, index, setIndex }: { photos: Photo[]; index: number; setIndex: (i: number | null) => void }) {
  const p = photos[index];
  const go = (d: number) => setIndex((index + d + photos.length) % photos.length);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setIndex(null); if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); };
    document.addEventListener("keydown", onKey); return () => document.removeEventListener("keydown", onKey);
  });
  if (!p) return null;
  return <div className="gv-lb" onClick={() => setIndex(null)}>
    <div className="gv-lb-top" onClick={e => e.stopPropagation()}><span>{p.name} <small>· {index + 1}/{photos.length}{p.section ? ` · ${p.section}` : ""}</small></span><button onClick={() => setIndex(null)} aria-label="Tutup"><X size={20} /></button></div>
    <div className="gv-lb-stage" onClick={e => e.stopPropagation()}><button className="gv-lb-nav" onClick={() => go(-1)} aria-label="Sebelumnya"><ChevronLeft size={24} /></button><img key={p.id} src={p.url} alt={p.name} referrerPolicy="no-referrer" /><button className="gv-lb-nav right" onClick={() => go(1)} aria-label="Berikutnya"><ChevronRight size={24} /></button></div>
    <div className="gv-lb-bottom dl-lb-info" onClick={e => e.stopPropagation()}>{p.selected && <span className="dl-tag edit">Dipilih untuk Edit</span>}{p.rawSelected && <span className="dl-tag raw">Dipilih RAW</span>}{p.note ? <p><MessageSquare size={14} /> {p.note}</p> : <p className="dl-muted">Tidak ada catatan klien.</p>}<a href={`https://drive.google.com/file/d/${p.id}/view`} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Buka di Drive</a></div>
  </div>;
}

/** Clipboard can be refused (permissions, insecure context); say so instead of failing silently. */
const copyText = (text: string, ok: string) => {
  if (!navigator.clipboard) return notify("Browser tidak mengizinkan menyalin otomatis. Salin manual.");
  navigator.clipboard.writeText(text).then(() => notify(ok), () => notify("Browser menolak akses clipboard. Salin manual."));
};
/** Photos rendered at first and added each time the list end scrolls into view. */
const BATCH = 25;

function GalleryManage({ row, onBack, onSave, onLocal, onDelete }: { row: Row; onBack: () => void; onSave: (g: Gallery) => Promise<boolean>; onLocal: (g: Gallery) => void; onDelete: () => void }) {
  const g = row.data;
  const canDelete = activeWorkspace()?.role !== "editor"; // database also refuses deletes from editors
  const link = galleryLink(g.slug);
  const canBill = activeWorkspace()?.role !== "editor"; // invoices are Owner/Admin only (the database refuses editors too)
  const [tab, setTab] = useState<"galeri" | "video" | "revisi" | "invoice" | "catatan" | "aktivitas">(() => (!g.previewFolderUrl && !g.previewPhotos.length && (g.videos?.length ?? 0) > 0 ? "video" : "galeri"));
  const videoTodo = (g.videos ?? []).filter(v => v.status === "revision" || v.status === "approved").length;
  const [set, setSet] = useState<FolderType>(() => stageSet(g));
  const [filter, setFilter] = useState(() => stageFilter(g));
  const [sort, setSort] = useState<"az" | "za">("az");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [limit, setLimit] = useState(BATCH);
  const sentinel = useRef<HTMLDivElement | null>(null);
  const [menu, setMenu] = useState<"" | "more" | "add">("");
  const [modal, setModal] = useState<"" | "edit" | "showcase" | FolderType>("");
  const [lb, setLb] = useState<number | null>(null);
  const [notes, setNotes] = useState(g.notes ?? "");
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setSlot(document.getElementById("page-heading-slot")); }, []);
  useEffect(() => { setSet(stageSet(g)); setFilter(stageFilter(g)); }, [g.phase]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setNotes(g.notes ?? ""), [g.notes]);
  useEffect(() => setLimit(BATCH), [set, filter, sort]);

  const copy = () => copyText(link, "Link klien disalin.");
  const waStage: WaStage = g.phase === "Done" ? "final" : g.phase === "Revision" && g.revisionPhotos.length ? "revision" : g.phase === "Client Review" || g.phase === "Revision" ? "draft" : "preview";
  // Loading a stage's photos WhatsApps the client automatically (server, once per stage); this opens WhatsApp to send or resend by hand.
  const [waCfg] = useStored<unknown>(WA_TEMPLATES_KEY, {}), [turnCfg] = useStored<unknown>(TURNAROUND_KEY, TURNAROUND);
  const sendWA = () => waNumber(g) ? window.open(waLink(g, link, waStage, waTemplates(waCfg))!, "_blank", "noopener") : notify("Nomor WhatsApp klien belum diisi. Isi lewat Edit detail.");
  const tellDiscord = (stage: string, base: Gallery = g) => callServer<{ wa?: string }>("discord.phase", { rowId: row.id, stage })
    .then(r => { if (!r?.wa) return; notify(r.wa); if (r.wa.startsWith("📲")) onSave({ ...base, waSent: { ...base.waSent, [stage]: new Date().toISOString() } }); })
    .catch(e => notify(`Notif Discord gagal: ${e instanceof Error ? e.message : e}`));
  const load = (type: FolderType) => async (url: string) => {
    try {
      const files = await listSectioned(url);
      // Loading the draft moves the project to Client Review, loading the final to Done; the first preview, draft or final load tells the admin on Discord,
      // and every revision load does (the server WhatsApps the client once per revision round).
      const to = files.length && type === "draft" && PHASES.indexOf(g.phase) < PHASES.indexOf("Client Review") ? "Client Review" : files.length && type === "final" && g.phase !== "Done" ? "Done" : null;
      const next = withFolder(to ? setPhase(g, to) : g, type, url, files);
      if (!(await onSave(next))) return false;
      notify(`${files.length} foto ${SET_LABEL[type].toLowerCase()} dimuat dari Google Drive.${to ? ` Tahap diubah ke ${PHASE_SHORT[to]}.` : ""}`); setSet(type); setFilter("all"); setTab("galeri");
      const first = !photosOf(g, type).length;
      if (files.length && (to || first || type === "revision")) tellDiscord(type, next);
      return true;
    } catch (e) { notify(e instanceof Error ? e.message : String(e)); return false; }
  };
  const changePhase = async (p: string) => {
    if (p === "Preview" && g.previewSubmittedAt && !await confirmDialog("Buka kembali pemilihan? Klien bisa mengubah pilihan lalu mengirim ulang. Pilihan dan catatan yang ada tetap tersimpan.")) return;
    const ok = await onSave(setPhase(g, p));
    if (!ok) return;
    notify(`Tahap diubah ke ${PHASE_SHORT[p as Phase] ?? p}.`);
    // Started editing (FYI), Draft and Done (ping the admin with the client link); skipped quietly without Discord.
    const stage = { "Editing Progress": "editing", "Client Review": "draft", Done: "final" }[p as string];
    if (p !== g.phase && stage) tellDiscord(stage, setPhase(g, p));
  };
  const resolve = (id: string, status: "Open" | "Resolved") => onSave({ ...g, revisions: g.revisions.map(r => (r.id === id ? { ...r, status } : r)) });

  const picked = g.previewPhotos.filter(p => p.selected), raw = g.previewPhotos.filter(p => p.rawSelected);
  const openRev = g.revisions.filter(r => r.status === "Open").length;
  const due = dueOf(g);
  const available = (Object.keys(SET_LABEL) as FolderType[]).filter(t => photosOf(g, t).length || t === set);
  const all = photosOf(g, set);
  const shown = useMemo(() => {
    const list = all.filter(p => filter === "all" ? true : filter === "edit" ? p.selected : filter === "raw" ? p.rawSelected : filter === "none" ? !p.selected && !p.rawSelected : !!p.note);
    // Sort by name inside each Drive sub-folder, keeping the folders in their loaded order.
    const sec = new Map<string | null, number>(); list.forEach(p => { if (!sec.has(p.section)) sec.set(p.section, sec.size); });
    return [...list].sort((a, b) => sec.get(a.section)! - sec.get(b.section)! || (sort === "az" ? byName(a, b) : byName(b, a)));
  }, [all, filter, sort]);
  const visible = shown.slice(0, limit);
  // A heading wherever a new Drive sub-folder starts (only when the set has sub-folders).
  const secHead = (k: number) => { const p = visible[k]; return p.section && p.section !== visible[k - 1]?.section ? <h4 className="dl-psec">{p.section}<small>{shown.filter(x => x.section === p.section).length} foto</small></h4> : null; };
  const more = shown.length > limit;
  // Infinite scroll: load the next batch when the end of the grid comes near the viewport.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !more || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) setLimit(n => n + BATCH); }, { rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [more, limit, tab, view]);
  const filters: [string, string][] = set === "preview" ? [["all", "Semua status"], ["edit", "Dipilih Edit"], ["raw", "Dipilih RAW"], ["none", "Belum dipilih"], ["note", "Ada catatan"]] : [["all", "Semua foto"], ["note", "Ada catatan klien"]];
  const clientNotes = [...g.previewPhotos.filter(p => p.note).map(p => ({ p, set: "Preview" })), ...g.draftPhotos.filter(p => p.note).map(p => ({ p, set: "Draft" })), ...g.revisionPhotos.filter(p => p.note).map(p => ({ p, set: "Revisi" }))];
  const activity = [
    { at: g.createdAt, text: g.importedFrom ? "Galeri dibuat (disalin dari Workspace lama)" : "Galeri dibuat", icon: <Plus size={14} /> },
    { at: g.previewSubmittedAt, text: `Klien mengirim pilihan Edit (${picked.length} foto)`, icon: <Heart size={14} /> },
    { at: g.rawSubmittedAt, text: `Klien mengirim pilihan RAW (${raw.length} foto)`, icon: <Heart size={14} /> },
    { at: g.rush?.at, text: g.rush ? `Klien mengambil prioritas ${g.rush.name} (target ${fmtDate(g.rush.due)})` : "", icon: <Zap size={14} /> },
    ...(g.quotaAddons ?? []).map(a => ({ at: a.at, text: a.custom ? "Klien memilih paket bebas pilih" : `Klien menambah kuota +${a.photos} foto`, icon: <Plus size={14} /> })),
    ...g.revisions.map(r => ({ at: r.createdAt, text: `Klien minta revisi${r.photoNotes.length ? ` (${r.photoNotes.length} catatan foto)` : ""}`, icon: <MessageSquare size={14} /> })),
    { at: g.draftApprovedAt, text: "Klien menyetujui hasil edit", icon: <Check size={14} /> },
    { at: g.importedAt, text: "Data diperbarui dari Workspace lama", icon: <RefreshCw size={14} /> }
  ].filter((x): x is { at: string; text: string; icon: React.ReactElement } => !!x.at).sort((a, b) => b.at.localeCompare(a.at));

  // Previews are exported as JPG but the edit is done on the RAW, so names are copied without the extension.
  const copyNames = (list: Photo[], what: string) => copyText(lightroomList(list.map(p => p.name)).split(" ").join("\n"), `${list.length} nama file ${what} disalin (tanpa ekstensi).`);
  // Lightroom Classic: Library Filter › Text › Filename › Contains takes one line; names without the extension also match the RAW files.
  const copyForLightroom = (list: Photo[], what: string) => copyText(lightroomList(list.map(p => p.name)), `${list.length} ${what} disalin untuk Lightroom. Library Filter › Text › Filename › Contains, lalu tempel.`);
  const showPicks = () => { setTab("galeri"); setSet("preview"); setFilter("edit"); };
  // "Langkah berikutnya": the structured Workspace workflow, one clear next action per phase.
  const next: { title: string; text: string; icon: React.ReactNode; tone?: string; actions: React.ReactNode } | null =
    g.phase === "Preview" ? (!g.previewPhotos.length && g.shootDate && new Date(g.shootDate).getTime() > Date.now()
      ? { title: `Shoot dijadwalkan ${fmtShoot(g.shootDate)}`, text: "Setelah shoot, unggah foto preview ke Google Drive lalu muat di sini agar klien bisa mulai memilih.", icon: <CalendarDays size={18} />, tone: "blue", actions: <><button className="outline-button dl-wa" onClick={sendWA}><MessageCircle size={15} /> Konfirmasi via WA</button><button className="outline-button" onClick={() => setModal("edit")}><Pencil size={15} /> Ubah jadwal</button><button className="primary-button" onClick={() => setModal("preview")}><FolderOpen size={15} /> Muat folder preview</button></> }
      : !g.previewPhotos.length
      ? { title: "Muat foto preview", text: "Tempel link folder Drive berisi foto preview agar klien bisa mulai memilih.", icon: <FolderOpen size={18} />, actions: <button className="primary-button" onClick={() => setModal("preview")}><FolderOpen size={15} /> Muat folder preview</button> }
      : g.previewSubmittedAt && g.rawSelectionLimit && !g.rawSubmittedAt
        ? { title: "Klien sedang memilih foto RAW", text: `Pilihan Edit (${picked.length} foto) sudah masuk. Tahap otomatis pindah ke Pemilihan setelah klien mengirim pilihan RAW.`, icon: <Heart size={18} />, actions: <button className="outline-button dl-wa" onClick={sendWA}><MessageCircle size={15} /> Ingatkan via WA</button> }
        : { title: "Menunggu klien memilih foto", text: `Kirim link galeri ke klien. Saat klien menekan "Kirim Pilihan", tahap otomatis pindah ke Pemilihan.${g.selectionLimit ? ` Kuota: ${g.selectionLimit} foto.` : ""}`, icon: <Heart size={18} />, actions: <><button className="outline-button dl-wa" onClick={sendWA}><MessageCircle size={15} /> Kirim WA</button><button className="outline-button" onClick={copy}><Link2 size={15} /> Salin link</button></> })
    : g.phase === "Client Selection" ? { title: `Klien memilih ${picked.length} foto untuk diedit${raw.length ? ` + ${raw.length} RAW` : ""}`, text: "Cek foto pilihan dan catatannya, lalu mulai edit. Pindahkan ke Editing supaya klien tahu fotonya sedang dikerjakan.", icon: <Check size={18} />, tone: "blue", actions: <><button className="outline-button" onClick={() => copyNames(picked, "foto Edit")}><Copy size={15} /> Salin nama file</button><button className="outline-button" onClick={() => copyForLightroom(picked, "foto Edit")}><Copy size={15} /> Salin untuk Lightroom</button>{raw.length > 0 && <><button className="outline-button" onClick={() => copyNames(raw, "foto RAW")}><Copy size={15} /> Nama file RAW</button><button className="outline-button" onClick={() => copyForLightroom(raw, "foto RAW")}><Copy size={15} /> RAW untuk Lightroom</button></>}<button className="primary-button" onClick={() => changePhase("Editing Progress")}><Pencil size={15} /> Mulai editing</button></> }
    : g.phase === "Editing Progress" ? { title: `Sedang diedit: ${picked.length} foto pilihan`, text: g.draftPhotos.length ? `${g.draftPhotos.length} foto draft sudah dimuat. Kirim ke klien untuk direview.` : "Setelah selesai, unggah hasil edit ke folder Drive, muat di sini, lalu kirim ke klien untuk review.", icon: <Pencil size={18} />, tone: "amber", actions: <><button className="outline-button" onClick={showPicks}><Images size={15} /> Lihat foto pilihan</button><button className="outline-button" onClick={() => copyNames(picked, "foto Edit")}><Copy size={15} /> Salin nama file</button><button className="outline-button" onClick={() => copyForLightroom(picked, "foto Edit")}><Copy size={15} /> Salin untuk Lightroom</button><button className={g.draftPhotos.length ? "outline-button" : "primary-button"} onClick={() => setModal("draft")}><FolderOpen size={15} /> {g.draftPhotos.length ? "Muat ulang draft" : "Muat folder draft"}</button>{g.draftPhotos.length > 0 && <button className="primary-button" onClick={() => changePhase("Client Review")}><MessageCircle size={15} /> Kirim untuk review</button>}</> }
    : g.phase === "Client Review" ? { title: "Menunggu review klien", text: `Klien me-review ${g.draftPhotos.length} foto draft. Jika klien minta revisi, tahap otomatis pindah ke Revisi; jika disetujui, otomatis Selesai.`, icon: <MessageSquare size={18} />, tone: "blue", actions: <button className="outline-button dl-wa" onClick={sendWA}><MessageCircle size={15} /> Kirim WA</button> }
    : g.phase === "Revision" ? { title: g.revisionPhotos.length ? "Hasil revisi sudah dimuat" : `Kerjakan revisi${openRev ? ` (${openRev} permintaan terbuka)` : ""}`, text: g.revisionPhotos.length ? "Klien bisa me-review hasil revisi. Jika disetujui, tahap otomatis Selesai." : "Lihat catatan revisi klien, unggah hasil revisi ke folder Drive, lalu muat di sini.", icon: <RefreshCw size={18} />, tone: "orange", actions: <><button className="outline-button" onClick={() => setTab("revisi")}><MessageSquare size={15} /> Lihat catatan revisi</button><button className="primary-button" onClick={() => setModal("revision")}><FolderOpen size={15} /> {g.revisionPhotos.length ? "Muat ulang revisi" : "Muat hasil revisi"}</button></> }
    : !g.finalPhotos.length ? { title: "Muat foto final", text: "Klien sudah menyetujui. Unggah foto final resolusi tinggi ke Drive dan muat di sini agar klien bisa mengunduh.", icon: <Download size={18} />, tone: "green", actions: <button className="primary-button" onClick={() => setModal("final")}><FolderOpen size={15} /> Muat folder final</button> }
    : { title: "Project selesai", text: `${g.finalPhotos.length} foto final tersedia untuk diunduh klien sampai ${fmtDate(g.downloadExpiry)}.`, icon: <Check size={18} />, tone: "green", actions: <button className="outline-button dl-wa" onClick={sendWA}><MessageCircle size={15} /> Kirim link unduhan</button> };

  const header = <div className="dl-top">
    <div className="dl-top-main">
      <BackButton label="Projects" onClick={onBack} />
      <h1>{g.title}</h1>
      <div className="dl-top-chips">{g.client?.company && <span className="dl-chip"><Building2 size={13} /> {g.client.company}</span>}<span className={`dl-phase ${PHASE_CLASS[g.phase]}`}><Check size={12} /> {PHASE_SHORT[g.phase]}</span>{due.date && <span className="dl-due"><Clock size={13} /> {due.label}: {due.label === "Shoot" ? fmtShoot(due.date) : fmtDate(due.date)}</span>}</div>
    </div>
    <div className="dl-top-actions">
      <div className="dropdown-wrap"><button className="outline-button dl-icon-btn" aria-label="Aksi lain" aria-expanded={menu === "more"} onClick={() => setMenu(menu === "more" ? "" : "more")}><MoreHorizontal size={17} /></button>
        {menu === "more" && <div className="floating-menu dl-menu" onMouseLeave={() => setMenu("")}>
          <button onClick={() => { setModal("edit"); setMenu(""); }}><Pencil size={14} /> Edit detail</button>
          <button onClick={() => { setModal("showcase"); setMenu(""); }}><Sparkles size={14} /> {g.showcase ? "Update di Showcase" : "Publish ke Showcase"}</button>
          {g.previewSubmittedAt && <button onClick={() => { changePhase("Preview"); setMenu(""); }}><RotateCcw size={14} /> Buka kembali pemilihan</button>}
          {canDelete && <button className="x-danger" onClick={() => { setMenu(""); onDelete(); }}><Trash2 size={14} /> Hapus galeri</button>}
        </div>}
      </div>
      <button className="outline-button" onClick={copy}><Link2 size={15} /> Salin link</button>
      <a className="outline-button" href={link} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Buka</a>
      <button className="outline-button dl-wa" onClick={sendWA}><MessageCircle size={15} /> Kirim WA</button>
    </div>
  </div>;

  return <div className="module-page dl-page dl-detail">
    {slot ? createPortal(header, slot) : header}

    <section className="panel dl-phase-panel">
      <PhaseTracker phase={g.phase} onPick={changePhase} />
      <div className="dl-flags">
        <label className="dl-phase-select"><span>Tahap project</span><span className="dl-select"><select value={g.phase} onChange={e => changePhase(e.target.value)} aria-label="Tahap delivery">{PHASES.map(p => <option key={p} value={p}>{PHASE_LABEL[p]}</option>)}</select><ChevronDown size={15} /></span></label>
        {g.previewSubmittedAt && <span className="dl-badge blue">Pilihan Edit terkirim · {fmtDate(g.previewSubmittedAt)}</span>}{g.rawSubmittedAt && <span className="dl-badge red">Pilihan RAW terkirim</span>}{g.draftApprovedAt && <span className="dl-badge green">Disetujui klien · {fmtDate(g.draftApprovedAt)}</span>}{g.shootConfirmedAt && <span className="dl-badge green">Jadwal shoot terkonfirmasi · DP lunas</span>}
      </div>
      {next && <div className={`dl-next ${next.tone ?? ""}`}><span className="dl-next-icon">{next.icon}</span><div><b>{next.title}</b><p>{next.text}</p></div><div className="dl-next-actions">{next.actions}</div></div>}
      {g.previewSubmittedAt && (g.phase === "Client Selection" || g.phase === "Preview") && <div className="dl-reopen"><RotateCcw size={16} /><p>Klien sudah mengirim pilihan. Izinkan klien mengganti pilihan? Pilihan dan catatan tetap tersimpan.</p><button className="outline-button" onClick={() => changePhase("Preview")}>Buka kembali pemilihan</button></div>}
    </section>

    <div className="dl-layout">
      <section className="panel dl-main">
        <div className="dl-tabs" role="tablist">
          {([["galeri", "Galeri Foto", <Images key="i" size={16} />, 0], ["video", "Video", <Film key="v" size={16} />, videoTodo], ["revisi", "Permintaan Revisi", <MessageSquare key="m" size={16} />, openRev], ...(canBill ? [["invoice", "Invoice", <Receipt key="r" size={16} />, 0] as const] : []), ["catatan", "Catatan", <FileText key="f" size={16} />, 0], ["aktivitas", "Aktivitas", <History key="h" size={16} />, 0]] as const).map(([k, label, icon, count]) =>
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "active" : ""} onClick={() => setTab(k)}>{icon} {label}{(k === "revisi" || (k === "video" && count > 0)) && <em className={count ? "hot" : ""}>{count}</em>}</button>)}
        </div>

        {tab === "video" && <AdminVideos g={g} onSave={onSave} />}
        {tab === "invoice" && canBill && <InvoiceTab rowId={row.id} g={g} link={link} onGallery={onLocal} />}
        {tab === "galeri" && <>
          <div className="dl-gtool">
            <div className="dl-gcount">{set === "preview" ? <><b>{picked.length} foto dipilih</b> / {all.length} total{raw.length > 0 && <span className="dl-raw-count"> · {raw.length} RAW</span>}</> : <><b>{all.length} foto {SET_LABEL[set].toLowerCase()}</b>{all.some(p => p.note) && <> · {all.filter(p => p.note).length} dengan catatan</>}</>}</div>
            <div className="dl-gcontrols">
              <div className="dl-seg dl-view" role="group" aria-label="Tampilan"><button className={view === "grid" ? "active" : ""} onClick={() => setView("grid")} aria-label="Grid"><LayoutGrid size={16} /></button><button className={view === "list" ? "active" : ""} onClick={() => setView("list")} aria-label="Daftar"><List size={16} /></button></div>
              <label className="dl-select"><select value={filter} onChange={e => setFilter(e.target.value)} aria-label="Filter status">{filters.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select><ChevronDown size={15} /></label>
              <button className="outline-button dl-sort" title="Urutkan menurut nama file" onClick={() => setSort(sort === "az" ? "za" : "az")}>Nama {sort === "az" ? "A–Z" : "Z–A"} <ArrowUpDown size={14} /></button>
              <div className="dropdown-wrap"><button className="primary-button dl-add" aria-expanded={menu === "add"} onClick={() => setMenu(menu === "add" ? "" : "add")}><Plus size={15} /> Tambah Foto <ChevronDown size={15} /></button>
                {menu === "add" && <div className="floating-menu dl-menu right" onMouseLeave={() => setMenu("")}>{(Object.keys(FOLDERS) as FolderType[]).map(t => <button key={t} onClick={() => { setModal(t); setMenu(""); }}><FolderOpen size={14} /> {g[FOLDERS[t].key] ? "Muat ulang" : "Muat"} {FOLDERS[t].label.toLowerCase()}{photosOf(g, t).length > 0 && <small>{photosOf(g, t).length}</small>}</button>)}</div>}
              </div>
            </div>
          </div>
          {available.length > 1 && <div className="dl-sets"><span>Set foto</span><div className="dl-seg" role="group" aria-label="Set foto">{available.map(t => <button key={t} className={set === t ? "active" : ""} onClick={() => { setSet(t); setFilter("all"); }}>{SET_LABEL[t]}<small>{photosOf(g, t).length}</small>{t === stageSet(g) && <i className="dl-now">tahap ini</i>}</button>)}</div></div>}

          {!all.length ? <div className="dl-empty dl-empty-tab"><FolderOpen size={26} /><h3>Belum ada foto {SET_LABEL[set].toLowerCase()}</h3><p>{FOLDERS[set].hint}</p><button className="primary-button" onClick={() => setModal(set)}><FolderOpen size={15} /> Muat folder {SET_LABEL[set].toLowerCase()}</button></div>
          : !shown.length ? <p className="x-empty">Tidak ada foto dengan filter ini.</p>
          : view === "grid" ? <div className="dl-pgrid">{visible.map((p, k) => { const i = shown.indexOf(p); return <Fragment key={p.id}>{secHead(k)}<button className={`dl-pcard ${p.selected ? "on" : ""} ${p.rawSelected ? "raw" : ""}`} onClick={() => setLb(i)} title={p.note || p.name}>
              <span className="dl-pimg"><img src={p.thumbnailUrl} alt={p.name} loading="lazy" referrerPolicy="no-referrer" />{set === "preview" && <i className={`dl-check ${p.selected ? "on" : ""}`}>{p.selected && <Check size={13} />}</i>}{p.note && <i className="dl-note-dot"><MessageSquare size={12} /></i>}</span>
              <span className="dl-pmeta"><span>{p.name}</span>{p.selected ? <em className="dl-tag edit">Edit</em> : p.rawSelected ? <em className="dl-tag raw">Raw</em> : p.note ? <em className="dl-tag note">Catatan</em> : null}</span>
              {p.note && <span className="dl-pnote-inline">{p.note}</span>}
            </button></Fragment>; })}</div>
          : <div className="dl-plist">{visible.map((p, k) => { const i = shown.indexOf(p); return <Fragment key={p.id}>{secHead(k)}<button className="dl-prow" onClick={() => setLb(i)}><img src={p.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /><span className="dl-prow-name"><b>{p.name}</b>{p.section && <small>{p.section}</small>}</span><span className="dl-prow-note">{p.note || <span className="dl-muted">—</span>}</span>{p.selected ? <em className="dl-tag edit">Edit</em> : p.rawSelected ? <em className="dl-tag raw">Raw</em> : <em className="dl-tag none">—</em>}</button></Fragment>; })}</div>}

          {shown.length > 0 && <div className="dl-loadmore" ref={sentinel}>{more ? <button className="outline-button" onClick={() => setLimit(n => n + BATCH)}>Muat {Math.min(BATCH, shown.length - limit)} foto lagi</button> : null}<small>Menampilkan {visible.length} dari {shown.length} foto</small></div>}
        </>}

        {tab === "revisi" && (g.revisions.length ? <div className="dl-revs">{[...g.revisions].reverse().map(r => <article key={r.id} className={r.status === "Open" ? "open" : ""}>
          <div><b>{fmtDate(r.createdAt)}</b><span className={`dl-badge ${r.status === "Open" ? "orange" : "green"}`}>{r.status === "Open" ? "Terbuka" : "Selesai"}</span></div>
          {r.text && <p>{r.text}</p>}{r.photoNotes.map((n, i) => <p key={i} className="dl-pnote"><b>{n.name}:</b> {n.note}</p>)}
          <button className="outline-button" onClick={() => resolve(r.id, r.status === "Open" ? "Resolved" : "Open")}>{r.status === "Open" ? <><Check size={14} /> Tandai selesai</> : "Buka lagi"}</button>
        </article>)}</div> : <div className="dl-empty dl-empty-tab"><MessageSquare size={26} /><h3>Belum ada permintaan revisi</h3><p>Permintaan revisi dari klien akan muncul di sini.</p></div>)}

        {tab === "catatan" && <div className="dl-notes">
          <div className="settings-field full"><label htmlFor="g-notes">Catatan internal (tidak terlihat klien)</label><textarea id="g-notes" rows={4} value={notes} onChange={e => setNotes(e.target.value)} placeholder="mis. klien minta tone hangat, kirim final paling lambat Jumat…" /></div>
          <div className="x-row"><button className="primary-button" disabled={notes === (g.notes ?? "")} onClick={() => onSave({ ...g, notes }).then(ok => ok && notify("Catatan disimpan."))}><Check size={15} /> Simpan catatan</button></div>
          <h3 className="dl-subhead">Catatan klien per foto <small>{clientNotes.length}</small></h3>
          {clientNotes.length ? <div className="dl-cnotes">{clientNotes.map(({ p, set: s }) => <div key={`${s}-${p.id}`} className="dl-cnote"><img src={p.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /><div><b>{p.name}</b><small>{s}</small><p>{p.note}</p></div></div>)}</div> : <p className="x-empty">Klien belum memberi catatan pada foto.</p>}
        </div>}

        {tab === "aktivitas" && (activity.length ? <ol className="dl-timeline">{activity.map((a, i) => <li key={i}><span className="dl-tl-icon">{a.icon}</span><div><b>{a.text}</b><small>{new Date(a.at).toLocaleString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</small></div></li>)}</ol> : <p className="x-empty">Belum ada aktivitas.</p>)}
      </section>

      <aside className="dl-side">
        <section className="panel dl-card-side">
          <div className="dl-side-head"><h3>Detail Project</h3><button className="outline-button" onClick={() => setModal("edit")}><Pencil size={14} /> Edit</button></div>
          <dl className="dl-kv">
            <div><dt><Building2 size={15} /> Klien</dt><dd>{g.client?.company || "—"}</dd></div>
            <div><dt><User size={15} /> PIC</dt><dd>{g.client?.contact || "—"}</dd></div>
            <div><dt><MessageCircle size={15} /> WhatsApp</dt><dd>{g.client?.whatsapp || "—"}</dd></div>
            <div><dt><Mail size={15} /> Email</dt><dd>{g.client?.email || "—"}</dd></div>
            <hr />
            <div><dt><CalendarDays size={15} /> Pilih sebelum</dt><dd>{fmtDate(g.selectByDate)}</dd></div>
            <div><dt><CalendarDays size={15} /> Feedback sebelum</dt><dd>{fmtDate(g.feedbackByDate)}</dd></div>
            <div><dt><Download size={15} /> Unduhan sampai</dt><dd>{fmtDate(g.downloadExpiry)}</dd></div>
            <div><dt><Heart size={15} /> Kuota</dt><dd>{g.selectionLimit ? `${g.selectionLimit} edit` : "Edit bebas"}{g.rawSelectionLimit ? ` · ${g.rawSelectionLimit} RAW` : ""}</dd></div>
          </dl>
        </section>
        {(g.plan || g.shootDate) && <section className="panel dl-card-side">
          <div className="dl-side-head"><h3>Brief project</h3>{g.plan?.source === "planner" && <span className="dl-badge blue">Photo Planner</span>}</div>
          <dl className="dl-kv">
            <div><dt><CalendarDays size={15} /> Jadwal shoot</dt><dd>{fmtShoot(g.shootDate)}</dd></div>
            {g.plan?.propertyType && <div><dt><Building2 size={15} /> Properti</dt><dd>{[g.plan.propertyType, g.plan.propertyName].filter(Boolean).join(" · ")}</dd></div>}
            {g.plan?.size && <div><dt><LayoutGrid size={15} /> Ukuran</dt><dd>{g.plan.size}</dd></div>}
            {g.plan?.packageName && <div><dt><Heart size={15} /> Paket</dt><dd>{g.plan.packageName}{g.plan.packagePrice ? ` · ${g.plan.packagePrice}` : ""}</dd></div>}
            {g.plan?.estimatedPhotos && <div><dt><Images size={15} /> Estimasi</dt><dd>{g.plan.estimatedPhotos} foto</dd></div>}
          </dl>
          {g.plan?.details && <p className="dl-brief-text">{g.plan.details}</p>}
          {!!g.plan?.areas?.length && <div className="dl-areas">{g.plan.areas.map(a => <span key={a}>{a}</span>)}</div>}
        </section>}
        <DiscordCard rowId={row.id} g={g} onSave={onSave} />
        <section className="panel dl-card-side">
          <div className="dl-side-head"><h3>Statistik Project</h3></div>
          <div className="dl-stat4">
            <button onClick={() => { setTab("galeri"); setSet("preview"); setFilter("all"); }}><Images size={18} /><b>{g.previewPhotos.length}</b><small>Total foto</small></button>
            <button className="green" onClick={() => { setTab("galeri"); setSet("preview"); setFilter("edit"); }}><Check size={18} /><b>{picked.length}{g.selectionLimit ? <i>/{g.selectionLimit}</i> : null}</b><small>Dipilih klien</small></button>
            <button onClick={() => { setTab("galeri"); setSet("draft"); setFilter("all"); }}><Pencil size={18} /><b>{g.draftPhotos.length}</b><small>Draft (edit)</small></button>
            <button className={openRev ? "orange" : ""} onClick={() => setTab("revisi")}><RefreshCw size={18} /><b>{openRev}</b><small>Revisi terbuka</small></button>
          </div>
        </section>
        <section className="panel dl-card-side">
          <div className="dl-side-head"><h3>Link Galeri</h3><a className="dl-icon" href={link} target="_blank" rel="noreferrer" aria-label="Buka halaman klien"><ExternalLink size={16} /></a></div>
          <div className="dl-linkbox"><input readOnly value={link} aria-label="Link galeri klien" onFocus={e => e.currentTarget.select()} /><button onClick={copy} aria-label="Salin link"><Copy size={15} /></button></div>
        </section>
        {(() => { const est = editEstimate(g, normalizeTurnaround(turnCfg)); return est && ["Preview", "Client Selection", "Editing Progress"].includes(g.phase) && <section className="panel dl-card-side"><div className="dl-side-head"><h3>Target edit</h3></div>
          {est.rush ? <p className="dl-rush-due"><Zap size={14} /> <b>{est.rush.name}</b> · selesai {fmtDate(est.rush.due)} · Rp {est.rush.price.toLocaleString("id-ID")}</p> : <p className="muted">{est.count} foto · {est.tier.name}: {fmtDate(est.from)}{est.from !== est.to ? ` – ${fmtDate(est.to)}` : ""}</p>}</section>; })()}
        {(g.quotaAddons?.length ?? 0) > 0 && <section className="panel dl-card-side"><div className="dl-side-head"><h3>Tambahan kuota</h3></div><ul className="dl-addons">{g.quotaAddons!.map(a => <li key={a.id}><span>{fmtDate(a.at)}</span><b>{a.custom ? "Bebas pilih" : `+${a.photos} foto`}</b><em>{a.price ? `Rp ${a.price.toLocaleString("id-ID")}` : "Konfirmasi"}</em></li>)}</ul></section>}
      </aside>
    </div>

    {lb !== null && <AdminLightbox photos={shown} index={lb} setIndex={setLb} />}
    {modal === "showcase" && <ShowcaseModal rowId={row.id} g={g} onDone={onLocal} onClose={() => setModal("")} />}
    {modal === "edit" && <EditDetailsModal rowId={row.id} g={g} link={link} onSave={onSave} onClose={() => setModal("")} />}
    {modal && modal !== "edit" && modal !== "showcase" && <FolderModal type={modal} initial={g[FOLDERS[modal].key]} onLoad={load(modal)} onClose={() => setModal("")} />}
  </div>;
}

function toForm(g: Gallery) {
  return { title: g.title, slug: g.slug, company: g.client?.company ?? "", contact: g.client?.contact ?? "", whatsapp: g.client?.whatsapp ?? "", email: g.client?.email ?? "", selectionLimit: String(g.selectionLimit || ""), rawSelectionLimit: String(g.rawSelectionLimit || ""), selectByDate: g.selectByDate?.slice(0, 10) ?? "", feedbackByDate: g.feedbackByDate?.slice(0, 10) ?? "", downloadExpiry: g.downloadExpiry?.slice(0, 10) ?? "", shootDate: g.shootDate?.slice(0, 16) ?? "", kind: g.kind ?? "PH", city: g.city ?? "", mapsUrl: g.mapsUrl ?? "" };
}

/** Projects › Harga add-on: the extra edited-photo packages clients can add on their gallery page (per workspace). */
function AddonPriceModal({ onClose }: { onClose: () => void }) {
  const [saved, setSaved] = useStored<AddonPackage[]>(ADDON_KEY, ADDON_PACKAGES);
  const [rows, setRows] = useState(() => normalizeAddons(saved).map(p => ({ photos: String(p.photos), price: String(p.price) })));
  const [error, setError] = useState("");
  const edit = (i: number, k: "photos" | "price", v: string) => setRows(r => r.map((x, j) => (j === i ? { ...x, [k]: v.replace(/\D/g, "") } : x)));
  const save = () => {
    const list = rows.filter(r => r.photos || r.price).map(r => ({ photos: Number(r.photos), price: Number(r.price) }));
    if (!list.length) return setError("Isi minimal satu paket.");
    if (list.some(p => !(p.photos > 0))) return setError("Jumlah foto harus lebih dari 0.");
    if (new Set(list.map(p => p.photos)).size !== list.length) return setError("Ada jumlah foto yang sama dua kali.");
    setSaved(normalizeAddons(list)); notify("Harga add-on disimpan. Galeri klien langsung memakai harga baru."); onClose();
  };
  const rp = (v: string) => (v ? `Rp${Number(v).toLocaleString("id-ID")}` : "");
  return <div className="modal-backdrop" onClick={onClose}><div className="quick-modal cp-modal dl-addon-modal" role="dialog" aria-label="Harga add-on" onClick={e => e.stopPropagation()}>
    <button className="modal-close" onClick={onClose} aria-label="Tutup"><X size={18} /></button>
    <div className="cp-modal-head"><span className="modal-icon"><Tag size={21} /></span><div><h2>Harga add-on foto edit</h2><p>Paket tambahan yang bisa diambil klien di halaman galeri saat kuota pilihannya habis. Berlaku untuk semua project.</p></div></div>
    <div className="dl-addon-rows">
      <div className="dl-addon-row dl-addon-th"><span>Jumlah foto</span><span>Harga (Rp)</span><span /></div>
      {rows.map((r, i) => <div className="dl-addon-row" key={i}>
        <label><span className="sr-only">Jumlah foto paket {i + 1}</span><input inputMode="numeric" value={r.photos} onChange={e => edit(i, "photos", e.target.value)} placeholder="10" /><em>foto</em></label>
        <label><span className="sr-only">Harga paket {i + 1}</span><input inputMode="numeric" value={r.price} onChange={e => edit(i, "price", e.target.value)} placeholder="750000" /><small>{rp(r.price)}{r.price && Number(r.photos) > 0 ? ` · Rp${Math.round(Number(r.price) / Number(r.photos)).toLocaleString("id-ID")}/foto` : ""}</small></label>
        <button type="button" className="icon-button" aria-label={`Hapus paket ${i + 1}`} onClick={() => setRows(x => x.filter((_, j) => j !== i))}><Trash2 size={15} /></button>
      </div>)}
      {rows.length < 12 && <button type="button" className="outline-button dl-addon-add" onClick={() => setRows(x => [...x, { photos: "", price: "" }])}><Plus size={15} /> Tambah paket</button>}
    </div>
    <p className="dl-addon-note">Pilihan <b>Bebas pilih (tanya admin)</b> tetap tampil di galeri. Add-on yang sudah diambil klien tetap tercatat dengan harga lamanya.</p>
    {error && <p className="x-error">{error}</p>}
    <div className="cp-modal-actions">
      <button className="outline-button" onClick={() => { setRows(ADDON_PACKAGES.map(p => ({ photos: String(p.photos), price: String(p.price) }))); setError(""); }}><RotateCcw size={15} /> Harga awal</button>
      <button className="primary-button" onClick={save}><Check size={15} /> Simpan</button>
    </div>
  </div></div>;
}

/** Projects › Durasi edit: standard working days per package size, priority prices per size, and holidays (per workspace). */
function TurnaroundModal({ onClose }: { onClose: () => void }) {
  const [saved, setSaved] = useStored<unknown>(TURNAROUND_KEY, TURNAROUND);
  const start = normalizeTurnaround(saved), str = (n: number | null) => (n == null ? "" : String(n));
  const [tiers, setTiers] = useState(() => start.tiers.map(t => ({ name: t.name, photos: str(t.photos), minDays: str(t.minDays), maxDays: str(t.maxDays) })));
  const [rush, setRush] = useState(() => start.rush.map(o => ({ ...o, days: str(o.days), prices: start.tiers.map((_, i) => str(o.prices[i] ?? null)) })));
  const [holidays, setHolidays] = useState(start.holidays), [day, setDay] = useState(""), [error, setError] = useState("");
  const num = (v: string) => v.replace(/\D/g, "");
  const setTier = (i: number, k: keyof (typeof tiers)[number], v: string) => setTiers(x => x.map((t, j) => (j === i ? { ...t, [k]: k === "name" ? v : num(v) } : t)));
  const setOpt = (i: number, patch: Partial<(typeof rush)[number]>) => setRush(x => x.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  const dropTier = (i: number) => { setTiers(x => x.filter((_, j) => j !== i)); setRush(x => x.map(o => ({ ...o, prices: o.prices.filter((_, j) => j !== i) }))); };
  const addTier = () => { setTiers(x => [...x, { name: "", photos: "", minDays: "", maxDays: "" }]); setRush(x => x.map(o => ({ ...o, prices: [...o.prices, ""] }))); };
  const save = () => {
    if (!tiers.length) return setError("Isi minimal satu paket.");
    if (tiers.some(t => !(Number(t.photos) > 0) || t.minDays === "" || t.maxDays === "")) return setError("Lengkapi jumlah foto dan durasi tiap paket.");
    if (new Set(tiers.map(t => Number(t.photos))).size !== tiers.length) return setError("Ada jumlah foto yang sama dua kali.");
    if (tiers.some(t => Number(t.minDays) > Number(t.maxDays))) return setError("Durasi minimal tidak boleh lebih dari maksimal.");
    if (rush.some(o => o.days === "")) return setError("Isi durasi tiap opsi prioritas.");
    const next: Turnaround = { tiers: tiers.map(t => ({ name: t.name, photos: Number(t.photos), minDays: Number(t.minDays), maxDays: Number(t.maxDays) })), rush: rush.map(o => ({ ...o, days: Number(o.days), prices: o.prices.map(p => (p ? Number(p) : null)) })), holidays };
    setSaved(normalizeTurnaround(next)); notify("Durasi edit disimpan. Galeri klien langsung memakai pengaturan baru."); onClose();
  };
  const rp = (v: string) => (v ? `Rp${Number(v).toLocaleString("id-ID")}` : "Tidak tersedia");
  return <div className="modal-backdrop" onClick={onClose}><div className="quick-modal cp-modal dl-addon-modal dl-eta-modal" role="dialog" aria-label="Durasi edit" onClick={e => e.stopPropagation()}>
    <button className="modal-close" onClick={onClose} aria-label="Tutup"><X size={18} /></button>
    <div className="cp-modal-head"><span className="modal-icon"><Clock size={21} /></span><div><h2>Durasi edit & prioritas</h2><p>Tampil ke klien setelah mereka mengirim pilihan foto. Dihitung dalam hari kerja sejak pilihan dikirim, tanpa Sabtu, Minggu dan hari libur di bawah.</p></div></div>
    <h3 className="dl-eta-h">Durasi standar per paket</h3>
    <div className="dl-addon-rows">
      <div className="dl-eta-row dl-addon-th"><span>Paket</span><span>Sampai</span><span>Hari kerja</span><span /></div>
      {tiers.map((t, i) => <div className="dl-eta-row" key={i}>
        <input aria-label={`Nama paket ${i + 1}`} value={t.name} onChange={e => setTier(i, "name", e.target.value)} placeholder="Basic" />
        <label><input inputMode="numeric" aria-label={`Jumlah foto paket ${i + 1}`} value={t.photos} onChange={e => setTier(i, "photos", e.target.value)} placeholder="10" /><em>foto</em></label>
        <label><input inputMode="numeric" aria-label={`Durasi minimal paket ${i + 1}`} value={t.minDays} onChange={e => setTier(i, "minDays", e.target.value)} placeholder="5" /><em>–</em><input inputMode="numeric" aria-label={`Durasi maksimal paket ${i + 1}`} value={t.maxDays} onChange={e => setTier(i, "maxDays", e.target.value)} placeholder="7" /></label>
        <button type="button" className="icon-button" aria-label={`Hapus paket ${i + 1}`} onClick={() => dropTier(i)}><Trash2 size={15} /></button>
      </div>)}
      {tiers.length < 8 && <button type="button" className="outline-button dl-addon-add" onClick={addTier}><Plus size={15} /> Tambah paket</button>}
    </div>
    <p className="dl-addon-note">Paket dipilih dari jumlah foto edit yang dipilih klien (termasuk add-on): paket terkecil yang mencukupi.</p>
    <h3 className="dl-eta-h">Prioritas edit (berbayar)</h3>
    {rush.map((o, i) => <div className="dl-eta-opt" key={o.id}>
      <div className="dl-eta-opthead">
        <input aria-label="Nama opsi" value={o.name} onChange={e => setOpt(i, { name: e.target.value })} />
        <label><input inputMode="numeric" aria-label={`Durasi ${o.name}`} value={o.days} onChange={e => setOpt(i, { days: num(e.target.value) })} /><em>hari kerja</em></label>
        <input aria-label={`Keterangan ${o.name}`} value={o.desc} onChange={e => setOpt(i, { desc: e.target.value })} placeholder="Keterangan untuk klien" />
      </div>
      <div className="dl-eta-prices">{tiers.map((t, j) => <label key={j}><span>{t.name || `Paket ${j + 1}`}</span><input inputMode="numeric" value={o.prices[j] ?? ""} onChange={e => setOpt(i, { prices: o.prices.map((p, k) => (k === j ? num(e.target.value) : p)) })} placeholder="Kosong" /><small>{rp(o.prices[j] ?? "")}</small></label>)}</div>
    </div>)}
    <p className="dl-addon-note">0 hari kerja = selesai di hari yang sama. Kosongkan harga untuk paket yang tidak mendapat opsi itu. Harga masuk ke invoice pelunasan.</p>
    <h3 className="dl-eta-h">Hari libur</h3>
    <div className="dl-eta-hol"><input type="date" value={day} onChange={e => setDay(e.target.value)} aria-label="Tanggal libur" /><button type="button" className="outline-button" disabled={!day} onClick={() => { setHolidays(h => [...new Set([...h, day])].sort()); setDay(""); }}><Plus size={15} /> Tambah</button></div>
    <div className="cx-chipsel dl-eta-days">{holidays.length ? holidays.map(d => <button type="button" key={d} className="active" onClick={() => setHolidays(h => h.filter(x => x !== d))} aria-label={`Hapus ${d}`}>{fmtDate(d)} <X size={12} /></button>) : <small className="muted">Belum ada. Sabtu dan Minggu sudah otomatis dilewati.</small>}</div>
    {error && <p className="x-error">{error}</p>}
    <div className="cp-modal-actions">
      <button className="outline-button" onClick={() => { const d = TURNAROUND; setTiers(d.tiers.map(t => ({ name: t.name, photos: str(t.photos), minDays: str(t.minDays), maxDays: str(t.maxDays) }))); setRush(d.rush.map(o => ({ ...o, days: str(o.days), prices: o.prices.map(str) }))); setError(""); }}><RotateCcw size={15} /> Pengaturan awal</button>
      <button className="primary-button" onClick={save}><Check size={15} /> Simpan</button>
    </div>
  </div></div>;
}

/** Email input that turns each address into a removable chip. */
export function EmailChips({ value, onChange, placeholder, suggestions = [] }: { value: string[]; onChange: (v: string[]) => void; placeholder: string; suggestions?: string[] }) {
  const [draft, setDraft] = useState("");
  const add = (raw: string) => {
    const parts = raw.split(/[\s,;]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
    const bad = parts.filter(x => !isEmail(x));
    if (bad.length) notify(`Email belum valid: ${bad.join(", ")}`);
    const next = [...new Set([...value, ...parts.filter(isEmail)])];
    if (next.length !== value.length) onChange(next);
    setDraft(bad.join(" "));
  };
  const left = suggestions.filter(x => !value.includes(x)).slice(0, 4);
  return <div className="sc-emails">
    <div className="cx-chipsel">{value.map(e => <button type="button" key={e} className="active" onClick={() => onChange(value.filter(x => x !== e))} aria-label={`Hapus ${e}`}>{e} <X size={12} /></button>)}
      <input type="email" value={draft} placeholder={value.length ? "+ email lain" : placeholder} autoComplete="off" onChange={e => { const v = e.target.value; if (/[\s,;]$/.test(v)) add(v); else setDraft(v); }} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (draft.trim()) add(draft); } if (e.key === "Backspace" && !draft && value.length) onChange(value.slice(0, -1)); }} onBlur={() => draft.trim() && add(draft)} onPaste={e => { const t = e.clipboardData.getData("text"); if (/[\s,;]/.test(t.trim())) { e.preventDefault(); add(t); } }} /></div>
    {left.length > 0 && <div className="sc-suggest">{left.map(x => <button type="button" key={x} onClick={() => onChange([...value, x])}><Plus size={11} /> {x}</button>)}</div>}
  </div>;
}
