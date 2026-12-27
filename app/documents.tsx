"use client";

// Brand & Dokumen › Dokumen: what clients often ask for (pricelist, company profile…), each behind a link that never
// changes. The pricelist follows Penawaran › Pricelist by itself; files are uploaded here and can be replaced.
import { useCallback, useEffect, useRef, useState } from "react";
import { Copy, ExternalLink, FileText, Loader2, MessageCircle, Plus, RefreshCw, Tags, Trash2, Upload, X } from "lucide-react";
import { activeWorkspace, supabase } from "./lib/cloud";
import { confirmDialog } from "./lib/confirm";
import { isSlug, slugify } from "./lib/quote";
import type { PriceLevel } from "./lib/pricelist";
import { notify, useCloud } from "./modules";
import { usePricelist } from "./pricelist";

export type Doc = { slug: string; workspace_id: string; title: string; kind: "pricelist" | "file"; level: PriceLevel; path: string | null; size: number; opens: number; last_open_at: string | null; updated_at: string };
const BUCKET = "quotes", MAX = 25e6;
const EXT: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
export const docLink = (slug: string) => `${typeof window === "undefined" ? "" : window.location.origin}/dokumen/${slug}/`;
/** Every document this user manages, for picking a link (Auto DM). */
export const docName = (d: Doc) => (d.kind === "pricelist" ? `Pricelist ${d.level === "lux" ? "Lux" : "Corp"}` : d.title);
export const listDocs = async () => ((await supabase.from("documents").select("*").order("created_at")).data ?? []) as Doc[];

const day = (iso: string) => new Date(iso).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
const sizeText = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const fileError = (f: File) => (!EXT[f.type] ? "Pakai file PDF, JPG, PNG, atau WebP." : f.size > MAX ? "File maksimal 25 MB. Kecilkan dulu PDF-nya." : "");

async function uploadFile(ws: string, file: File): Promise<string> {
  const path = `doc/${ws}/${crypto.randomUUID()}.${EXT[file.type]}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type, cacheControl: "31536000" });
  if (error) throw new Error(`Gagal upload: ${error.message}`);
  return path;
}
const dropFile = (path: string | null) => (path ? supabase.storage.from(BUCKET).remove([path]) : null);

export function DocumentsPanel() {
  const [cloud] = useCloud();
  const active = activeWorkspace(cloud), ws = active?.id ?? "";
  const [docs, setDocs] = useState<Doc[] | null>(null), [error, setError] = useState(""), [adding, setAdding] = useState(false), [busy, setBusy] = useState("");
  const [lux] = usePricelist("lux");
  const replacing = useRef<Doc | null>(null), picker = useRef<HTMLInputElement>(null);
  const load = useCallback(async () => {
    if (!ws) return;
    const { data, error } = await supabase.from("documents").select("*").eq("workspace_id", ws).order("created_at");
    setError(error ? `Belum bisa memuat dokumen: ${error.message}` : ""); setDocs((data ?? []) as Doc[]);
  }, [ws]);
  useEffect(() => { setDocs(null); load(); }, [load]);

  const copy = async (d: Doc) => { try { await navigator.clipboard.writeText(docLink(d.slug)); notify("Link disalin."); } catch { window.prompt("Salin link ini:", docLink(d.slug)); } };
  const addPricelist = async (level: PriceLevel) => {
    setBusy(level);
    const row = { workspace_id: ws, kind: "pricelist", level, title: level === "lux" ? "Paket Foto & Video Hotel" : "Paket Foto & Video" };
    // Corp gets the short name (another workspace may already have it); the Lux link should not be easy to guess.
    const odd = `pricelist-${level === "lux" ? "lux-" : ""}${crypto.randomUUID().slice(0, 6)}`;
    let failed = await supabase.from("documents").insert({ ...row, slug: level === "lux" ? odd : "pricelist" });
    if (failed.error?.code === "23505") failed = await supabase.from("documents").insert({ ...row, slug: odd });
    setBusy(""); notify(failed.error ? `Gagal membuat link: ${failed.error.message}` : `Link pricelist ${level === "lux" ? "Lux" : "Corp"} siap dibagikan.`); load();
  };
  const replace = async (file?: File) => {
    const d = replacing.current; if (!d || !file) return;
    const bad = fileError(file); if (bad) return notify(bad);
    setBusy(d.slug);
    try {
      const path = await uploadFile(ws, file);
      const { data, error } = await supabase.from("documents").update({ path, size: file.size, updated_at: new Date().toISOString() }).eq("slug", d.slug).select("slug");
      if (error || !data?.length) { await dropFile(path); throw new Error(`Gagal mengganti file${error ? `: ${error.message}` : ". Muat ulang halaman."}`); }
      await dropFile(d.path); notify("File diganti. Link-nya tetap sama."); load();
    } catch (e) { notify(e instanceof Error ? e.message : String(e)); }
    setBusy("");
  };
  const remove = async (d: Doc) => {
    if (!await confirmDialog(`Hapus “${d.title}”? Link-nya berhenti bekerja, termasuk di Auto DM yang memakainya.`)) return;
    const { error } = await supabase.from("documents").delete().eq("slug", d.slug);
    if (error) return notify(`Gagal menghapus: ${error.message}`);
    await dropFile(d.path); notify("Dokumen dihapus."); load();
  };

  return <section className="panel">
    <div className="agent-section-heading"><div><h3>Dokumen untuk klien</h3><p>Link-nya tetap sama walau isinya diganti. Siapa pun yang punya link bisa membukanya, jadi jangan simpan kontrak atau data klien di sini.</p></div>
      <button className="primary-button" onClick={() => setAdding(true)}><Plus size={15} /> Tambah dokumen</button></div>
    {error && <p className="x-error">{error} <button className="cx-link" onClick={load}>Coba lagi</button></p>}
    {!docs && !error && <p className="x-empty">Memuat…</p>}
    {docs && !error && active?.kind === "business" && (["corp", "lux"] as const).filter(l => (l === "corp" || lux.length > 0) && !docs.some(d => d.kind === "pricelist" && d.level === l)).map(l => <button key={l} className="pl-send dc-make" disabled={!!busy} onClick={() => addPricelist(l)}><span>{busy === l ? <Loader2 size={18} className="lg-spin" /> : <Tags size={18} />}</span><span><b>Buat link pricelist {l === "lux" ? "Lux (hotel)" : "Corp (umum)"}</b><small>Semua harga dari Penawaran › Pricelist, selalu ikut harga terbaru</small></span></button>)}
    {docs && !error && !docs.length && <p className="x-empty">Belum ada dokumen. Tambahkan company profile, portofolio PDF, atau syarat kerja.</p>}
    {!!docs?.length && <ul className="qt-list dc-list">{docs.map(d => <li key={d.slug}>
      {d.kind === "pricelist" ? <Tags size={20} /> : <FileText size={20} />}
      <div className="qt-info"><b>{d.title}</b><small>{docLink(d.slug).replace(/^https?:\/\//, "")}</small>
        <small>{d.kind === "pricelist" ? `Level ${d.level === "lux" ? "Lux" : "Corp"}, mengikuti harga di Penawaran` : `${d.path?.split(".").pop()?.toUpperCase()} · ${sizeText(d.size)} · ${day(d.updated_at)}`} · {d.opens ? `dibuka ${d.opens}×` : "belum dibuka"}</small></div>
      <div className="qt-actions">
        <button onClick={() => copy(d)}><Copy size={16} /> Salin link</button>
        <a href={`https://wa.me/?text=${encodeURIComponent(`${d.title}: ${docLink(d.slug)}`)}`} target="_blank" rel="noreferrer" aria-label="Kirim lewat WhatsApp" title="Kirim lewat WhatsApp"><MessageCircle size={16} /></a>
        <a href={`${docLink(d.slug)}?preview=1`} target="_blank" rel="noreferrer" aria-label="Buka" title="Buka"><ExternalLink size={16} /></a>
        {d.kind === "file" && <button disabled={!!busy} aria-label="Ganti file" title="Ganti file" onClick={() => { replacing.current = d; picker.current?.click(); }}>{busy === d.slug ? <Loader2 size={16} className="lg-spin" /> : <RefreshCw size={16} />}</button>}
        <button aria-label="Hapus" title="Hapus" onClick={() => remove(d)}><Trash2 size={16} /></button>
      </div></li>)}</ul>}
    <input ref={picker} type="file" hidden aria-label="Pilih file pengganti" accept={Object.keys(EXT).join(",")} onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; replace(f); }} />
    {adding && <AddDoc ws={ws} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); notify("Dokumen siap dibagikan."); load(); }} />}
  </section>;
}

function AddDoc({ ws, onClose, onSaved }: { ws: string; onClose: () => void; onSaved: () => void }) {
  const [file, setFile] = useState<File | null>(null), [title, setTitle] = useState(""), [link, setLink] = useState<string | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const slug = link ?? slugify(title);
  const save = async () => {
    const bad = !file ? "Pilih file dulu." : fileError(file) || (!title.trim() ? "Isi nama dokumen." : !isSlug(slug) ? "Nama link hanya huruf kecil, angka, dan tanda minus (3–63 karakter)." : "");
    if (bad || !file) return setError(bad);
    setBusy(true); setError("");
    try {
      const path = await uploadFile(ws, file);
      const { error } = await supabase.from("documents").insert({ slug, workspace_id: ws, title: title.trim(), kind: "file", path, size: file.size });
      if (error) { await dropFile(path); throw new Error(error.code === "23505" ? "Nama link ini sudah dipakai. Pakai nama lain." : `Gagal menyimpan: ${error.message}`); }
      onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return <div className="modal-backdrop"><div className="quick-modal cp-modal pl-edit" role="dialog" aria-modal="true" aria-label="Tambah dokumen">
    <div className="qb-pick-head"><b>Tambah dokumen</b><button className="qb-icon" onClick={onClose} aria-label="Tutup"><X size={17} /></button></div>
    <label className="qb-f"><span>File (PDF atau gambar, maks. 25 MB)</span><input type="file" accept={Object.keys(EXT).join(",")} onChange={e => { const f = e.target.files?.[0] ?? null; setFile(f); setError(""); if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").slice(0, 80)); }} /></label>
    <label className="qb-f"><span>Nama dokumen (dilihat klien)</span><input value={title} maxLength={80} onChange={e => setTitle(e.target.value)} placeholder="Company Profile FORIOR" /></label>
    <label className="qb-f"><span>Nama link (tidak bisa diubah nanti)</span><input value={slug} maxLength={63} onChange={e => setLink(e.target.value.toLowerCase().replace(/\s+/g, "-"))} placeholder="company-profile" /><small className="qt-preview">{docLink(slug || "nama-link")}</small></label>
    {error && <p className="x-error" role="alert">{error}</p>}
    <div className="cp-modal-actions"><button className="outline-button" onClick={onClose}>Batal</button><button className="primary-button" disabled={busy} onClick={save}>{busy ? <Loader2 size={15} className="lg-spin" /> : <Upload size={15} />} {busy ? "Mengupload…" : "Simpan"}</button></div>
  </div></div>;
}
