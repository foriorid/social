"use client";

// Jadwal Shoot: shoots (projects with a shoot date) and events from several connected Google Calendars in one
// month view. New shoots can be created here directly; they become a project and, optionally, a Calendar event.
import { confirmDialog } from "./lib/confirm";
import { useCallback, useEffect, useState } from "react";
import { CalendarDays, Users, Check, ChevronLeft, ChevronRight, Copy, Eye, EyeOff, Link2, Loader2, MapPin, Plus, RefreshCw, Star, Trash2, X } from "lucide-react";
import { SUPABASE_URL, readCloud, supabase } from "./lib/cloud";
import { useStored } from "./lib/store";
import { navigate, useDetail } from "./lib/hashnav";
import { monthGrid } from "./lib/flow";
import { notify, useCloud } from "./modules";
import { NewGalleryModal, PHASE_CLASS, fmtShoot, type NewProjectInit } from "./delivery";
import { clientGuest, gcal, pushShoot, type ShootSync as Sync } from "./lib/shootcal";
import { dayOf, type CalEvent } from "../supabase/functions/gcal/gcal";
import { PHASE_SHORT, mapsLink, type Gallery } from "../supabase/functions/gallery/delivery";

type Row = { id: string; data: Gallery };
type Account = { id: string; email: string; color: string; is_default: boolean; calendar_id: string };
const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const DAYS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
const REDIRECT = `${SUPABASE_URL}/functions/v1/gcal`;
const pad = (n: number) => String(n).padStart(2, "0");
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const timeOf = (iso: string) => (/T(\d{2}:\d{2})/.exec(iso)?.[1] ?? "");


const jkt = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", ...o }).format(new Date(iso));
/** "Kam, 19 Nov 2026 · 10:00–11:00" or "Sab, 21 Nov 2026 · Sepanjang hari" (Google's all-day end date is exclusive). */
function whenOf(e: CalEvent): string {
  if (e.allDay) {
    const last = e.end ? new Date(new Date(`${e.end}T00:00:00Z`).getTime() - 864e5).toISOString().slice(0, 10) : e.start;
    const f = (d: string) => new Intl.DateTimeFormat("id-ID", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date(`${d}T00:00:00Z`));
    return `${f(e.start)}${last > e.start ? ` – ${f(last)}` : ""} · Sepanjang hari`;
  }
  const hm = (iso: string) => jkt(iso, { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${jkt(e.start, { weekday: "short", day: "numeric", month: "short", year: "numeric" })} · ${hm(e.start)}${e.end ? `–${hm(e.end)}` : ""}`;
}

export function CalendarPage({ openGallery }: { openGallery: (id: string) => void; go?: (nav: string) => void }) {
  const [cloud] = useCloud();
  const ws = readCloud().workspaceId ?? "";
  const [rows, setRows] = useState<Row[] | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [calErrors, setCalErrors] = useState<{ email: string; error: string }[]>([]);
  const [loadingCal, setLoadingCal] = useState(false);
  const [sync, setSync] = useStored<Record<string, Sync>>("shootSync", {});
  const [hidden, setHidden] = useStored<string[]>("gcalHidden", []);
  const now = new Date();
  const [month, setMonth] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [newInit, setNewInit] = useState<NewProjectInit | null>(null);
  const [busy, setBusy] = useState("");
  const [picked, setPicked] = useState<CalEvent | null>(null);
  const isAdmin = ["owner", "admin"].includes(cloud.workspaces.find(w => w.id === ws)?.role ?? "");
  const hasClient = !!cloud.keys.google_client_id && !!cloud.keys.google_client_secret;

  const loadBase = useCallback(async () => {
    const [g, a] = await Promise.all([
      supabase.from("galleries").select("id, data").eq("workspace_id", ws),
      supabase.from("gcal_accounts").select("id, email, color, is_default, calendar_id").eq("workspace_id", ws).order("created_at")
    ]);
    setRows((g.data ?? []) as Row[]); setAccounts((a.data ?? []) as Account[]);
  }, [ws]);
  const loadEvents = useCallback(async () => {
    if (!accounts.length) { setEvents([]); return; }
    setLoadingCal(true);
    try {
      const from = new Date(month.y, month.m, 1 - 7), to = new Date(month.y, month.m + 1, 8);
      const r = await gcal<{ events: CalEvent[]; errors: { email: string; error: string }[] }>("events", { timeMin: from.toISOString(), timeMax: to.toISOString() });
      setEvents(r.events); setCalErrors(r.errors);
    } catch (e) { setCalErrors([{ email: "", error: e instanceof Error ? e.message : String(e) }]); }
    finally { setLoadingCal(false); }
  }, [accounts.length, month.y, month.m]);
  useEffect(() => { loadBase(); }, [loadBase]);
  useEffect(() => { loadEvents(); }, [loadEvents]);
  // Back from Google's consent screen.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search), st = q.get("gcal");
    if (!st) return;
    notify(st === "ok" ? `Google Calendar ${q.get("email") ?? ""} terhubung.` : st === "cancel" ? "Menghubungkan Google Calendar dibatalkan." : `Gagal: ${q.get("msg") ?? "coba lagi"}`);
    ["gcal", "email", "msg"].forEach(k => q.delete(k));
    window.history.replaceState(null, "", window.location.pathname + (q.toString() ? `?${q}` : "") + window.location.hash);
  }, []);

  const connect = async () => {
    setBusy("connect");
    try { const r = await gcal<{ url: string }>("connect", { ret: window.location.origin + window.location.pathname }); window.location.href = r.url; }
    catch (e) { notify(e instanceof Error ? e.message : String(e)); setBusy(""); }
  };
  const makeDefault = async (a: Account) => {
    await supabase.from("gcal_accounts").update({ is_default: false }).eq("workspace_id", ws).neq("id", a.id);
    const { error } = await supabase.from("gcal_accounts").update({ is_default: true }).eq("id", a.id);
    if (error) return notify(error.message); loadBase();
  };
  const disconnect = async (a: Account) => {
    if (!await confirmDialog(`Lepas ${a.email}? Event yang sudah dibuat tetap ada di Google Calendar.`)) return;
    try { await gcal("disconnect", { accountId: a.id }); notify(`${a.email} dilepas.`); loadBase(); } catch (e) { notify(e instanceof Error ? e.message : String(e)); }
  };
  const pushToCalendar = (r: Row, accountId: string, extra: { hours?: number; location?: string; guests?: string[] } = {}) => pushShoot(r, accountId, extra);
  const sendRow = async (r: Row) => {
    const acct = sync[r.id]?.accountId ?? accounts.find(a => a.is_default)?.id ?? accounts[0]?.id;
    if (!acct) return notify("Hubungkan akun Google dulu.");
    setBusy(r.id);
    try { const res = await pushToCalendar(r, acct, { guests: clientGuest(r.data, sync[r.id]) }); if (res) notify(`Masuk ke Google Calendar ${res.email}.`); loadEvents(); } catch (e) { notify(e instanceof Error ? e.message : String(e)); } finally { setBusy(""); }
  };
  const openNew = (date = "") => setNewInit({ shootDate: `${date || todayIso()}T10:00` });

  // Old links to #/calendar/new open the shared "Project baru" form.
  const [routeId] = useDetail("Calendar");
  useEffect(() => { if (routeId === "new") { openNew(); navigate("Calendar", null, true); } }, [routeId]); // eslint-disable-line react-hooks/exhaustive-deps
  const shoots = (rows ?? []).filter(r => r.data.shootDate);
  const ourEvents = new Set(Object.values(sync).map(s => s.eventId).filter(Boolean));
  const visible = events.filter(e => !hidden.includes(e.accountId) && !ourEvents.has(e.id));
  const byDay = new Map<string, { kind: "shoot" | "event"; key: string; label: string; time: string; color: string; onClick: () => void }[]>();
  const put = (d: string, x: { kind: "shoot" | "event"; key: string; label: string; time: string; color: string; onClick: () => void }) => byDay.set(d, [...(byDay.get(d) ?? []), x]);
  for (const r of shoots) put(r.data.shootDate!.slice(0, 10), { kind: "shoot", key: r.id, label: `${r.data.shootConfirmedAt ? "✓ " : ""}${r.data.title}`, time: timeOf(r.data.shootDate!), color: "#7c4de2", onClick: () => openGallery(r.id) });
  for (const e of visible) put(dayOf(e.start), { kind: "event", key: e.accountId + e.id, label: e.summary, time: e.allDay ? "" : timeOf(new Date(e.start).toLocaleString("sv-SE", { timeZone: "Asia/Jakarta" }).replace(" ", "T")), color: e.color, onClick: () => setPicked(e) });
  for (const list of byDay.values()) list.sort((a, b) => a.time.localeCompare(b.time));
  const today = todayIso();
  const upcoming = shoots.filter(r => r.data.shootDate!.slice(0, 10) >= today).sort((a, b) => a.data.shootDate!.localeCompare(b.data.shootDate!));
  // Google Calendar events from today on (in the loaded range), shown in the same list as project shoots.
  // An event that is clearly the same shoot as a project (same day, title contains the project name) is listed once.
  const sameShoot = (e: CalEvent) => upcoming.some(r => r.data.shootDate!.slice(0, 10) === (e.allDay ? e.start : dayOf(e.start)) && e.summary.toLowerCase().includes(r.data.title.toLowerCase()));
  const upcomingEvents = visible.filter(e => (e.allDay ? e.start : dayOf(e.start)) >= today && !sameShoot(e));
  const upcomingCount = upcoming.length + upcomingEvents.length;
  const sortKeyOf = (iso: string) => (iso.length > 10 ? new Date(iso).toLocaleString("sv-SE", { timeZone: "Asia/Jakarta" }).replace(" ", "T") : iso);
  const upcomingList = [...upcoming.map(r => ({ key: r.data.shootDate!, row: r as Row | null, ev: null as CalEvent | null })), ...upcomingEvents.map(e => ({ key: e.allDay ? e.start : sortKeyOf(e.start), row: null as Row | null, ev: e as CalEvent | null }))].sort((a, b) => a.key.localeCompare(b.key));
  const shift = (d: number) => setMonth(({ y, m }) => { const t = new Date(y, m + d, 1); return { y: t.getFullYear(), m: t.getMonth() }; });

  return <div className="module-page sc">
    <div className="sc-bar">
      <div className="cx-monthnav"><button className="cx-icon" onClick={() => shift(-1)} aria-label="Bulan sebelumnya"><ChevronLeft size={18} /></button><h3>{MONTHS[month.m]} {month.y}</h3><button className="cx-icon" onClick={() => shift(1)} aria-label="Bulan berikutnya"><ChevronRight size={18} /></button><button className="outline-button" onClick={() => setMonth({ y: now.getFullYear(), m: now.getMonth() })}>Hari ini</button>{loadingCal && <Loader2 size={16} className="lg-spin" />}</div>
      <button className="primary-button" onClick={() => openNew()}><Plus size={16} /> Shoot baru</button>
    </div>
    <section className="panel sc-upcoming sc-upcoming-top">
          <h3>Jadwal mendatang <span className="muted-chip">{upcomingCount}</span></h3>
          {!rows ? <p className="x-empty">Memuat…</p> : !upcomingList.length ? <p className="x-empty">Belum ada jadwal mendatang.</p> : upcomingList.map(({ row: r, ev }) => { if (ev) return <div key={ev.accountId + ev.id} className="sc-row"><button className="sc-row-main" onClick={() => setPicked(ev)}><b>{whenOf(ev)}</b><span><i className="sc-dot" style={{ background: ev.color }} />{ev.summary}</span>{ev.location ? <small><MapPin size={11} /> {ev.location}</small> : <small>{ev.email}</small>}</button><div className="sc-row-side"><em className="sc-gcal">Google</em></div></div>; if (!r) return null; const s = sync[r.id]; const stale = s?.eventId && s.start !== r.data.shootDate; return <div key={r.id} className="sc-row">
            <button className="sc-row-main" onClick={() => openGallery(r.id)}><b>{fmtShoot(r.data.shootDate)}</b><span>{r.data.title}</span><small>{r.data.client?.contact ?? r.data.client?.company ?? ""}{s?.location ? <> · <MapPin size={11} /> {s.location}</> : null}</small></button>
            <div className="sc-row-side">{r.data.shootConfirmedAt && <em className="sc-confirmed" title="DP lunas"><Check size={12} /> Terkonfirmasi</em>}<em className={`dl-phase ${PHASE_CLASS[r.data.phase]}`}>{PHASE_SHORT[r.data.phase]}</em>
              {accounts.length > 0 && (s?.eventId && !stale ? <a className="sc-synced" href={s.link} target="_blank" rel="noreferrer" title={s.email}><Check size={12} /> Calendar</a> : <button className="cx-link" disabled={busy === r.id} onClick={() => sendRow(r)}>{busy === r.id ? <Loader2 size={12} className="lg-spin" /> : stale ? <RefreshCw size={12} /> : <Plus size={12} />} {stale ? "Perbarui" : "Ke Calendar"}</button>)}</div>
          </div>; })}
    </section>
    <div className="sc-layout">
      <section className="panel sc-cal">
        <div className="cx-grid">{DAYS.map(d => <b key={d} className="cx-dow">{d}</b>)}
          {monthGrid(month.y, month.m).map((d, i) => { const list = d ? byDay.get(d) ?? [] : []; return <div key={i} className={`cx-day ${!d ? "pad" : ""} ${d === today ? "today" : ""}`}>
            {d && <><button className="cx-daynum" onClick={() => openNew(d)} aria-label={`Shoot baru ${d}`}>{Number(d.slice(8))}<Plus size={12} /></button>
              {list.slice(0, 3).map(x => <button key={x.key} className={`sc-ev ${x.kind}`} style={{ "--c": x.color } as React.CSSProperties} onClick={x.onClick} title={`${x.time} ${x.label}`}>{x.time && <i>{x.time}</i>}<span>{x.kind === "shoot" ? "📷 " : ""}{x.label}</span></button>)}
              {list.length > 3 && <small className="cx-more">+{list.length - 3} lagi</small>}</>}
          </div>; })}
        </div>
        {calErrors.map(e => <p key={e.email + e.error} className="x-error">{e.email ? `${e.email}: ` : ""}{e.error}</p>)}
      </section>
      <aside className="sc-side">
        <section className="panel sc-accounts">
          <h3><CalendarDays size={17} /> Google Calendar</h3>
          {accounts.map(a => <div key={a.id} className="sc-acct"><i style={{ background: a.color }} /><span><b>{a.email}</b>{a.is_default ? <small><Star size={11} /> default untuk shoot baru</small> : <button className="cx-link" onClick={() => makeDefault(a)}>Jadikan default</button>}</span>
            <button className="cx-icon" onClick={() => setHidden(h => h.includes(a.id) ? h.filter(x => x !== a.id) : [...h, a.id])} aria-label={hidden.includes(a.id) ? "Tampilkan" : "Sembunyikan"}>{hidden.includes(a.id) ? <EyeOff size={15} /> : <Eye size={15} />}</button>
            {isAdmin && <button className="cx-icon" onClick={() => disconnect(a)} aria-label={`Lepas ${a.email}`}><Trash2 size={14} /></button>}</div>)}
          {!accounts.length && <p className="cx-hint">Belum ada akun. Hubungkan satu atau beberapa akun Google (mis. akun project dan akun pribadi); event-nya tampil di kalender ini dan shoot baru bisa langsung masuk ke kalender akun pilihan.</p>}
          {isAdmin && (hasClient ? <button className="outline-button cx-wide" disabled={busy === "connect"} onClick={connect}><Link2 size={15} /> {accounts.length ? "Tambah akun Google" : "Hubungkan Google Calendar"}</button>
            : <div className="sc-setup"><b>Sekali saja: siapkan OAuth Google</b><ol><li>Google Cloud Console → aktifkan <i>Google Calendar API</i>.</li><li>OAuth consent screen → External → tambahkan email Anda sebagai Test user (atau Publish).</li><li>Credentials → OAuth client ID → Web application. Authorized redirect URI:</li></ol><div className="ad-copy"><code>{REDIRECT}</code><button className="cx-link" onClick={() => navigator.clipboard?.writeText(REDIRECT).then(() => notify("Redirect URI disalin."))}><Copy size={13} /> Salin</button></div><p className="cx-hint">Simpan Client ID &amp; Secret di Settings → AI &amp; Models.</p></div>)}
        </section>
      </aside>
    </div>

    {picked && <div className="modal-backdrop" onClick={() => setPicked(null)}><div className="quick-modal sc-detail" role="dialog" aria-label={picked.summary} onClick={e => e.stopPropagation()}>
      <button className="modal-close" onClick={() => setPicked(null)} aria-label="Tutup"><X size={18} /></button>
      <div className="sc-detail-head"><i style={{ background: picked.color }} /><div><h2>{picked.summary}</h2><p>{whenOf(picked)}</p></div></div>
      <dl className="sc-detail-list">
        {picked.location && <><dt><MapPin size={15} /></dt><dd><a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(picked.location)}`} target="_blank" rel="noreferrer">{picked.location}</a></dd></>}
        {picked.meet && <><dt><Link2 size={15} /></dt><dd><a href={picked.meet} target="_blank" rel="noreferrer">Gabung Google Meet</a></dd></>}
        {(picked.guests ?? 0) > 0 && <><dt><Users size={15} /></dt><dd>{picked.guests} tamu diundang</dd></>}
        <dt><CalendarDays size={15} /></dt><dd>{picked.email}</dd>
      </dl>
      {picked.description && <p className="sc-detail-desc">{picked.description}</p>}
      <div className="cp-modal-actions">
        {picked.link && <a className="outline-button" href={picked.link} target="_blank" rel="noreferrer">Buka di Google Calendar</a>}
        <button className="primary-button" onClick={() => { const e = picked; const d = e.allDay ? e.start : dayOf(e.start); const t = e.allDay ? "10:00" : jkt(e.start, { hour: "2-digit", minute: "2-digit", hour12: false }).replace(".", ":"); const hours = e.allDay ? 2 : Math.max(0.5, Math.round(((Date.parse(e.end) - Date.parse(e.start)) / 36e5) * 2) / 2); setPicked(null); const loc = (e.location ?? "").trim(); setNewInit({ title: e.summary.replace(/^\[[^\]]*\]\s*/, ""), shootDate: `${d}T${t}`, hours, mapsUrl: mapsLink(loc), notes: [loc && !mapsLink(loc) ? `Lokasi: ${loc}` : "", e.description ?? ""].filter(Boolean).join("\n"), account: "" }); }}><Plus size={15} /> Jadikan shoot</button>
      </div>
    </div></div>}
    {newInit && <NewGalleryModal init={newInit} onClose={() => setNewInit(null)} onCreated={() => { setNewInit(null); loadBase(); loadEvents(); }} />}
  </div>;
}


/** Several emails in one field: Enter, comma or space adds one; click a chip to remove it. */
