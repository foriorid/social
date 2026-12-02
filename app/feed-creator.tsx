"use client";

// SOSMED › Feed Creator (Tahap 1: satu foto). Text on a photo for Instagram without changing the photo:
// "Asli" keeps its size and shape; an Instagram ratio only crops (never enlarges). AI Magic uses the
// workspace's Claude key on the server (creator-api), so no key lives in the browser.
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { AlignCenter, AlignLeft, AlignRight, Download, Eye, EyeOff, ImagePlus, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { askAIDocs, AiSetupError } from "./lib/ai";
import { notify } from "./modules";
import { STOCK, stockUrl } from "./lib/photos";
import { applyPreset, BODY_FONTS, cropRect, DEFAULT_DESIGN, drawFeed, FONTS_URL, HEADLINE_FONTS, outputSize, positionPreset, PRESETS, type Align, type Divider, type FeedDesign, type Field, type Ratio } from "./lib/feedtext";

type Photo = { url: string; name: string; img: HTMLImageElement; w: number; h: number };
type Idea = { headline: string; body: string; tagline: string };
const DRAFT_KEY = "forior-feed-draft";
const LIMIT: Record<Field, number> = { headline: 60, body: 120, tagline: 40, handle: 30 };
const LABEL: Record<Field, string> = { headline: "Headline", body: "Deskripsi", tagline: "Tagline", handle: "Akun Instagram" };
const RATIOS: [Ratio, string][] = [["asli", "Asli"], ["4:5", "Feed 4:5"], ["1:1", "1:1"], ["3:4", "3:4"], ["9:16", "Story 9:16"]];
const COLORS = ["#FFFFFF", "#FFF8F0", "#EADBC8", "#C9A86A", "#111111"];
const DIVIDERS: [Divider, string][] = [["leaf", "❦"], ["line", "•"], ["sparkle", "✦"], ["star", "★"], ["none", "Tanpa"]];

function loadDraft(): FeedDesign {
  try { const d = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null"); if (d && typeof d === "object") return { ...DEFAULT_DESIGN, ...d, show: { ...DEFAULT_DESIGN.show, ...d.show }, size: { ...DEFAULT_DESIGN.size, ...d.size } }; } catch { /* first visit */ }
  return DEFAULT_DESIGN;
}

function loadImage(url: string, name: string): Promise<Photo> {
  return new Promise((res, rej) => { const img = new Image(); img.decoding = "async"; img.onload = () => res({ url, name, img, w: img.naturalWidth, h: img.naturalHeight }); img.onerror = () => rej(new Error("Foto tidak bisa dibuka.")); img.src = url; });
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
JSON: {"mood":"…","preset":"signature|editorial|sanctuary|minimal|italiana","position":"top-left|top|top-right|middle-left|middle|middle-right|bottom-left|bottom|bottom-right","packages":[{"headline":"…","body":"…","tagline":"…"}]}`;
const POS = ["top-left", "top", "top-right", "middle-left", "middle", "middle-right", "bottom-left", "bottom", "bottom-right"];

export function FeedCreatorPage() {
  const [d, setD] = useState<FeedDesign>(DEFAULT_DESIGN);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [tab, setTab] = useState<"konten" | "desain" | "simpan">("konten");
  const [format, setFormat] = useState<"jpg" | "png">("jpg");
  const [busy, setBusy] = useState<"" | "ai" | "save">("");
  const [ideas, setIdeas] = useState<{ mood: string; list: Idea[] } | null>(null);
  const [fontsReady, setFontsReady] = useState(false);
  const preview = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null), file = useRef<HTMLInputElement>(null);
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const set = (patch: Partial<FeedDesign>) => setD(v => ({ ...v, ...patch }));

  // Fonts for the canvas, and the last design (text and look; the photo is picked again each visit).
  useEffect(() => {
    setD(loadDraft());
    if (!document.querySelector(`link[href="${FONTS_URL}"]`)) { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = FONTS_URL; document.head.appendChild(l); }
    const fams = [...HEADLINE_FONTS, ...BODY_FONTS];
    Promise.all(fams.flatMap(f => [document.fonts.load(`400 40px "${f}"`), document.fonts.load(`700 40px "${f}"`)])).catch(() => {}).finally(() => setFontsReady(true));
  }, []);
  useEffect(() => { try { localStorage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch { /* storage full or blocked */ } }, [d]);
  useEffect(() => () => { if (photo?.url.startsWith("blob:")) URL.revokeObjectURL(photo.url); }, [photo]);

  const crop = photo ? cropRect(photo.w, photo.h, d.ratio, d.cropX, d.cropY) : null;
  const out = crop ? outputSize(crop.sw, crop.sh) : null;

  // Preview: the same drawing as the export, on a canvas the size of the preview box.
  useEffect(() => {
    if (!photo || !crop || !preview.current || !box.current) return;
    const bw = box.current.clientWidth, bh = box.current.clientHeight || bw * 1.25;
    const scale = Math.min(bw / crop.sw, bh / crop.sh), dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(crop.sw * scale), ch = Math.round(crop.sh * scale);
    preview.current.style.width = `${cw}px`; preview.current.style.height = `${ch}px`;
    drawFeed(preview.current, photo.img, photo.w, photo.h, d, Math.round(cw * dpr), Math.round(ch * dpr));
  }, [photo, d, crop?.sw, crop?.sh, fontsReady]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onResize = () => setD(v => ({ ...v }));
    window.addEventListener("resize", onResize); return () => window.removeEventListener("resize", onResize);
  }, []);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith("image/")) return notify("Pilih file foto (JPG, PNG, WebP).");
    try { setPhoto(await loadImage(URL.createObjectURL(f), f.name.replace(/\.[^.]+$/, ""))); setIdeas(null); } catch (e) { notify(e instanceof Error ? e.message : String(e)); }
  };
  const sample = async () => { const s = STOCK[2]; try { setPhoto(await loadImage(stockUrl(s.file), s.file.replace(/\.[^.]+$/, ""))); } catch (e) { notify(e instanceof Error ? e.message : String(e)); } };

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
      setD(v => {
        let n: FeedDesign = { ...v, ...list[0] };
        if (preset) n = applyPreset(n, preset);
        if (i >= 0) n = { ...n, ...positionPreset((i % 3) as 0 | 1 | 2, Math.floor(i / 3) as 0 | 1 | 2, n.width) };
        return n;
      });
    } catch (e) {
      notify(e instanceof AiSetupError ? e.message : e instanceof SyntaxError ? "Jawaban AI tidak terbaca. Coba lagi." : e instanceof Error ? e.message : String(e));
    } finally { setBusy(""); }
  };

  const save = async () => {
    if (!photo || !out) return;
    setBusy("save");
    try {
      const c = document.createElement("canvas");
      drawFeed(c, photo.img, photo.w, photo.h, d, out.w, out.h);
      const type = format === "png" ? "image/png" : "image/jpeg";
      const blob = await new Promise<Blob | null>(r => c.toBlob(r, type, 0.95));
      c.width = c.height = 0;
      if (!blob) throw new Error("Browser gagal membuat file. Coba rasio lain atau foto lebih kecil.");
      const name = `${photo.name}-feed.${format}`, f = new File([blob], name, { type });
      // Phones: the share sheet lets people "Save image" straight to Photos; elsewhere a normal download.
      if (navigator.canShare?.({ files: [f] }) && matchMedia("(pointer: coarse)").matches) { await navigator.share({ files: [f] }).catch(() => {}); }
      else { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
    } catch (e) { notify(e instanceof Error ? e.message : String(e)); } finally { setBusy(""); }
  };

  // Drag the text block on the preview.
  const down = (e: RPointerEvent<HTMLCanvasElement>) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { px: e.clientX, py: e.clientY, x: d.x, y: d.y }; };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    const g = drag.current; if (!g) return;
    const r = e.currentTarget.getBoundingClientRect(), clamp = (v: number) => Math.round(Math.min(97, Math.max(3, v)) * 10) / 10;
    set({ x: clamp(g.x + ((e.clientX - g.px) / r.width) * 100), y: clamp(g.y + ((e.clientY - g.py) / r.height) * 100) });
  };
  const up = () => { drag.current = null; };

  const cropAxis = crop && photo ? (crop.sw < photo.w ? "x" : crop.sh < photo.h ? "y" : null) : null;
  const activePos = useMemo(() => [0, 1, 2].flatMap(r => [0, 1, 2].map(c => ({ c, r, p: positionPreset(c as 0 | 1 | 2, r as 0 | 1 | 2, d.width) }))).find(({ p }) => Math.abs(p.x - d.x) < 1 && Math.abs(p.y - d.y) < 1 && p.align === d.align), [d.x, d.y, d.width, d.align]);

  if (!photo) return <div className="module-page fc-page">
    <div className="fc-head"><p>Tambahkan teks ke foto untuk Instagram tanpa mengubah bentuk dan kualitas foto asli.</p></div>
    <section className="panel fc-empty">
      <span className="fc-empty-ic"><ImagePlus size={26} /></span>
      <h3>Pilih foto</h3>
      <p>Foto diproses di perangkat ini, tidak diunggah. Hasil disimpan di resolusi asli; rasio Instagram hanya memotong, tidak memperbesar.</p>
      <div className="fc-empty-actions">
        <button className="primary-button" onClick={() => file.current?.click()}><ImagePlus size={15} /> Pilih dari perangkat</button>
        <button className="outline-button" onClick={sample}>Coba dengan foto contoh</button>
      </div>
      <input ref={file} type="file" accept="image/*" hidden onChange={e => { pick(e.target.files?.[0]); e.target.value = ""; }} />
    </section>
  </div>;

  const field = (f: Field, multi = false) => <div className="fc-field" key={f}>
    <div className="fc-label"><label htmlFor={`fc-${f}`}>{LABEL[f]}</label><span>{d[f].length} / {LIMIT[f]}</span>
      <button type="button" className="fc-eye" aria-label={d.show[f] ? `Sembunyikan ${LABEL[f]}` : `Tampilkan ${LABEL[f]}`} aria-pressed={!d.show[f]} onClick={() => set({ show: { ...d.show, [f]: !d.show[f] } })}>{d.show[f] ? <Eye size={15} /> : <EyeOff size={15} />}</button></div>
    {multi ? <textarea id={`fc-${f}`} rows={2} maxLength={LIMIT[f]} value={d[f]} onChange={e => set({ [f]: e.target.value } as Partial<FeedDesign>)} />
      : <input id={`fc-${f}`} maxLength={LIMIT[f]} value={d[f]} onChange={e => set({ [f]: e.target.value } as Partial<FeedDesign>)} />}
  </div>;
  const slider = (label: string, value: number, min: number, max: number, onChange: (v: number) => void) => <label className="fc-slider"><span>{label}<b>{value}</b></span><input type="range" min={min} max={max} value={value} onChange={e => onChange(Number(e.target.value))} /></label>;
  const aligns: [Align, typeof AlignLeft, string][] = [["left", AlignLeft, "Rata kiri"], ["center", AlignCenter, "Rata tengah"], ["right", AlignRight, "Rata kanan"]];

  return <div className="module-page fc-page">
    <div className="fc-head">
      <p>Satu foto · teks digambar di resolusi asli</p>
      <div className="fc-head-actions">
        <button className="outline-button" onClick={() => file.current?.click()}><RefreshCw size={14} /> Ganti foto</button>
        <button className="primary-button fc-save-top" onClick={save} disabled={busy === "save"}>{busy === "save" ? <Loader2 size={15} className="lg-spin" /> : <Download size={15} />} Simpan HD</button>
      </div>
      <input ref={file} type="file" accept="image/*" hidden onChange={e => { pick(e.target.files?.[0]); e.target.value = ""; }} />
    </div>

    <div className="fc-grid">
      <section className="panel fc-stage">
        <div className="fc-ratios" role="group" aria-label="Rasio">{RATIOS.map(([r, l]) => <button key={r} className={d.ratio === r ? "on" : ""} aria-pressed={d.ratio === r} onClick={() => set({ ratio: r })}>{l}</button>)}</div>
        <div className="fc-canvas-box" ref={box} style={crop ? { aspectRatio: `${crop.sw} / ${crop.sh}` } : undefined}><canvas ref={preview} className="fc-canvas" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-label="Pratinjau. Seret untuk memindahkan teks." /></div>
        {out && <p className="fc-out">Hasil: <b>{out.w.toLocaleString("id-ID")} × {out.h.toLocaleString("id-ID")} px</b> · {out.reduced ? "diperkecil karena batas browser HP" : d.ratio === "asli" ? "ukuran & bentuk asli" : "dipotong, tidak diperbesar"} · seret teks untuk memindahkan</p>}
      </section>

      <section className="panel fc-panel">
        <div className="fc-steps" role="tablist">{(["konten", "desain", "simpan"] as const).map((t, i) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}><i>{i + 1}</i>{t === "konten" ? "Konten" : t === "desain" ? "Desain" : "Simpan"}</button>)}</div>

        {tab === "konten" && <div className="fc-body">
          <div className="fc-ai">
            <Sparkles size={18} />
            <div><b>AI Magic</b><span>{ideas?.mood ? `Suasana: ${ideas.mood}` : "Baca foto, usulkan teks, gaya, dan posisi."}</span></div>
            <button className="outline-button" onClick={runAI} disabled={busy === "ai"}>{busy === "ai" ? <Loader2 size={14} className="lg-spin" /> : <Sparkles size={14} />} {ideas ? "Ulangi" : "Buat teks"}</button>
          </div>
          {ideas && <div className="fc-ideas">{ideas.list.map((it, i) => <button key={i} className={d.headline === it.headline ? "on" : ""} onClick={() => set(it)}><b>{it.headline.replace("\n", " / ")}</b><span>{it.body}</span></button>)}</div>}
          <div className="fc-sub">Template</div>
          <div className="fc-presets">{PRESETS.map(p => <button key={p.id} className={d.preset === p.id ? "on" : ""} aria-pressed={d.preset === p.id} onClick={() => setD(v => applyPreset(v, p))} style={{ fontFamily: `"${p.headlineFont}", serif`, fontWeight: p.headlineWeight }}>{p.name}</button>)}</div>
          {field("headline", true)}{field("body", true)}{field("tagline")}{field("handle")}
          <button className="primary-button fc-next" onClick={() => setTab("desain")}>Lanjut: Desain →</button>
        </div>}

        {tab === "desain" && <div className="fc-body">
          <div className="fc-sub">Font headline</div>
          <div className="fc-chips">{HEADLINE_FONTS.map(f => <button key={f} className={d.headlineFont === f ? "on" : ""} style={{ fontFamily: `"${f}", serif` }} onClick={() => set({ headlineFont: f })}>{f}</button>)}</div>
          <div className="fc-sub">Font teks</div>
          <div className="fc-chips">{BODY_FONTS.map(f => <button key={f} className={d.bodyFont === f ? "on" : ""} style={{ fontFamily: `"${f}", sans-serif` }} onClick={() => set({ bodyFont: f })}>{f}</button>)}</div>
          <div className="fc-sub">Warna teks</div>
          <div className="fc-colors">{COLORS.map(c => <button key={c} aria-label={`Warna ${c}`} className={d.color.toUpperCase() === c ? "on" : ""} style={{ background: c }} onClick={() => set({ color: c })} />)}
            <label className="fc-color-pick" aria-label="Warna lain"><input type="color" value={d.color} onChange={e => set({ color: e.target.value })} /></label></div>
          <div className="fc-sub">Rata teks</div>
          <div className="fc-chips">{aligns.map(([a, I, l]) => <button key={a} aria-label={l} className={d.align === a ? "on" : ""} onClick={() => set({ align: a })}><I size={16} /></button>)}</div>
          <div className="fc-sub">Ornamen</div>
          <div className="fc-chips">{DIVIDERS.map(([v, l]) => <button key={v} className={d.divider === v ? "on" : ""} onClick={() => set({ divider: v })}>{l}</button>)}</div>
          {slider("Ukuran headline", d.size.headline, 28, 120, v => set({ size: { ...d.size, headline: v } }))}
          {slider("Ukuran deskripsi", d.size.body, 12, 40, v => set({ size: { ...d.size, body: v } }))}
          {slider("Ukuran tagline", d.size.tagline, 10, 32, v => set({ size: { ...d.size, tagline: v } }))}
          {slider("Lebar blok teks", d.width, 30, 94, v => set({ width: v }))}
          {slider("Bayangan", d.shadow, 0, 90, v => set({ shadow: v }))}
          <button className="primary-button fc-next" onClick={() => setTab("simpan")}>Lanjut: Simpan →</button>
        </div>}

        {tab === "simpan" && <div className="fc-body">
          <div className="fc-sub">Posisi teks</div>
          <div className="fc-pos">{[0, 1, 2].flatMap(r => [0, 1, 2].map(c => <button key={`${r}${c}`} aria-label={`Posisi ${POS[r * 3 + c]}`} className={activePos?.c === c && activePos?.r === r ? "on" : ""} onClick={() => set(positionPreset(c as 0 | 1 | 2, r as 0 | 1 | 2, d.width))}><i style={{ justifySelf: ["start", "center", "end"][c] }} /></button>))}</div>
          <div className="fc-sub">Posisi akun Instagram</div>
          <div className="fc-chips">{aligns.map(([a, I, l]) => <button key={a} aria-label={l} className={d.handleAlign === a ? "on" : ""} onClick={() => set({ handleAlign: a })}><I size={16} /></button>)}</div>
          <div className="fc-sub">Rasio</div>
          <div className="fc-chips">{RATIOS.map(([r, l]) => <button key={r} className={d.ratio === r ? "on" : ""} onClick={() => set({ ratio: r })}>{l}</button>)}</div>
          {cropAxis && slider(cropAxis === "x" ? "Geser foto (kiri ↔ kanan)" : "Geser foto (atas ↕ bawah)", Math.round((cropAxis === "x" ? d.cropX : d.cropY) * 100), 0, 100, v => set(cropAxis === "x" ? { cropX: v / 100 } : { cropY: v / 100 }))}
          <div className="fc-sub">Format</div>
          <div className="fc-chips"><button className={format === "jpg" ? "on" : ""} onClick={() => setFormat("jpg")}>JPG 95%</button><button className={format === "png" ? "on" : ""} onClick={() => setFormat("png")}>PNG (tanpa kompresi)</button></div>
          {out && <p className="fc-result">Hasil: <b>{out.w.toLocaleString("id-ID")} × {out.h.toLocaleString("id-ID")} px</b> · {format.toUpperCase()}{out.reduced ? " · diperkecil karena batas browser HP" : " · kualitas asli"}</p>}
          <button className="primary-button fc-next" onClick={save} disabled={busy === "save"}>{busy === "save" ? <Loader2 size={15} className="lg-spin" /> : <Download size={15} />} Simpan HD</button>
        </div>}
      </section>
    </div>
  </div>;
}
