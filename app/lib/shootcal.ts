// A project's shoot as a Google Calendar event. Shared by Jadwal Shoot, the new-project form and Edit detail.
// The project ↔ event link lives in workspace state ("shootSync", mirrored to Supabase by cloud.ts), not in the
// gallery, which clients can read.
import { readCloud, supabase } from "./cloud";
import { readStored, writeStored } from "./store";
import { galleryLink } from "../delivery";
import { mapsLink, type Gallery } from "../../supabase/functions/gallery/delivery";

export type ShootSync = { accountId: string; email: string; eventId: string; start: string; hours: number; location: string; link: string; guests?: string[]; page?: string };
export type ShootRow = { id: string; data: Gallery };

export async function gcal<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke("gcal", { body: { action, workspaceId: readCloud().workspaceId, ...payload } });
  if (error) { let d: { error?: string } = {}; try { d = await (error as { context?: Response }).context?.json(); } catch { /* not JSON */ } throw new Error(d.error ?? error.message); }
  return data as T;
}

export const shootSyncOf = (id: string): ShootSync | undefined => readStored<Record<string, ShootSync>>("shootSync", {})[id];
export const setShootSync = (id: string, s: ShootSync) => writeStored<Record<string, ShootSync>>("shootSync", o => ({ ...o, [id]: s }), {});

/** The workspace's default Google account id, or "" when none is connected. */
export async function defaultCalendarAccount(): Promise<string> {
  const { data } = await supabase.from("gcal_accounts").select("id, is_default").eq("workspace_id", readCloud().workspaceId ?? "").order("created_at");
  return (data?.find(a => a.is_default) ?? data?.[0])?.id ?? "";
}

/** Creates or updates the shoot's event. `guests` are new invitations only: Google keeps existing guests on update. */
export async function pushShoot(r: ShootRow, accountId: string, extra: { hours?: number; location?: string; guests?: string[] } = {}) {
  const prev = shootSyncOf(r.id), g = r.data;
  if (!g.shootDate) throw new Error("Project ini belum punya jadwal shoot.");
  const hours = extra.hours ?? prev?.hours ?? 2, location = extra.location ?? (mapsLink(g.mapsUrl) || prev?.location || g.city || ""), guests = [...new Set([...(prev?.guests ?? []), ...(extra.guests ?? [])])];
  const link = galleryLink(g.slug);
  const res = await gcal<{ eventId: string; link: string; email: string; accountId: string }>("upsert", {
    accountId, eventId: prev?.accountId === accountId ? prev.eventId || undefined : undefined, start: g.shootDate.slice(0, 16), hours, location, guests: extra.guests ?? [],
    summary: `📷 Shoot · ${g.title}`, description: [g.client?.company && `Klien: ${g.client.company}`, g.client?.contact && `PIC: ${g.client.contact}`, g.client?.whatsapp && `WA: ${g.client.whatsapp}`, g.client?.email && `Email: ${g.client.email}`, g.selectionLimit ? `Kuota edit: ${g.selectionLimit} foto` : "", g.plan?.details, `Halaman project: ${link}`].filter(Boolean).join("\n")
  });
  setShootSync(r.id, { accountId: res.accountId, email: res.email, eventId: res.eventId, start: g.shootDate, hours, location, link: res.link, page: link, ...(guests.length ? { guests } : {}) });
  return res;
}

/** The client's email as a new invitation, unless they were already invited. */
export const clientGuest = (g: Gallery, prev?: ShootSync) => { const e = (g.client?.email ?? "").trim().toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && !prev?.guests?.includes(e) ? [e] : []; };
