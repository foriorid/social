"use client";

// People who asked for something in Instagram DM and what they answered (written by ig-webhook), on Leads & Klien.
import { useCallback, useEffect, useState } from "react";
import { AtSign, MessageCircle, Trash2 } from "lucide-react";
import { activeWorkspace, supabase } from "./lib/cloud";
import { confirmDialog } from "./lib/confirm";
import type { Lead } from "./lib/store";
import { localPhone } from "../supabase/functions/ig-webhook/lead";
import { notify, useCloud } from "./modules";

type Row = { id: string; username: string; answer: string; messages: string; phone: string | null; state: string; status: Lead["status"]; updated_at: string };

export function DmLeads({ statuses, onLoad }: { statuses: Lead["status"][]; onLoad: (all: Lead["status"][]) => void }) {
  const [cloud] = useCloud();
  const active = activeWorkspace(cloud), ws = active?.id ?? "";
  const [rows, setRows] = useState<Row[]>([]), [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!ws) return;
    const { data, error } = await supabase.from("dm_leads").select("id, username, answer, messages, phone, state, status, updated_at").eq("workspace_id", ws).order("updated_at", { ascending: false }).limit(200);
    setError(error ? "Lead dari Instagram belum bisa dimuat." : ""); if (!error) { setRows((data ?? []) as Row[]); onLoad((data ?? []).map(r => r.status as Lead["status"])); }
  }, [ws]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setRows([]); onLoad([]); load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps
  const setStatus = async (r: Row, status: Lead["status"]) => { const { data, error } = await supabase.from("dm_leads").update({ status }).eq("id", r.id).select("id"); if (error || !data?.length) return notify("Status belum tersimpan. Coba lagi."); load(); };
  const remove = async (r: Row) => { if (!await confirmDialog(`Hapus lead ${r.username ? `@${r.username}` : "ini"}?`)) return; const { error } = await supabase.from("dm_leads").delete().eq("id", r.id); if (error) return notify("Belum bisa dihapus. Coba lagi."); load(); };
  if (!rows.length && !error) return null;
  return <section className="panel"><div className="agent-section-heading"><div><h3>Dari DM Instagram</h3><p>{rows.length} orang, dicatat otomatis oleh Auto DM. Lanjutkan di WhatsApp, lalu ubah statusnya.</p></div></div>
    {error && <p className="x-error">{error} <button className="cx-link" onClick={load}>Coba lagi</button></p>}
    <div className="x-approvals">{rows.map(r => <article className="x-approval" key={r.id}>
      <div className="x-approval-head"><span className="approval-file-icon"><AtSign size={16} /></span><div><b>{r.username ? `@${r.username}` : "Akun Instagram"}{r.answer && ` · ${r.answer}`}</b><small>{r.phone ? localPhone(r.phone) : r.state === "done" ? "Tidak memberi nomor" : "Menunggu nomor WhatsApp"} · {new Date(r.updated_at).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small></div>
        <select aria-label={`Status ${r.username}`} value={r.status} onChange={e => setStatus(r, e.target.value as Lead["status"])}>{statuses.map(s => <option key={s}>{s}</option>)}</select></div>
      {r.messages && <p className="x-quote">“{r.messages}”</p>}
      <div className="x-row">{r.phone && <a className="primary-button" href={`https://wa.me/${r.phone}?text=${encodeURIComponent(`Halo Kak, saya admin FORIOR. Saya lanjutkan dari Instagram soal foto ${r.answer ? r.answer.toLowerCase() : "properti"}-nya ya.`)}`} target="_blank" rel="noreferrer"><MessageCircle size={15} /> Chat WhatsApp</a>}
        {r.username && <a className="outline-button" href={`https://instagram.com/${r.username}`} target="_blank" rel="noreferrer"><AtSign size={15} /> Instagram</a>}
        {active?.role !== "editor" && <button className="outline-button x-danger" onClick={() => remove(r)} aria-label={`Hapus lead ${r.username}`}><Trash2 size={14} /></button>}</div>
    </article>)}</div>
  </section>;
}
