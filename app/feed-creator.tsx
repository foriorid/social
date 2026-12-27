"use client";

// SOSMED › Feed Creator: one photo, or up to 10 as a carousel. Text on a photo for Instagram without changing the photo:
// "Asli" keeps its size and shape; an Instagram ratio only crops (never enlarges). AI Magic uses the
// workspace's Claude key on the server (creator-api), so no key lives in the browser.
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, FilePlus2, Paintbrush, Images, AlignCenter, AlignLeft, AlignRight, Bold, ChevronDown, Download, Eye, EyeOff, ImagePlus, Loader2, Redo2, RefreshCw, Send, Sparkles, Trash2, Undo2 } from "lucide-react";
import { askAIDocs, AiSetupError } from "./lib/ai";
import { notify, useCloud } from "./modules";
import { confirmDialog } from "./lib/confirm";
import { listFeed, photoOf, removeFeed, saveFeed, slidesOf, type FeedItem } from "./lib/feedhistory";
import { sendToKonten } from "./konten";
import { fitsFeed } from "../supabase/functions/ig-publish/publish";
import { STOCK, stockUrl } from "./lib/photos";
import { download, PhotoPicker } from "./photo-picker";
import { patchItem, readPlan, type Scene } from "./plan-data";
import { alignSlides, MAX_SLIDES, sameLook, sceneText, SLIDE_PRESETS, structureTexts, takeHandoff, toScenes, type Handoff } from "./lib/slides";
import "./lib/feedtpl"; // registers the Hospitality and Luxury templates
import { templateFonts } from "./lib/feedtpl";
import { applyPreset, applyTemplate, TEMPLATES, type Template, BASE_WEIGHT, cropRect, cssFont, DEFAULT_DESIGN, drawFeed, FONTS, fontUrl, normalizeDesign, outputSize, placeAt, positionPreset, PRESETS, snap, type Align, type Divider, type ElStyle, type FeedDesign, type Field, type Ratio } from "./lib/feedtext";

type Photo = { url: string; blob: Blob; name: string; img: HTMLImageElement; w: number; h: number; small: HTMLCanvasElement };
type Slide = { id: string; photo: Photo; d: FeedDesign; scene?: Scene };
type Idea = { headline: string; body: string; tagline: string };
const DRAFT_KEY = "forior-feed-draft";
const LIMIT: Record<Field, number> = { headline: 60, body: 120, tagline: 40, handle: 30 };
const LABEL: Record<Field, string> = { headline: "Judul", body: "Deskripsi", tagline: "Tagline", handle: "Akun Instagram" };
const RATIOS: [Ratio, string][] = [["asli", "Asli"], ["4:5", "Feed 4:5"], ["1:1", "1:1"], ["3:4", "3:4"], ["9:16", "Story 9:16"]];
const COLORS = ["#FFFFFF", "#FFF8F0", "#EADBC8", "#C9A86A", "#111111"];
const DIVIDERS: [Divider, string][] = [["leaf", "❦"], ["line", "•"], ["sparkle", "✦"], ["star", "★"], ["none", "Tanpa"]];
const SIZE: Record<Field, [number, number]> = { headline: [24, 140], body: [10, 44], tagline: [9, 36], handle: [10, 36] };
const ALIGNS: [Align, typeof AlignLeft, string][] = [["left", AlignLeft, "kiri"], ["center", AlignCenter, "tengah"], ["right", AlignRight, "kanan"]];
const POS = ["top-left", "top", "top-right", "middle-left", "middle", "middle-right", "bottom-left", "bottom", "bottom-right"];
const POS_LABEL = ["Kiri atas", "Atas", "Kanan atas", "Kiri tengah", "Tengah", "Kanan tengah", "Kiri bawah", "Bawah", "Kanan bawah"];

function loadImage(blob: Blob, name: string): Promise<Photo> {
  const url = URL.createObjectURL(blob);
  return new Promise((res, rej) => { const img = new Image(); img.decoding = "async"; img.onload = () => { const w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, 520 / Math.max(w, h)), small = document.createElement("canvas"); small.width = Math.round(w * k); small.height = Math.round(h * k); small.getContext("2d")!.drawImage(img, 0, 0, small.width, small.height); res({ url, blob, name, img, w, h, small }); }; img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("Foto tidak bisa dibuka.")); }; img.src = url; });
}

/** A ≤1024 px JPEG of the crop, for AI Magic (cheap to send, enough to read the mood). */
async function aiThumb(p: Photo, d: FeedDesign): Promise<string> {
  const { sx, sy, sw, sh } = cropRect(p.w, p.h, d.ratio, d.cropX, d.cropY);
  const k = Math.min(1, 1024 / Math.max(sw, sh)), c = document.createElement("canvas");
  c.width = Math.round(sw * k); c.height = Math.round(sh * k);
  c.getContext("2d")!.drawImage(p.img, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.82).split(",")[1] ?? "";
}

const AI_SYSTEM = `You are the creative director of FORIOR, an interior & architecture photography studio in Indonesia. You write short, elegant English text overlays for Instagram photos of villas, hotels, restaurants and homes. Reply with JSON only.`;
const AI_PROMPT = `Look at this photo and write 4 different text packages for an Instagram overlay.
Rules: headline at most 5 words, at most 2 lines (use \\n); body one line of 6–9 words; tagline 3 words joined by " • ".
Also pick the best look and where the text should sit so it does not cover the subject.
JSON: {"mood":"…","preset":"signature|editorial|sanctuary|minimal|italiana","position":"${POS.join("|")}","packages":[{"headline":"…","body":"…","tagline":"…"}]}`;

/** Collapsible group in the Desain tab; one open at a time keeps the panel short. */
function Group({ title, summary, open, onToggle, children }: { title: string; summary: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return <div className={`fc-group${open ? " open" : ""}`}>
    <button type="button" className="fc-group-head" aria-expanded={open} onClick={onToggle}><b>{title}</b><span>{summary}</span><ChevronDown size={17} /></button>
    {open && <div className="fc-group-body">{children}</div>}
  </div>;
}

/** Font dropdown: the current font on the button, the full list (grouped, each name in its own font) on click. */
function FontPicker({ label, value, onChange }: { label: string; value: string; onChange: (font: string) => void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>("[aria-selected=true]")?.scrollIntoView({ block: "center" });
    const away = (e: Event) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return <div className="fc-font" ref={wrap}>
    <button type="button" className="fc-font-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={`Font ${label}: ${value}`} onClick={() => setOpen(!open)}>
      <span style={{ fontFamily: cssFont(value) }}>{value}</span><ChevronDown size={16} />
    </button>
    {open && <div className="fc-font-list" role="listbox" aria-label={`Font ${label}`} ref={list}>
      {(["Serif", "Sans", "Script"] as const).map(kind => <div key={kind} role="group" aria-label={kind}>
        <div className="fc-font-kind">{kind}</div>
        {FONTS.filter(f => f.kind === kind).map(f => <button key={f.name} type="button" role="option" aria-selected={f.name === value} className={f.name === value ? "on" : ""} style={{ fontFamily: cssFont(f.name) }} onClick={() => { onChange(f.name); setOpen(false); }}>{f.name}</button>)}
      </div>)}
    </div>}
  </div>;
}

/** A template preview drawn with the user's own photo (from a small copy, so 15 previews stay fast). */
function TemplateThumb({ t, d, src, active, onPick, tick }: { t: Template; d: FeedDesign; src: HTMLCanvasElement; active: boolean; onPick: () => void; tick: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = [d.headline, d.body, d.tagline, d.handle, d.label, d.villa, d.big, d.slide, d.ratio, d.cropX, d.cropY, JSON.stringify(d.show), tick].join("|");
  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const { sw, sh } = cropRect(src.width, src.height, d.ratio, d.cropX, d.cropY), w = 240;
    drawFeed(cv, src, src.width, src.height, applyTemplate(d, t), w, Math.round(w * sh / sw));
  }, [key, src, t]); // eslint-disable-line react-hooks/exhaustive-deps
  return <button type="button" className={`fc-tpl${active ? " on" : ""}`} aria-pressed={active} onClick={onPick}><canvas ref={ref} /><span>{t.name}</span></button>;
}

/** Shape of the empty photo area for each ratio ("Asli" follows the photo, so a common landscape stands in). */
const BLANK: Record<Ratio, string> = { asli: "3 / 2", "4:5": "4 / 5", "1:1": "1 / 1", "3:4": "3 / 4", "9:16": "9 / 16" };
/** Stands in for the photo in the template previews until one is picked. */
function blankPhoto() {
  const c = document.createElement("canvas"); c.width = 480; c.height = 320;
  const x = c.getContext("2d")!, g = x.createLinearGradient(0, 0, 480, 320); g.addColorStop(0, "#8d80a8"); g.addColorStop(1, "#3b2f57"); x.fillStyle = g; x.fillRect(0, 0, 480, 320); return c;
}

/** The photo area of a planned slide that has no photo yet. */
const emptySlide = () => new Promise<Blob>((ok, no) => { const c = document.createElement("canvas"); c.width = 1440; c.height = 1800; c.getContext("2d")!.drawImage(blankPhoto(), 0, 0, 1440, 1800); c.toBlob(b => (b ? ok(b) : no(new Error("Browser gagal membuat slide."))), "image/jpeg", 0.8); });
const toBlob = (c: HTMLCanvasElement, type: string, q: number) => new Promise<Blob>((ok, no) => c.toBlob(b => { c.width = c.height = 0; if (b) ok(b); else no(new Error("Browser gagal membuat file. Coba rasio lain atau foto lebih kecil.")); }, type, q));

/** A slide in the strip, drawn from the small copy of its photo. */
function SlideThumb({ s, n, active, tick, onOpen }: { s: Slide; n: number; active: boolean; tick: number; onOpen: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { const { small } = s.photo, { sw, sh } = cropRect(small.width, small.height, s.d.ratio, s.d.cropX, s.d.cropY); if (ref.current) drawFeed(ref.current, small, small.width, small.height, s.d, 160, Math.round(160 * sh / sw)); }, [s, tick]);
  return <button type="button" className={active ? "on" : ""} aria-current={active} aria-label={`Slide ${n}`} onClick={onOpen}><canvas ref={ref} /><i>{n}</i></button>;
}

function HistoryItem({ item, active, onOpen, onRemove }: { item: FeedItem; active: boolean; onOpen: () => void; onRemove: () => void }) {
  const [src, setSrc] = useState("");
  useEffect(() => { const u = URL.createObjectURL(item.thumb); setSrc(u); return () => URL.revokeObjectURL(u); }, [item.thumb]);
  const title = item.design.headline.replace(/\s+/g, " ").trim() || item.name;
  return <div className={`fc-past-item${active ? " on" : ""}`}>
    <button type="button" onClick={onOpen} aria-label={`Buka ${title}`} aria-current={active}>{src && <img src={src} alt="" />}<b>{title}</b><small>{(item.slides?.length ?? 1) > 1 ? `${item.slides!.length} slide · ` : ""}{active ? "Sedang dibuka" : new Date(item.at).toLocaleDateString("id-ID", { day: "numeric", month: "short" })}{item.sent ? " · di Konten" : ""}</small></button>
    <button type="button" className="fc-past-x" onClick={onRemove} aria-label={`Hapus ${title}`}><Trash2 size={14} /></button>
  </div>;
}

export function FeedCreatorPage() {
  const [cloud] = useCloud();
  const ws = cloud.workspaceId ?? "local";
  // The open post: its slides, and the look used while there is no photo yet.
  const [base, setBase] = useState<FeedDesign>(DEFAULT_DESIGN);
  const [slides, setSlides] = useState<Slide[]>([]);
  const [at, setAt] = useState(0);
  const i = Math.min(at, Math.max(0, slides.length - 1)), slide = slides[i], many = slides.length > 1;
  const photo = slide?.photo ?? null, d = slide?.d ?? base;
  const deck = useRef(slides); deck.current = slides;
  const setD = (next: FeedDesign) => { if (!slide) return setBase(next); setSlides(l => { const n = l.map(s => (s.id === slide.id ? { ...s, d: next } : s)); return next.ratio === slide.d.ratio ? n : alignSlides(n, next.ratio); }); };
  const [tab, setTab] = useState<"konten" | "desain">("konten");
  const [tset, setTset] = useState<"" | "hosp" | "lux">("");
  const [group, setGroup] = useState<Field | "layout" | "">("headline");
  const [format, setFormat] = useState<"jpg" | "png">("jpg");
  const [busy, setBusy] = useState<"" | "ai" | "save" | "send">("");
  const [ideas, setIdeas] = useState<{ mood: string; list: Idea[] } | null>(null);
  const [fontTick, setFontTick] = useState(0);
  const [guide, setGuide] = useState(false);
  const [, setSize] = useState(0);
  const preview = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null), file = useRef<HTMLInputElement>(null), other = useRef<HTMLInputElement>(null);
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  // Undo/redo, per slide: changes within 0.7 s (a drag, a slider) count as one step.
  const cur = useRef(d); cur.current = d;
  type Steps = { past: FeedDesign[]; future: FeedDesign[]; last: number };
  const steps = useRef(new Map<string, Steps>());
  const stepsOf = (id = slide?.id ?? ""): Steps => { let h = steps.current.get(id); if (!h) steps.current.set(id, h = { past: [], future: [], last: 0 }); return h; };
  const commit = (next: FeedDesign) => {
    const h = stepsOf(), now = Date.now();
    if (now - h.last > 700) { h.past.push(cur.current); if (h.past.length > 80) h.past.shift(); }
    h.last = now; h.future = []; setD(next);
  };
  const set = (patch: Partial<FeedDesign>) => commit({ ...cur.current, ...patch });
  const setEl = (f: Field, patch: Partial<ElStyle>) => commit({ ...cur.current, el: { ...cur.current.el, [f]: { ...cur.current.el[f], ...patch } } });
  const undo = () => { const h = stepsOf(), p = h.past.pop(); if (p) { h.future.push(cur.current); h.last = 0; setD(p); } };
  const redo = () => { const h = stepsOf(), n = h.future.pop(); if (n) { h.past.push(cur.current); h.last = 0; setD(n); } };

  // Last design (text and look; the photo is picked again each visit) and the font stylesheets.
  useEffect(() => {
    try { const saved = normalizeDesign(JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null")); setBase(saved); setTset(TEMPLATES.find(t => t.id === saved.template)?.set ?? ""); } catch { /* first visit */ }
    for (const f of FONTS) { const href = fontUrl(f); if (!document.querySelector(`link[href="${href}"]`)) { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = href; document.head.appendChild(l); } }
    const onResize = () => setSize(s => s + 1);
    window.addEventListener("resize", onResize); return () => window.removeEventListener("resize", onResize);
  }, []);
  // The untouched default is never written, so it cannot overwrite a saved draft before that draft is read.
  const draft = slides[0]?.d ?? base;
  useEffect(() => { if (draft !== DEFAULT_DESIGN) try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* storage full or blocked */ } }, [draft]);
  // Photos taken out of the post give their memory back.
  const urls = useRef(new Set<string>());
  useEffect(() => { const now = new Set(slides.map(s => s.photo.url)); for (const u of urls.current) if (!now.has(u)) URL.revokeObjectURL(u); urls.current = now; }, [slides]);
  useEffect(() => () => { for (const u of urls.current) URL.revokeObjectURL(u); }, []);
  // Canvas text needs the font file loaded first; redraw once the fonts in use arrive.
  const fontKey = [...new Set([d, ...slides.map(s => s.d)].flatMap(x => (Object.values(x.el) as ElStyle[]).map(s => `${s.weight} ${s.font}`)))].join("|");
  useEffect(() => {
    let live = true;
    Promise.all([...new Set(fontKey.split("|"))].map(k => { const [w, ...n] = k.split(" "); return document.fonts.load(`${w} 40px "${n.join(" ")}"`); })).catch(() => {}).finally(() => { if (live) setFontTick(t => t + 1); });
    return () => { live = false; };
  }, [fontKey]);
  const keys = useRef({ undo, redo }); keys.current = { undo, redo };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z" || (e.target as HTMLElement)?.closest?.("input,textarea")) return;
      e.preventDefault(); if (e.shiftKey) keys.current.redo(); else keys.current.undo();
    };
    window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const blank = useMemo(() => (typeof document === "undefined" ? null : blankPhoto()), []);
  const thumbSrc = photo?.small ?? blank;
  useEffect(() => {
    if (!tset) return; let live = true;
    Promise.all(templateFonts(tset).map(k => { const [w, ...n] = k.split(" "); return document.fonts.load(`${w} 40px "${n.join(" ")}"`); })).catch(() => {}).finally(() => { if (live) setFontTick(t => t + 1); });
    return () => { live = false; };
  }, [tset]);
  const tmpl = TEMPLATES.find(t => t.id === d.template) ?? null;

  const crop = photo ? cropRect(photo.w, photo.h, d.ratio, d.cropX, d.cropY) : null;
  const out = crop ? outputSize(crop.sw, crop.sh) : null;
  const sizeOf = (s: Slide) => { const c = cropRect(s.photo.w, s.photo.h, s.d.ratio, s.d.cropX, s.d.cropY); return outputSize(c.sw, c.sh); };
  const postable = slides.length > 0 && slides.every(s => { const o = sizeOf(s); return fitsFeed(o.w, o.h); });

  // Preview: the same drawing as the export, on a canvas the size of the preview box (redrawn every render).
  useEffect(() => {
    if (!photo || !crop || !preview.current || !box.current) return;
    const bw = box.current.clientWidth, bh = box.current.clientHeight || bw * 1.25;
    const scale = Math.min(bw / crop.sw, bh / crop.sh), dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(crop.sw * scale), ch = Math.round(crop.sh * scale);
    preview.current.style.width = `${cw}px`; preview.current.style.height = `${ch}px`;
    drawFeed(preview.current, photo.img, photo.w, photo.h, d, Math.round(cw * dpr), Math.round(ch * dpr));
  });

  // History: the open design is saved by itself shortly after each change, and right away when leaving the page.
  const [fetching, setFetching] = useState<"" | "add" | "swap">(""); // picking photos from a project or the showcase
  const [past, setPast] = useState<FeedItem[]>([]);
  const entry = useRef<{ id: string; ws: string; key: string; stored: Set<string>; sent: boolean; plan?: FeedItem["plan"] } | null>(null);
  const planned = useRef<Handoff | null>(null);
  const [loading, setLoading] = useState("");
  const full = useRef(false);
  const space = useRef(ws); space.current = ws;
  const refresh = () => { const w = space.current; return listFeed(w).then(l => { if (w === space.current) setPast(l); }, () => {}); }; // private window without storage: no history, the editor still works
  useEffect(() => { setPast([]); refresh(); }, [ws]); // eslint-disable-line react-hooks/exhaustive-deps
  const keyOf = (l: Slide[]) => JSON.stringify(l.map(s => [s.id, s.d]));
  const remember = async (force = false) => {
    const e = entry.current, l = deck.current, key = keyOf(l);
    if (!e || !l.length || (!force && e.key === key)) return;
    e.key = key;
    // A post from Content Plan keeps its slide texts in step there, where the client reviews them.
    if (e.plan && e.ws === space.current && readPlan().campaigns.find(c => c.id === e.plan!.campaignId)?.items.some(x => x.day === e.plan!.day)) { const board = toScenes(l, LIMIT); patchItem(e.plan.campaignId, e.plan.day, { board, scenes: board.map(s => `${s.label}: ${s.visual}`) }); }
    const { small, name } = l[0].photo, design = l[0].d, { sw, sh } = cropRect(small.width, small.height, design.ratio, design.cropX, design.cropY), c = document.createElement("canvas");
    drawFeed(c, small, small.width, small.height, design, 320, Math.round(320 * sh / sw));
    try {
      const thumb = await toBlob(c, "image/jpeg", 0.82), added = l.filter(s => !e.stored.has(s.id)).map(s => ({ id: s.id, blob: s.photo.blob }));
      await saveFeed({ id: e.id, ws: e.ws, name, design, at: Date.now(), thumb, sent: e.sent, plan: e.plan, slides: l.map(s => ({ id: s.id, name: s.photo.name, design: s.d, scene: s.scene })) }, added);
      added.forEach(a => e.stored.add(a.id)); await refresh();
    } catch { if (!full.current) { full.current = true; notify("Histori tidak bisa disimpan: ruang penyimpanan browser penuh. Hapus beberapa histori lama."); } }
  };
  const latest = useRef(remember); latest.current = remember;
  useEffect(() => { if (!slides.length) return; const t = setTimeout(() => latest.current(), 1200); return () => clearTimeout(t); }, [slides]);
  useEffect(() => () => { latest.current(); }, []);

  const say = (e: unknown) => notify(e instanceof Error ? e.message : String(e));
  /** Opens a set of slides as the current post, after saving the one that was open. */
  const show = async (next: Slide[], item?: FeedItem, plan?: FeedItem["plan"]) => {
    await latest.current();
    entry.current = item ? { id: item.id, ws: item.ws, key: keyOf(next), stored: new Set(next.map(s => s.id)), sent: !!item.sent, plan: item.plan } : { id: crypto.randomUUID(), ws, key: "", stored: new Set(), sent: false, plan };
    steps.current.clear(); setSlides(next); setAt(0); setIdeas(null);
    if (next[0]) setTset(TEMPLATES.find(t => t.id === next[0].d.template)?.set ?? "");
  };
  const reset = async () => { await latest.current(); entry.current = null; steps.current.clear(); setBase(slides[0]?.d ? { ...slides[0].d, slide: "" } : base); setSlides([]); setAt(0); setIdeas(null); };
  const wordless = (from: FeedDesign): FeedDesign => ({ ...from, headline: "", body: "", tagline: "", label: "", big: "", slide: "", cropX: 0.5, cropY: 0.5 });
  /** Photos become slides: a new post on an empty page, extra slides on an open one. */
  const add = async (files: File[]) => {
    const photos = files.filter(f => f.type.startsWith("image/")), room = MAX_SLIDES - slides.length;
    if (!photos.length) { if (files.length) notify("Pilih file foto (JPG, PNG, WebP)."); return; }
    if (photos.length > room) notify(`Satu carousel maksimal ${MAX_SLIDES} foto. ${room > 0 ? `${room} foto pertama yang dipakai.` : "Hapus satu slide dulu."}`);
    if (room <= 0) return;
    try {
      const got = await Promise.all(photos.slice(0, room).map(f => loadImage(f, f.name.replace(/\.[^.]+$/, "")))), first = !slides.length;
      const more = got.map((p, n): Slide => ({ id: crypto.randomUUID(), photo: p, d: first && n === 0 ? d : wordless(d) }));
      if (first) return await show(alignSlides(more, d.ratio));
      setSlides(l => alignSlides([...l, ...more])); setAt(slides.length); setIdeas(null);
    } catch (e) { say(e); }
  };
  /** Another photo under the same text. A single photo starts a new history entry, so the earlier version stays. */
  const swap = async (f: File | undefined) => {
    if (!f || !slide) return;
    if (!f.type.startsWith("image/")) return notify("Pilih file foto (JPG, PNG, WebP).");
    try {
      const p = await loadImage(f, f.name.replace(/\.[^.]+$/, "")), next: Slide = { ...slide, id: crypto.randomUUID(), photo: p, d: { ...d, cropX: 0.5, cropY: 0.5 } };
      if (!many && !entry.current?.plan) await show([next]); else setSlides(l => l.map(s => (s.id === slide.id ? next : s)));
      setIdeas(null);
    } catch (e) { say(e); }
  };
  const moveSlide = (by: number) => { const l = [...slides], to = i + by; [l[i], l[to]] = [l[to], l[i]]; setSlides(alignSlides(l, d.ratio)); setAt(to); };
  const removeSlide = () => { setSlides(alignSlides(slides.filter(s => s.id !== slide.id), d.ratio)); setAt(Math.max(0, i - 1)); setIdeas(null); };
  const matchAll = () => { setSlides(alignSlides(slides.map(s => { if (s.id === slide.id) return s; const h = stepsOf(s.id); h.past.push(s.d); h.last = 0; h.future = []; return { ...s, d: sameLook(d, s.d) }; }), d.ratio)); notify("Gaya slide ini dipakai di semua slide. Teksnya tetap."); };
  const structure = async (p: (typeof SLIDE_PRESETS)[number]) => {
    if (slides.some((s, n) => n > 0 && (s.d.headline || s.d.body)) && !await confirmDialog(`Ganti judul dan deskripsi ${slides.length} slide dengan struktur “${p.name}”?`)) return;
    const texts = structureTexts(p, slides.length);
    setSlides(l => l.map((s, n) => { const h = stepsOf(s.id); h.past.push(s.d); h.last = 0; h.future = []; return { ...s, d: { ...s.d, ...texts[n], tagline: "" } }; }));
  };
  const sample = async () => { const s = STOCK[2]; const r = await fetch(stockUrl(s.file)).catch(() => null); if (!r?.ok) return notify("Foto contoh tidak bisa dibuka."); await add([new File([await r.blob()], s.file, { type: "image/jpeg" })]); };
  const reopen = async (item: FeedItem) => {
    if (entry.current?.id === item.id) return;
    try {
      const next = await Promise.all(slidesOf(item).map(async (s): Promise<Slide> => { const blob = await photoOf(s.id); if (!blob) throw new Error("Foto untuk desain ini sudah tidak ada di perangkat ini."); return { id: s.id, photo: await loadImage(blob, s.name), d: normalizeDesign(s.design), scene: s.scene }; }));
      await show(next, item); window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) { say(e); }
  };
  const forget = async (item: FeedItem) => {
    if (!await confirmDialog("Hapus desain ini dari histori? Yang sudah dikirim ke Konten tidak ikut terhapus.")) return;
    if (entry.current?.id === item.id) { entry.current = null; setSlides([]); setAt(0); setIdeas(null); }
    try { await removeFeed(item); full.current = false; } catch { notify("Belum bisa dihapus. Coba lagi."); }
    refresh();
  };
  // "Desain di Feed Creator" in Content Plan: the design made for that post before, or a new one from its slide list.
  const fromPlan = async (h: Handoff) => {
    const before = (await listFeed(ws).catch(() => [])).find(x => x.plan?.campaignId === h.ref.campaignId && x.plan.day === h.ref.day);
    if (before) { await reopen(before); return notify("Desain terakhir untuk konten ini dibuka. Hapus dari Histori kalau mau mulai lagi dari Content Plan."); }
    setLoading("Menyiapkan slide dari Content Plan…"); let missing = 0;
    try {
      const look = normalizeDesign(JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null"));
      const next = await Promise.all(h.board.slice(0, MAX_SLIDES).map(async (scene, n): Promise<Slide> => {
        const u = scene.image ?? "", id = /drive\.google\.com\/thumbnail\?id=([\w-]+)/.exec(u)?.[1], query = id ? `drive=${id}` : u.startsWith("https://firebasestorage.googleapis.com/") ? `showcase=${encodeURIComponent(u)}` : "";
        const file = query ? await download({ query }, scene.label || `Slide ${n + 1}`).catch(() => null) : null; if (!file) missing++;
        return { id: crypto.randomUUID(), scene, photo: await loadImage(file ?? await emptySlide(), scene.label || `Slide ${n + 1}`), d: { ...wordless(look), ...sceneText(scene, LIMIT), handle: h.handle || look.handle, villa: h.brand || look.villa } };
      }));
      await show(alignSlides(next, look.ratio === "asli" ? "4:5" : look.ratio), undefined, { ...h.ref, title: h.title, caption: h.caption });
      if (missing) notify(`${missing} slide belum punya foto. Buka slide-nya, lalu klik Ganti foto.`);
    } catch (e) { say(e); } finally { setLoading(""); }
  };
  useEffect(() => { planned.current = takeHandoff() ?? planned.current; const h = planned.current; if (!h || ws === "local") return; planned.current = null; fromPlan(h); }, [ws]); // eslint-disable-line react-hooks/exhaustive-deps

  const runAI = async () => {
    if (!photo) return;
    setBusy("ai");
    try {
      const text = await askAIDocs({ docs: [{ name: "foto.jpg", kind: "image", mediaType: "image/jpeg", data: await aiThumb(photo, d) }], prompt: AI_PROMPT, system: AI_SYSTEM, label: "Feed Creator · AI Magic", maxTokens: 900 });
      const j = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
      const list: Idea[] = (Array.isArray(j.packages) ? j.packages : []).filter((p: Idea) => p && typeof p.headline === "string").slice(0, 4)
        .map((p: Idea) => ({ headline: String(p.headline).replace(/\\n/g, "\n").slice(0, LIMIT.headline), body: String(p.body ?? "").slice(0, LIMIT.body), tagline: String(p.tagline ?? "").slice(0, LIMIT.tagline) }));
      if (!list.length) throw new Error("AI tidak memberi usulan. Coba lagi.");
      setIdeas({ mood: String(j.mood ?? ""), list });
      const preset = PRESETS.find(p => p.id === j.preset), i = POS.indexOf(String(j.position));
      let n: FeedDesign = { ...cur.current, ...list[0] };
      if (!n.template) { if (preset) n = applyPreset(n, preset); if (i >= 0) n = placeAt(n, (i % 3) as 0 | 1 | 2, Math.floor(i / 3) as 0 | 1 | 2); }
      commit(n);
    } catch (e) {
      notify(e instanceof AiSetupError ? e.message : e instanceof SyntaxError ? "Jawaban AI tidak terbaca. Coba lagi." : e instanceof Error ? e.message : String(e));
    } finally { setBusy(""); }
  };

  /** Every slide drawn at full size (or at most `maxWidth`), one after the other to keep memory low. */
  const render = async (type: string, quality: number, maxWidth = Infinity) => {
    const files: Blob[] = [];
    for (const s of slides) { const o = sizeOf(s), k = Math.min(1, maxWidth / o.w), c = document.createElement("canvas"); drawFeed(c, s.photo.img, s.photo.w, s.photo.h, s.d, Math.round(o.w * k), Math.round(o.h * k)); files.push(await toBlob(c, type, quality)); }
    return files;
  };
  const save = async () => {
    if (!slides.length) return;
    setBusy("save");
    try {
      const type = format === "png" ? "image/png" : "image/jpeg";
      const files = (await render(type, 0.95)).map((b, n) => new File([b], `${slides[0].photo.name}-feed${many ? `-${String(n + 1).padStart(2, "0")}` : ""}.${format}`, { type }));
      // Phones: the share sheet lets people "Save image" straight to Photos; elsewhere a normal download.
      if (navigator.canShare?.({ files }) && matchMedia("(pointer: coarse)").matches) { await navigator.share({ files }).catch(() => {}); }
      else for (const f of files) { const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 20_000); if (many) await new Promise(r => setTimeout(r, 250)); } // browsers drop downloads fired at once
    } catch (e) { say(e); } finally { setBusy(""); }
  };

  // The same drawing at Instagram's width (1440 px), saved as an idea in Konten.
  const send = async () => {
    if (!postable) return;
    setBusy("send");
    try {
      const plan = entry.current?.plan;
      await sendToKonten(await render("image/jpeg", 0.93, 1440), plan?.title || slides[0].d.headline.trim() || slides[0].photo.name, plan?.caption);
      if (entry.current) { entry.current.sent = true; await latest.current(true); }
    } catch (e) { say(e); } finally { setBusy(""); }
  };

  // Drag the text block on the preview; it snaps to the vertical centre line.
  const down = (e: RPointerEvent<HTMLCanvasElement>) => { if (d.template) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { px: e.clientX, py: e.clientY, x: d.x, y: d.y }; };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    const g = drag.current; if (!g) return;
    const r = e.currentTarget.getBoundingClientRect(), clamp = (v: number) => Math.round(Math.min(97, Math.max(3, v)) * 10) / 10;
    const x = snap(clamp(g.x + ((e.clientX - g.px) / r.width) * 100));
    setGuide(x === 50); set({ x, y: clamp(g.y + ((e.clientY - g.py) / r.height) * 100) });
  };
  const up = () => { drag.current = null; setGuide(false); };

  const cropAxis = crop && photo ? (crop.sw < photo.w ? "x" : crop.sh < photo.h ? "y" : null) : null;
  const activePos = useMemo(() => {
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) { const p = positionPreset(c as 0 | 1 | 2, r as 0 | 1 | 2, d.width); if (Math.abs(p.x - d.x) < 1 && Math.abs(p.y - d.y) < 1) return r * 3 + c; }
    return -1;
  }, [d.x, d.y, d.width]);
  void fontTick; // re-render (and so redraw) once fonts load

  const fileInput = <>
    <input ref={file} type="file" accept="image/*" multiple hidden aria-label="Tambah foto" onChange={e => { add([...(e.target.files ?? [])]); e.target.value = ""; }} />
    <input ref={other} type="file" accept="image/*" hidden aria-label="Ganti foto slide ini" onChange={e => { swap(e.target.files?.[0]); e.target.value = ""; }} />
    {fetching && <PhotoPicker max={fetching === "swap" ? 1 : MAX_SLIDES - slides.length} onClose={() => setFetching("")} onPick={files => { const how = fetching; setFetching(""); if (how === "swap") swap(files[0]); else add(files); }} />}
  </>;
  const field = (f: Field, multi = false) => <div className="fc-field" key={f}>
    <div className="fc-label"><label htmlFor={`fc-${f}`}>{LABEL[f]}</label><span>{d[f].length} / {LIMIT[f]}</span>
      <button type="button" className="fc-eye" aria-label={d.show[f] ? `Sembunyikan ${LABEL[f]}` : `Tampilkan ${LABEL[f]}`} aria-pressed={!d.show[f]} onClick={() => set({ show: { ...d.show, [f]: !d.show[f] } })}>{d.show[f] ? <Eye size={15} /> : <EyeOff size={15} />}</button></div>
    {multi ? <textarea id={`fc-${f}`} rows={2} maxLength={LIMIT[f]} value={d[f]} onChange={e => set({ [f]: e.target.value } as Partial<FeedDesign>)} />
      : <input id={`fc-${f}`} maxLength={LIMIT[f]} value={d[f]} onChange={e => set({ [f]: e.target.value } as Partial<FeedDesign>)} />}
  </div>;
  const extra = (k: "label" | "villa" | "big" | "slide", label: string, ph: string, max: number) => <div className="fc-field" key={k}>
    <div className="fc-label"><label htmlFor={`fc-${k}`}>{label}</label><span>{d[k].length} / {max}</span></div>
    <input id={`fc-${k}`} maxLength={max} placeholder={ph} value={d[k]} onChange={e => set({ [k]: e.target.value } as Partial<FeedDesign>)} />
  </div>;
  const slider = (label: string, value: number, min: number, max: number, onChange: (v: number) => void, unit = "") => <label className="fc-slider"><span>{label}<b>{value}{unit}</b></span><input type="range" min={min} max={max} value={value} onChange={e => onChange(Number(e.target.value))} /></label>;

  /** Font · size · alignment · bold · colour for one text element. */
  const styleControls = (f: Field) => {
    const s = d.el[f], bold = s.weight >= 600;
    const normal = f === "headline" ? (PRESETS.find(p => p.id === d.preset)?.headlineWeight ?? BASE_WEIGHT.headline) : BASE_WEIGHT[f];
    return <>
      <div className="fc-mini">Font</div>
      <FontPicker label={LABEL[f]} value={s.font} onChange={font => setEl(f, { font })} />
      {slider("Ukuran", s.size, SIZE[f][0], SIZE[f][1], v => setEl(f, { size: v }))}
      <div className="fc-row">
        {!tmpl && <div className="fc-seg" role="group" aria-label={f === "handle" ? "Posisi" : "Rata teks"}>{ALIGNS.map(([a, I, l]) => <button key={a} aria-label={`${f === "handle" ? "Posisi" : "Rata"} ${l}`} aria-pressed={s.align === a} className={s.align === a ? "on" : ""} onClick={() => setEl(f, { align: a })}><I size={16} /></button>)}</div>}
        <button className={`fc-bold${bold ? " on" : ""}`} aria-pressed={bold} aria-label="Tebal" title="Tebal" onClick={() => setEl(f, { weight: bold ? Math.min(normal, 500) : 700 })}><Bold size={16} /></button>
        <div className="fc-colors">{COLORS.map(c => <button key={c} aria-label={`Warna ${c}`} className={s.color.toUpperCase() === c ? "on" : ""} style={{ background: c }} onClick={() => setEl(f, { color: c })} />)}
          <label className="fc-color-pick" aria-label="Warna lain"><input type="color" value={s.color} onChange={e => setEl(f, { color: e.target.value })} /></label></div>
      </div>
    </>;
  };
  const summary = (f: Field) => d.show[f] ? `${d.el[f].font} · ${d.el[f].size}` : "Disembunyikan";
  const toggle = (g: typeof group) => setGroup(group === g ? "" : g);

  return <div className="module-page fc-page">
    <div className="fc-head">
      <p>{many ? `Carousel ${slides.length} slide` : "1 foto = feed, 2–10 foto = carousel"} · teks digambar di resolusi asli</p>
      {photo && <div className="fc-head-actions"><button className="outline-button" onClick={reset}><FilePlus2 size={14} /> Desain baru</button></div>}
      {fileInput}
    </div>

    {past.length > 0 && <section className="panel fc-past" aria-label="Histori desain">
      <div className="fc-past-head"><b>Histori</b><span>{past.length} desain tersimpan otomatis di browser ini</span></div>
      <div className="fc-past-list">{past.map(i => <HistoryItem key={i.id} item={i} active={!!photo && entry.current?.id === i.id} onOpen={() => reopen(i)} onRemove={() => forget(i)} />)}</div>
    </section>}

    <div className="fc-grid">
      <section className="panel fc-stage">
        <div className="fc-stage-top">
          <div className="fc-ratios" role="group" aria-label="Rasio">{RATIOS.filter(([r]) => !many || r !== "asli").map(([r, l]) => <button key={r} className={d.ratio === r ? "on" : ""} aria-pressed={d.ratio === r} onClick={() => set({ ratio: r })}>{l}</button>)}</div>
          <div className="fc-history">
            <button className="icon-button" aria-label="Urungkan (Ctrl+Z)" title="Urungkan (Ctrl+Z)" onClick={undo} disabled={!stepsOf().past.length}><Undo2 size={16} /></button>
            <button className="icon-button" aria-label="Ulangi (Ctrl+Shift+Z)" title="Ulangi (Ctrl+Shift+Z)" onClick={redo} disabled={!stepsOf().future.length}><Redo2 size={16} /></button>
          </div>
        </div>
        {photo && <div className="fc-deck">
          <div className="fc-strip" role="group" aria-label="Slide">{slides.map((s, n) => <SlideThumb key={s.id} s={s} n={n + 1} active={n === i} tick={fontTick} onOpen={() => { setAt(n); setIdeas(null); }} />)}
            {slides.length < MAX_SLIDES && <><button type="button" className="fc-more" onClick={() => file.current?.click()}><ImagePlus size={17} />Tambah foto</button><button type="button" className="fc-more" onClick={() => setFetching("add")}><Images size={17} />Dari project</button></>}</div>
          <div className="fc-deck-act"><b>{many ? `Slide ${i + 1}` : "Foto ini"}</b>
            <button className="cx-link" onClick={() => other.current?.click()}><RefreshCw size={13} /> Ganti foto</button><button className="cx-link" onClick={() => setFetching("swap")}><Images size={13} /> Ganti dari project</button>
            {many && <><button className="cx-link" onClick={matchAll}><Paintbrush size={13} /> Samakan gaya semua</button><span><button className="icon-button" disabled={!i} onClick={() => moveSlide(-1)} aria-label="Geser slide ke kiri"><ChevronLeft size={16} /></button><button className="icon-button" disabled={i === slides.length - 1} onClick={() => moveSlide(1)} aria-label="Geser slide ke kanan"><ChevronRight size={16} /></button><button className="icon-button" onClick={removeSlide} aria-label="Hapus slide ini"><Trash2 size={15} /></button></span></>}</div>
        </div>}
        <div className="fc-canvas-box" ref={box} style={{ aspectRatio: crop ? `${crop.sw} / ${crop.sh}` : BLANK[d.ratio] }} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); add([...e.dataTransfer.files]); }}>
          {!photo ? <div className="fc-blank">
            <span className="fc-empty-ic"><ImagePlus size={26} /></span><h3>{loading || "Belum ada foto"}</h3>
            <div className="fc-empty-actions"><button className="primary-button" onClick={() => file.current?.click()}><ImagePlus size={15} /> Pilih foto</button><button className="outline-button" onClick={() => setFetching("add")}><Images size={15} /> Dari project</button><button className="outline-button" onClick={sample}>Foto contoh</button></div>
            <p>Pilih beberapa foto sekaligus untuk carousel. Foto baru diunggah kalau Anda menekan “Kirim ke Konten”.</p>
          </div> : <canvas ref={preview} className="fc-canvas" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-label="Pratinjau. Seret untuk memindahkan teks." />}
          {guide && <i className="fc-guide" aria-hidden="true" />}
        </div>
        {cropAxis && slider(cropAxis === "x" ? "Geser foto ↔" : "Geser foto ↕", Math.round((cropAxis === "x" ? d.cropX : d.cropY) * 100), 0, 100, v => set(cropAxis === "x" ? { cropX: v / 100 } : { cropY: v / 100 }), "%")}
        <div className="fc-save">
          {out && <p className="fc-out"><b>{out.w.toLocaleString("id-ID")} × {out.h.toLocaleString("id-ID")} px</b> · {out.reduced ? "diperkecil karena batas browser HP" : d.ratio === "asli" ? "ukuran & bentuk asli" : "dipotong, tidak diperbesar"}</p>}
          <div className="fc-seg fc-format" role="group" aria-label="Format">{(["jpg", "png"] as const).map(x => <button key={x} aria-pressed={format === x} title={x === "jpg" ? "JPG kualitas 95%" : "PNG tanpa kompresi (file besar)"} className={format === x ? "on" : ""} onClick={() => setFormat(x)}>{x.toUpperCase()}</button>)}</div>
          <button className="outline-button fc-save-btn" onClick={save} disabled={!!busy || !photo}>{busy === "save" ? <Loader2 size={15} className="lg-spin" /> : <Download size={15} />} {many ? `Simpan ${slides.length} slide` : "Simpan HD"}</button>
          <button className="primary-button fc-save-btn" onClick={send} disabled={!!busy || !postable}>{busy === "send" ? <Loader2 size={15} className="lg-spin" /> : <Send size={15} />} {busy === "send" ? "Mengirim…" : "Kirim ke Konten"}</button>
          {photo && !postable && <p className="fc-out">Posting otomatis butuh rasio Feed 4:5, 1:1, atau landscape.</p>}
        </div>
      </section>

      <section className="panel fc-panel">
        <div className="fc-steps" role="tablist">{(["konten", "desain"] as const).map((t, i) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}><i>{i + 1}</i>{t === "konten" ? "Konten" : "Desain"}</button>)}</div>

        {tab === "konten" && <div className="fc-body">
          <div className="fc-ai">
            <Sparkles size={18} />
            <div><b>AI Magic</b><span>{ideas?.mood ? `Suasana: ${ideas.mood}` : "Baca foto, usulkan teks, gaya, dan posisi."}</span></div>
            <button className="outline-button" onClick={runAI} disabled={!photo || busy === "ai"}>{busy === "ai" ? <Loader2 size={14} className="lg-spin" /> : <Sparkles size={14} />} {ideas ? "Ulangi" : "Buat teks"}</button>
          </div>
          {ideas && <div className="fc-ideas">{ideas.list.map((it, i) => <button key={i} className={d.headline === it.headline ? "on" : ""} onClick={() => set(it)}><b>{it.headline.replace("\n", " / ")}</b><span>{it.body}</span></button>)}</div>}
          {many && <><div className="fc-sub">Struktur carousel</div><div className="fc-chips">{SLIDE_PRESETS.map(p => <button key={p.name} title={p.hint} onClick={() => structure(p)}>{p.name}</button>)}</div></>}
          <div className="fc-sub">Template</div>
          <div className="fc-seg fc-tsets" role="tablist" aria-label="Set template">{([["", "Bebas"], ["hosp", "Hospitality"], ["lux", "Luxury"]] as const).map(([v, l]) => <button key={v} role="tab" aria-selected={tset === v} className={tset === v ? "on" : ""} onClick={() => setTset(v)}>{l}</button>)}</div>
          {tset === "" ? <>
            <div className="fc-presets">{PRESETS.map(p => <button key={p.id} className={!d.template && d.preset === p.id ? "on" : ""} aria-pressed={!d.template && d.preset === p.id} onClick={() => commit(applyPreset(applyTemplate(cur.current, null), p))} style={{ fontFamily: cssFont(p.headlineFont), fontWeight: p.headlineWeight }}>{p.name}</button>)}</div>
            <p className="fc-hint">Teks bebas: seret ke mana saja di foto, atur posisi di tab Desain.</p>
          </> : thumbSrc && <div className="fc-tpls">{TEMPLATES.filter(t => t.set === tset).map(t => <TemplateThumb key={t.id} t={t} d={d} src={thumbSrc} tick={fontTick} active={d.template === t.id} onPick={() => commit(applyTemplate(cur.current, t))} />)}</div>}
          {field("headline", true)}{field("body", true)}{field("tagline")}{field("handle")}
          {tmpl?.fields.includes("label") && extra("label", "Label kecil", "mis. NOW OPEN", 30)}
          {tmpl?.fields.includes("villa") && extra("villa", "Nama villa / brand", "mis. Villa Kirana", 30)}
          {tmpl?.fields.includes("big") && extra("big", "Angka besar", "mis. 14 atau 20%", 6)}
          {tmpl?.fields.includes("slide") && extra("slide", "Nomor slide", "mis. 01 / 04", 10)}
          <button className="primary-button fc-next" onClick={() => setTab("desain")}>Lanjut: Desain →</button>
        </div>}

        {tab === "desain" && <div className="fc-body fc-groups">
          <Group title="Judul" summary={summary("headline")} open={group === "headline"} onToggle={() => toggle("headline")}>
            {styleControls("headline")}
            {!tmpl && <><div className="fc-mini">Ornamen di bawah judul</div>
            <div className="fc-chips">{DIVIDERS.map(([v, l]) => <button key={v} className={d.divider === v ? "on" : ""} aria-pressed={d.divider === v} onClick={() => set({ divider: v })}>{l}</button>)}</div></>}
          </Group>
          <Group title="Deskripsi" summary={summary("body")} open={group === "body"} onToggle={() => toggle("body")}>{styleControls("body")}</Group>
          <Group title="Tagline" summary={summary("tagline")} open={group === "tagline"} onToggle={() => toggle("tagline")}>
            {styleControls("tagline")}
            {!tmpl && slider("Jarak huruf", Math.round(d.taglineSpacing * 100), 0, 40, v => set({ taglineSpacing: v / 100 }))}
          </Group>
          <Group title="Akun Instagram" summary={summary("handle")} open={group === "handle"} onToggle={() => toggle("handle")}>{styleControls("handle")}</Group>
          {tmpl ? <p className="fc-hint fc-tpl-note">Tata letak mengikuti template <b>{tmpl.name}</b>. Pilih <b>Bebas</b> di tab Konten untuk mengatur posisi sendiri.</p> : <Group title="Posisi & tata letak" summary={`${activePos >= 0 ? POS_LABEL[activePos] : "Bebas"} · lebar ${d.width}%`} open={group === "layout"} onToggle={() => toggle("layout")}>
            <div className="fc-pos">{POS.map((p, i) => { const c = i % 3; return <button key={p} aria-label={`Posisi ${POS_LABEL[i]}`} aria-pressed={activePos === i} className={activePos === i ? "on" : ""} onClick={() => commit(placeAt(cur.current, c as 0 | 1 | 2, Math.floor(i / 3) as 0 | 1 | 2))}><i style={{ justifySelf: ["start", "center", "end"][c] }} /></button>; })}</div>
            <p className="fc-hint">Atau seret teks langsung di foto. Teks menempel ke garis tengah saat didekatkan.</p>
            {slider("Lebar blok teks", d.width, 30, 94, v => set({ width: v }), "%")}
            {slider("Bayangan teks", d.shadow, 0, 90, v => set({ shadow: v }))}
          </Group>}
        </div>}
      </section>
    </div>
  </div>;
}
