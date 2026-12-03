"use client";

// Videos inside a Project (client page + admin). Own flow, no preview/selection:
// Draft → client notes (minute:second) → 1 revision round → approve → final file.
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Clock, Copy, Download, ExternalLink, Film, Link2, MessageSquare, MoreHorizontal, Pencil, Plus, Send, Timer, Trash2, X } from "lucide-react";
import { confirmDialog } from "./lib/confirm";
import { addVideo, addVideoVersion, editVideo, fmtTime, isVideoOnly, parseTime, removeVideo, replaceVideoLink, revisionsLeft, setVideoFinal, VIDEO_STATUS, videoSource, type ClientAction, type Gallery, type Video, type VideoVersion } from "../supabase/functions/gallery/delivery";

const fmtDay = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }) : "");
const versionLabel = (i: number) => (i === 0 ? "Draft" : `Revisi ${i}`);
const CHIP: Record<Video["status"], string> = { review: "vd-c-review", revision: "vd-c-rev", approved: "vd-c-ok", final: "vd-c-final" };

/** Embedded player. YouTube/Vimeo report the current time and can seek; Drive cannot (the client types the time). */
function Player({ url, portrait, onTime, seekRef }: { url: string; portrait: boolean; onTime?: (t: number) => void; seekRef?: React.MutableRefObject<((t: number) => void) | null> }) {
  const src = videoSource(url), frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    if (src.kind !== "youtube" && src.kind !== "vimeo") return;
    const post = (msg: unknown) => frame.current?.contentWindow?.postMessage(JSON.stringify(msg), "*");
    const onMsg = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      let d: { event?: string; info?: { currentTime?: number }; data?: { seconds?: number } };
      try { d = typeof e.data === "string" ? JSON.parse(e.data) : e.data; } catch { return; }
      if (d?.event === "infoDelivery" && typeof d.info?.currentTime === "number") onTime?.(d.info.currentTime);
      if (d?.event === "timeupdate" && typeof d.data?.seconds === "number") onTime?.(d.data.seconds);
      if (d?.event === "ready" && src.kind === "vimeo") post({ method: "addEventListener", value: "timeupdate" });
    };
    window.addEventListener("message", onMsg);
    const hello = () => { if (src.kind === "youtube") post({ event: "listening", id: 1, channel: "widget" }); else post({ method: "addEventListener", value: "timeupdate" }); };
    const el = frame.current; el?.addEventListener("load", hello);
    if (seekRef) seekRef.current = t => { if (src.kind === "youtube") { post({ event: "command", func: "seekTo", args: [t, true] }); post({ event: "command", func: "playVideo", args: [] }); } else { post({ method: "setCurrentTime", value: t }); post({ method: "play" }); } };
    return () => { window.removeEventListener("message", onMsg); el?.removeEventListener("load", hello); if (seekRef) seekRef.current = null; };
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!src.embed) return <a className="vd-open" href={url} target="_blank" rel="noreferrer"><Film size={22} /><span>Buka video</span><ExternalLink size={15} /></a>;
  return <div className={`vd-player ${portrait ? "vd-portrait" : ""}`}><iframe ref={frame} src={src.embed} title="Video" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowFullScreen loading="lazy" /></div>;
}

/* ================= CLIENT ================= */
export function ClientVideos({ g, act, notify }: { g: Gallery; act: (a: ClientAction) => Promise<boolean>; notify: (m: string) => void }) {
  const videos = g.videos ?? [];
  // Video-only projects get the three video steps (the furthest-behind video sets the step).
  const step = videos.every(v => v.status === "final") ? 3 : videos.some(v => v.status === "revision" || v.versions.length > 1) ? 2 : 1;
  return <div className="vd-list">
    {isVideoOnly(g) && <div className="vd-steps">{["Draft", "Revisi", "Final"].map((l, i) => <span key={l} className={i + 1 < step || step === 3 ? "ok" : i + 1 === step ? "on" : ""}><i>{i + 1 < step || step === 3 ? "✓" : i + 1}</i>{l}</span>)}</div>}
    <div className="vd-info"><MessageSquare size={18} /><div><b>Revisi video hanya 1x untuk setiap video.</b><p>Tonton sampai selesai, tulis semua catatan beserta <b>menit:detik</b>-nya, lalu kirim sekaligus dengan tombol <b>Minta revisi</b>.</p></div></div>
    {videos.map(v => <ClientVideo key={v.id} v={v} act={act} notify={notify} />)}
  </div>;
}

function ClientVideo({ v, act, notify }: { v: Video; act: (a: ClientAction) => Promise<boolean>; notify: (m: string) => void }) {
  const last = v.versions.length - 1, [shown, setShown] = useState(last);
  useEffect(() => setShown(v.versions.length - 1), [v.versions.length]);
  const ver: VideoVersion = v.versions[Math.min(shown, last)], isCur = shown === last;
  const src = videoSource(ver.url), canTime = src.kind === "youtube" || src.kind === "vimeo";
  const [now, setNow] = useState(0), seek = useRef<((t: number) => void) | null>(null);
  const [time, setTime] = useState(""), [text, setText] = useState(""), [busy, setBusy] = useState(false);
  const left = revisionsLeft(v), reviewing = v.status === "review" && isCur, portrait = v.orientation === "portrait";

  const add = async () => {
    const body = text.trim(); if (!body) return notify("Tulis catatannya dulu.");
    const t = time.trim() ? parseTime(time) : canTime && now >= 1 ? Math.round(now) : null;
    if (time.trim() && t === null) return notify("Format waktu belum benar. Contoh: 0:42 atau 1:05.");
    if (t === null) return notify("Tulis menit:detik bagian videonya, misalnya 0:42.");
    setBusy(true); if (await act({ action: "video-note", videoId: v.id, text: body, t })) { setText(""); setTime(""); } setBusy(false);
  };
  const sendRevision = async () => {
    if (!ver.notes.length) return notify("Tambahkan catatan revisi dulu.");
    if (!await confirmDialog(`Revisi untuk "${v.title}" hanya bisa diminta 1x. Pastikan semua catatan sudah lengkap, lalu kirim ${ver.notes.length} catatan ini?`, { title: "Kirim revisi sekarang?", confirmLabel: "Kirim revisi" })) return;
    setBusy(true); if (await act({ action: "video-revision", videoId: v.id })) notify("Catatan revisi terkirim. Kami kabari saat revisi siap."); setBusy(false);
  };
  const approve = async () => {
    if (!await confirmDialog(`Setujui video "${v.title}"? Setelah disetujui, kami menyiapkan file final untuk diunduh.`, { title: "Setujui video?", confirmLabel: "Ya, setujui" })) return;
    setBusy(true); if (await act({ action: "video-approve", videoId: v.id })) notify("Video disetujui — terima kasih!"); setBusy(false);
  };

  return <section className="vd-card">
    <header className="vd-head"><b>{v.title}</b><span className="vd-kind">{portrait ? "Vertikal 9:16" : "Horizontal 16:9"}</span><em className={`vd-chip ${CHIP[v.status]}`}>{v.status === "final" ? "Final ✓" : VIDEO_STATUS[v.status]}</em></header>
    {v.status === "final" && v.finalUrl ? <div className="vd-final"><span className="vd-final-ic"><CheckCircle2 size={22} /></span><div><b>File final siap diunduh</b><small>Disetujui {fmtDay(v.approvedAt)}</small></div><a className="primary-button" href={v.finalUrl} target="_blank" rel="noreferrer"><Download size={15} /> Unduh video</a></div> : <>
      <Player key={ver.id} url={ver.url} portrait={portrait} onTime={setNow} seekRef={seek} />
      {v.versions.length > 1 && <div className="vd-vers" role="group" aria-label="Versi">{v.versions.map((x, i) => <button key={x.id} className={i === shown ? "on" : ""} onClick={() => setShown(i)}>{versionLabel(i)} · {fmtDay(x.at)}</button>)}</div>}
      {ver.notes.length > 0 && <div className="vd-notes"><h4>{isCur && reviewing ? `Catatan Anda (${ver.notes.length})` : "Catatan yang dikirim"}</h4>
        {ver.notes.map(n => <div key={n.id} className="vd-note">{n.t !== null ? <button className="vd-ts" disabled={!canTime} title={canTime ? "Putar dari menit ini" : undefined} onClick={() => seek.current?.(n.t!)}>{fmtTime(n.t)}</button> : <span className="vd-ts">—</span>}<span>{n.text}</span>
          {reviewing && <button className="vd-del" aria-label="Hapus catatan" onClick={() => act({ action: "video-note-del", videoId: v.id, noteId: n.id })}><X size={14} /></button>}</div>)}</div>}
      {reviewing && <>
        <div className="vd-add">
          <label className="vd-time"><Timer size={14} /><input inputMode="numeric" placeholder={canTime ? fmtTime(now) : "0:42"} value={time} onChange={e => setTime(e.target.value)} aria-label="Menit:detik" /></label>
          {canTime && <button type="button" className="outline-button vd-grab" onClick={() => setTime(fmtTime(now))} title="Ambil waktu video saat ini">Ambil waktu</button>}
          <input className="vd-text" placeholder="Tulis catatan untuk bagian ini…" value={text} maxLength={1000} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === "Enter") add(); }} />
          <button className="primary-button vd-addbtn" disabled={busy} onClick={add}><Plus size={15} /> Tambah</button>
        </div>
        <p className="vd-hint">{canTime ? "Jeda video di bagian yang ingin direvisi, lalu tekan Ambil waktu (atau ketik menit:detik)." : <>Video ini diputar dari Google Drive: <b>tulis menit:detik</b> yang terlihat di pemutar untuk setiap catatan, misalnya <b>0:42</b>.</>}</p>
        <p className={`vd-left ${left ? "" : "used"}`}>{left ? <>Kesempatan revisi: <b>{left}x</b>. Kirim semua catatan sekaligus.</> : <>Kesempatan revisi sudah terpakai. Video ini sekarang tinggal disetujui; untuk perubahan lain, hubungi admin.</>}</p>
        <div className="vd-acts">{left > 0 && <button className="outline-button" disabled={busy || !ver.notes.length} onClick={sendRevision}><Send size={15} /> Minta revisi{ver.notes.length ? ` (${ver.notes.length})` : ""}</button>}<button className="primary-button" disabled={busy} onClick={approve}><CheckCircle2 size={15} /> Setujui video</button></div>
      </>}
      {v.status === "revision" && <p className="vd-wait"><Clock size={15} /> Revisi sedang kami kerjakan. Anda akan dikabari saat versi revisi siap.</p>}
      {v.status === "approved" && <p className="vd-wait"><CheckCircle2 size={15} /> Disetujui {fmtDay(v.approvedAt)}. File final segera tersedia di sini.</p>}
    </>}
  </section>;
}

/* ================= ADMIN (Projects › detail › Video) ================= */
export function AdminVideos({ g, onSave }: { g: Gallery; onSave: (g: Gallery) => Promise<boolean> }) {
  const [adding, setAdding] = useState(!(g.videos ?? []).length);
  return <div className="vd-admin">
    {(g.videos ?? []).map(v => <AdminVideo key={v.id} g={g} v={v} onSave={onSave} />)}
    {adding ? <AddVideoForm onCancel={(g.videos ?? []).length ? () => setAdding(false) : undefined} onAdd={async (input) => { if (await onSave(addVideo(g, { ...input, id: crypto.randomUUID().slice(0, 8) }))) setAdding(false); }} />
      : <button className="vd-addcard" onClick={() => setAdding(true)}><Plus size={16} /> Tambah video</button>}
  </div>;
}

function AddVideoForm({ onAdd, onCancel }: { onAdd: (v: { title: string; orientation: Video["orientation"]; url: string; maxRevisions: number }) => void; onCancel?: () => void }) {
  const [title, setTitle] = useState("Cinematic"), [orientation, setOrientation] = useState<Video["orientation"]>("landscape"), [url, setUrl] = useState(""), [maxRevisions, setMax] = useState(1);
  const src = url ? videoSource(url) : null;
  return <div className="vd-form panel">
    <h4><Film size={16} /> Tambah video</h4>
    <div className="vd-form-row">
      <label>Judul<input value={title} onChange={e => setTitle(e.target.value)} placeholder="Cinematic / Reels" maxLength={60} /></label>
      <div className="vd-orient" role="group" aria-label="Orientasi">{([["landscape", "Horizontal 16:9"], ["portrait", "Vertikal 9:16"]] as const).map(([k, l]) => <button key={k} type="button" className={orientation === k ? "on" : ""} onClick={() => { setOrientation(k); if (title === "Cinematic" || title === "Reels") setTitle(k === "portrait" ? "Reels" : "Cinematic"); }}>{l}</button>)}</div>
    </div>
    <label>Link video draft<input value={url} onChange={e => setUrl(e.target.value)} placeholder="Google Drive, YouTube (unlisted) atau Vimeo" /></label>
    {src && <small className="vd-src">{src.kind === "drive" ? "Google Drive · diputar di halaman klien (klien menulis menit:detik sendiri). Pastikan akses link: siapa saja yang memiliki link." : src.kind === "youtube" ? "YouTube · diputar di halaman klien, waktu catatan otomatis." : src.kind === "vimeo" ? "Vimeo · diputar di halaman klien, waktu catatan otomatis." : "Link lain · klien membukanya di tab baru."}</small>}
    <label className="vd-max">Kesempatan revisi<select value={maxRevisions} onChange={e => setMax(Number(e.target.value))}>{[0, 1, 2, 3].map(n => <option key={n} value={n}>{n}x</option>)}</select></label>
    <div className="cp-modal-actions">{onCancel && <button className="outline-button" onClick={onCancel}>Batal</button>}<button className="primary-button" disabled={!/^https?:\/\//.test(url.trim())} onClick={() => onAdd({ title, orientation, url, maxRevisions })}><Plus size={15} /> Tambah video</button></div>
  </div>;
}

function AdminVideo({ g, v, onSave }: { g: Gallery; v: Video; onSave: (g: Gallery) => Promise<boolean> }) {
  const [form, setForm] = useState<"" | "version" | "final" | "replace" | "edit">(""), [url, setUrl] = useState(""), [menu, setMenu] = useState(false);
  const [title, setTitle] = useState(v.title), [maxR, setMaxR] = useState(v.maxRevisions ?? 1);
  const cur = v.versions[v.versions.length - 1], portrait = v.orientation === "portrait";
  const noted = v.versions.map((x, i) => ({ x, i })).filter(o => o.x.notes.length).reverse();
  const copyNotes = (x: VideoVersion, i: number) => { const t = `${v.title} — catatan klien (${versionLabel(i)})\n` + x.notes.map(n => `${n.t !== null ? fmtTime(n.t) : "—"}  ${n.text}`).join("\n"); navigator.clipboard?.writeText(t).catch(() => {}); };
  const submit = async () => {
    const u = url.trim(); if (!/^https?:\/\//.test(u)) return;
    const next = form === "version" ? addVideoVersion(g, v.id, u) : form === "final" ? setVideoFinal(g, v.id, u) : replaceVideoLink(g, v.id, u);
    if (await onSave(next)) { setForm(""); setUrl(""); }
  };
  const del = async () => { setMenu(false); if (await confirmDialog(`Hapus video "${v.title}" beserta catatan klien?`)) await onSave(removeVideo(g, v.id)); };
  const events: { at: string; text: string; tone: string; link?: string }[] = [];
  v.versions.forEach((x, i) => {
    events.push({ at: x.at, text: `${versionLabel(i)} dikirim`, tone: "p", link: x.url });
    if (x.decidedAt) events.push({ at: x.decidedAt, text: i < v.versions.length - 1 || v.status === "revision" ? `Klien minta revisi (${x.notes.length} catatan)` : "Disetujui klien", tone: i < v.versions.length - 1 || v.status === "revision" ? "a" : "g" });
  });
  if (v.finalAt) events.push({ at: v.finalAt, text: "File final dipasang", tone: "g", link: v.finalUrl });

  return <section className="vd-acard panel">
    <header className="vd-ahead">
      <span className={`vd-thumb ${portrait ? "p" : ""}`}><Film size={20} /></span>
      <div><b>{v.title}</b><small>{portrait ? "Vertikal 9:16" : "Horizontal 16:9"} · revisi {v.maxRevisions ?? 1}x · {videoSource(cur.url).kind === "link" ? "link" : videoSource(cur.url).kind}</small></div>
      <em className={`vd-chip ${CHIP[v.status]}`}>{VIDEO_STATUS[v.status]}</em>
      <div className="dropdown-wrap"><button className="icon-button" aria-label="Aksi video" onClick={() => setMenu(!menu)}><MoreHorizontal size={16} /></button>
        {menu && <div className="floating-menu dl-menu right" onMouseLeave={() => setMenu(false)}>
          <button onClick={() => { setForm("edit"); setMenu(false); }}><Pencil size={14} /> Edit judul / revisi</button>
          {v.status === "review" && <button onClick={() => { setForm("replace"); setUrl(cur.url); setMenu(false); }}><Link2 size={14} /> Ganti link versi ini</button>}
          <button className="x-danger" onClick={del}><Trash2 size={14} /> Hapus video</button>
        </div>}
      </div>
    </header>
    <div className="vd-tl">{events.map((e, i) => <div key={i}><i className={`vd-dot ${e.tone}`} />{e.text} · {fmtDay(e.at)}{e.link && <a href={e.link} target="_blank" rel="noreferrer">Buka</a>}</div>)}</div>
    {noted.map(({ x, i }) => { const draft = v.status === "review" && i === v.versions.length - 1; return <div key={x.id} className={`vd-cnotes ${v.status === "revision" && i === v.versions.length - 1 ? "hot" : ""}`}><div className="vd-cnotes-h"><b>Catatan klien · {versionLabel(i)}</b>{draft && <small>(belum dikirim klien)</small>}<button className="outline-button" onClick={() => copyNotes(x, i)}><Copy size={13} /> Salin</button></div>
      {x.notes.map(n => <div key={n.id} className="vd-note"><span className="vd-ts">{n.t !== null ? fmtTime(n.t) : "—"}</span><span>{n.text}</span></div>)}</div>; })}
    {form === "edit" ? <div className="vd-inline"><input value={title} onChange={e => setTitle(e.target.value)} aria-label="Judul video" /><select value={maxR} onChange={e => setMaxR(Number(e.target.value))} aria-label="Kesempatan revisi">{[0, 1, 2, 3].map(n => <option key={n} value={n}>Revisi {n}x</option>)}</select><button className="outline-button" onClick={() => setForm("")}>Batal</button><button className="primary-button" onClick={async () => { if (await onSave(editVideo(g, v.id, { title: title.trim() || v.title, maxRevisions: maxR }))) setForm(""); }}>Simpan</button></div>
      : form ? <div className="vd-inline"><input autoFocus value={url} onChange={e => setUrl(e.target.value)} placeholder={form === "final" ? "Link file final (Drive / WeTransfer / …)" : "Link video"} /><button className="outline-button" onClick={() => { setForm(""); setUrl(""); }}>Batal</button><button className="primary-button" disabled={!/^https?:\/\//.test(url.trim())} onClick={submit}>{form === "version" ? `Kirim ${versionLabel(v.versions.length)}` : form === "final" ? "Pasang file final" : "Simpan link"}</button></div>
      : <div className="vd-aacts">
        {v.status === "revision" && <button className="primary-button" onClick={() => setForm("version")}><Plus size={15} /> Kirim {versionLabel(v.versions.length)} (link)</button>}
        {v.status === "approved" && <button className="primary-button" onClick={() => setForm("final")}><Download size={15} /> Pasang file final</button>}
        {v.status === "final" && <button className="outline-button" onClick={() => { setForm("final"); setUrl(v.finalUrl ?? ""); }}><Link2 size={15} /> Ganti link final</button>}
        {v.status === "review" && <p className="vd-await"><Clock size={14} /> Menunggu review klien · {versionLabel(v.versions.length - 1)}{revisionsLeft(v) ? "" : " (revisi sudah terpakai)"}</p>}
      </div>}
  </section>;
}
