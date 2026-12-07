"use client";

// Settings › Notifikasi (Owner/Admin): switch each client WhatsApp on or off and rewrite its text with {tags}.
// Saved with the workspace (app_state "waTemplates"); the server reads it whenever it sends.
import { useEffect, useRef, useState } from "react";
import { Check, RotateCcw, Send } from "lucide-react";
import { notify } from "./modules";
import { callServer, supabase } from "./lib/cloud";
import { useStored } from "./lib/store";
import { discordOn, DISCORD_EVENTS, DISCORD_EVENTS_KEY, fillWa, waOn, waTemplates, WA_EVENTS, WA_TAGS, WA_TEMPLATES_KEY, type WaId, type WaTemplates } from "../supabase/functions/gallery/delivery";

/** Sample project for the preview and the test message. */
const SAMPLE: Record<string, string> = {
  sapaan: "Halo Kak Amelia,", nama_klien: "Amelia", link: "https://app.forior.id/gallery/contoh/", batas_pilih: "12 Des 2026", batas_revisi: "19 Des 2026",
  link_aktif_sampai: "31 Jan 2027", no_invoice: "FOR/DEC/198", nominal: "Rp 7.500.000", jadwal_shoot: "Min, 13 Des 2026 · 09:00", tahap: "DP", alasan: "nominal belum sesuai"
};
export const Switch = ({ on, label, onChange }: { on: boolean; label: string; onChange: () => void }) =>
  <button className={`settings-toggle ${on ? "on" : ""}`} role="switch" aria-checked={on} aria-label={label} onClick={onChange}><i /></button>;

export function NotificationsTab() {
  const [raw, setRaw] = useStored<unknown>(WA_TEMPLATES_KEY, {});
  const cfg = waTemplates(raw);
  const [sel, setSel] = useState<WaId>("preview");
  const ev = WA_EVENTS.find(e => e.id === sel)!;
  const saved = cfg[sel]?.text ?? ev.text;
  const [draft, setDraft] = useState(saved);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setDraft(saved), [sel, saved]);

  const write = (id: WaId, patch: { on?: boolean; text?: string }) => {
    const next: WaTemplates = { ...cfg, [id]: { ...cfg[id], ...patch } };
    if (next[id]!.text === undefined || next[id]!.text === WA_EVENTS.find(e => e.id === id)!.text) delete next[id]!.text;
    setRaw(next);
  };
  const toggle = (id: WaId) => { const on = !waOn(cfg, id); write(id, { on }); notify(`${WA_EVENTS.find(e => e.id === id)!.name}: ${on ? "dikirim otomatis" : "tidak dikirim"}.`); };
  const insert = (tag: string) => {
    const el = box.current, at = el ? el.selectionStart : draft.length, end = el ? el.selectionEnd : draft.length;
    setDraft(draft.slice(0, at) + tag + draft.slice(end));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + tag.length, at + tag.length); });
  };
  const preview = fillWa(draft, SAMPLE);
  const dirty = draft.trim() !== saved.trim();
  const unknownTags = [...new Set(draft.match(/\{[a-z_]+\}/g) ?? [])].filter(t => !WA_TAGS[t]);
  const active = WA_EVENTS.filter(e => waOn(cfg, e.id)).length;

  return <div className="nt-page">
    <MyNumber />
    <div className="nt-grid">
      <section className="nt-card nt-list" aria-label="Pesan WhatsApp ke klien">
        <div className="nt-head"><h3>Pesan WhatsApp ke klien</h3><small>{active} dari {WA_EVENTS.length} aktif</small></div>
        {WA_EVENTS.map((e, i) => <div key={e.id}>
          {e.group !== WA_EVENTS[i - 1]?.group && <div className="nt-group">{e.group}</div>}
          <div className={`nt-row${sel === e.id ? " sel" : ""}${waOn(cfg, e.id) ? "" : " off"}`}>
            <button className="nt-pick" onClick={() => setSel(e.id)} aria-pressed={sel === e.id}>
              <b>{e.name}{cfg[e.id]?.text && <em> · diubah</em>}</b><small>{e.when}</small>
            </button>
            <Switch on={waOn(cfg, e.id)} label={`Kirim otomatis: ${e.name}`} onChange={() => toggle(e.id)} />
          </div>
        </div>)}
        <p className="nt-note">Mati = pesan tidak dikirim otomatis. Tombol <b>Kirim WA</b> manual di halaman project tetap bisa dipakai, dengan teks dari sini.</p>
      </section>

      <section className="nt-card nt-edit" aria-label={`Edit pesan: ${ev.name}`}>
        <div className="nt-edit-head">
          <div><h3>{ev.name}</h3><small>Dikirim {ev.when}</small></div>
          <span className="nt-status">{waOn(cfg, sel) ? "Kirim otomatis" : "Tidak dikirim"}<Switch on={waOn(cfg, sel)} label="Kirim otomatis" onChange={() => toggle(sel)} /></span>
        </div>
        <div className="nt-cols">
          <div className="nt-col">
            <label htmlFor="nt-msg">Isi pesan</label>
            <textarea id="nt-msg" ref={box} value={draft} onChange={e => setDraft(e.target.value)} rows={11} maxLength={2000} />
            <span className="nt-label">Sisipkan data (klik)</span>
            <div className="nt-tags">{ev.tags.map(t => <button key={t} className="nt-tag" title={WA_TAGS[t]} onClick={() => insert(t)}>{t}</button>)}</div>
            {unknownTags.length > 0 && <p className="x-error">Tag tidak dikenal: {unknownTags.join(", ")}. Tag ini akan terkirim apa adanya.</p>}
            <small className="nt-hint">Tag diganti otomatis dengan data project saat dikirim. Kalau datanya kosong (mis. belum ada batas waktu), kata “sebelum/sampai” di depannya ikut dihapus.</small>
          </div>
          <div className="nt-col">
            <span className="nt-label">Pratinjau di WhatsApp</span>
            <div className="nt-wa"><small>Contoh dengan data project tes</small><div className="nt-bubble">{preview}</div></div>
          </div>
        </div>
        <div className="x-row nt-actions">
          <button className="primary-button" disabled={!dirty || !draft.trim()} onClick={() => { write(sel, { text: draft.trim() }); notify("Pesan disimpan."); }}><Check size={15} /> Simpan</button>
          <button className="outline-button" disabled={busy || !draft.trim()} onClick={async () => {
            setBusy(true);
            try { await callServer("wa.test", { text: preview }); notify("Pesan tes terkirim ke WhatsApp kamu."); } catch (e) { notify(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
          }}><Send size={15} /> {busy ? "Mengirim…" : "Kirim tes ke nomor saya"}</button>
          <button className="outline-button" disabled={draft === ev.text && !cfg[sel]?.text} onClick={() => { setDraft(ev.text); write(sel, { text: undefined }); notify("Teks bawaan dikembalikan."); }}><RotateCcw size={15} /> Kembalikan ke teks bawaan</button>
          {dirty && <small className="nt-hint">Belum disimpan</small>}
        </div>
      </section>
    </div>
    <DiscordEvents />
  </div>;
}

/** Team Discord messages (thread per project / team channel): one switch each. */
function DiscordEvents() {
  const [raw, setRaw] = useStored<Record<string, boolean>>(DISCORD_EVENTS_KEY, {});
  const toggle = (id: (typeof DISCORD_EVENTS)[number]["id"], name: string) => {
    const on = !discordOn(raw, id), next = { ...raw };
    if (on) delete next[id]; else next[id] = false;
    setRaw(next); notify(`Discord · ${name}: ${on ? "dikirim" : "tidak dikirim"}.`);
  };
  const active = DISCORD_EVENTS.filter(e => discordOn(raw, e.id)).length;
  return <section className="nt-card nt-list nt-dc" aria-label="Notifikasi Discord tim">
    <div className="nt-head"><h3>Notifikasi Discord tim</h3><small>{active} dari {DISCORD_EVENTS.length} aktif</small></div>
    <div className="nt-dc-grid">{DISCORD_EVENTS.map((e, i) => <div key={e.id}>
      {e.group !== DISCORD_EVENTS[i - 1]?.group && <div className="nt-group">{e.group}</div>}
      <div className={`nt-row${discordOn(raw, e.id) ? "" : " off"}`}>
        <div className="nt-pick"><b>{e.name}</b><small>{e.when}</small></div>
        <Switch on={discordOn(raw, e.id)} label={`Kirim ke Discord: ${e.name}`} onChange={() => toggle(e.id, e.name)} />
      </div>
    </div>)}</div>
    <p className="nt-note">Masuk ke thread project (bot) atau channel tim (webhook) yang diatur di Settings › Integrasi › Discord. Mati = pesan itu tidak diposting; WhatsApp ke klien tetap jalan sesuai pengaturan di atas. Kalau <b>Bukti transfer masuk</b> dimatikan, tombol Konfirmasi / Tolak di Discord juga tidak ada — konfirmasi lewat app.</p>
  </section>;
}

/** The admin's own WhatsApp number, kept in their profile (auth user metadata); test messages go there. */
function MyNumber() {
  const [saved, setSaved] = useState(""), [value, setValue] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { supabase.auth.getUser().then(({ data }) => { const n = String(data.user?.user_metadata?.whatsapp ?? ""); setSaved(n); setValue(n); }); }, []);
  const clean = value.replace(/[^\d+]/g, "");
  return <section className="nt-card nt-me">
    <label htmlFor="nt-me">NOMOR WHATSAPP SAYA (UNTUK PESAN TES)</label>
    <div className="x-row"><input id="nt-me" value={value} onChange={e => setValue(e.target.value)} placeholder="mis. 0812 3456 7890" inputMode="tel" autoComplete="tel" />
      <button className="primary-button" disabled={busy || clean === saved || (!!clean && clean.replace(/\D/g, "").length < 9)} onClick={async () => {
        setBusy(true);
        try { const { error } = await supabase.auth.updateUser({ data: { whatsapp: clean } }); if (error) throw new Error(error.message); setSaved(clean); setValue(clean); notify("Nomor disimpan di profil kamu."); } catch (e) { notify(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
      }}><Check size={15} /> Simpan</button></div>
    <small>Disimpan di profil akun kamu, bukan di workspace. Tombol “Kirim tes” mengirim pratinjau ke nomor ini lewat Fonnte.</small>
  </section>;
}
