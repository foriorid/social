// Shared by the public client pages (/quote/<slug>/ and /dokumen/<slug>/). Server only.
import { createHash } from "node:crypto";
import { PRINT_SCRIPT } from "./quote";

export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://ojfezodyjvlzexxqbgak.supabase.co";
export const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "sb_publishable_UVGsfzjQRv9mbBPdOOgAnQ_RhQdbL0R";
export const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
// Link previews (WhatsApp, Facebook, Telegram…) fetch the page too; they are not the client opening it.
export const BOT = /bot|crawl|spider|preview|facebookexternalhit|whatsapp|telegram|slack|discord|twitter|skype|curl|wget|headless/i;

const BASE = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow" };
// Uploaded HTML shares this domain with the logged-in Hub, so it must not run any code here.
export const UPLOADED = { ...BASE, "Content-Security-Policy": "default-src 'none'; img-src https: data:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; form-action 'none'; frame-ancestors 'none'; base-uri 'none'" };
// Builder pages: Hub's own template; the only script allowed is the PDF button, pinned by its hash.
export const BUILT = { ...BASE, "Content-Security-Policy": `default-src 'none'; img-src https: data:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'sha256-${createHash("sha256").update(PRINT_SCRIPT).digest("base64")}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'` };

export const page = (status: number, title: string, line: string) => new Response(
  `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>`
  + `<style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;color:#222}div{text-align:center;padding:24px}</style></head>`
  + `<body><div><h1>${title}</h1><p>${line}</p></div></body></html>`,
  { status, headers: UPLOADED }
);

export const rpc = (fn: string, body: unknown, ms: number) => fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
  method: "POST", headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, "Content-Type": "application/json" },
  body: JSON.stringify(body), signal: AbortSignal.timeout(ms), cache: "no-store"
});
