"use client";

// Konten: the short way from idea to Instagram. One card = title, files, caption, time. Ide → Terjadwal → Tayang.
// The `ig-publish` Edge Function posts what is due; this page only writes rows and uploads files.
import { PhotoPicker } from "./photo-picker";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, AtSign, CalendarClock, Check, ChevronLeft, ChevronRight, ExternalLink, Film, ImageIcon, Images, Lightbulb, Loader2, Maximize2, MessageCircle, Plus, Send, Trash2, Unplug, Upload, X } from "lucide-react";
import { confirmDialog } from "./lib/confirm";
import { SUPABASE_URL, activeWorkspace, readCloud, supabase } from "./lib/cloud";
import { navigate, useDetail } from "./lib/hashnav";
import { notify, useCloud } from "./modules";
import { kindOf, MAX_FILE, type Kind } from "../supabase/functions/ig-publish/publish";

type Status = "draft" | "scheduled" | "processing" | "publishing" | "published" | "failed";
type Post = { id: string; title: string; kind: Kind | null; caption: string; media: string[]; publish_at: string | null; status: Status; permalink: string | null; error: string | null; published_at: string | null; media_deleted: boolean; ig_media_id: string | null };
type Account = { username: string; expiresAt: string | null };
/** A file already on the server (path) or one just picked. */
type Item = { key: string; path?: string; file?: File; url: string; video: boolean };
type Edit = { id?: string; title: string; caption: string; when: string; items: Item[]; was: Status };

const FIELDS = "id, title, kind, caption, media, publish_at, status, permalink, error, published_at, media_deleted, ig_media_id";
const TABS = [["draft", "Ide", Lightbulb], ["scheduled", "Terjadwal", CalendarClock], ["published", "Tayang", Send]] as const;
type Tab = typeof TABS[number][0];
const tabOf = (s: Status): Tab => (s === "draft" || s === "published" ? s : "scheduled");
const KIND = { feed: ["Feed", ImageIcon], carousel: ["Carousel", Images], reels: ["Reels", Film] } as const;
const urlOf = (path: string) => `${SUPABASE_URL}/storage/v1/object/public/ig-media/${path}`;
const isVideo = (path: string) => path.endsWith(".mp4");
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("id-ID", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
/** Date for <input type="datetime-local"> in the browser's own time zone. */
const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

async function ig<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke("ig-publish", { body: { action, workspaceId: readCloud().workspaceId, ...payload } });
  if (!error) return data as T;
  let detail: { error?: string } = {};
  try { detail = await (error as { context?: Response }).context?.json(); } catch { /* not JSON */ }
  throw new Error(detail?.error ?? "Server belum menjawab. Coba lagi.");
}

/** Instagram only takes JPEG images, so every picture is converted (transparent parts become white). */
async function toJpeg(file: File): Promise<Blob> {
  const img = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => { throw new Error(`${file.name} tidak bisa dibaca sebagai gambar.`); });
  const k = Math.min(1, 1440 / img.width), c = document.createElement("canvas");
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const x = c.getContext("2d")!; x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = "high"; x.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error("Gambar gagal diubah ke JPEG."))), "image/jpeg", .93));
}

async function upload(ws: string, file: Blob, video: boolean): Promise<string> {
  const path = `${ws}/${crypto.randomUUID()}.${video ? "mp4" : "jpg"}`;
  const { error } = await supabase.storage.from("ig-media").upload(path, file, { contentType: video ? "video/mp4" : "image/jpeg", cacheControl: "31536000" });
  if (error) throw new Error(`Upload gagal: ${error.message}`);
  return path;
}
const uploadItem = async (ws: string, i: Item) => i.path ?? upload(ws, i.video ? i.file! : await toJpeg(i.file!), i.video);

/** Saves finished JPEG designs (one post; several make a carousel) as an idea and opens it here, ready for a caption and a time (Feed Creator › Kirim ke Konten). */
export async function sendToKonten(jpegs: Blob[], title: string, caption = "") {
  const ws = readCloud().workspaceId;
  if (!ws) throw new Error("Pilih workspace dulu.");
  const media: string[] = []; for (const j of jpegs) media.push(await upload(ws, j, false)); // in slide order
  const { data, error } = await supabase.from("ig_posts").insert({ workspace_id: ws, caption: caption.slice(0, 2200), title: title.replace(/\s+/g, " ").trim().slice(0, 120) || "Desain Feed Creator", media, kind: media.length > 1 ? "carousel" : "feed", status: "draft" }).select("id").single();
  if (error) throw new Error(`Belum tersimpan di Konten: ${error.message}`);
  navigate("Konten", data.id);
}

type View = { title: string; items: { url: string; video: boolean }[]; index: number };
/** Full-size look at a post's files, uncropped: arrows, swipe or keyboard to move, Esc or a tap outside to close. */
function Lightbox({ view, onChange }: { view: View; onChange: (v: View | null) => void }) {
  const { items, index } = view, i = items[index], many = items.length > 1, x = useRef<number | null>(null);
  const go = (d: number) => { if (many) onChange({ ...view, index: (index + d + items.length) % items.length }); };
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onChange(null); if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); };
    document.addEventListener("keydown", key); return () => document.removeEventListener("keydown", key);
  });
  return <div className="gv-lb kt-lb" role="dialog" aria-modal="true" aria-label={`Pratinjau ${view.title}`} onClick={() => onChange(null)}>
    <div className="gv-lb-top" onClick={e => e.stopPropagation()}><span>{view.title || "Pratinjau"}{many && <small> · {index + 1}/{items.length}</small>}</span><button autoFocus onClick={() => onChange(null)} aria-label="Tutup pratinjau"><X size={20} /></button></div>
    <div className="gv-lb-stage" onTouchStart={e => { x.current = e.touches[0].clientX; }} onTouchEnd={e => { const dx = e.changedTouches[0].clientX - (x.current ?? 0); if (Math.abs(dx) > 45) go(dx < 0 ? 1 : -1); }}>
      {i.video ? <video key={i.url} src={i.url} controls autoPlay playsInline onClick={e => e.stopPropagation()} /> : <img key={i.url} src={i.url} alt={`File ${index + 1}`} onClick={e => e.stopPropagation()} />}
      {many && <><button className="gv-lb-nav" onClick={e => { e.stopPropagation(); go(-1); }} aria-label="Sebelumnya"><ChevronLeft size={24} /></button><button className="gv-lb-nav right" onClick={e => { e.stopPropagation(); go(1); }} aria-label="Berikutnya"><ChevronRight size={24} /></button></>}
    </div>
  </div>;
}

export function KontenPage() {
  const [cloud] = useCloud();
  const ws = cloud.workspaceId ?? "", role = activeWorkspace(cloud)?.role ?? "editor", canPost = role !== "editor";
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [account, setAccount] = useState<Account | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>("draft");
  const [edit, setEdit] = useState<Edit | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [linked, setLinked] = useState<string | null>(null); // "#/konten/<id>": the card another page just made
  const [target] = useDetail("Konten");
  const [dm, setDm] = useState<Set<string>>(new Set()); // Instagram media that already have an Auto DM

  const load = useCallback(async () => {
    if (!ws) return;
    const { data, error } = await supabase.from("ig_posts").select(FIELDS).eq("workspace_id", ws).order("created_at", { ascending: false }).limit(300);
    if (readCloud().workspaceId !== ws) return;
    setFailed(!!error); if (!error) setPosts((data ?? []) as Post[]);
  }, [ws]);
  // Auto DM is still owner-only ("Segera" for the rest of the team).
  useEffect(() => { setDm(new Set()); if (ws && role === "owner") supabase.from("dm_automations").select("media_ids").eq("workspace_id", ws).eq("active", true).then(({ data }) => { if (readCloud().workspaceId === ws) setDm(new Set((data ?? []).flatMap(a => a.media_ids as string[]))); }); }, [ws, role]);
  useEffect(() => { setPosts(null); setAccount(undefined); load(); if (ws) ig<{ account: Account | null }>("status").then(r => setAccount(r.account), () => setAccount(null)); }, [ws, load]);
  // While something is due or being posted, follow its progress.
  const busy = !!posts?.some(p => p.status === "processing" || p.status === "publishing" || (p.status === "scheduled" && p.publish_at && Date.parse(p.publish_at) < Date.now() + 60_000));
  useEffect(() => { if (!busy) return; const t = setInterval(load, 8000); return () => clearInterval(t); }, [busy, load]);

  const count = (t: Tab) => posts?.filter(p => tabOf(p.status) === t).length ?? 0;
  // Ideas: newest first, also when a time is already filled in. Scheduled: what goes out next first. Posted: latest first.
  const shown = useMemo(() => {
    const l = (posts ?? []).filter(p => tabOf(p.status) === tab), t = (v: string | null) => Date.parse(v ?? "") || 0;
    return tab === "draft" ? l : tab === "scheduled" ? l.sort((a, b) => t(a.publish_at) - t(b.publish_at)) : l.sort((a, b) => t(b.published_at ?? b.publish_at) - t(a.published_at ?? a.publish_at));
  }, [posts, tab]);
  const open = (p?: Post) => { notify(""); /* the last message would cover the editor buttons */ setEdit(p ? { id: p.id, title: p.title, caption: p.caption, when: p.publish_at ? local(new Date(p.publish_at)) : "", was: p.status, items: p.media.map(m => ({ key: m, path: m, url: urlOf(m), video: isVideo(m) })) }
    : { title: "", caption: "", when: "", items: [], was: "draft" }); };
  useEffect(() => {
    if (!target || !posts || linked === target) return;
    setLinked(target); navigate("Konten", null, true); // once: a refresh or back shows the list
    const p = posts.find(x => x.id === target); if (p?.status === "draft") { setTab("draft"); open(p); }
  }, [target, posts, linked]); // eslint-disable-line react-hooks/exhaustive-deps
  const remove = async (p: Post) => {
    if (!await confirmDialog(p.status === "published" ? `Hapus “${p.title}” dari daftar? Posting di Instagram tidak ikut terhapus.` : `Hapus “${p.title}”?`)) return;
    const { data, error } = await supabase.from("ig_posts").delete().eq("id", p.id).select("id");
    if (error || !data?.length) return notify("Belum bisa dihapus. Mungkin sedang diposting.");
    load();
  };

  return <div className="module-page kt">
    <Connection account={account} owner={role === "owner"} onChange={setAccount} />
    <div className="kt-bar">
      <div className="kt-tabs" role="tablist">{TABS.map(([id, label, Icon]) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}><Icon size={16} /> {label} <em>{count(id)}</em></button>)}</div>
      <button className="primary-button" onClick={() => open()}><Plus size={16} /> Konten baru</button>
    </div>
    {failed && <p className="x-error">Belum bisa memuat konten. <button className="cx-link" onClick={load}>Coba lagi</button></p>}
    {!posts && !failed && <p className="x-empty">Memuat…</p>}
    {posts && !shown.length && <div className="panel cx-empty">{tab === "draft" ? <><Lightbulb size={30} /><h3>Belum ada ide</h3><p>Tulis judulnya dulu. File dan caption bisa menyusul.</p></> : tab === "scheduled" ? <><CalendarClock size={30} /><h3>Belum ada yang dijadwalkan</h3><p>Buka sebuah ide, isi file, caption, dan jam tayang.</p></> : <><Send size={30} /><h3>Belum ada yang tayang</h3><p>Posting yang sudah tayang muncul di sini beserta link-nya.</p></>}</div>}
    <div className="kt-grid">{shown.map(p => { const K = p.kind ? KIND[p.kind] : null, Icon = K?.[1] ?? Lightbulb, editable = p.status === "draft" || (canPost && (p.status === "scheduled" || p.status === "failed"));
      return <article key={p.id} className={`panel kt-card ${p.status}`}>
        <button className="kt-open" disabled={!editable} onClick={() => open(p)} aria-label={`Buka ${p.title}`}>
          <span className="kt-thumb">{p.media[0] && !p.media_deleted ? (isVideo(p.media[0]) ? <video src={`${urlOf(p.media[0])}#t=0.1`} muted playsInline preload="metadata" /> : <img src={urlOf(p.media[0])} alt="" loading="lazy" />) : <Icon size={26} />}{K && <i><Icon size={13} /> {K[0]}{p.media.length > 1 ? ` · ${p.media.length}` : ""}</i>}</span>
          <b>{p.title}</b>
          <small>{p.status === "draft" ? <>{missing(p)}{p.publish_at && <><br />Rencana {when(p.publish_at)}, belum dijadwalkan</>}</> : p.status === "published" ? `Tayang ${when(p.published_at)}` : p.status === "processing" || p.status === "publishing" ? <><Loader2 size={13} className="kt-spin" /> Sedang diposting…</> : p.status === "failed" ? "Gagal tayang" : when(p.publish_at)}</small>
        </button>
        {p.media.length > 0 && !p.media_deleted && <button className="kt-zoom" onClick={() => setView({ title: p.title, index: 0, items: p.media.map(m => ({ url: urlOf(m), video: isVideo(m) })) })} aria-label={`Perbesar ${p.title}`} title="Perbesar"><Maximize2 size={16} /></button>}
        {p.status === "failed" && <p className="x-error"><AlertTriangle size={14} /> {p.error}</p>}
        <div className="kt-act">{p.permalink && <a className="outline-button" href={p.permalink} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Lihat di Instagram</a>}{role === "owner" && p.ig_media_id && <button className={`outline-button kt-dm ${dm.has(p.ig_media_id) ? "on" : ""}`} onClick={() => navigate("Auto DM", p.ig_media_id)}><MessageCircle size={14} /> {dm.has(p.ig_media_id) ? "Auto DM aktif" : "Pasang Auto DM"}</button>}{(editable || (canPost && p.status === "published")) && <button className="outline-button x-danger" onClick={() => remove(p)} aria-label={`Hapus ${p.title}`}><Trash2 size={14} /></button>}</div>
      </article>; })}</div>
    {view && <Lightbox view={view} onChange={setView} />}
    {edit && <Editor value={edit} ws={ws} canPost={canPost} account={account ?? null} onClose={() => setEdit(null)} onSaved={t => { setEdit(null); setTab(t); load(); }} />}
  </div>;
}

const missing = (p: Post) => { const m = [!p.media.length && "file", !p.caption.trim() && "caption"].filter(Boolean); return m.length ? `Belum ada ${m.join(" dan ")}` : "Siap dijadwalkan"; };

function Connection({ account, owner, onChange }: { account: Account | null | undefined; owner: boolean; onChange: (a: Account | null) => void }) {
  const [token, setToken] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState(""), [choose, setChoose] = useState<{ id: string; username: string }[]>([]);
  const connect = async (igUserId?: string) => {
    setBusy(true); setErr("");
    try { const r = await ig<{ account?: Account; choose?: typeof choose }>("connect", { token, igUserId }); if (!r.account) return setChoose(r.choose ?? []); setToken(""); setChoose([]); onChange(r.account); notify(`@${r.account.username} tersambung.`); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const disconnect = async () => {
    if (!await confirmDialog(`Putuskan @${account?.username}? Konten terjadwal tidak akan tayang sampai disambungkan lagi.`)) return;
    try { await ig("disconnect"); onChange(null); } catch (e) { notify(e instanceof Error ? e.message : String(e)); }
  };
  if (account === undefined) return null;
  if (account) return <div className="kt-conn ok"><Check size={16} /> <span>Tersambung ke <b>@{account.username}</b>{account.expiresAt && <> · token habis {when(account.expiresAt)}</>}</span>{owner && <button className="cx-link" onClick={disconnect}><Unplug size={13} /> Putuskan</button>}</div>;
  if (!owner) return <div className="kt-conn"><AtSign size={16} /> <span>Instagram belum tersambung. Minta Owner menyambungkannya di halaman ini.</span></div>;
  return <section className="panel kt-setup">
    <h3><AtSign size={18} /> Sambungkan Instagram</h3>
    <p>Sekali saja per akun. Token disimpan terenkripsi di server.</p>
    <form className="sk-link" onSubmit={e => { e.preventDefault(); connect(); }}><input type="password" value={token} onChange={e => { setToken(e.target.value); setChoose([]); }} placeholder="Tempel token (EAA…)" autoComplete="off" aria-label="Token Instagram" /><button className="primary-button" disabled={busy || !token.trim()}>{busy ? <Loader2 size={15} className="kt-spin" /> : "Sambungkan"}</button></form>
    {choose.length > 0 && <div className="kt-act"><span>Pakai akun yang mana?</span>{choose.map(a => <button key={a.id} className="outline-button" disabled={busy} onClick={() => connect(a.id)}>@{a.username}</button>)}</div>}
    {err && <p className="x-error">{err}</p>}
    <details className="ad-guide"><summary>Cara mendapatkan token</summary><ol>
      <li>Pastikan akun Instagram bertipe <b>profesional</b> (Bisnis atau Kreator), publik, dan ada di portofolio bisnis Meta Anda.</li>
      <li>Buka <a href="https://developers.facebook.com/apps" target="_blank" rel="noreferrer">developers.facebook.com/apps</a>, buka aplikasi Anda, lalu <b>Use cases → Customize</b>.</li>
      <li>Di menu <b>API setup with Unified login</b>, tambahkan akun Instagram Anda.</li>
      <li>Klik <b>Generate token</b> di samping akun itu, login, centang akunnya, setujui izin posting, <b>komentar</b>, dan <b>pesan</b> (dua yang terakhir untuk Auto DM), lalu salin tokennya ke sini.</li>
    </ol></details>
  </section>;
}

function Editor({ value, ws, canPost, account, onClose, onSaved }: { value: Edit; ws: string; canPost: boolean; account: Account | null; onClose: () => void; onSaved: (t: Tab) => void }) {
  const [v, setV] = useState(value), [busy, setBusy] = useState(""), [err, setErr] = useState(""), [view, setView] = useState<View | null>(null), [fetching, setFetching] = useState(false);
  const set = (p: Partial<Edit>) => { setV(o => ({ ...o, ...p })); setErr(""); };
  const add = (files: FileList | File[] | null) => {
    const list = [...(files ?? [])]; if (!list.length) return;
    const big = list.find(f => f.type.startsWith("video/") && f.size > MAX_FILE); if (big) return setErr(`${big.name} lebih dari 50 MB. Kecilkan dulu videonya.`);
    const items = [...v.items, ...list.map(f => ({ key: crypto.randomUUID(), file: f, url: URL.createObjectURL(f), video: f.type.startsWith("video/") }))];
    const k = kindOf(items.map(i => i.file?.type ?? (i.video ? "video/mp4" : "image/jpeg")));
    if ("error" in k) return setErr(k.error);
    set({ items, title: v.title || list[0].name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").slice(0, 120) });
  };
  const move = (i: number, d: number) => { const l = [...v.items]; [l[i], l[i + d]] = [l[i + d], l[i]]; set({ items: l }); };
  const save = async (to: "draft" | "scheduled", now = false) => {
    if (!v.title.trim()) return setErr("Isi judulnya dulu.");
    const at = now ? new Date() : v.when ? new Date(v.when) : null;
    const k = v.items.length ? kindOf(v.items.map(i => (i.video ? "video/mp4" : "image/jpeg"))) : null;
    if (to === "scheduled") {
      if (!k || "error" in k) return setErr(k && "error" in k ? k.error : "Tambahkan gambar atau video dulu.");
      if (!at) return setErr("Pilih tanggal dan jam tayang.");
      if (!now && at.getTime() < Date.now() - 60_000) return setErr("Jam tayang sudah lewat.");
      if (now && !await confirmDialog(`Posting sekarang ke @${account?.username}? Posting langsung terlihat publik.`)) return;
    }
    setBusy(to); setErr("");
    try {
      const media: string[] = []; for (const i of v.items) media.push(await uploadItem(ws, i)); // in order, one at a time
      const row = { title: v.title.trim(), caption: v.caption, media, kind: k && !("error" in k) ? k.kind : null, publish_at: at?.toISOString() ?? null, status: to };
      const { data, error } = v.id ? await supabase.from("ig_posts").update(row).eq("id", v.id).select("id") : await supabase.from("ig_posts").insert({ ...row, workspace_id: ws }).select("id");
      if (error) throw new Error(error.message);
      if (!data?.length) throw new Error("Konten ini sudah mulai diposting, jadi tidak bisa diubah.");
      notify(to === "draft" ? "Ide disimpan." : now ? "Sedang diposting, biasanya selesai dalam 1–3 menit." : `Dijadwalkan ${when(row.publish_at)}.`);
      onSaved(to);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); setBusy(""); }
  };
  return <>{view && <Lightbox view={view} onChange={setView} />}{fetching && <PhotoPicker max={Math.max(1, 10 - v.items.length)} onClose={() => setFetching(false)} onPick={files => { setFetching(false); add(files); }} />}<div className="modal-backdrop" onClick={busy ? undefined : onClose}><div className="quick-modal cp-modal" role="dialog" aria-label="Konten" onClick={e => e.stopPropagation()}>
    <button className="modal-close" onClick={onClose} disabled={!!busy} aria-label="Tutup"><X size={18} /></button>
    <div className="cp-modal-head"><span className="modal-icon"><Send size={21} /></span><div><h2>{v.id ? "Edit konten" : "Konten baru"}</h2><p>Judul saja sudah cukup untuk menyimpan ide.</p></div></div>
    <div className="kt-form">
      <label className="cx-f wide"><span>Judul</span><input value={v.title} maxLength={120} onChange={e => set({ title: e.target.value })} placeholder="Reels panduan tamu" /></label>
      <div className="cx-f wide"><span>File <small>1 gambar = feed, 2–10 gambar = carousel, 1 video MP4 = reels</small></span>
        <div className="kt-files" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); add(e.dataTransfer.files); }}>
          {v.items.map((i, n) => <figure key={i.key}>{i.video ? <video src={i.url} muted playsInline controls /> : <button type="button" className="kt-view" title="Perbesar" aria-label={`Perbesar gambar ${n + 1}`} onClick={() => setView({ title: v.title, index: n, items: v.items })}><img src={i.url} alt={`Slide ${n + 1}`} /></button>}<button type="button" onClick={() => set({ items: v.items.filter(x => x.key !== i.key) })} aria-label={`Hapus file ${n + 1}`}><X size={13} /></button>
            {v.items.length > 1 && <figcaption><button type="button" disabled={!n} onClick={() => move(n, -1)} aria-label="Geser ke kiri">‹</button>{n + 1}<button type="button" disabled={n === v.items.length - 1} onClick={() => move(n, 1)} aria-label="Geser ke kanan">›</button></figcaption>}</figure>)}
          <label className="kt-add"><Upload size={18} /><span>Tambah file</span><input type="file" multiple accept="image/*,video/mp4" onChange={e => { add(e.target.files); e.target.value = ""; }} /></label>
          {v.items.length < 10 && <button type="button" className="kt-add" onClick={() => setFetching(true)}><Images size={18} /><span>Dari project</span></button>}
        </div></div>
      <label className="cx-f wide"><span>Caption <small>{v.caption.length}/2200</small></span><textarea rows={6} maxLength={2200} value={v.caption} onChange={e => set({ caption: e.target.value })} placeholder="Caption dan hashtag" /></label>
      {canPost && <label className="cx-f wide"><span>Tayang <small>jam di perangkat Anda</small></span><input type="datetime-local" value={v.when} min={local(new Date())} onChange={e => set({ when: e.target.value })} /></label>}
      {err && <p className="x-error">{err}</p>}
      {canPost && !account && <p className="x-empty">Sambungkan Instagram dulu untuk menjadwalkan. Ide tetap bisa disimpan.</p>}
    </div>
    <div className="cp-modal-actions">
      <button className="outline-button" disabled={!!busy} onClick={() => save("draft")}>{busy === "draft" ? "Menyimpan…" : "Simpan ide"}</button>
      {canPost && <button className="outline-button" disabled={!!busy || !account} onClick={() => save("scheduled", true)}>Posting sekarang</button>}
      {canPost && <button className="primary-button" disabled={!!busy || !account} onClick={() => save("scheduled")}><CalendarClock size={15} /> {busy === "scheduled" ? "Mengunggah…" : "Jadwalkan"}</button>}
    </div>
  </div></div></>;
}
