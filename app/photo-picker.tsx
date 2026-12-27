"use client";

// "Ambil dari project": photos for a post or design, straight from a project's final photos or the showcase.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Check, Images, Loader2, Search, X } from "lucide-react";
import { supabase } from "./lib/cloud";
import { lightImg } from "./lib/quote";
import { appOrigin } from "./pricelist";
import { loadShowcase, loadShowcaseImages, showcasePhotos } from "./quote-builder";

type Photo = { thumb: string; query: string };
type Project = { id: string; title: string; sub: string; cover?: string; photos?: Photo[] };
const drive = (id: string, w: number) => `https://drive.google.com/thumbnail?id=${id}&sz=w${w}`;
const thumbOf = (u: string) => lightImg(u, 384) || u;

async function loadGalleries(): Promise<Project[]> {
  const { data, error } = await supabase.from("galleries").select("id, title:data->>title, finals:data->finalPhotos").order("created_at", { ascending: false }).limit(300);
  if (error) throw new Error(`Project belum bisa dimuat: ${error.message}`);
  return ((data ?? []) as unknown as { id: string; title: string | null; finals: { id: string }[] | null }[]).filter(r => r.finals?.length)
    .map(r => ({ id: r.id, title: r.title ?? "Project", sub: `${r.finals!.length} foto final`, cover: drive(r.finals![0].id, 320), photos: r.finals!.map(p => ({ thumb: drive(p.id, 320), query: `drive=${encodeURIComponent(p.id)}` })) }));
}

/** One photo as a file. `query` is "drive=<id>", "showcase=<url>" or an inline data: picture. */
export async function download(p: { query: string }, title: string): Promise<File> {
  const { data } = await supabase.auth.getSession();
  const r = p.query.startsWith("data:") ? await fetch(p.query) : await fetch(`${appOrigin()}/api/photo/?${p.query}`, { headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}` } });
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? "Foto belum bisa diambil. Coba lagi.");
  const blob = await r.blob();
  return new File([blob], `${title}.jpg`, { type: blob.type || "image/jpeg" });
}

export function PhotoPicker({ max, onPick, onClose }: { max: number; onPick: (files: File[]) => void; onClose: () => void }) {
  const [from, setFrom] = useState<"project" | "showcase">("project");
  const [lists, setLists] = useState<{ project?: Project[]; showcase?: Project[] }>({}), [covers, setCovers] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<Project | null>(null), [sel, setSel] = useState<Photo[]>([]);
  const [q, setQ] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => {
    if (lists[from]) return;
    let live = true; setError("");
    const job = from === "project" ? loadGalleries() : loadShowcase().then(l => l.filter(p => p.type === "foto").map(p => ({ id: p.id, title: p.title, sub: [p.category, p.location].filter(Boolean).join(" · ") })));
    job.then(l => { if (!live) return; setLists(o => ({ ...o, [from]: l })); if (from === "showcase") loadShowcaseImages(page => { if (live) setCovers(m => ({ ...m, ...page })); }).catch(() => { /* covers are optional */ }); }, e => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [from]); // eslint-disable-line react-hooks/exhaustive-deps
  const enter = async (p: Project) => {
    setOpen(p); setSel([]); setError("");
    if (p.photos) return;
    const { image, gallery } = await showcasePhotos(p.id).catch(() => ({ image: "", gallery: [] as string[] }));
    const photos = [...new Set([image, ...gallery])].filter(Boolean).map(u => ({ thumb: thumbOf(u), query: u.startsWith("data:") ? u : `showcase=${encodeURIComponent(u)}` }));
    setOpen(o => (o?.id === p.id ? { ...p, photos } : o));
  };
  const back = () => { setOpen(null); setSel([]); setError(""); };
  const tap = (p: Photo) => setSel(s => (s.includes(p) ? s.filter(x => x !== p) : max === 1 ? [p] : s.length < max ? [...s, p] : s));
  const use = async () => {
    if (!open) return;
    setBusy(true); setError("");
    try { onPick(await Promise.all(sel.map(p => download(p, open.title)))); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  const list = lists[from]?.filter(p => !q || `${p.title} ${p.sub}`.toLowerCase().includes(q.toLowerCase()));
  return createPortal(<div className="modal-backdrop"><div className="quick-modal cp-modal qb-pick pp" role="dialog" aria-modal="true" aria-label="Ambil foto dari project">
    <div className="qb-pick-head">{open && <button className="qb-icon" disabled={busy} onClick={back} aria-label="Kembali"><ArrowLeft size={17} /></button>}<b>{open ? open.title : "Ambil foto dari project"}</b><button className="qb-icon" disabled={busy} onClick={onClose} aria-label="Tutup"><X size={17} /></button></div>
    {!open && <>
      <div className="qb-seg" role="tablist" aria-label="Sumber foto">{([["project", "Galeri project"], ["showcase", "Showcase"]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={from === k} className={from === k ? "on" : ""} onClick={() => { setFrom(k); setQ(""); }}><b>{l}</b></button>)}</div>
      <label className="qb-search"><Search size={15} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Cari nama project" aria-label="Cari nama project" /></label>
      {!list && !error && <p className="x-empty"><Loader2 size={16} className="lg-spin" /> Memuat…</p>}
      {list && !list.length && <p className="x-empty">{q ? "Tidak ada yang cocok." : "Belum ada project dengan foto final."}</p>}
      {!!list?.length && <div className="qb-sc-grid">{list.map(p => { const cover = p.cover ?? (covers[p.id] && thumbOf(covers[p.id])); return <button key={p.id} className="qb-sc" onClick={() => enter(p)}><span className="qb-sc-img">{cover ? <img src={cover} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <Images size={18} />}</span><b>{p.title}</b><small>{p.sub}</small></button>; })}</div>}
    </>}
    {open && (!open.photos ? <p className="x-empty"><Loader2 size={16} className="lg-spin" /> Memuat foto…</p> : !open.photos.length ? <p className="x-empty">Foto project ini belum bisa dimuat.</p>
      : <div className="qb-sc-grid pp-grid">{open.photos.map((p, i) => { const n = sel.indexOf(p); return <button key={p.query} className={`qb-sc${n >= 0 ? " on" : ""}`} aria-pressed={n >= 0} aria-label={`Foto ${i + 1}`} onClick={() => tap(p)}><span className="qb-sc-img"><img src={p.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" />{n >= 0 && <i>{max === 1 ? <Check size={14} /> : n + 1}</i>}</span></button>; })}</div>)}
    {error && <p className="x-error" role="alert">{error}</p>}
    {open && <div className="cp-modal-actions"><span className="pp-note">{max > 1 ? `${sel.length} dari maks. ${max} foto. ` : ""}Pastikan klien mengizinkan fotonya diposting.</span><button className="primary-button" disabled={!sel.length || busy} onClick={use}>{busy && <Loader2 size={15} className="lg-spin" />}{busy ? "Mengambil foto…" : max > 1 ? `Pakai ${sel.length} foto` : "Pakai foto ini"}</button></div>}
  </div></div>, document.body);
}
