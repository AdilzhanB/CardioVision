"use client";

import { MinusIcon, PlusIcon, SlidersHorizontalIcon } from "@phosphor-icons/react";
import { useCallback, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { clock, useClock } from "@/lib/clock";
import { LEADS, FS } from "@/lib/ecg";
import { LEFT, MM_MV, MM_S, paintSheet, rowsOf, sheetSize, type Mode } from "@/lib/sheet";
import { useStore, type Ecg } from "@/lib/store";
import { PhotoTrace } from "@/components/PhotoTrace";
import { Timeline } from "@/components/Timeline";
import { font, useCanvas } from "@/components/useCanvas";

interface Box { x0: number; y0: number; x1: number; y1: number }

export function Sheet({ ecg }: { ecg: Ecg }) {
  const evidence = useStore((s) => s.evidence), target = useStore((s) => s.target), focus = useStore((s) => s.focusLead);
  const set = useStore((s) => s.set);
  const [mode, setMode] = useState<Mode | "photo">("sheet"), [tools, setTools] = useState(false), [zoom, setZoom] = useState(1), [calipers, setCalipers] = useState(false);
  const [layers, setLayers] = useState({ beats: false, evidence: false });
  const [box, setBox] = useState<Box | null>(null), [hover, setHover] = useState<string | null>(null);
  const view = mode === "full" && ecg.signals.full ? "full" : "sheet";
  const { w, h } = sheetSize(view);
  const cursor = useRef<HTMLDivElement>(null);
  const drag = useRef(false);

  const draw = useCallback((g: CanvasRenderingContext2D, width: number) => {
    paintSheet(g, ecg.signals, view, width / w, font(Math.max(10, (width / w) * 3.4), 600), {
      evidence: layers.evidence && evidence ? { windows: evidence.windows, target } : null,
      beats: layers.beats ? ecg.rhythm.beats.map((b) => ({ at: b / FS, odd: ecg.shapes.cuts.some((c) => c.beat === b && !c.similar) })) : null,
      flags: ecg.checks.filter((c) => !c.passed).map((c) => c.at), focus,
    });
  }, [ecg, view, w, layers, evidence, target, focus]);
  const [ref] = useCanvas(draw);

  useClock((t) => { if (cursor.current) cursor.current.style.left = `${((LEFT + t * MM_S) / w) * 100}%`; });

  const at = (e: PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * w, y: ((e.clientY - r.top) / r.height) * h };
  };
  const read = (x: number, y: number) => {
    const t = (x - LEFT) / MM_S;
    if (t < 0 || t >= 10) return null;
    const row = rowsOf(ecg.signals, view).reduce((a, b) => (Math.abs(b.y - y) < Math.abs(a.y - y) ? b : a));
    const part = row.parts.findLast((p) => p.from <= t)!;
    const v = part.data[Math.min(part.data.length - 1, Math.floor((t - part.from) * FS))];
    return { lead: part.lead, text: `${LEADS[part.lead]} at ${t.toFixed(2)} s: ${v.toFixed(2)} mV` };
  };
  const ms = box ? Math.abs(box.x1 - box.x0) / MM_S * 1000 : 0, mv = box ? Math.abs(box.y1 - box.y0) / MM_MV : 0;
  const options: { mode: Mode | "photo"; name: string }[] = [{ mode: "sheet", name: ecg.page ? "Trace" : "3 by 4 sheet" }];
  if (ecg.signals.full) options.push({ mode: "full", name: "All 10 seconds" });
  if (ecg.page) options.push({ mode: "photo", name: "Photo" });
  const photo = mode === "photo" && ecg.page;
  // Closing the tools puts the plain sheet back, so nothing stays on it without a visible control.
  const close = () => { setTools(!tools); if (tools) { setCalipers(false); setBox(null); setZoom(1); setLayers({ beats: false, evidence: false }); } };
  const toggle = (key: keyof typeof layers) => setLayers((l) => ({ ...l, [key]: !l[key] }));

  return (
    <section className="sheet-block">
      <div className="tools">
        {options.length > 1 && <div className="segmented" role="group" aria-label="View">{options.map((o) => <button key={o.mode} aria-pressed={mode === o.mode} onClick={() => { setMode(o.mode); setBox(null); }}>{o.name}</button>)}</div>}
        <span className="spacer" />
        {!photo && <button className="tool" aria-expanded={tools} aria-pressed={tools} onClick={close}><SlidersHorizontalIcon size={18} />Tools</button>}
      </div>
      {tools && !photo && (
        <div className="tools" role="group" aria-label="Tools">
          <button className="tool" aria-pressed={calipers} onClick={() => { setCalipers(!calipers); setBox(null); }}>Calipers</button>
          <button className="tool" aria-pressed={layers.beats} onClick={() => toggle("beats")}>Mark beats</button>
          <button className="tool" aria-pressed={layers.evidence} onClick={() => toggle("evidence")} disabled={!evidence}>What the model used</button>
          <span className="spacer" />
          <button className="tool" aria-label="Zoom out" disabled={zoom <= 1} onClick={() => setZoom(Math.max(1, zoom - 0.5))}><MinusIcon size={16} /></button>
          <button className="tool" aria-label="Zoom in" disabled={zoom >= 4} onClick={() => setZoom(Math.min(4, zoom + 0.5))}><PlusIcon size={16} /></button>
        </div>
      )}
      {photo ? <PhotoTrace page={photo} /> : (
        <div className="sheet-scroll">
          <div className="sheet" style={{ "--zoom": zoom, aspectRatio: `${w} / ${h}`, cursor: calipers ? "crosshair" : "default", touchAction: calipers ? "none" : "auto" } as CSSProperties}
            onPointerDown={(e) => {
              const p = at(e);
              if (calipers) { drag.current = true; e.currentTarget.setPointerCapture(e.pointerId); setBox({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }); }
              else { const hit = read(p.x, p.y); if (hit) set({ focusLead: focus === hit.lead ? null : hit.lead }); }
            }}
            onPointerMove={(e) => { const p = at(e); if (drag.current) setBox((b) => b && { ...b, x1: p.x, y1: p.y }); setHover(read(p.x, p.y)?.text ?? null); }}
            onPointerUp={() => { drag.current = false; }} onPointerLeave={() => setHover(null)}>
            <canvas ref={ref} aria-label="12-lead ECG drawn at 25 mm per second and 10 mm per millivolt" role="img" />
            {tools && <div ref={cursor} className="sweep" style={{ left: `${((LEFT + clock.t * MM_S) / w) * 100}%` }} />}
            {box && (
              <div className="caliper" style={{ left: `${Math.min(box.x0, box.x1) / w * 100}%`, top: `${Math.min(box.y0, box.y1) / h * 100}%`, width: `${Math.abs(box.x1 - box.x0) / w * 100}%`, height: `${Math.abs(box.y1 - box.y0) / h * 100}%` }}>
                <output>{Math.round(ms)} ms, {mv.toFixed(2)} mV{ms > 250 ? `, ${Math.round(60000 / ms)}/min` : ""}</output>
              </div>
            )}
          </div>
        </div>
      )}
      {tools && !photo && <Timeline ecg={ecg} />}
      <p className="status">{photo ? "Drag across the photo to compare it with the traced line." : calipers && !box ? "Drag across the trace to measure time and voltage." : hover ?? "25 mm/s, 10 mm/mV. Click a lead to see it alone."}</p>
    </section>
  );
}
