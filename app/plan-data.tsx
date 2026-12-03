"use client";

// Campaign/content model shared by Content Plan, Production Studio, the agent pipeline and the dashboard.
import { readStored, useStored, writeStored } from "./lib/store";

/** One storyboard row: a video scene or a carousel slide. */
export type Scene = { label: string; visual: string; text: string; audio: string; image?: string; sec?: number; note?: string; sub?: string; tags?: string[]; assetId?: string };
/** A file that stays in Google Drive; only its link is stored. */
export type AssetRef = { id: string; name: string; url: string; thumb: string; kind: string };
export type CampaignContent = {day:number;date:string;title:string;format:"Reels"|"Carousel"|"Feed";status:string;caption:string;cta:string;publishDate:string;scenes:string[];untitled?:boolean;hashtags?:string;production?:string;productionPlan?:string;schedule?:string;board?:Scene[];assets?:AssetRef[];publishOn?:string;concept?:string;duration?:string;style?:string;objective?:string;refs?:import("./lib/brief").RefLink[];thumb?:string};
export type CampaignKind = "personal" | "business" | "property";
export type CampaignData = {id:string;account:string;name:string;period:string;goal:string;cover:string;items:CampaignContent[];kind?:CampaignKind;brief?:string;target?:number;archived?:boolean;start?:string;end?:string;goals?:string[];stock?:import("./lib/stock").CampaignStock};
export const DEFAULT_ACCOUNTS=["Alvian","FORIOR","Intragama Villa"];
/** Batch goals; older batches stored one goal string. */
export const goalsOf = (c: Pick<CampaignData, "goal" | "goals">) => c.goals?.length ? c.goals : c.goal ? [c.goal] : [];
export function escHtml(v:string){return v.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]||c));}
export function campaignHtml(d:CampaignData){
 const cards=d.items.map(x=>`<article><small>CONTENT ${String(x.day).padStart(2,"0")} / ${d.items.length} · ${escHtml(x.date)} · ${escHtml(x.format)}</small><h2>${escHtml(x.title)}</h2><p><b>Tujuan:</b> ${escHtml(x.objective ?? "-")} · <b>Status:</b> ${escHtml(x.status)}</p><p><b>Caption</b><br>${escHtml(x.caption)}</p><p><b>CTA</b><br>${escHtml(x.cta)}</p><p><b>Storyboard</b><br>${x.scenes.map(escHtml).join(" · ")}</p></article>`).join("");
 return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(d.name)} — FORIOR Content Plan</title><style>*{box-sizing:border-box}body{margin:0;background:#f7f4fc;color:#30243e;font:15px/1.6 Arial,sans-serif}.wrap{max-width:1040px;margin:auto;padding:36px 22px}.hero{padding:32px;border-radius:18px;background:linear-gradient(110deg,#302145,#68458f 65%,#9870d2);color:white}.hero small{letter-spacing:1px}.hero h1{font-size:32px;margin:10px 0}.stats{display:flex;gap:10px;margin:18px 0}.stats span{padding:10px 14px;border:1px solid #e8e0f0;border-radius:10px;background:white}article{padding:22px;margin:12px 0;border:1px solid #e8e0f0;border-radius:13px;background:white;break-inside:avoid}article small{color:#8050d8;font-weight:bold}h2{font-size:20px;margin:7px 0 12px}article p{font-size:13px;color:#665b71;margin:9px 0}.foot{margin-top:24px;color:#94899f;font-size:12px}@media print{body{background:white}.wrap{padding:0 10px}.hero{print-color-adjust:exact;-webkit-print-color-adjust:exact}article{break-inside:avoid}}</style></head><body><main class="wrap"><header class="hero"><small>${escHtml(d.account)} · ${escHtml(d.period)}</small><h1>${escHtml(d.name)}</h1><p>${escHtml(d.goal)} · ${d.items.length} content plans</p></header><div class="stats"><span><b>${d.items.length}</b> content plans</span><span><b>${d.items.filter(x=>x.format==="Reels").length}</b> Reels</span><span><b>${d.items.filter(x=>x.format==="Carousel").length}</b> Carousel</span></div>${cards}<div class="foot">FORIOR Workspace · Shared campaign content plan</div></main></body></html>`;
}
/** Printable storyboard for one content item (PDF via the browser's print dialog). */
export function storyboardHtml(c: CampaignData, x: CampaignContent) {
  const video = x.format === "Reels";
  let t = 0;
  const secOf = (s: Scene) => { if (s.sec && s.sec > 0) return s.sec; const m = /(\d+)\s*(?:-|–)\s*(\d+)/.exec(s.label); return m && +m[2] > +m[1] ? +m[2] - +m[1] : 3; };
  const clock = (n: number) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
  const cards = (x.board ?? []).map((s, i) => { const start = t; t += secOf(s); return `<article><div class="img" style="${s.image ? `background-image:url('${escHtml(s.image)}')` : ""}"><b>${String(i + 1).padStart(2, "0")}</b>${video ? `<span>${clock(start)} – ${clock(t)}</span>` : ""}</div><div><h3>${escHtml(s.label)}</h3><p><i>Shot</i>${escHtml(s.visual)}</p>${s.text ? `<p><i>Teks</i>${escHtml(s.text)}</p>` : ""}${s.audio ? `<p><i>VO</i>${escHtml(s.audio)}</p>` : ""}${s.note ? `<p><i>Catatan</i>${escHtml(s.note)}</p>` : ""}</div></article>`; }).join("");
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>${escHtml(x.title)} — Storyboard</title><style>*{box-sizing:border-box}body{margin:0;font:13px/1.5 Arial,sans-serif;color:#241a38;background:#fff}.wrap{max-width:1100px;margin:auto;padding:28px}header{display:flex;justify-content:space-between;gap:20px;align-items:flex-end;border-bottom:2px solid #8756e8;padding-bottom:14px}small{color:#8756e8;font-weight:bold;letter-spacing:1px}h1{margin:6px 0;font-size:26px}.meta{color:#766d89}.concept{margin:16px 0;padding:12px 16px;background:#f5f0fd;border-radius:10px}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}article{display:grid;grid-template-columns:${video ? "96px" : "110px"} 1fr;gap:10px;border:1px solid #e8e0f4;border-radius:12px;padding:10px;break-inside:avoid}.img{position:relative;aspect-ratio:${video ? "9/16" : "4/5"};border-radius:8px;background:#e9e1f7 center/cover}.img b{position:absolute;top:6px;left:6px;background:#8756e8;color:#fff;border-radius:6px;padding:1px 6px;font-size:11px}.img span{position:absolute;bottom:6px;left:6px;background:rgba(0,0,0,.6);color:#fff;border-radius:6px;padding:1px 6px;font-size:10px}h3{margin:0 0 4px;font-size:14px}p{margin:3px 0;font-size:11.5px}p i{display:block;font-style:normal;font-weight:bold;color:#8756e8;font-size:10px;text-transform:uppercase}footer{margin-top:18px;color:#998fab;font-size:11px}@media print{.wrap{padding:0}.img{print-color-adjust:exact;-webkit-print-color-adjust:exact}}</style></head><body><main class="wrap"><header><div><small>${escHtml(c.account)} · ${escHtml(c.name)}</small><h1>${escHtml(x.title)}</h1><div class="meta">${escHtml(x.format)}${video ? ` · ± ${t} detik` : ` · ${(x.board ?? []).length} slide`}${x.publishDate ? ` · tayang ${escHtml(x.publishDate)}` : ""}</div></div><div class="meta">${escHtml(x.objective ?? "")}</div></header>${x.concept ? `<div class="concept"><b>Konsep</b><br>${escHtml(x.concept)}</div>` : ""}<div class="grid">${cards}</div>${x.production ? `<div class="concept"><b>Catatan produksi</b><br>${escHtml(x.production).replace(/\n/g, "<br>")}</div>` : ""}<footer>FORIOR Workspace · Storyboard</footer></main></body></html>`;
}
export function PublicCampaignPage({data}:{data:CampaignData}){
 return <main className="public-campaign-page"><div className="public-campaign-wrap"><header className="public-campaign-hero"><span>{data.account} · {data.period}</span><h1>{data.name}</h1><p>{data.goal} · {data.items.length} content plans</p></header><div className="public-campaign-stats"><b>{data.items.length}<small>Content plans</small></b><b>{data.items.filter(x=>x.format==="Reels").length}<small>Reels</small></b><b>{data.items.filter(x=>x.format==="Carousel").length}<small>Carousel</small></b></div><div className="public-campaign-list">{data.items.map(x=><article key={x.day}><span>CONTENT {String(x.day).padStart(2,"0")} / {data.items.length} · {x.date} · {x.format}</span><h2>{x.title}</h2><div className="public-campaign-fields"><p><b>Tujuan</b>{x.objective ?? "-"}</p><p><b>Status</b>{x.status}</p></div><p><b>Caption</b>{x.caption}</p><p><b>CTA</b>{x.cta}</p><p><b>Storyboard</b>{x.scenes.join(" · ")}</p></article>)}</div><footer>Shared without login · FORIOR Workspace</footer></div></main>;
}

/** Per-client brand guide: feeds AI prompts and the carousel editor. All fields optional. */
export type BrandKit = { name?: string; handle?: string; logo?: string; accent?: string; dark?: string; light?: string; font?: "serif" | "sans"; tone?: string; audience?: string; pillars?: string; references?: string; dos?: string; donts?: string };
export type PlanState = { accounts: string[]; campaigns: (CampaignData & { auto?: boolean })[]; brandKits?: Record<string, BrandKit> };
/** A workspace with no saved plan starts empty (demo campaigns were removed with the workspace split). */
export const DEFAULT_PLAN: PlanState = { accounts: DEFAULT_ACCOUNTS, campaigns: [] };
export const usePlan = () => useStored<PlanState>("plan", DEFAULT_PLAN);
export const readPlan = () => readStored<PlanState>("plan", DEFAULT_PLAN);

/** Brief fields the app no longer uses; dropped on every save so old copies in a browser never write them back. */
const DROPPED = ["hook", "message", "goal", "visualDirection", "pillar", "assetNeeds"];
const clean = <C extends { items: CampaignContent[] }>(c: C): C => ({ ...c, items: c.items.map(x => { if (!DROPPED.some(k => k in x)) return x; const y: Record<string, unknown> = { ...x }; DROPPED.forEach(k => delete y[k]); return y as CampaignContent; }) });
export function patchItem(campaignId: string, day: number, patch: Partial<CampaignContent>) {
  writeStored<PlanState>("plan", old => ({ ...old, campaigns: old.campaigns.map(c => clean(c.id === campaignId ? { ...c, items: c.items.map(x => (x.day === day ? { ...x, ...patch } : x)) } : c)) }), DEFAULT_PLAN);
}
export function patchCampaign(campaignId: string, fn: (c: PlanState["campaigns"][number]) => PlanState["campaigns"][number]) {
  writeStored<PlanState>("plan", old => ({ ...old, campaigns: old.campaigns.map(c => clean(c.id === campaignId ? fn(c) : c)) }), DEFAULT_PLAN);
}

/** Account default for a new campaign; the owner can change it per campaign. */
export const defaultKind = (account: string): CampaignKind => (account === "Alvian" ? "personal" : account === "FORIOR" ? "business" : "property");

