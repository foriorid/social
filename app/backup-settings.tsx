"use client";

// Settings › Backup (Owner/Admin): copy the workspace's data and files into a Google Drive folder, by hand or monthly.
import { useEffect, useState } from "react";
import { CloudUpload, ExternalLink, Link2 } from "lucide-react";
import { notify } from "./modules";
import { supabase, readCloud } from "./lib/cloud";
import { useStored } from "./lib/store";
import { gcal } from "./lib/shootcal";
import { Switch } from "./notif-settings";

type Cfg = { accountId?: string; folderId?: string; auto?: boolean; last?: { at: string; link: string; files: number; bytes: number; by: string } };
const mb = (b: number) => `${(b / 1048576).toFixed(1)} MB`;

export function BackupTab() {
  const [cfg, setCfg] = useStored<Cfg>("backupDrive", {});
  const [accounts, setAccounts] = useState<{ id: string; email: string }[]>([]);
  const [pick, setPick] = useState(""), [busy, setBusy] = useState("");
  useEffect(() => {
    supabase.from("gcal_accounts").select("id, email, is_default").eq("workspace_id", readCloud().workspaceId ?? "").order("created_at")
      .then(({ data }) => { setAccounts(data ?? []); setPick(p => p || (data?.find(a => a.is_default) ?? data?.[0])?.id || ""); });
  }, []);
  useEffect(() => { if (cfg.accountId) setPick(cfg.accountId); }, [cfg.accountId]);
  // Back from Google's consent screen.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search), st = q.get("gcal");
    if (!st) return;
    notify(st === "ok" ? `Akun ${q.get("email") ?? "Google"} terhubung. Sekarang klik "Backup sekarang".` : st === "cancel" ? "Dibatalkan." : `Gagal: ${q.get("msg") ?? "coba lagi"}`);
    ["gcal", "email", "msg", "tab"].forEach(k => q.delete(k));
    window.history.replaceState(null, "", window.location.pathname + (q.toString() ? `?${q}` : "") + window.location.hash);
  }, []);

  const connect = async () => {
    setBusy("connect");
    try { const r = await gcal<{ url: string }>("connect", { ret: `${window.location.origin}${window.location.pathname}?tab=backup${window.location.hash}` }); window.location.href = r.url; }
    catch (e) { notify(e instanceof Error ? e.message : String(e)); setBusy(""); }
  };
  const run = async () => {
    setBusy("run"); notify("Backup berjalan… bisa 1–2 menit, jangan tutup halaman.");
    try { const next = await gcal<Cfg>("backup", { accountId: pick }); setCfg(next); notify(`Backup selesai: ${next.last?.files} file, ${mb(next.last?.bytes ?? 0)}.`); }
    catch (e) { notify(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(""); }
  };
  const auto = cfg.auto ?? true;
  const setAuto = async () => {
    try { await gcal("backup-auto", { auto: !auto }); setCfg({ ...cfg, auto: !auto }); notify(`Backup otomatis bulanan ${!auto ? "aktif" : "mati"}.`); }
    catch (e) { notify(e instanceof Error ? e.message : String(e)); }
  };

  return <div className="nt-page">
    <section className="nt-card nt-list" aria-label="Backup ke Google Drive">
      <div className="nt-head"><h3>Backup ke Google Drive</h3><small>{cfg.last ? `Terakhir ${new Date(cfg.last.at).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })}` : "Belum pernah"}</small></div>
      <p className="nt-note">Menyalin semua data workspace (galeri, invoice, klien, pengaturan, penawaran) sebagai <b>data.json</b> plus file storage (bukti transfer, gambar penawaran) ke folder <b>FORIOR Workspace Backup</b> di Drive akun yang dipilih. Isi API key tidak ikut disalin, hanya namanya. Folder boleh dipindah atau diganti nama di Drive.</p>
      {accounts.length ? <div className="x-row">
        <select value={pick} onChange={e => setPick(e.target.value)} aria-label="Akun Google tujuan">{accounts.map(a => <option key={a.id} value={a.id}>{a.email}</option>)}</select>
        <button className="primary-button" disabled={!pick || !!busy} onClick={run}><CloudUpload size={15} /> {busy === "run" ? "Membackup…" : "Backup sekarang"}</button>
        <button className="outline-button" disabled={!!busy} onClick={connect}><Link2 size={15} /> Hubungkan ulang</button>
      </div> : <button className="primary-button" disabled={!!busy} onClick={connect}><Link2 size={15} /> Hubungkan akun Google</button>}
      {cfg.last && <p className="nt-note">{cfg.last.files} file · {mb(cfg.last.bytes)} · oleh {cfg.last.by} · <a href={cfg.last.link} target="_blank" rel="noreferrer">Buka di Drive <ExternalLink size={12} /></a></p>}
      <div className={`nt-row${auto ? "" : " off"}`}>
        <div className="nt-pick"><b>Backup otomatis bulanan</b><small>Tiap tanggal 2 pukul 02.13 WIB, ke akun dan folder backup terakhir.</small></div>
        <Switch on={auto} label="Backup otomatis bulanan" onChange={setAuto} />
      </div>
      <p className="nt-note">Akun yang terhubung sebelum fitur ini perlu <b>Hubungkan ulang</b> sekali agar memberi izin Google Drive (hanya file yang dibuat app ini). Kalau muncul pesan “Drive API has not been used”, aktifkan Google Drive API di Google Cloud Console project OAuth kamu.</p>
    </section>
  </div>;
}
