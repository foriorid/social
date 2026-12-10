"use client";

// Project invoices (Owner/Admin): DP before the shoot, pelunasan when the client approves the edits.
// The document matches FORIOR's Canva invoice; "Unduh PDF" saves it as an A4 PDF file directly.
import { useCallback, useEffect, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { Check, CheckCircle2, Globe, ImageUp, Instagram, Phone, Copy, Download, ExternalLink, FileText, Lock, Plus, Receipt, Send, Trash2, X } from "lucide-react";
import { callServer, readCloud, supabase } from "./lib/cloud";
import { confirmDialog } from "./lib/confirm";
import { notify } from "./modules";
import type { Gallery } from "../supabase/functions/gallery/delivery";
import { billingOf, customAddons, discountText, dpAmount, invoiceDiscount, invoiceSubtotal, dueOf, inReview, invoiceDoc, invoiceLines, invoiceNumber, invoiceTotal, isPaid, newInvoice, rp, shootText, SIGNATURE_RE, STAGE_LABEL, type BillingSettings, type ClientInvoice, type InvoiceData, type InvoiceItem, type InvoiceState, type PayStage } from "../supabase/functions/gallery/invoice";

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const enDate = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : d);
const idDate = (iso?: string) => (iso ? new Date(iso).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }) : "");
/** "5 Dec 2026" */
const shortDate = (iso?: string) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
const usd = (n: number) => "Rp " + Math.round(n).toLocaleString("en-US");
const rid = () => Math.random().toString(36).slice(2, 10);

/* ---------- billing settings (Settings › Integrasi) ---------- */
export function useBilling() {
  const ws = readCloud().workspaceId ?? "";
  const [billing, setBilling] = useState<BillingSettings | null>(null);
  useEffect(() => { supabase.from("billing_settings").select("data").eq("workspace_id", ws).maybeSingle().then(({ data }) => setBilling(billingOf(data?.data))); }, [ws]);
  const save = useCallback(async (next: BillingSettings) => {
    const { error } = await supabase.from("billing_settings").upsert({ workspace_id: ws, data: next, updated_at: new Date().toISOString() });
    if (error) { notify(`Gagal menyimpan: ${error.message}`); return false; }
    setBilling(next); return true;
  }, [ws]);
  return { billing, save };
}

/** Signature + stamp image, scaled to at most 700px wide and kept as PNG (transparent background survives). */
async function signatureData(file: File): Promise<string> {
  const img = await createImageBitmap(file);
  const k = Math.min(1, 700 / img.width), c = document.createElement("canvas");
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  const png = c.toDataURL("image/png");
  // shortcut: stored inline in billing_settings and sent with every client invoice; move to Storage if it grows past ~500 KB.
  return png.length <= 500_000 ? png : c.toDataURL("image/webp", 0.9);
}

export function BillingSettingsForm() {
  const { billing, save } = useBilling();
  const [d, setD] = useState<BillingSettings | null>(null);
  useEffect(() => setD(billing), [billing]);
  if (!d || !billing) return <p className="muted">Memuat…</p>;
  const f = (k: keyof BillingSettings, label: string, opts: { area?: boolean; placeholder?: string; hint?: string; num?: boolean } = {}) => <div className="settings-field"><label>{label}</label>
    {opts.area ? <textarea rows={2} value={String(d[k])} placeholder={opts.placeholder} onChange={e => setD({ ...d, [k]: e.target.value })} /> : <input value={String(d[k])} inputMode={opts.num ? "numeric" : undefined} placeholder={opts.placeholder} onChange={e => setD({ ...d, [k]: opts.num ? Number(e.target.value.replace(/\D/g, "")) || 0 : e.target.value })} />}
    {opts.hint && <small>{opts.hint}</small>}</div>;
  return <>
    {f("company", "NAMA USAHA (KOP INVOICE)", { placeholder: "FORIOR - Interior Photo Services" })}
    {f("address", "ALAMAT", { area: true })}
    {f("contact", "KONTAK DI KOP & FOOTER", { placeholder: "www.forior.id | @forior.id | 0815…", hint: "Pisahkan dengan |. Ikon otomatis: @nama = Instagram, angka = telepon, lainnya = website." })}
    <div className="inv-2">{f("bank", "BANK", { placeholder: "BCA" })}{f("account", "NOMOR REKENING")}</div>
    {f("accountName", "ATAS NAMA REKENING")}
    <div className="inv-2">{f("prefix", "AWALAN NOMOR", { placeholder: "FOR", hint: `Contoh: ${invoiceNumber(d.prefix, d.nextNumber, today())}` })}{f("nextNumber", "NOMOR BERIKUTNYA", { num: true })}</div>
    {f("dpPct", "DP DEFAULT (%)", { num: true })}
    {f("terms", "PAYMENT TERMS (DI INVOICE)", { area: true })}
    <div className="settings-field"><label>TANDA TANGAN & STEMPEL</label>
      <div className="inv-sign-pick">
        {d.signature ? <img src={d.signature} alt="Tanda tangan dan stempel" /> : <span className="muted">Belum ada gambar</span>}
        <label className="outline-button"><ImageUp size={14} /> {d.signature ? "Ganti" : "Unggah gambar"}<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={async e => {
          const file = e.target.files?.[0]; e.target.value = ""; if (!file) return;
          try { const url = await signatureData(file); if (!SIGNATURE_RE.test(url) || url.length > 800_000) throw new Error(); setD({ ...d, signature: url }); }
          catch { notify("Gambar tidak bisa dipakai. Coba PNG/JPG yang lebih kecil."); }
        }} /></label>
        {d.signature && <button className="outline-button" onClick={() => setD({ ...d, signature: "" })}><Trash2 size={14} /> Hapus</button>}
      </div>
      <small>Satu gambar berisi tanda tangan + stempel. PNG latar transparan paling rapi. Tampil di kanan bawah invoice.</small></div>
    {f("approvers", "ID DISCORD YANG BOLEH KONFIRMASI PEMBAYARAN", { placeholder: "mis. 123456789012345678, 234567890123456789", hint: "Hanya Owner/Admin. Orang ini bisa menekan “Konfirmasi lunas” / “Tolak” pada bukti transfer di thread Discord. Cara ambil ID: Discord → Pengaturan → Lanjutan → Mode Developer, lalu klik kanan nama → Salin ID Pengguna." })}
    <div className="x-row"><button className="primary-button" disabled={JSON.stringify(d) === JSON.stringify(billing)} onClick={() => save(d).then(ok => ok && notify("Pengaturan invoice disimpan."))}><Check size={15} /> Simpan</button></div>
  </>;
}

/* ---------- the document ---------- */
/** Footer icon from what the contact looks like: @handle → Instagram, a number → phone, anything else → website. */
const ContactIcon = ({ text }: { text: string }) => (text.startsWith("@") ? <Instagram size={14} /> : /^[+\d][\d\s-]{6,}$/.test(text) ? <Phone size={14} /> : <Globe size={14} />);
/** A4 invoice in FORIOR's Canva layout. */
export function InvoiceDoc({ doc, shoot }: { doc: ClientInvoice; shoot?: string }) {
  const b = doc.billing, paidAll = !!doc.final?.paid || (doc.total > 0 && doc.payments.filter(p => p.status === "paid").reduce((a, p) => a + p.amount, 0) >= doc.total);
  const dpPaid = doc.payments.find(p => p.stage === "dp" && p.status === "paid"), finalPaid = doc.payments.filter(p => p.stage === "final" && p.status === "paid").reduce((a, p) => a + p.amount, 0);
  const due = paidAll ? 0 : doc.open ? doc.due : doc.dp ? doc.dp.amount : doc.total;
  return <div className="inv-doc">
    <div className="inv-doc-h"><h1>Invoice</h1><div><b>{b.company}</b>{b.address.split("\n").map((l, i) => <span key={i}>{l}</span>)}<em>{b.contact}</em></div></div>
    <div className="inv-doc-bill"><div><small>Bill to:</small><b>{doc.billTo || "—"}</b>{doc.billAddress && <small>{doc.billAddress}</small>}</div><dl><dt>Invoice #</dt><dd>{doc.number}</dd><dt>Date</dt><dd>{enDate(doc.date)}</dd></dl></div>
    <table className="inv-doc-t"><thead><tr><th>Item</th><th>Qty</th><th>Price</th><th>Amount</th></tr></thead><tbody>
      {doc.location && <tr className="loc"><td colSpan={4}>{doc.location}</td></tr>}
      {doc.lines.map((l, i) => <tr key={i}><td><b>{l.title}</b>{(l.desc ?? "").split("\n").filter(Boolean).map((x, j) => <span key={j}>{x}</span>)}</td><td>{l.qty}</td><td>{l.listPrice && <s className="inv-strike">{usd(l.listPrice)}</s>}{usd(l.price)}</td><td>{l.listPrice && <s className="inv-strike">{usd(l.qty * l.listPrice)}</s>}<b>{usd(l.qty * l.price)}</b></td></tr>)}
    </tbody></table>
    <div className="inv-doc-sum">
      {doc.discountAmount > 0 && <><div className="g"><span>Subtotal</span><span>{usd(doc.subtotal)}</span></div><div className="g disc"><span>{discountText(doc.discount)}</span><span>− {usd(doc.discountAmount)}</span></div></>}
      <div><b>Total</b><b>{usd(doc.total)}</b></div>
      {doc.dp && <div className="g"><span>Down Payment ({doc.dpPct}%){dpPaid ? ` · Paid (${shortDate(dpPaid.decidedAt ?? dpPaid.at)})` : ""}</span><span>{dpPaid ? "− " : ""}{usd(doc.dp.amount)}</span></div>}
      {finalPaid > 0 && <div className="g"><span>Final Payment · Paid ({shortDate(doc.payments.filter(p => p.stage === "final" && p.status === "paid").map(p => p.decidedAt ?? p.at).sort().pop())})</span><span>− {usd(finalPaid)}</span></div>}
      <div className="due"><span>Amount Due</span><span>{usd(due)}</span></div>
    </div>
    {paidAll && <div className="inv-stamp">LUNAS<small>{idDate(doc.payments.filter(p => p.status === "paid").map(p => p.decidedAt ?? p.at).sort().pop())}</small></div>}
    {!paidAll && dpPaid && !doc.final && <div className="inv-stamp dp">DP LUNAS<small>{idDate(dpPaid.decidedAt ?? dpPaid.at)}</small></div>}
    <div className="inv-doc-info">
      {shoot && <div><b>📅 Photoshoot Schedule</b><span>{shoot}</span></div>}
      {b.terms && <div><b>💰 Payment Terms</b>{b.terms.split("\n").map((l, i) => <span key={i}>{l}</span>)}</div>}
      {b.account && <div className="pi"><b>💡 Payment Instruction</b><span>Please make payment at bank account:</span><span><strong>{b.account}</strong> ({b.bank})</span><span>a.n {b.accountName}</span></div>}
    </div>
    <div className="inv-doc-sign"><b>{b.company}</b>{b.signature ? <img src={b.signature} alt="Tanda tangan dan stempel" /> : <span className="inv-mark">FORIOR</span>}</div>
    <div className="inv-doc-foot">{b.contact.split("|").map(x => x.trim()).filter(Boolean).map((x, i) => <span key={i}><ContactIcon text={x} />{x}</span>)}</div>
  </div>;
}

const fileName = (doc: ClientInvoice) => `INV_${doc.billTo || "Klien"}_-_${enDate(doc.date)}_${doc.number}`.replace(/[\\/:*?"<>|,]+/g, "_");
/** Saves the invoice as an A4 PDF straight away (no print dialog), drawn from the desktop layout on any screen.
 *  shortcut: the page is one image (text not selectable); move to a server-rendered PDF if clients need to copy text. */
export async function downloadInvoicePdf(doc: ClientInvoice, shoot?: string) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas-pro"), import("jspdf")]);
  const host = document.createElement("div");
  host.className = "inv-pdf"; host.style.cssText = "position:fixed;left:-10000px;top:0;width:794px;";
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<InvoiceDoc doc={doc} shoot={shoot} />));
    await document.fonts.ready;
    await Promise.all([...host.querySelectorAll("img")].map(i => (i.complete ? null : new Promise(r => { i.onload = i.onerror = r; }))));
    const canvas = await html2canvas(host.firstElementChild as HTMLElement, { scale: 2, backgroundColor: "#ffffff" });
    const h = Math.max(297, (210 * canvas.height) / canvas.width); // a very long invoice gets a taller page instead of a squashed one
    const pdf = new jsPDF({ unit: "mm", format: [210, h] });
    pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, 210, h);
    pdf.save(`${fileName(doc)}.pdf`);
  } finally { root.unmount(); host.remove(); }
}
/** "Unduh PDF" with its busy state and error toast. */
export function usePdf(doc: ClientInvoice, shoot: string | undefined, onError: (m: string) => void) {
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await downloadInvoicePdf(doc, shoot); } catch (e) { onError(`PDF gagal dibuat: ${e instanceof Error ? e.message : String(e)}`); }
    setBusy(false);
  };
  return [busy, save] as const;
}

/** Shows the invoice full screen at its A4 desktop layout, scaled down to fit narrow screens. */
export function InvoiceViewer({ doc, shoot, onClose, onError = notify }: { doc: ClientInvoice; shoot?: string; onClose: () => void; onError?: (m: string) => void }) {
  const [busy, save] = usePdf(doc, shoot, onError);
  const [zoom, setZoom] = useState(1);
  useEffect(() => { const fit = () => setZoom(Math.min(1, (window.innerWidth - 24) / 794)); fit(); window.addEventListener("resize", fit); return () => window.removeEventListener("resize", fit); }, []);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); document.addEventListener("keydown", k); return () => document.removeEventListener("keydown", k); }, [onClose]);
  return createPortal(<div className="inv-viewer" onClick={onClose}>
    <div className="inv-viewer-bar" onClick={e => e.stopPropagation()}><b>Invoice {doc.number}</b><button className="primary-button" disabled={busy} onClick={save}><Download size={15} /> {busy ? "Membuat PDF…" : "Unduh PDF"}</button><button className="inv-x" onClick={onClose} aria-label="Tutup"><X size={20} /></button></div>
    <div className="inv-viewer-page" style={{ zoom }} onClick={e => e.stopPropagation()}><InvoiceDoc doc={doc} shoot={shoot} /></div>
  </div>, document.body);
}

/* ---------- admin tab in a project ---------- */
type Row = { data: InvoiceData; state: InvoiceState };

export function InvoiceTab({ rowId, g, link, onGallery }: { rowId: string; g: Gallery; link: string; onGallery: (g: Gallery) => void }) {
  const { billing, save: saveBilling } = useBilling();
  const [row, setRow] = useState<Row | null | undefined>(undefined);
  const [draft, setDraft] = useState<InvoiceData | null>(null);
  const [busy, setBusy] = useState("");
  const [viewing, setViewing] = useState(false);
  useEffect(() => {
    supabase.from("invoices").select("data, state").eq("gallery_id", rowId).maybeSingle().then(({ data, error }) => {
      if (error) { notify(error.message); setRow(null); return; }
      const r = data ? { data: data.data as InvoiceData, state: { ...(data.state as InvoiceState), payments: (data.state as InvoiceState)?.payments ?? [] } } : null;
      setRow(r); setDraft(r?.data ?? null);
    });
  }, [rowId]);

  if (row === undefined || !billing) return <p className="muted inv-pad">Memuat invoice…</p>;
  const create = async () => {
    const data = newInvoice(g, billing, today(), rid);
    setBusy("create");
    const { error } = await supabase.from("invoices").insert({ gallery_id: rowId, workspace_id: readCloud().workspaceId, data });
    if (!error) await saveBilling({ ...billing, nextNumber: billing.nextNumber + 1 });
    setBusy("");
    if (error) return notify(`Gagal membuat invoice: ${error.message}`);
    setRow({ data, state: { payments: [] } }); setDraft(data); notify(`Invoice ${data.number} dibuat. Lengkapi item lalu terbitkan DP.`);
  };
  if (!row || !draft) return <div className="inv-empty"><Receipt size={28} /><h3>Belum ada invoice</h3><p>Buat invoice untuk project ini: DP sebelum shoot, lalu pelunasan otomatis terbit saat klien menyetujui hasil edit. File final terkunci sampai lunas.</p><button className="primary-button" disabled={busy === "create"} onClick={create}><Plus size={15} /> {busy === "create" ? "Membuat…" : `Buat invoice ${invoiceNumber(billing.prefix, billing.nextNumber, today())}`}</button></div>;

  const s = row.state, dirty = JSON.stringify(draft) !== JSON.stringify(row.data);
  const total = invoiceTotal(draft, g), lines = invoiceLines(draft, g), custom = customAddons(g);
  const setItem = (id: string, patch: Partial<InvoiceItem>) => setDraft({ ...draft, items: draft.items.map(i => (i.id === id ? { ...i, ...patch } : i)) });
  const saveDraft = async () => {
    const { error } = await supabase.from("invoices").update({ data: draft, updated_at: new Date().toISOString() }).eq("gallery_id", rowId);
    if (error) { notify(`Gagal menyimpan: ${error.message}`); return false; }
    setRow({ ...row, data: draft }); return true;
  };
  const server = async (label: string, action: string, payload: Record<string, unknown>, ok: string) => {
    if (dirty && !(await saveDraft())) return;
    setBusy(label);
    try { const r = await callServer<{ state: InvoiceState; gallery: Gallery }>(action, { rowId, ...payload }); setRow(x => (x ? { ...x, data: draft, state: r.state } : x)); onGallery(r.gallery); notify(ok); }
    catch (e) { notify(e instanceof Error ? e.message : String(e)); }
    setBusy("");
  };
  const proof = async (paymentId: string) => { try { const { url } = await callServer<{ url: string }>("invoice.proof", { rowId, paymentId }); window.open(url, "_blank", "noopener"); } catch (e) { notify(e instanceof Error ? e.message : String(e)); } };
  const reject = (paymentId: string) => { const reason = window.prompt("Alasan menolak bukti (dikirim ke klien):", "Transfer belum masuk / nominal belum sesuai"); if (reason !== null) server("dec", "invoice.decide", { paymentId, ok: false, reason }, "Bukti ditolak. Klien diminta unggah ulang."); };
  const doc = invoiceDoc(draft, s, g, billing);

  const stage = (st: PayStage) => {
    const issued = st === "dp" ? s.dp : s.final, paid = isPaid(draft, s, g, st), review = inReview(s, st), due = dueOf(draft, s, g, st);
    const amount = st === "dp" ? dpAmount(draft, s, g) : issued ? due : Math.max(0, total - s.payments.filter(p => p.status === "paid").reduce((a, p) => a + p.amount, 0));
    if (st === "dp" && !(Number(draft.dpPct) > 0)) return null;
    return <div className={`inv-stage ${paid ? "paid" : review ? "review" : issued ? "open" : ""}`}>
      <div className="inv-stage-h"><b>{st === "dp" ? `DP ${draft.dpPct}%` : "Pelunasan"}</b><span className="inv-amt">{rp(paid ? s.payments.filter(p => p.stage === st && p.status === "paid").reduce((a, p) => a + p.amount, 0) : amount)}</span>
        <em className={`inv-tag ${paid ? "ok" : review ? "warn" : issued ? "open" : ""}`}>{paid ? "Lunas" : review ? "Bukti masuk" : issued ? "Menunggu pembayaran" : "Belum terbit"}</em></div>
      <p className="inv-stage-sub">{paid ? `Lunas ${idDate(s.payments.filter(p => p.stage === st && p.status === "paid").map(p => p.decidedAt).sort().pop())}${st === "dp" && g.shootConfirmedAt ? " · jadwal shoot terkonfirmasi" : st === "dp" && !g.shootDate ? " · jadwal shoot belum diatur" : ""}` : review ? `Klien mengunggah bukti ${idDate(review.at)} — cek mutasi ${billing.bank || "rekening"} sebelum konfirmasi.` : issued ? `Terbit ${idDate(issued.issuedAt)} · tampil di halaman klien.` : st === "dp" ? "Terbitkan sebelum shoot. Klien melihatnya di halaman project." : "Terbit otomatis saat klien menyetujui hasil edit (termasuk add-on)."}</p>
      <div className="x-row">
        {!issued && <button className="primary-button" disabled={!!busy || total <= 0} onClick={() => server("issue", "invoice.issue", { stage: st }, `Invoice ${STAGE_LABEL[st]} terbit dan tampil di halaman klien.`)}><Send size={15} /> {st === "dp" ? "Terbitkan invoice DP" : "Terbitkan sekarang"}</button>}
        {review && <><button className="outline-button" onClick={() => proof(review.id)}><ExternalLink size={15} /> Lihat bukti</button><button className="primary-button inv-ok" disabled={!!busy} onClick={() => server("dec", "invoice.decide", { paymentId: review.id, ok: true }, `Pembayaran ${STAGE_LABEL[st]} dikonfirmasi.`)}><CheckCircle2 size={15} /> Konfirmasi lunas</button><button className="outline-button inv-no" disabled={!!busy} onClick={() => reject(review.id)}>Tolak</button></>}
        {issued && !paid && !review && <button className="outline-button" disabled={!!busy} onClick={async () => { if (await confirmDialog(`Tandai ${STAGE_LABEL[st]} ${rp(due)} sudah lunas? Pakai ini bila pembayaran masuk tanpa bukti dari klien (mis. transfer terlihat di mutasi, atau tunai).`, { confirmLabel: "Tandai lunas" })) server("mark", "invoice.mark", { stage: st }, `${STAGE_LABEL[st]} ditandai lunas.`); }}><Check size={15} /> Tandai lunas</button>}
      </div>
    </div>;
  };

  return <div className="inv-tab">
    <div className="inv-stages">{stage("dp")}{stage("final")}</div>
    <label className="inv-lock"><input type="checkbox" checked={draft.lockFinal} onChange={e => setDraft({ ...draft, lockFinal: e.target.checked })} /><Lock size={15} /><span><b>Kunci file final sampai lunas</b><small>Foto final dan link unduhan tersembunyi di halaman klien sampai pelunasan dikonfirmasi.</small></span></label>

    <div className="inv-form">
      <div className="inv-2"><label>Nomor invoice<input value={draft.number} onChange={e => setDraft({ ...draft, number: e.target.value })} /></label><label>Tanggal<input type="date" value={draft.date} onChange={e => setDraft({ ...draft, date: e.target.value })} /></label></div>
      <div className="inv-2"><label>Ditagihkan ke<input value={draft.billTo} onChange={e => setDraft({ ...draft, billTo: e.target.value })} /></label><label>Alamat / kota<input value={draft.billAddress ?? ""} onChange={e => setDraft({ ...draft, billAddress: e.target.value })} placeholder="Jakarta, Indonesia" /></label></div>
      <label>Nama properti (judul di atas item)<input value={draft.location ?? ""} onChange={e => setDraft({ ...draft, location: e.target.value })} /></label>
      <div className="inv-items">
        <div className="inv-items-h"><span>Item</span><span>Qty</span><span>Harga</span><span /></div>
        {draft.items.map(i => <div className="inv-item" key={i.id}>
          <div><input value={i.title} placeholder="Interior Photo - Basic Package" onChange={e => setItem(i.id, { title: e.target.value })} /><textarea rows={2} value={i.desc ?? ""} placeholder="10 Edited photos, 5 Extra original photos&#10;1 hour max. photoshoot duration" onChange={e => setItem(i.id, { desc: e.target.value })} /></div>
          <input inputMode="numeric" value={i.qty} onChange={e => setItem(i.id, { qty: Number(e.target.value.replace(/\D/g, "")) || 0 })} />
          <div><input inputMode="numeric" value={i.price ? i.price.toLocaleString("id-ID") : ""} placeholder="0" onChange={e => setItem(i.id, { price: Number(e.target.value.replace(/\D/g, "")) || 0 })} aria-label="Harga" />
            <input className="inv-list" inputMode="numeric" value={i.listPrice ? i.listPrice.toLocaleString("id-ID") : ""} placeholder="Harga coret" title="Harga normal, tampil dicoret di invoice" onChange={e => { const v = Number(e.target.value.replace(/\D/g, "")) || 0; setItem(i.id, { listPrice: v || undefined }); }} />
            {!!i.listPrice && i.listPrice <= i.price && <small className="inv-list-warn">Harus lebih besar dari harga</small>}</div>
          <button className="inv-del" aria-label="Hapus item" onClick={() => setDraft({ ...draft, items: draft.items.filter(x => x.id !== i.id) })}><Trash2 size={15} /></button>
        </div>)}
        {lines.filter(l => l.auto).map(l => <div className="inv-item auto" key={l.id}><div><b>{l.title}</b><small>{l.desc} · otomatis dari add-on klien</small></div><span>1</span><span>{l.price.toLocaleString("id-ID")}</span><span /></div>)}
        <button className="inv-add" onClick={() => setDraft({ ...draft, items: [...draft.items, { id: rid(), title: "", desc: "", qty: 1, price: 0 }] })}><Plus size={14} /> Tambah item</button>
        {custom > 0 && <p className="inv-warn">Klien memilih add-on <b>bebas pilih</b>. Tambahkan item untuk jumlah foto dan harganya sebelum pelunasan terbit.</p>}
      </div>
      <div className="inv-2"><label>DP (%)<input inputMode="numeric" value={draft.dpPct} disabled={!!s.dp} onChange={e => setDraft({ ...draft, dpPct: Math.min(100, Number(e.target.value.replace(/\D/g, "")) || 0) })} /></label>
        <label>Diskon<div className="inv-disc"><div className="qb-seg" role="group" aria-label="Jenis diskon">{(["pct", "idr"] as const).map(k => <button key={k} type="button" className={(draft.discount?.type ?? "pct") === k ? "on" : ""} onClick={() => setDraft({ ...draft, discount: { type: k, value: draft.discount?.type === k ? draft.discount.value : 0 } })}>{k === "pct" ? "%" : "Rp"}</button>)}</div>
          <input inputMode="decimal" aria-label="Nilai diskon" value={draft.discount?.value ? (draft.discount.type === "idr" ? draft.discount.value.toLocaleString("id-ID") : String(draft.discount.value)) : ""} placeholder={(draft.discount?.type ?? "pct") === "pct" ? "mis. 10" : "mis. 200.000"}
            onChange={e => { const type = draft.discount?.type ?? "pct"; const raw = type === "idr" ? e.target.value.replace(/\D/g, "") : e.target.value.replace(",", ".").replace(/[^\d.]/g, ""); setDraft({ ...draft, discount: raw ? { type, value: type === "pct" ? Math.min(100, Number(raw) || 0) : Number(raw) } : { type, value: 0 } }); }} /></div></label></div>
      <div className="inv-2"><span />
        <div className="inv-totals">{invoiceDiscount(draft, g) > 0 && <><span>Subtotal <b>{rp(invoiceSubtotal(draft, g))}</b></span><span>{discountText(draft.discount).replace("Discount", "Diskon")} <b>− {rp(invoiceDiscount(draft, g))}</b></span></>}<span>Total <b>{rp(total)}</b></span>{Number(draft.dpPct) > 0 && <span>DP <b>{rp(dpAmount(draft, s, g))}</b></span>}</div></div>
    </div>

    <div className="x-row inv-actions">
      <button className="primary-button" disabled={!dirty} onClick={() => saveDraft().then(ok => ok && notify("Invoice disimpan."))}><Check size={15} /> Simpan perubahan</button>
      <button className="outline-button" onClick={() => setViewing(true)}><FileText size={15} /> Lihat / unduh PDF</button>
      <button className="outline-button" onClick={async () => { try { await navigator.clipboard.writeText(link); notify("Link halaman klien disalin. Invoice ada di halaman itu."); } catch { window.prompt("Salin link ini:", link); } }}><Copy size={15} /> Salin link klien</button>
    </div>

    {s.payments.length > 0 && <div className="inv-history"><h4>Riwayat pembayaran</h4>{[...s.payments].reverse().map(p => <div key={p.id}><span>{idDate(p.at)}</span><span>{STAGE_LABEL[p.stage]} · {rp(p.amount)} · {p.method === "manual" ? "transfer + bukti" : p.method === "admin" ? "dicatat admin" : "Midtrans"}</span><em className={`inv-tag ${p.status === "paid" ? "ok" : p.status === "review" ? "warn" : "no"}`}>{p.status === "paid" ? `Lunas${p.by ? ` · ${p.by}` : ""}` : p.status === "review" ? "Dicek" : `Ditolak${p.reason ? `: ${p.reason}` : ""}`}</em>{p.proof && <button className="inv-link" onClick={() => proof(p.id)}>bukti</button>}</div>)}</div>}
    {viewing && <InvoiceViewer doc={doc} shoot={shootText(g.shootDate)} onClose={() => setViewing(false)} />}
  </div>;
}
