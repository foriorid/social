"use client";

// Penawaran › Portofolio: one personal link with several showcase projects for a client, sent over WhatsApp.
// Saved like a pricelist link (a Quote of kind "portfolio" in the store, published to quotes/<slug>.json),
// so /quote/<slug>/ renders it, link previews get its cover, and opens are counted.
import { confirmDialog } from "./lib/confirm";
import { useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, Check, Copy, ExternalLink, Image as ImageIcon, Images, Loader2, MessageCircle, Pencil, Plus, Send, Trash2, X } from "lucide-react";
import { BackButton, notify } from "./modules";
import { publishQuote, ShowcasePicker, useQuoteSignals } from "./quote-builder";
import { supabase } from "./lib/cloud";
import { useStored } from "./lib/store";
import { lightImg, newQuote, rid, slugify, type PortfolioItem, type Quote } from "./lib/quote";

const linkOf = (slug: string) => `${typeof window === "undefined" ? "" : window.location.origin}/quote/${slug}/`;
const ago = (iso: string) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? "baru saja" : m < 60 ? `${m} mnt lalu` : m < 1440 ? `${Math.round(m / 60)} jam lalu` : `${Math.round(m / 1440)} hari lalu`; };
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const firstName = (name: string) => name.split(/[—-]/)[0].trim();
/** "Villa" / "Apartemen" when every picked project shares it, for the default title. */
const kindWord = (items: PortfolioItem[]) => { const c = [...new Set(items.map(p => p.category).filter(Boolean))]; return c.length === 1 ? (c[0] === "Vila" ? "Villa" : c[0]!) : ""; };
export const defaultTitle = (name: string, items: PortfolioItem[]) => `Portofolio ${kindWord(items) || "FORIOR"}${name.trim() ? ` untuk ${firstName(name)}` : ""}`;
const waText = (q: Quote) => `Halo ${firstName(q.client.name) || "Kak"}, berikut portofolio FORIOR yang relevan${q.client.location ? ` untuk ${q.client.location}` : ""}: ${linkOf(q.slug)}`;
const photosOf = (items: PortfolioItem[]) => [...new Set(items.flatMap(p => [p.image, ...(p.images ?? [])]).filter((u): u is string => !!u))];

export function PortfolioLinksPage() {
  const [quotes, setQuotes] = useStored<Quote[]>("quotes", []);
  const links = quotes.filter(q => q.kind === "portfolio" && q.publishedAt);
  const { opens } = useQuoteSignals(links.map(q => q.slug));
  const [editing, setEditing] = useState<Quote | "new" | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const current = links.find(q => q.id === openId);
  const saved = (q: Quote) => { setQuotes(l => (l.some(x => x.id === q.id) ? l.map(x => (x.id === q.id ? q : x)) : [q, ...l])); setEditing(null); setOpenId(q.id); };
  return <section className="pl-page">
    {current ? <PortfolioLinkDetail q={current} opens={opens[current.slug]} onBack={() => setOpenId(null)} onEdit={() => setEditing(current)}
      onDelete={() => { setQuotes(l => l.filter(x => x.id !== current.id)); setOpenId(null); }} /> : <>
      <button className="pl-send" onClick={() => setEditing("new")}><span><Images size={18} /></span><span><b>Buat link portofolio</b><small>Pilih beberapa project showcase, kirim satu link ke klien</small></span></button>
      {links.length ? <><h4 className="pl-grp">Portofolio terkirim · {links.length}</h4>
        {links.map(q => { const o = opens[q.slug]; return <button key={q.id} className="panel pl-sent" onClick={() => setOpenId(q.id)}>
          {q.cover ? <img className="pf-av" src={lightImg(q.cover, 160)} alt="" /> : <span className="pl-av">{(q.client.name || "?").charAt(0).toUpperCase()}</span>}
          <span className="pl-x"><b>{q.client.name}</b><small>{[`${q.portfolio?.length ?? 0} project`, q.client.location, `dikirim ${ago(q.publishedAt!)}`].filter(Boolean).join(" · ")}</small></span>
          {o ? <em className="pl-st op">Dibuka {o.n}×</em> : <em className="pl-st nw">Belum dibuka</em>}
        </button>; })}</> : <p className="pl-note">Belum ada link portofolio. Klien sering bertanya contoh villa atau apartemen sebelumnya? Pilih beberapa project dari showcase, lalu kirim satu link lewat WhatsApp.</p>}
    </>}
    {editing && <PortfolioModal initial={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={saved} />}
  </section>;
}

function PortfolioModal({ initial, onClose, onSaved }: { initial: Quote | null; onClose: () => void; onSaved: (q: Quote) => void }) {
  const [draftId] = useState(() => initial?.id ?? rid() + rid());
  const [form, setForm] = useState({ name: initial?.client.name ?? "", location: initial?.client.location ?? "", title: initial?.title ?? "", intro: initial?.intro ?? "" });
  const [items, setItems] = useState<PortfolioItem[]>(initial?.portfolio ?? []);
  const [cover, setCover] = useState(initial?.cover ?? "");
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const photos = photosOf(items), coverNow = photos.includes(cover) ? cover : photos[0] ?? "";
  const title = form.title.trim() || defaultTitle(form.name, items);
  const move = (i: number) => setItems(l => { const n = [...l]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n; });
  const save = async () => {
    if (!form.name.trim()) return setError("Isi portofolio ini ditujukan untuk siapa.");
    if (!items.length) return setError("Pilih minimal satu project dari showcase.");
    setBusy(true); setError("");
    try {
      const base = initial ?? { ...newQuote(), id: draftId };
      const q: Quote = { ...base, kind: "portfolio", number: "", validDays: 0, badge: "", eyebrow: "Portofolio", title, subtitle: "",
        cover: coverNow, intro: form.intro.trim() || undefined, client: { name: form.name.trim(), location: form.location.trim() },
        portfolio: items, sections: [], operational: [], notes: [], questions: [], updatedAt: new Date().toISOString() };
      const slug = initial?.slug || `${slugify(`portofolio ${form.name}`).slice(0, 48).replace(/-+$/, "")}-${rid().slice(0, 4)}`;
      const published = await publishQuote(q, slug);
      if (!initial) { try { await navigator.clipboard.writeText(linkOf(slug)); notify("Link portofolio dibuat dan disalin."); } catch { notify("Link portofolio dibuat."); } }
      else notify("Link diperbarui. Klien melihat versi terbaru.");
      onSaved(published);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return createPortal(<div className="modal-backdrop" role="dialog" aria-label="Link portofolio" onClick={onClose}><div className="quick-modal cp-modal pl-edit pf-modal" onClick={e => e.stopPropagation()}>
    <div className="qb-pick-head"><b>{initial ? "Ubah link portofolio" : "Buat link portofolio"}</b><button className="qb-icon" onClick={onClose} aria-label="Tutup"><X size={17} /></button></div>
    <p className="qb-muted">Satu halaman berisi project pilihan dari showcase, khusus untuk satu klien. Judul dan foto sampul muncul di pratinjau WhatsApp.</p>
    <label className="qb-f"><span>Ditujukan untuk</span><input autoFocus={!initial} value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="Pak Andi" /></label>
    <label className="qb-f"><span>Properti klien (opsional)</span><input value={form.location} onChange={e => setForm(f => ({ ...f, location: e.target.value }))} placeholder="Villa Kayu, Ubud" /></label>
    <div className="qb-f"><span>Project dari showcase</span>
      {items.length > 0 && <div className="qb-pf">{items.map((p, i) => <div key={p.id} className="qb-pf-item">{p.image ? <img src={lightImg(p.image, 240)} alt="" referrerPolicy="no-referrer" /> : <span className="qb-pf-ph"><ImageIcon size={16} /></span>}
        <span><b>{p.title}</b><small>{[p.category, p.location, p.count ? `${p.count} foto` : ""].filter(Boolean).join(" · ")}</small></span>
        {i > 0 && <button className="qb-icon" aria-label={`Naikkan ${p.title}`} onClick={() => move(i)}><ArrowUp size={15} /></button>}
        <button className="qb-icon qb-del" aria-label={`Hapus ${p.title}`} onClick={() => setItems(l => l.filter(x => x.id !== p.id))}><X size={15} /></button></div>)}</div>}
      <div><button className="outline-button" onClick={() => setPicking(true)}><Plus size={14} /> {items.length ? "Tambah / ubah project" : "Pilih dari showcase"}</button></div></div>
    {photos.length > 0 && <div className="qb-f"><span>Foto sampul</span><div className="pf-covers">{photos.map(u => <button key={u} className={u === coverNow ? "on" : ""} aria-pressed={u === coverNow} aria-label="Jadikan foto sampul" onClick={() => setCover(u)}><img src={lightImg(u, 320)} alt="" loading="lazy" />{u === coverNow && <i><Check size={13} /></i>}</button>)}</div></div>}
    <label className="qb-f"><span>Judul</span><input value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} placeholder={defaultTitle(form.name, items)} /></label>
    <label className="qb-f"><span>Pesan pembuka (opsional)</span><textarea rows={3} value={form.intro} onChange={e => setForm(f => ({ ...f, intro: e.target.value }))} placeholder={`Halo ${firstName(form.name) || "Pak Andi"}, berikut beberapa contoh hasil foto yang pernah kami kerjakan${form.location ? `. Kami siap bantu dokumentasikan ${form.location}` : ""}.`} /></label>
    {error && <p className="x-error" role="alert">{error}</p>}
    <div className="cp-modal-actions"><button className="outline-button" onClick={onClose}>Batal</button><button className="primary-button" disabled={busy} onClick={save}>{busy ? <Loader2 size={15} className="lg-spin" /> : <Send size={15} />} {initial ? "Simpan perubahan" : "Buat link & salin"}</button></div>
    {picking && <ShowcasePicker quoteId={draftId} picked={items} photos onClose={() => setPicking(false)} onDone={v => { setItems(v); setPicking(false); }} />}
  </div></div>, document.body);
}

function PortfolioLinkDetail({ q, opens, onBack, onEdit, onDelete }: { q: Quote; opens?: { n: number; last: string }; onBack: () => void; onEdit: () => void; onDelete: () => void }) {
  const link = linkOf(q.slug);
  const remove = async () => {
    if (!await confirmDialog(`Hapus link portofolio untuk ${q.client.name}? Link-nya berhenti bekerja.`)) return;
    const { error } = await supabase.storage.from("quotes").remove([`${q.slug}.json`]);
    if (error) return notify(`Gagal menghapus link: ${error.message}`);
    onDelete(); notify("Link portofolio dihapus.");
  };
  return <>
    <BackButton label="Portofolio" onClick={onBack} />
    <div className="pl-dhead"><b>{q.title}</b><small>{[q.client.name, q.client.location, `dikirim ${when(q.publishedAt)}`, opens ? `dibuka ${opens.n}×, terakhir ${ago(opens.last)}` : "belum dibuka"].filter(Boolean).join(" · ")}</small></div>
    {q.cover && <img className="pf-cover" src={lightImg(q.cover, 960)} alt="" />}
    <div className="panel qb-card-p"><h4 className="qb-h">Link portofolio</h4><small className="qb-link">{link}</small>
      <div className="qb-btns">
        <button className="outline-button" onClick={async () => { try { await navigator.clipboard.writeText(link); notify("Link disalin."); } catch { window.prompt("Salin link ini:", link); } }}><Copy size={15} /> Salin</button>
        <a className="outline-button dl-wa" href={`https://wa.me/?text=${encodeURIComponent(waText(q))}`} target="_blank" rel="noreferrer"><MessageCircle size={15} /> WhatsApp</a>
        <a className="outline-button" href={`${link}?preview=1`} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Buka</a>
        <button className="outline-button" onClick={onEdit}><Pencil size={15} /> Ubah</button>
        <button className="outline-button x-danger" onClick={remove}><Trash2 size={15} /> Hapus</button>
      </div>
      <p className="qb-hint">Buka dengan tombol di atas tidak dihitung sebagai dibuka klien.</p>
    </div>
    <div className="panel qb-card-p"><h4 className="qb-h">Project di link ini · {q.portfolio?.length ?? 0}</h4>
      <div className="qb-pf">{(q.portfolio ?? []).map(p => <a key={p.id} className="qb-pf-item" href={p.url} target="_blank" rel="noreferrer">{p.image ? <img src={lightImg(p.image, 240)} alt="" /> : <span className="qb-pf-ph"><ImageIcon size={16} /></span>}<span><b>{p.title}</b><small>{[p.category, p.location, p.count ? `${p.count} foto` : ""].filter(Boolean).join(" · ")}</small></span></a>)}</div>
    </div>
  </>;
}
