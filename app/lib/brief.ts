// Simple content brief: title + goal drive everything else. Pure helpers, unit-tested.

/** Goals offered as chips on a content brief. */
export const BRIEF_GOALS = ["Awareness", "Engagement", "Bookings", "Lead generation", "Edukasi"];

/** The call to action that fits a goal (matched loosely, so campaign goals like "Sales conversion" work too). */
export function ctaFor(goal?: string): string {
  const g = (goal ?? "").toLowerCase();
  if (g.includes("book")) return "Cek ketersediaan & booking via link di bio.";
  if (g.includes("lead") || g.includes("sales") || g.includes("konversi")) return "DM kami untuk info & harga.";
  if (g.includes("engag")) return "Tulis pendapatmu di komentar & simpan postingan ini.";
  if (g.includes("edukasi") || g.includes("educ")) return "Simpan untuk referensi nanti.";
  if (g.includes("aware") || g.includes("brand")) return "Follow untuk inspirasi lainnya.";
  return "";
}

export type RefLink = { url: string; platform: "Instagram" | "TikTok"; label: string };
/** A pasted Instagram / TikTok link → a reference card; null for anything else. */
export function parseRef(raw: string): RefLink | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.replace(/^www\.|^m\./, ""), parts = u.pathname.split("/").filter(Boolean);
  const url = `https://${u.hostname}${u.pathname}`;
  if (host === "instagram.com" || host === "instagr.am") {
    const kind = { reel: "Reel", reels: "Reel", p: "Post", tv: "Video", stories: "Story" }[parts[0] ?? ""];
    return { url, platform: "Instagram", label: kind ? (parts[0] === "stories" && parts[1] ? `@${parts[1]} · Story` : kind) : parts[0] ? `@${parts[0]}` : "Instagram" };
  }
  if (host === "tiktok.com" || host.endsWith(".tiktok.com")) {
    const handle = parts.find(p => p.startsWith("@"));
    return { url, platform: "TikTok", label: handle ? `${handle}${parts.includes("video") ? " · Video" : parts.includes("photo") ? " · Foto" : ""}` : "TikTok" };
  }
  return null;
}

/** Caption and hashtags shown as one text: the caption, a blank line, then the hashtags. */
export const joinCaption = (caption: string, hashtags?: string) => [caption.trim(), (hashtags ?? "").trim()].filter(Boolean).join("\n\n");
/** Splits that text back: trailing lines made only of #tags become the hashtags. */
export function splitCaption(text: string): { caption: string; hashtags: string } {
  const lines = text.split("\n");
  let i = lines.length;
  while (i > 0 && (lines[i - 1].trim() === "" || /^(#[\p{L}\p{N}_]+\s*)+$/u.test(lines[i - 1].trim()))) i--;
  const tags = lines.slice(i).join(" ").trim().replace(/\s+/g, " ");
  return { caption: lines.slice(0, i).join("\n").trimEnd(), hashtags: tags };
}
