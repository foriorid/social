// Google Calendar helpers shared by the gcal Edge Function and the app. Pure (Web Crypto only), unit-tested.

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
// drive.file only reaches files this app created: enough for the backup folder, and not a "restricted" scope.
export const SCOPES = `openid email https://www.googleapis.com/auth/calendar.events ${DRIVE_SCOPE}`;
/** Storage object → one flat Drive file name, e.g. "payment-proofs__ws__gal__x.jpg". */
export const backupFileName = (bucket: string, path: string) => `${bucket}__${path.replace(/\//g, "__")}`;
/** Folder name for one backup run, in Jakarta time: "2026-12-07 14.05". */
export const backupStamp = (d = new Date()) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 16).replace("T", " ").replace(":", ".");
export const TZ = "Asia/Jakarta";

export type CalEvent = { id: string; accountId: string; email: string; color: string; summary: string; start: string; end: string; allDay: boolean; location: string; link: string; description?: string; meet?: string; guests?: number };
/** Google descriptions may hold simple HTML; keep readable text only. */
export const plainText = (v: unknown) => String(v ?? "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li)>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\n{3,}/g, "\n\n").trim().slice(0, 2000);
export type ShootInput = { summary: string; description?: string; location?: string; start: string; hours: number; guests?: string[] };
export const isEmail = (v: string) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(v) && v.length <= 200;

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), c => c.charCodeAt(0));
async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data))));
}

/** OAuth `state`: who is connecting, where to return, expiry; signed so the callback can trust it. */
export async function signState(p: { ws: string; uid: string; ret: string }, secret: string, now = Date.now()): Promise<string> {
  const body = b64url(new TextEncoder().encode(JSON.stringify({ ...p, exp: now + 10 * 60_000 })));
  return `${body}.${await hmac(secret, body)}`;
}
export async function readState(state: string, secret: string, now = Date.now()): Promise<{ ws: string; uid: string; ret: string } | null> {
  const [body, sig] = state.split(".");
  if (!body || !sig || (await hmac(secret, body)) !== sig) return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    if (typeof p.exp !== "number" || p.exp < now || !/^https:\/\/[^\s]+$/.test(p.ret)) return null;
    return { ws: String(p.ws), uid: String(p.uid), ret: String(p.ret) };
  } catch { return null; }
}

/** Workspace named in a state, before checking it (to know which OAuth client signed it). */
export function peekState(state: string): string {
  try { return String(JSON.parse(new TextDecoder().decode(fromB64url(state.split(".")[0] ?? ""))).ws ?? ""); } catch { return ""; }
}

/** Email inside Google's id_token (received straight from Google's token endpoint over TLS). */
export function emailOf(idToken: string): string {
  try { return String(JSON.parse(new TextDecoder().decode(fromB64url(idToken.split(".")[1] ?? ""))).email ?? ""); } catch { return ""; }
}

const pad = (n: number) => String(n).padStart(2, "0");
/** "YYYY-MM-DDTHH:mm" + hours → local end time (no time-zone math; Google gets the zone separately). */
export function addHours(local: string, hours: number): string {
  const [d, t = "10:00"] = local.split("T"), [y, mo, da] = d.split("-").map(Number), [h, mi] = t.split(":").map(Number);
  const x = new Date(Date.UTC(y, mo - 1, da, h, mi) + Math.round(hours * 60) * 60_000);
  return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}T${pad(x.getUTCHours())}:${pad(x.getUTCMinutes())}`;
}

/** Google Calendar event body for a shoot. */
export function eventBody(s: ShootInput, tz = TZ) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s.start)) throw new Error("Tanggal/jam shoot tidak valid.");
  const hours = Math.min(24, Math.max(0.5, Number(s.hours) || 2));
  const guests = [...new Set((s.guests ?? []).map(g => g.trim().toLowerCase()).filter(isEmail))].slice(0, 10);
  return {
    ...(guests.length ? { attendees: guests.map(email => ({ email })) } : {}),
    summary: s.summary.slice(0, 200) || "Shoot FORIOR",
    description: (s.description ?? "").slice(0, 4000),
    location: (s.location ?? "").slice(0, 300),
    start: { dateTime: `${s.start}:00`, timeZone: tz },
    end: { dateTime: `${addHours(s.start, hours)}:00`, timeZone: tz },
    reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 24 * 60 }, { method: "popup", minutes: 120 }] }
  };
}

/** Google event → the shape the app shows. All-day events keep their date; timed ones keep the offset time. */
export function fromGoogle(e: Record<string, any>, acct: { id: string; email: string; color: string }): CalEvent | null {
  if (!e?.id || e.status === "cancelled") return null;
  const allDay = !!e.start?.date;
  return { id: String(e.id), accountId: acct.id, email: acct.email, color: acct.color, summary: String(e.summary ?? "(tanpa judul)"), start: String(e.start?.dateTime ?? e.start?.date ?? ""), end: String(e.end?.dateTime ?? e.end?.date ?? ""), allDay, location: String(e.location ?? ""), link: String(e.htmlLink ?? ""), description: plainText(e.description), meet: String(e.hangoutLink ?? e.conferenceData?.entryPoints?.find((p: { entryPointType?: string; uri?: string }) => p.entryPointType === "video")?.uri ?? ""), guests: Array.isArray(e.attendees) ? e.attendees.length : 0 };
}

/** Local calendar day (YYYY-MM-DD, Asia/Jakarta) of an event start. */
export function dayOf(start: string, tz = TZ): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(start)) return start;
  const d = new Date(start);
  if (Number.isNaN(d.getTime())) return start.slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** "Add to my calendar" for a client: a Google Calendar template link and an .ics file (Apple/Outlook). Jakarta is UTC+7 all year. */
export function addToCalendar(s: { title: string; start: string; hours?: number; location?: string; details?: string }) {
  const start = s.start.slice(0, 16), end = addHours(start, s.hours ?? 2), stamp = (local: string) => addHours(local, -7).replace(/[-:]/g, "") + "00Z";
  const google = `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: "TEMPLATE", text: s.title, dates: `${stamp(start)}/${stamp(end)}`, details: s.details ?? "", location: s.location ?? "" })}`;
  const esc = (t: string) => t.replace(/([\;,])/g, "\\$1").replace(/\n/g, "\\n");
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//FORIOR//Shoot//ID", "BEGIN:VEVENT", `UID:${stamp(start)}-${encodeURIComponent(s.title).slice(0, 40)}@forior.id`, `DTSTAMP:${stamp(start)}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`, `SUMMARY:${esc(s.title)}`, `LOCATION:${esc(s.location ?? "")}`, `DESCRIPTION:${esc(s.details ?? "")}`, "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Pemotretan besok", "TRIGGER:-P1D", "END:VALARM", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  return { google, ics };
}
