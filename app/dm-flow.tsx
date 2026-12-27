"use client";

// The picture of an automation, ManyChat-style: columns of steps joined by lines. Click a step to edit it beside the canvas.
// It draws the fixed path an Auto DM takes; it is not a free-form builder.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Minus, Plus } from "lucide-react";

/** `add`: a step that is off; clicking switches it on. `from`: the steps it follows. */
export type FlowNode = { id: string; title: string; icon: ReactNode; tone?: "go" | "end"; body?: ReactNode; bad?: boolean; from?: string[]; add?: () => void };

export function DmFlow({ columns, selected, onSelect }: { columns: FlowNode[][]; selected: string; onSelect: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<{ d: string; soft: boolean }[]>([]), [size, setSize] = useState({ w: 0, h: 0, room: 0 }), [zoom, setZoom] = useState<number | null>(null);
  const fit = size.w ? Math.min(1, Math.max(0.6, size.room / size.w)) : 1, k = zoom ?? fit;
  useLayoutEffect(() => {
    const measure = () => {
      const el = inner.current, out = box.current; if (!el || !out) return;
      const at = (id: string) => { const n = el.querySelector<HTMLElement>(`[data-node="${id}"]`); return n && { x: n.offsetLeft, y: n.offsetTop, w: n.offsetWidth, h: n.offsetHeight }; };
      const next = columns.flat().flatMap(n => (n.add ? [] : n.from ?? []).flatMap(f => {
        const a = at(f), b = at(n.id); if (!a || !b) return [];
        if (b.x < a.x + a.w) { const x = a.x + a.w / 2; return [{ d: `M${x} ${a.y + a.h}L${x} ${b.y}`, soft: true }]; }
        const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x - 7, y2 = b.y + b.h / 2, c = Math.max(24, (x2 - x1) / 2);
        return [{ d: `M${x1} ${y1}C${x1 + c} ${y1} ${x2 - c} ${y2} ${x2} ${y2}`, soft: false }];
      }));
      setLines(l => (JSON.stringify(l) === JSON.stringify(next) ? l : next));
      setSize(s => { const n = { w: el.offsetWidth, h: el.offsetHeight, room: out.clientWidth }; return s.w === n.w && s.h === n.h && s.room === n.room ? s : n; });
    };
    measure();
    const o = new ResizeObserver(measure); if (box.current) o.observe(box.current); if (inner.current) o.observe(inner.current);
    return () => o.disconnect();
  }, [columns]);
  const step = (by: number) => setZoom(Math.min(1.3, Math.max(0.5, Math.round((k + by) * 10) / 10)));
  return <div className="df">
    <div className="df-canvas" ref={box}><div className="df-sizer" style={{ width: size.w * k || undefined, height: size.h * k || undefined }}>
      <div className="df-inner" ref={inner} style={{ transform: `scale(${k})` }}>
        <svg className="df-lines" width={size.w} height={size.h} aria-hidden="true"><defs><marker id="df-tip" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L8 4L0 8z" /></marker></defs>{lines.map((l, i) => <path key={i} d={l.d} className={l.soft ? "soft" : ""} markerEnd={l.soft ? undefined : "url(#df-tip)"} />)}</svg>
        {columns.map((col, i) => <div className="df-col" key={i}>{col.map(n => n.add
          ? <button type="button" key={n.id} data-node={n.id} className="df-add" onClick={n.add}><Plus size={15} /> {n.title}</button>
          : <button type="button" key={n.id} data-node={n.id} aria-pressed={selected === n.id} className={`df-node ${n.tone ?? ""} ${selected === n.id ? "on" : ""} ${n.bad ? "bad" : ""}`} onClick={() => onSelect(n.id)}><span className="df-head">{n.icon}<b>{n.title}</b></span>{n.body}{n.bad && <em>Belum lengkap</em>}</button>)}</div>)}
      </div></div></div>
    <div className="df-zoom"><button type="button" className="icon-button" onClick={() => step(-0.1)} aria-label="Perkecil"><Minus size={16} /></button><button type="button" onClick={() => setZoom(null)} title="Pas dengan layar">{Math.round(k * 100)}%</button><button type="button" className="icon-button" onClick={() => step(0.1)} aria-label="Perbesar"><Plus size={16} /></button></div>
  </div>;
}
