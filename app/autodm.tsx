"use client";

// Auto DM (ManyChat-style): keyword comment → public reply → DM with a button → follow check → link.
// Automations and stats live in Supabase; the `ig-webhook` Edge Function runs them with the account connected in Konten.
import { confirmDialog } from "./lib/confirm";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, AtSign, Check, CheckCircle2, Circle, Copy, MessageCircle, Plus, RefreshCw, Trash2, X, ChevronRight, ArrowLeft, Link2, List, Send, UserCheck, Workflow, Zap } from "lucide-react";
import { activeWorkspace, SUPABASE_URL, readCloud, supabase } from "./lib/cloud";
import { navigate, useDetail } from "./lib/hashnav";
import { KeyField, notify, useCloud } from "./modules";
import { docLink, docName, listDocs, type Doc } from "./documents";
import { findPhone, LEAD_DEFAULTS, leadTexts, localPhone } from "../supabase/functions/ig-webhook/lead";
import { DmFlow, type FlowNode } from "./dm-flow";
import { DM_TEMPLATES } from "./lib/autodm-templates";
import { followGateMessage, linkMessage, openingMessage, validate, withChoice, type Automation, type Choice, type Pickable } from "../supabase/functions/ig-webhook/autodm";

type Row = Automation & { created_at?: string };
type Stats = Record<string, { triggered: number; dm_sent: number; gated: number; link_sent: number; error: number }>;
type Conn = { username: string | null; verifyToken: string; secret: boolean; polledAt: string | null; pollError: string | null; lastEventAt: string | null; missing: string[]; commentsOk: boolean; dmOk: boolean; subscribed: boolean; adminWa: string | null; alert: boolean; fonnte: boolean; discord: boolean; waSelf: boolean; starters: { questions: string[]; foreign: boolean } | null; startersError: string | null; appId: string | null; error: string | null };
const WEBHOOK = `${SUPABASE_URL}/functions/v1/ig-webhook`;
const blank = (): Omit<Row, "id"> => ({ name: "", active: true, keywords: [], match_mode: "contains", media_ids: [], dm_keywords: false, public_replies: ["Sudah kami kirim ke DM ya! 📩", "Cek inbox kamu ya 🙌"], opening: "Hai {nama}! Terima kasih sudah komentar 🙏 Tekan tombol di bawah untuk dapat link-nya.", button_label: "Kirim link", require_follow: true, follow_prompt: "Sedikit lagi! Follow akun kami dulu ya, lalu tekan tombol di bawah 👇", follow_button: "Sudah follow", link_message: "Ini link-nya. Terima kasih sudah follow! ✨", link_label: "Buka link", link_url: "https://" });
const copy = (t: string, what: string) => navigator.clipboard?.writeText(t).then(() => notify(`${what} disalin.`), () => notify("Browser menolak menyalin. Salin manual."));

export function AutoDmPage() {
  const [cloud] = useCloud();
  const ws = readCloud().workspaceId ?? "";
  const [rows, setRows] = useState<Row[]>([]);
  const [stats, setStats] = useState<Stats>({});
  const [conn, setConn] = useState<Conn | null>(null), [connErr, setConnErr] = useState(""), [checking, setChecking] = useState(false);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [edit, setEdit] = useState<Partial<Row> | null>(null);
  const [posts, setPosts] = useState<Record<string, string>>({}); // Instagram media id → title in Konten
  const [target] = useDetail("Auto DM"); // "#/auto-dm/<media id>": Konten › Pasang Auto DM
  const load = useCallback(async () => {
    if (!ws) return;
    const since = new Date(Date.now() - 30 * 864e5).toISOString();
    const [r, e, p] = await Promise.all([
      supabase.from("dm_automations").select("*").eq("workspace_id", ws).order("created_at"),
      supabase.from("dm_events").select("automation_id, kind").eq("workspace_id", ws).gte("at", since).limit(10000),
      supabase.from("ig_posts").select("ig_media_id, title").eq("workspace_id", ws).not("ig_media_id", "is", null).order("published_at", { ascending: false }).limit(300)
    ]);
    if (r.error || e.error) { setState("error"); return; }
    setRows((r.data ?? []) as Row[]);
    const s: Stats = {};
    for (const ev of e.data ?? []) { const k = String(ev.automation_id ?? ""); s[k] ??= { triggered: 0, dm_sent: 0, gated: 0, link_sent: 0, error: 0 }; s[k][ev.kind as keyof Stats[string]]++; }
    setStats(s); setPosts(Object.fromEntries((p.data ?? []).map(x => [x.ig_media_id, x.title]))); setState("ready");
  }, [ws]);
  useEffect(() => { load(); }, [load]);
  // From a live post: edit its automation, or start a new one that only listens to that post.
  useEffect(() => {
    if (!target || state !== "ready") return;
    navigate("Auto DM", null, true);
    if (!posts[target]) return notify("Postingan itu tidak ada di workspace ini.");
    setEdit(rows.find(r => r.media_ids.includes(target)) ?? { ...blank(), name: posts[target].slice(0, 80), media_ids: [target] });
  }, [target, state, posts, rows]);

  const check = useCallback(async () => {
    if (!ws) return;
    setChecking(true); setConnErr("");
    const { data, error } = await supabase.functions.invoke("ig-webhook", { body: { action: "check", workspaceId: ws } });
    if (readCloud().workspaceId !== ws) return;
    if (error) setConnErr((await (error as { context?: Response }).context?.json().catch(() => null))?.error ?? "Belum bisa memeriksa koneksi. Coba lagi."); else setConn(data as Conn);
    setChecking(false);
  }, [ws]);
  useEffect(() => { setConn(null); check(); }, [check]);
  /** Puts the chat buttons on Instagram again after a change that touches them. Asks before replacing buttons made elsewhere. */
  const syncStarters = async (replace = false): Promise<void> => {
    const { data, error } = await supabase.functions.invoke("ig-webhook", { body: { action: "starters", workspaceId: ws, replace } });
    if (error) return notify(`Tombol awal chat belum terpasang. ${(await (error as { context?: Response }).context?.json().catch(() => null))?.error ?? "Coba simpan lagi."}`);
    const old = (data as { conflict?: string[] }).conflict;
    if (old && await confirmDialog(`Instagram sudah punya tombol awal chat yang dibuat di tempat lain: ${old.map(q => `“${q}”`).join(", ") || "(tanpa nama)"}. Ganti dengan tombol dari sini?`)) return syncStarters(true);
    notify(old ? "Tombol awal chat yang lama dibiarkan." : "Tombol awal chat di Instagram sudah diperbarui."); check();
  };
  const save = async () => {
    if (!edit) return;
    const err = validate(edit); if (err) return notify(err);
    const { id, created_at: _c, ...fields } = edit as Row;
    const payload = { ...fields, ...(fields.choices?.length ? { link_url: fields.choices[0].link_url } : {}), keywords: (fields.keywords ?? []).map(k => k.trim()).filter(Boolean), public_replies: (fields.public_replies ?? []).map(k => k.trim()).filter(Boolean), updated_at: new Date().toISOString() };
    const { error } = id ? await supabase.from("dm_automations").update(payload).eq("id", id) : await supabase.from("dm_automations").insert({ ...payload, workspace_id: ws });
    if (error) return notify(`Gagal menyimpan: ${error.message}`);
    setEdit(null); notify("Automation disimpan."); load();
    const was = rows.find(r => r.id === id); if ((edit.starter?.trim() || was?.starter?.trim()) && (edit.starter?.trim() !== was?.starter?.trim() || edit.active !== was?.active)) syncStarters();
  };
  const toggle = async (r: Row) => { const { error } = await supabase.from("dm_automations").update({ active: !r.active }).eq("id", r.id); if (error) return notify(error.message); load(); if (r.starter?.trim()) syncStarters(); };
  const remove = async (r: Row) => { if (!await confirmDialog(`Hapus automation “${r.name}”? Statistiknya ikut terhapus.`)) return; const { error } = await supabase.from("dm_automations").delete().eq("id", r.id); if (error) return notify(error.message); setEdit(null); load(); if (r.starter?.trim()) syncStarters(); };

  // Instagram lists comments even without the permission, so its refusals (which name the permission) count too.
  const lacks = (p: string) => !!conn && (conn.missing.includes(p) || !!conn.error?.includes(p));
  const commentsOk = !!conn?.username && conn.commentsOk && !lacks("instagram_manage_comments"), dmOk = !!conn?.username && conn.dmOk && !lacks("instagram_manage_messages");
  const active = rows.some(r => r.active), ready = commentsOk && dmOk;
  const steps = conn ? [
    { ok: !!conn.username, label: conn.username ? `Tersambung ke @${conn.username}` : "Instagram belum tersambung", hint: "Sambungkan sekali di halaman Konten. Auto DM memakai sambungan yang sama." },
    { ok: commentsOk, label: "Izin membaca dan membalas komentar", hint: conn.username ? "Token belum punya izin instagram_manage_comments. Ikuti “Cara menambah izin” di bawah." : "" },
    { ok: dmOk, label: "Izin mengirim DM", hint: conn.username ? lacks("instagram_manage_messages") ? "Token belum punya izin instagram_manage_messages. Ikuti “Cara menambah izin” di bawah." : "Pastikan “Allow access to messages” aktif di aplikasi Instagram (Settings → Messages and story replies → Message controls)." : "" },
    { ok: active, label: active ? "Komentar dan DM dicek tiap menit" : "Belum ada automation aktif", hint: "Pengecekan mulai jalan setelah ada automation yang aktif." }
  ] : [];
  const total = Object.values(stats).reduce((t, s) => ({ triggered: t.triggered + s.triggered, link_sent: t.link_sent + s.link_sent, gated: t.gated + s.gated }), { triggered: 0, link_sent: 0, gated: 0 });

  return <div className="module-page ad">
    <div className="ad-head">
      <p>{total.link_sent ? `${total.link_sent} link terkirim dalam 30 hari terakhir` : "Balas komentar dan DM Instagram secara otomatis"}</p>
      <button className="primary-button" onClick={() => setEdit(blank())}><Plus size={16} /> Automation baru</button>
    </div>
    <div className="ad-layout">
      <section className="ad-list">
        {state === "loading" && <p className="x-empty">Memuat…</p>}
        {state === "error" && <p className="x-error">Belum bisa memuat Auto DM. <button className="cx-link" onClick={load}>Coba lagi</button></p>}
        {state === "ready" && !rows.length && <div className="panel cx-empty"><MessageCircle size={30} /><h3>Belum ada automation</h3><p>Contoh: orang komentar <b>PRICELIST</b> di Reels → otomatis dapat DM → wajib follow → link pricelist terkirim.</p><button className="primary-button" onClick={() => setEdit(blank())}><Plus size={16} /> Buat automation pertama</button></div>}
        {rows.map(r => { const s = stats[r.id], where = !r.media_ids.length ? "Semua postingan" : r.media_ids.length === 1 && posts[r.media_ids[0]] ? `“${posts[r.media_ids[0]]}”` : `${r.media_ids.length} postingan`; return <article key={r.id} className={`panel ad-item ${r.active ? "" : "off"}`}>
          <button className="ad-open" onClick={() => setEdit(r)}><span><span className="ad-name"><b>{r.name}</b>{r.dm_keywords ? <span className="ad-ch dm"><Send size={12} /> Aktif di DM juga</span> : <span className="ad-ch"><MessageCircle size={12} /> Komentar saja</span>}</span>
            <span className="ad-kw">{r.keywords.slice(0, 3).map(k => <em key={k}>{k}</em>)}{r.keywords.length > 3 && <small title={r.keywords.slice(3).join(", ")}>+{r.keywords.length - 3}</small>}</span>
            <small>{[where, r.starter?.trim() && `tombol awal chat “${r.starter.trim()}”`, r.require_follow && "wajib follow", r.lead && "diteruskan ke admin"].filter(Boolean).join(" · ")}{!!s?.link_sent && <> · <strong>{s.link_sent} link terkirim</strong></>}{!!s?.error && <i> · {s.error} gagal</i>}</small></span><ChevronRight size={18} /></button>
          <label className="ad-switch" title={r.active ? "Aktif" : "Nonaktif"}><input type="checkbox" aria-label={`Aktifkan ${r.name}`} checked={r.active} onChange={() => toggle(r)} /><span /></label>
        </article>; })}
      </section>
      <aside className="ad-side">{conn && <AdminPanel key={ws} ws={ws} conn={conn} leads={rows.some(r => r.active && r.lead)} onSaved={check} />}<section className="panel ad-setup">
        {!ready && <h3><AtSign size={18} /> Koneksi Instagram</h3>}
        {!conn && !connErr && <p className="x-empty">Memeriksa…</p>}
        {connErr && <p className="x-error">{connErr}</p>}
        {ready && <p className="ad-okline"><CheckCircle2 size={17} /> <span>Tersambung ke <b>@{conn!.username}</b></span></p>}
        {conn && !ready && <ul className="ad-steps">{steps.map(s => <li key={s.label} className={s.ok ? "ok" : ""}>{s.ok ? <CheckCircle2 size={16} /> : <Circle size={16} />}<span><b>{s.label}</b>{!s.ok && s.hint && <small>{s.hint}</small>}</span></li>)}</ul>}
        {conn?.username && !ready && <details className="ad-guide" open><summary>Cara menambah izin</summary><ol>
          <li>Buka <a href="https://developers.facebook.com/apps" target="_blank" rel="noreferrer">developers.facebook.com/apps</a> → aplikasi Anda → <b>Use cases → Customize → API setup with Unified login</b>.</li>
          <li>Di <b>Configure your app</b>, buka konfigurasinya → <b>Edit permissions</b> → tambahkan <b>instagram_manage_comments</b> dan <b>instagram_manage_messages</b>.</li>
          <li>Di <b>Generate access tokens</b>, klik <b>Generate token</b> untuk @{conn.username}, setujui semua izin, lalu salin tokennya.</li>
          <li>Di halaman <b>Konten</b>, klik <b>Putuskan</b>, tempel token baru, lalu <b>Sambungkan</b>.</li>
          <li>Kembali ke sini dan klik <b>Periksa lagi</b>.</li>
        </ol></details>}
        {conn?.username && (conn.error || conn.pollError) && <details className="ad-guide"><summary>Pesan dari Instagram</summary><p className="ad-raw">{conn.error || conn.pollError}</p></details>}
        <div className="ad-conn-act">{conn && !conn.username && <button className="primary-button" onClick={() => navigate("Konten")}>Buka Konten</button>}<button className={ready ? "cx-link" : "outline-button"} disabled={checking} onClick={check}><RefreshCw size={14} /> {checking ? "Memeriksa…" : "Periksa lagi"}</button></div>
        {conn?.username && <details className="ad-guide"><summary>Lanjutan: balasan instan</summary>
          <p>{conn.lastEventAt ? `Aktif. Terakhir menerima kabar dari Meta ${new Date(conn.lastEventAt).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.` : "Tanpa ini, balasan terkirim paling lambat sekitar 1–2 menit setelah komentar. Dengan webhook, balasan terkirim dalam hitungan detik."}</p>
          <ol>
            <li>Buka <a href={conn.appId ? `https://developers.facebook.com/apps/${conn.appId}/` : "https://developers.facebook.com/apps"} target="_blank" rel="noreferrer">aplikasi Meta Anda</a> → <b>App settings → Basic</b>, salin <b>App secret</b>, lalu simpan di sini.</li>
            <li><b>Use cases → Customize → API setup with Unified login → Configure webhooks</b>: isi Callback URL dan Verify token di bawah.</li>
            <li>Aktifkan field <b>comments</b>, <b>messages</b>, dan <b>messaging_postbacks</b>.</li>
            <li>Aplikasi harus <b>Live</b>. Meta juga mensyaratkan <b>Advanced Access</b> (lewat App Review) untuk webhook komentar.</li>
          </ol>
          <KeyField id="autodm-secret" label="META APP SECRET" server="meta_app_secret" placeholder="32 karakter" local="" setLocal={() => {}} hint="Dipakai untuk memastikan kabar benar-benar dari Meta. Tersimpan terenkripsi di server." />
          <div className="ad-copy"><span>Callback URL</span><code>{WEBHOOK}</code><button className="cx-link" onClick={() => copy(WEBHOOK, "Callback URL")}><Copy size={13} /> Salin</button></div>
          <div className="ad-copy"><span>Verify token</span><code>{conn.verifyToken}</code><button className="cx-link" onClick={() => copy(conn.verifyToken, "Verify token")}><Copy size={13} /> Salin</button></div>
        </details>}
      </section></aside>
    </div>
    {edit && <Editor key={edit.id ?? "new"} value={edit} ws={ws} kind={activeWorkspace(cloud)?.kind === "personal" ? "personal" : "business"} posts={posts} ready={!conn || ready} onChange={setEdit} onSave={save} onClose={() => setEdit(null)} onDelete={edit.id ? () => remove(edit as Row) : undefined} />}
  </div>;
}

/** Who hears about new leads and unanswered DMs. */
function AdminPanel({ ws, conn, leads, onSaved }: { ws: string; conn: Conn; leads: boolean; onSaved: () => void }) {
  const [phone, setPhone] = useState(conn.adminWa ? localPhone(conn.adminWa) : ""), [alert, setAlert] = useState(conn.alert), [busy, setBusy] = useState(""), [err, setErr] = useState("");
  const typed = phone.trim(), dirty = (typed ? findPhone(typed) ?? typed : null) !== conn.adminWa || alert !== conn.alert;
  const call = async (action: "settings" | "test", done: string) => {
    setBusy(action); setErr("");
    const { error } = await supabase.functions.invoke("ig-webhook", { body: { action, workspaceId: ws, adminWa: phone, alert } });
    setBusy("");
    if (error) return setErr((await (error as { context?: Response }).context?.json().catch(() => null))?.error ?? "Belum berhasil. Coba lagi.");
    notify(done); if (action === "settings") onSaved();
  };
  return <section className="panel ad-setup ad-admin">
    <h3><Bell size={18} /> Pemberitahuan admin</h3>
    <label className="cx-f"><span>WhatsApp admin</span><input value={phone} onChange={e => setPhone(e.target.value)} inputMode="tel" placeholder="0812 3456 7890" /></label>
    <label className="cx-f ad-check"><input type="checkbox" checked={alert} onChange={e => setAlert(e.target.checked)} /><span>Ingatkan DM yang 15 menit belum dibalas</span></label>
    <p className="cx-hint">{conn.waSelf && !dirty ? "WhatsApp ini juga nomor pengirim, jadi pesannya tidak berbunyi. Pakai Discord atau isi nomor lain." : `Dikirim ke ${[typed && conn.fonnte && "WhatsApp", conn.discord && "Discord"].filter(Boolean).join(" dan ") || "… (belum ada tujuan)"}.${!conn.fonnte && typed ? " WhatsApp butuh token Fonnte di Settings › Integrasi." : ""}${!leads ? " Aktifkan “Teruskan ke admin” di salah satu automation untuk menerima lead." : ""}`}</p>
    {err && <p className="x-error" role="alert">{err}</p>}
    <div className="ad-conn-act">{dirty ? <button className="primary-button" disabled={!!busy} onClick={() => call("settings", "Pengaturan admin disimpan.")}>{busy === "settings" ? "Menyimpan…" : "Simpan"}</button> : (conn.discord || (conn.adminWa && conn.fonnte)) && <button className="outline-button" disabled={!!busy} onClick={() => call("test", "Pesan tes terkirim.")}>{busy === "test" ? "Mengirim…" : "Kirim tes"}</button>}</div>
  </section>;
}

/** Pick the posts an automation listens to, from the account's own Instagram posts. */
function PostPicker({ ws, value, titles, onChange }: { ws: string; value: string[]; titles: Record<string, string>; onChange: (ids: string[]) => void }) {
  const [items, setItems] = useState<Pickable[]>([]), [next, setNext] = useState<string | null>(null), [busy, setBusy] = useState(true), [err, setErr] = useState("");
  const load = useCallback(async (after?: string) => {
    setBusy(true); setErr("");
    const { data, error } = await supabase.functions.invoke("ig-webhook", { body: { action: "posts", workspaceId: ws, after } });
    if (error) setErr((await (error as { context?: Response }).context?.json().catch(() => null))?.error ?? "Postingan belum bisa dimuat.");
    else { const d = data as { items: Pickable[]; next: string | null }; setItems(o => [...(after ? o : []), ...d.items]); setNext(d.next); }
    setBusy(false);
  }, [ws]);
  useEffect(() => { load(); }, [load]);
  const flip = (id: string) => onChange(value.includes(id) ? value.filter(x => x !== id) : [...value, id].slice(0, 50));
  const unseen = value.filter(id => !items.some(i => i.id === id));
  return <div className="ad-pick">
    {!busy && !err && unseen.length > 0 && <div className="cx-chipsel">{unseen.map(id => <button type="button" key={id} className="active" onClick={() => flip(id)}>{titles[id] ?? "Postingan lama"} <X size={12} /></button>)}</div>}
    <div className="ad-pick-grid">{items.map(i => { const on = value.includes(i.id), name = i.caption.split("\n")[0] || `${i.kind} tanpa caption`; return <button type="button" key={i.id} className={on ? "on" : ""} aria-pressed={on} title={i.caption} onClick={() => flip(i.id)}>
      <span>{i.thumb ? <img src={i.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <MessageCircle size={20} />}<i>{i.kind}</i>{on && <em><Check size={14} /></em>}</span><b>{name}</b><small>{i.at && new Date(i.at.replace(/\+0000$/, "Z")).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "2-digit" })}</small></button>; })}</div>
    {busy && <p className="x-empty">Memuat postingan…</p>}
    {err && <p className="x-error">{err} <button type="button" className="cx-link" onClick={() => load()}>Coba lagi</button></p>}
    {!busy && !err && !items.length && <p className="x-empty">Belum ada postingan di akun ini.</p>}
    <div className="ad-pick-foot"><b>{value.length ? `${value.length} postingan dipilih` : "Belum ada yang dipilih"}</b>{next && !busy && <button type="button" className="outline-button" onClick={() => load(next)}>Muat lebih banyak</button>}</div>
  </div>;
}

function Editor({ value: v, ws, kind, posts, ready, onChange, onSave, onClose, onDelete }: { value: Partial<Row>; ws: string; kind: "business" | "personal"; posts: Record<string, string>; ready: boolean; onChange: (v: Partial<Row>) => void; onSave: () => void; onClose: () => void; onDelete?: () => void }) {
  const set = (p: Partial<Row>) => onChange({ ...v, ...p });
  const [kw, setKw] = useState(""), [kept, setKept] = useState<string[]>([]), [docs, setDocs] = useState<Doc[]>([]);
  useEffect(() => { listDocs().then(setDocs); }, []);
  const [only, setOnly] = useState(!v.id || !!v.media_ids?.length); // chosen posts, or every post
  const scope = (one: boolean) => { if (one === only) return; setOnly(one); if (one) setPicking(true); if (one) set({ media_ids: kept }); else { setKept(v.media_ids ?? []); set({ media_ids: [] }); } };
  const problem = only && !v.media_ids?.length ? "Pilih minimal satu postingan, atau ganti ke “Semua postingan”." : validate(v);
  const [tried, setTried] = useState(false), [picking, setPicking] = useState(!v.id || !v.media_ids?.length);
  const [view, setView] = useState<"flow" | "form">(() => { try { const x = localStorage.getItem("forior-autodm-view"); if (x === "flow" || x === "form") return x; } catch { /* storage blocked */ } return window.innerWidth < 900 ? "form" : "flow"; });
  const [sel, setSel] = useState(() => (window.innerWidth < 900 ? "" : "start")), first = useRef(JSON.stringify(v));
  const asks = !!v.choices?.length, picks = v.choices ?? [];
  const setPick = (i: number, p: Partial<Choice>) => set({ choices: picks.map((c, n) => (n === i ? { ...c, ...p } : c)) });
  // Switching keeps what was written: the first answer starts with the single link's text, and back.
  const ask = (on: boolean) => { if (on === asks) return; const one = { message: v.link_message ?? "", link_label: v.link_label ?? "", link_url: v.link_url ?? "" }; set(on ? { choices: [{ label: "", ...one }, { label: "", message: "", link_label: "", link_url: "" }] } : { choices: [] }); };
  const docChips = (now: string | undefined, use: (url: string) => void) => docs.length > 0 && <div className="cx-f wide"><span>Ambil link dari Brand &amp; Dokumen</span><div className="cx-chipsel">{docs.map(d => <button type="button" key={d.slug} className={now === docLink(d.slug) ? "active" : ""} onClick={() => use(docLink(d.slug))}>{docName(d)}</button>)}</div></div>;
  const a = { ...blank(), id: v.id ?? "preview", ...v } as Automation;
  const o = openingMessage(a, "rina.travel"), g = followGateMessage(a), l = linkMessage(withChoice(a, asks ? 0 : null));
  const addKw = () => { const k = kw.trim().replace(/,$/, ""); if (k && !(v.keywords ?? []).includes(k)) set({ keywords: [...(v.keywords ?? []), k] }); setKw(""); };
  // One set of fields, shown either under each other (Formulir) or per step beside the picture (Alur).
  const answer = (i: number) => { const c = picks[i]; return <fieldset key={i} className="ad-choice"><legend>Jawaban {i + 1}{c.label.trim() && `: ${c.label}`}</legend>
            {picks.length > 2 && <button type="button" className="outline-button" aria-label={`Hapus jawaban ${i + 1}`} onClick={() => set({ choices: picks.filter((_, n) => n !== i) })}><X size={14} /><span>Hapus jawaban</span></button>}
            <label className="cx-f"><span>Tulisan tombol <b>*</b></span><input value={c.label} maxLength={20} onChange={e => setPick(i, { label: e.target.value })} placeholder="Villa" /></label>
            <label className="cx-f"><span>Label tombol link</span><input value={c.link_label} maxLength={20} onChange={e => setPick(i, { link_label: e.target.value })} placeholder="Buka link" /></label>
            <label className="cx-f wide"><span>Kata lain yang cocok <small>pisahkan dengan koma</small></span><input value={c.also ?? ""} maxLength={200} onChange={e => setPick(i, { also: e.target.value })} placeholder="resort, hostel, boutique" /></label>
            <label className="cx-f wide ad-check"><input type="checkbox" checked={!!c.other} onChange={e => set({ choices: picks.map((x, n) => ({ ...x, other: n === i && e.target.checked })) })} /><span>Pakai juga kalau jawabannya di luar semua pilihan</span></label>
            <label className="cx-f wide"><span>Pesan</span><textarea rows={3} maxLength={640} value={c.message} onChange={e => setPick(i, { message: e.target.value })} /></label>
            {docChips(c.link_url, link_url => setPick(i, { link_url }))}
            <label className="cx-f wide"><span>URL <b>*</b></span><input value={c.link_url} onChange={e => setPick(i, { link_url: e.target.value })} placeholder="https://" inputMode="url" /></label></fieldset>; };
  const single = <>
        <label className="cx-f wide"><span>6 · Pesan link</span><textarea rows={2} maxLength={640} value={v.link_message ?? ""} onChange={e => set({ link_message: e.target.value })} /></label>
        {docChips(v.link_url, link_url => set({ link_url }))}
        <label className="cx-f"><span>URL <b>*</b></span><input value={v.link_url ?? ""} onChange={e => set({ link_url: e.target.value })} placeholder="https://forior.id/pricelist" inputMode="url" /></label>
        <label className="cx-f"><span>Label tombol link</span><input value={v.link_label ?? ""} maxLength={20} onChange={e => set({ link_label: e.target.value })} placeholder="Buka link" /></label></>;
  const more = picks.length < 6 && asks ? () => { set({ choices: [...picks, { label: "", message: "", link_label: "", link_url: "" }] }); setSel(`a${picks.length}`); } : undefined;
  const start = <>
        {!v.id && <div className="cx-f wide"><span>Mulai dari contoh <small>isinya bisa diubah</small></span><div className="cx-chipsel">{DM_TEMPLATES[kind].map(t => <button type="button" key={t.id} className={v.name === t.fields.name ? "active" : ""} onClick={() => { const price = t.id === "pricelist" && docs.find(d => d.kind === "pricelist" && d.level !== "lux"), url = price ? docLink(price.slug) : ""; set({ ...t.fields, link_url: t.fields.link_url || url, choices: (t.fields.choices ?? []).map(c => ({ ...c, link_url: c.link_url || url })) }); }}>{t.label}</button>)}</div></div>}
        <label className="cx-f wide"><span>Nama automation <b>*</b></span><input value={v.name ?? ""} maxLength={80} onChange={e => set({ name: e.target.value })} placeholder="Pricelist foto interior" /></label>
        <div className="cx-f wide"><span>1 · Berlaku di</span><div className="cx-segs two">{([[true, "Postingan tertentu"], [false, "Semua postingan"]] as const).map(([one, l2]) => <button type="button" key={l2} aria-pressed={only === one} className={only === one ? "active" : ""} onClick={() => scope(one)}>{l2}</button>)}</div>
          {only && !picking && <div className="ad-picked"><b>{v.media_ids?.length} postingan dipilih</b><button type="button" className="outline-button" onClick={() => setPicking(true)}>Ubah</button></div>}
          {only && picking && <PostPicker ws={ws} value={v.media_ids ?? []} titles={posts} onChange={media_ids => set({ media_ids })} />}</div>
        <div className="cx-f wide"><span>2 · Kata kunci komentar <b>*</b> <small>Enter untuk menambah</small></span>
          <div className="cx-chipsel">{(v.keywords ?? []).map(k => <button type="button" key={k} className="active" onClick={() => set({ keywords: (v.keywords ?? []).filter(x => x !== k) })}>{k} <X size={12} /></button>)}<input value={kw} onChange={e => setKw(e.target.value)} onKeyDown={e => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addKw(); } }} onBlur={addKw} placeholder="PRICELIST, harga, info" aria-label="Tambah kata kunci" /></div></div>
        <div className="cx-f"><span>Cara cocok</span><div className="cx-segs two">{([["contains", "Mengandung kata"], ["exact", "Persis sama"]] as const).map(([m, l2]) => <button type="button" key={m} className={(v.match_mode ?? "contains") === m ? "active" : ""} onClick={() => set({ match_mode: m })}>{l2}</button>)}</div></div>
        <label className="cx-f ad-check"><input type="checkbox" checked={v.dm_keywords ?? false} onChange={e => set({ dm_keywords: e.target.checked })} /><span>Juga jalan jika kata kunci dikirim lewat DM</span></label>
        <label className="cx-f wide"><span>Tombol di awal chat <small>opsional, maks. 4 tombol per akun</small></span><input value={v.starter ?? ""} maxLength={80} onChange={e => set({ starter: e.target.value })} placeholder="Minta pricelist" /><small className="ad-note">Muncul di HP saat orang pertama kali membuka chat dengan Anda. Sekali tekan, automation ini langsung jalan.</small></label>
  </>;
  const reply = <>
        <div className="cx-f wide"><span>3 · Balasan komentar publik <small>dipilih acak supaya tidak terlihat spam; kosongkan bila tidak perlu</small></span>
          {(v.public_replies ?? []).map((r, i) => <div key={i} className="ad-row"><textarea rows={1} value={r} maxLength={300} aria-label={`Balasan ${i + 1}`} onChange={e => set({ public_replies: (v.public_replies ?? []).map((x, n) => n === i ? e.target.value.replace(/\n/g, " ") : x) })} /><button className="outline-button" onClick={() => set({ public_replies: (v.public_replies ?? []).filter((_, n) => n !== i) })} aria-label="Hapus balasan"><X size={14} /></button></div>)}
          {(v.public_replies ?? []).length < 10 && <button type="button" className="cx-link ad-add" onClick={() => set({ public_replies: [...(v.public_replies ?? []), ""] })}><Plus size={13} /> Tambah variasi</button>}</div>
  </>;
  const opening = <>
        <label className="cx-f wide"><span>4 · DM pembuka <small>{"{nama}"} = username</small></span><textarea rows={3} maxLength={900} value={v.opening ?? ""} onChange={e => set({ opening: e.target.value })} /></label>
        <div className="cx-f wide"><span>Tombol di DM pembuka</span><div className="cx-segs two">{([[false, "Langsung kirim link"], [true, "Tanya dulu"]] as const).map(([on, l2]) => <button type="button" key={l2} aria-pressed={asks === on} className={asks === on ? "active" : ""} onClick={() => ask(on)}>{l2}</button>)}</div>{asks && <small>Setiap jawaban jadi satu tombol, dengan pesan dan link sendiri. Tulis pertanyaannya di DM pembuka.</small>}</div>
        {!asks && <label className="cx-f"><span>Label tombol</span><input value={v.button_label ?? ""} maxLength={20} onChange={e => set({ button_label: e.target.value })} placeholder="Kirim link" /></label>}
  </>;
  const follow = <>
        <label className="cx-f ad-check"><input type="checkbox" checked={v.require_follow ?? true} onChange={e => set({ require_follow: e.target.checked })} /><span><b>5 · Wajib follow dulu</b> sebelum link dikirim</span></label>
        {(v.require_follow ?? true) && <><label className="cx-f wide"><span>Pesan jika belum follow</span><textarea rows={2} maxLength={900} value={v.follow_prompt ?? ""} onChange={e => set({ follow_prompt: e.target.value })} /></label>
          <label className="cx-f"><span>Tombol cek ulang</span><input value={v.follow_button ?? ""} maxLength={20} onChange={e => set({ follow_button: e.target.value })} placeholder="Sudah follow" /></label></>}
  </>;
  const lead = <>
        <div className="cx-f wide"><span>7 · Teruskan ke admin</span><label className="ad-check ad-lead-on"><input type="checkbox" checked={!!v.lead} onChange={e => set({ lead: e.target.checked ? { ...LEAD_DEFAULTS } : null })} /><span>Setelah link terkirim, minta lokasi dan nomor WhatsApp, lalu beri tahu admin</span></label></div>
        {v.lead && ([["ask", "Pertanyaan setelah link", 3], ["ask_phone", "Kalau nomornya belum diberikan (dikirim sekali)", 2], ["thanks", "Setelah nomor diterima", 2], ["later", "Kalau belum mau memberi nomor", 2], ["greet", "Sapaan WhatsApp ke klien", 3]] as const).map(([k, label, n]) => <label key={k} className="cx-f wide"><span>{label}{k === "greet" && <small>opsional, dikirim dari nomor Fonnte jam 08.00–21.30; {"{properti}"} = jawabannya. Kosongkan kalau admin menyapa sendiri</small>}</span><textarea rows={n} maxLength={600} value={v.lead?.[k] ?? ""} placeholder={k === "greet" ? "Halo Kak, saya admin FORIOR. Terima kasih sudah chat di Instagram soal foto {properti}. Boleh saya bantu pilihkan paketnya?" : LEAD_DEFAULTS[k]} onChange={e => set({ lead: { ...v.lead, [k]: e.target.value } })} /></label>)}
  </>;
  const url = (u?: string) => /^https:\/\/\S+$/.test(u ?? ""), clip = (t?: string, n = 90) => { const x = (t ?? "").replace(/\s+/g, " ").trim(); return x.length > n ? `${x.slice(0, n)}…` : x; };
  const badStart = !v.name?.trim() || (!v.keywords?.length && !v.media_ids?.length) || (only && !v.media_ids?.length), badAnswer = (c: Choice) => !c.label.trim() || !url(c.link_url);
  const replies = (v.public_replies ?? []).filter(x => x.trim()), before = v.require_follow ?? true ? "follow" : "open", ends = asks ? picks.map((_, i) => `a${i}`) : ["link"];
  const columns: FlowNode[][] = [
    [{ id: "start", title: "Saat ada yang kirim", icon: <Zap size={17} />, tone: "go", bad: badStart, body: <><span className="df-src">Komentar <small>{only ? `${v.media_ids?.length ?? 0} postingan` : "semua postingan"}</small></span>{v.dm_keywords && <span className="df-src dm">DM langsung</span>}{v.starter?.trim() && <span className="df-src dm">Tombol awal chat <small>{clip(v.starter, 22)}</small></span>}<span className="df-kw">{(v.keywords ?? []).slice(0, 6).map(x => <i key={x}>{x}</i>)}{(v.keywords?.length ?? 0) > 6 && <i>+{v.keywords!.length - 6}</i>}</span></> },
      replies.length ? { id: "reply", title: "Balas komentar", icon: <MessageCircle size={16} />, from: ["start"], body: <p>{clip(replies[0], 70)}{replies.length > 1 && <small> · {replies.length} variasi</small>}</p> } : { id: "reply", title: "Balas komentar", icon: null, add: () => { set({ public_replies: ["Sudah kami kirim ke DM ya! 📩"] }); setSel("reply"); } }],
    [{ id: "open", title: "DM pembuka", icon: <Send size={16} />, from: ["start"], body: <><p>{clip(v.opening) || "(teks bawaan)"}</p><span className="df-btns">{(asks ? picks.map((c, i) => c.label || `Pilihan ${i + 1}`) : [v.button_label || "Kirim link"]).map((x, i) => <i key={i}>{x}</i>)}</span></> },
      ...(before === "follow" ? [] : [{ id: "follow", title: "Wajib follow dulu", icon: null, add: () => { set({ require_follow: true }); setSel("follow"); } }])],
    ...(before === "follow" ? [[{ id: "follow", title: "Cek follow", icon: <UserCheck size={16} />, from: ["open"], body: <p>Belum follow? {clip(v.follow_prompt, 70) || "Diminta follow dulu."}</p> }]] : []),
    [...(asks ? picks.map((c, i): FlowNode => ({ id: `a${i}`, title: c.label || `Jawaban ${i + 1}`, icon: <Link2 size={16} />, from: [before], bad: badAnswer(c), body: <><p>{clip(c.message, 60)}</p><small className="df-url">{c.link_url.replace(/^https:\/\//, "").slice(0, 40)}</small>{c.other && <span className="df-src">+ jawaban lain</span>}</> })) : [{ id: "link", title: "Kirim link", icon: <Link2 size={16} />, from: [before], bad: !url(v.link_url), body: <><p>{clip(v.link_message, 70)}</p><small className="df-url">{(v.link_url ?? "").replace(/^https:\/\//, "").slice(0, 40)}</small></> }]),
      ...(more ? [{ id: "more", title: "Tambah jawaban", icon: null, add: more }] : [])],
    v.lead ? [{ id: "lead", title: "Minta lokasi & nomor WA", icon: <MessageCircle size={16} />, from: ends, body: <p>{clip(leadTexts(v.lead)!.ask, 80)}</p> }, { id: "admin", title: "Admin diberi tahu", icon: <Bell size={16} />, tone: "end", from: ["lead"], body: <p>WhatsApp admin, Discord, dan Leads &amp; Klien</p> }]
      : [{ id: "lead", title: "Teruskan ke admin", icon: null, add: () => { set({ lead: { ...LEAD_DEFAULTS } }); setSel("lead"); } }]
  ];
  // A step can disappear while it is open (an answer removed, follow switched off): then nothing is selected.
  const here = columns.flat().find(n => n.id === sel && !n.add), n = /^a(\d)$/.exec(sel)?.[1];
  const panel = !here ? null : sel === "start" ? start : sel === "reply" ? reply : sel === "open" ? opening : sel === "follow" ? follow : sel === "link" ? single : n ? answer(Number(n)) : lead;
  const submit = () => { setTried(true); if (!problem) return onSave(); const bad = columns.flat().find(x => x.bad); if (bad) setSel(bad.id); };
  const close = async () => { if (JSON.stringify(v) === first.current || await confirmDialog("Tutup tanpa menyimpan? Perubahan di automation ini akan hilang.")) onClose(); };
  const pickView = (x: "flow" | "form") => { setView(x); try { localStorage.setItem("forior-autodm-view", x); } catch { /* storage blocked */ } };
  return <div className="ad-full" role="dialog" aria-modal="true" aria-label="Automation">
    <header className="ad-bar">
      <button className="icon-button" onClick={close} aria-label="Tutup"><ArrowLeft size={18} /></button>
      <b>{v.name?.trim() || "Automation baru"}</b>
      <div className="cx-segs two ad-view" role="group" aria-label="Tampilan">{([["flow", "Alur", Workflow], ["form", "Formulir", List]] as const).map(([x, l2, I]) => <button key={x} type="button" aria-pressed={view === x} className={view === x ? "active" : ""} onClick={() => pickView(x)}><I size={15} /> {l2}</button>)}</div>
      <span className="ad-bar-end"><label className="ad-on"><span className="ad-switch"><input type="checkbox" checked={v.active ?? true} onChange={e => set({ active: e.target.checked })} /><span /></span>{v.active ?? true ? "Aktif" : "Nonaktif"}</label>{onDelete && <button className="outline-button x-danger" onClick={onDelete} aria-label="Hapus automation" title="Hapus automation"><Trash2 size={15} /></button>}<button className="primary-button" onClick={submit}><Check size={15} /> Simpan</button></span>
    </header>
    {tried && problem && <p className="x-error ad-problem" role="alert">{problem}</p>}
        {!ready && <p className="x-empty ad-notready">Koneksi Instagram belum lengkap. Automation bisa disimpan, tapi baru berjalan setelah langkah di “Koneksi Instagram” selesai.</p>}
    {view === "flow" ? <div className="ad-flow">
      <DmFlow columns={columns} selected={here ? sel : ""} onSelect={id => setSel(id === "admin" ? "lead" : id)} />
      {panel ? <aside className="ad-panel" aria-label="Isi langkah"><div className="ad-panel-head"><b>{here!.title}</b><button className="icon-button" onClick={() => setSel("")} aria-label="Tutup langkah"><X size={16} /></button></div><div className="cx-form">{panel}</div></aside> : <aside className="ad-panel empty"><p>Klik salah satu langkah untuk mengubah isinya.</p></aside>}
    </div> : <div className="ad-formview"><div className="ad-edit">
      <div className="cx-form">{start}{reply}{opening}{follow}
        {asks ? <div className="cx-f wide"><span>6 · Jawaban dan link</span>
          {picks.map((_, i) => answer(i))}
          {picks.length < 6 && <button type="button" className="cx-link ad-add" onClick={() => set({ choices: [...picks, { label: "", message: "", link_label: "", link_url: "" }] })}><Plus size={13} /> Tambah jawaban</button>}</div> : <>{single}</>}
{lead}</div>
      <aside className="ad-phone" aria-label="Pratinjau percakapan">
        <div className="ad-screen">
          <div className="ad-post"><b>rina.travel</b> {(v.keywords ?? [])[0] ?? "PRICELIST"}{(v.public_replies ?? []).find(x => x.trim()) && <p><b>kamu</b> {(v.public_replies ?? []).find(x => x.trim())}</p>}</div>
          <div className="ad-msgs">
            <p className="in">{"text" in o ? o.text : ""}</p>
            <div className="ad-qrs">{"text" in o && o.quick_replies?.map((r, i) => <span key={i} className="ad-qr">{r.title}</span>)}</div>
            {a.require_follow && <><p className="me">belum follow…</p><p className="in">{"text" in g ? g.text : ""}</p><button className="ad-qr">{"text" in g ? g.quick_replies?.[0].title : ""}</button></>}
            <p className="me">{a.require_follow ? "sudah follow ✓" : asks ? picks[0].label || "Pilihan 1" : "tap tombol ✓"}</p>
            {"attachment" in l && <div className="ad-link"><p>{l.attachment.payload.text}</p><span>{l.attachment.payload.buttons[0].title}</span></div>}
            {v.lead && <><p className="in">{leadTexts(v.lead)!.ask}</p><p className="me">Ubud kak, 0812 3456 7890</p><p className="in">{leadTexts(v.lead)!.thanks}</p></>}
          </div>
        </div>
      </aside>
    </div></div>}
  </div>;
}
