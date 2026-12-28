"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { More } from "@/components/More";
import { FS, LEADS } from "@/lib/ecg";
import { axisName, intervals, POST, PRE, type Marks } from "@/lib/measure";
import { keepMarks, useStore, type Ecg } from "@/lib/store";
import { font, INK, RULE, SOFT, useCanvas } from "@/components/useCanvas";

interface Range { p5: number; median: number; p95: number; n: number }
export type Normal = Record<"pr" | "qrs" | "qtc", Range>;
let loaded: Normal | null = null;

/** What this same code measures on the normal ECGs of the test fold. */
export function useNormal(full: boolean) {
  const [normal, setNormal] = useState<Normal | null>(loaded);
  useEffect(() => {
    fetch("/data/measurements.json").then((r) => r.json()).then((m) => { loaded = m[full ? "full_10s" : "paper_3x4"].normal; setNormal(loaded); }).catch(() => {});
  }, [full]);
  return normal;
}

export function useIntervals(ecg: Ecg) {
  const marks = useStore((s) => s.marks);
  if (!ecg.measured) return null;
  return intervals({ ...ecg.measured, marks: marks ?? ecg.measured.marks });
}

const HANDLES: { key: keyof Marks; name: string }[] = [
  { key: "p", name: "P starts" }, { key: "on", name: "QRS starts" }, { key: "off", name: "QRS ends" }, { key: "t", name: "T ends" },
];
const FROM = PRE - 150, FOOT = 20;

const SPOKES = [["I", 0], ["II", 60], ["aVF", 90], ["III", 120], ["aVR", -150], ["aVL", -30]] as const;
const on = (degrees: number, r: number) => [Math.cos((degrees * Math.PI) / 180) * r, Math.sin((degrees * Math.PI) / 180) * r];

function AxisDial({ axis }: { axis: number | null }) {
  const [x0, y0] = on(-30, 70), [x1, y1] = on(90, 70);
  return (
    <figure className="axis">
      <svg viewBox="-100 -100 200 200" role="img" aria-label={axis === null ? "Axis not measurable" : `QRS axis ${Math.round(axis)} degrees, ${axisName(axis).toLowerCase()}`}>
        <path d={`M0 0L${x0} ${y0}A70 70 0 0 1 ${x1} ${y1}Z`} className="axis-normal" />
        <circle r="70" className="axis-ring" />
        {SPOKES.map(([lead, a]) => { const [x, y] = on(a, 70), [bx, by] = on(a, 85); return <g key={lead}><line x1={-x} y1={-y} x2={x} y2={y} className="axis-spoke" /><text x={bx} y={by + 4}>{lead}</text></g>; })}
        {axis !== null && <g className="axis-arrow" data-out={axis < -30 || axis > 90} style={{ transform: `rotate(${axis}deg)` }}><line x2="56" /><path d="M66 0L50 -7V7Z" /></g>}
      </svg>
      <figcaption>{axis === null ? "Axis not measurable" : <><strong>{Math.round(axis)}°</strong> {axisName(axis).toLowerCase()}</>}</figcaption>
    </figure>
  );
}

export function Measure({ ecg }: { ecg: Ecg }) {
  const edited = useStore((s) => s.marks), kept = useStore((s) => s.saved.find((v) => v.id === ecg.id)), focus = useStore((s) => s.focusLead), set = useStore((s) => s.set);
  const normal = useNormal(!!ecg.signals.full), values = useIntervals(ecg), m = ecg.measured;
  const plot = useRef<HTMLDivElement>(null), grabbed = useRef<keyof Marks | null>(null);
  const to = m ? Math.min(PRE + POST, PRE + Math.round(m.rr * 0.82)) : PRE + POST;
  const marks = edited ?? m?.marks;

  const draw = useCallback((g: CanvasRenderingContext2D, w: number, h: number) => {
    if (!m) return;
    const TOP = w < 780 ? 52 : 30; // narrow screens put the marker names on two rows
    const seen = m.waves.flatMap((v) => (v ? Array.from(v.subarray(FROM, to)) : [])), hi = Math.max(0.4, ...seen) * 1.05, lo = Math.min(-0.3, ...seen) * 1.05;
    const X = (i: number) => ((i - FROM) / (to - FROM)) * w, Y = (v: number) => TOP + ((hi - v) / (hi - lo)) * (h - TOP - FOOT);
    g.font = font(13); g.fillStyle = SOFT; g.strokeStyle = RULE; g.lineWidth = 1;
    for (let i = PRE - 100; i < to; i += 50) { g.beginPath(); g.moveTo(X(i), TOP); g.lineTo(X(i), h - FOOT); g.stroke(); g.textAlign = "center"; if ((i - PRE) % 100 === 0) g.fillText(`${((i - PRE) * 1000) / FS} ms`, Math.min(w - 24, X(i)), h - 5); }
    m.waves.forEach((v, lead) => {
      if (!v) return;
      const chosen = focus === lead;
      g.beginPath();
      for (let i = FROM; i < to; i++) if (i === FROM) g.moveTo(X(i), Y(v[i])); else g.lineTo(X(i), Y(v[i]));
      g.strokeStyle = INK; g.globalAlpha = focus === null ? 0.5 : chosen ? 1 : 0.13; g.lineWidth = chosen ? 2.5 : 1.4; g.stroke(); g.globalAlpha = 1;
    });
  }, [m, to, focus]);
  const [ref] = useCanvas(draw);

  if (!m || !marks || !values) return <div className="wrap view"><h1>No average beat to measure</h1><p className="lede">There are too few steady beats to average. Use the calipers on the Overview page instead.</p></div>;

  const place = (key: keyof Marks, at: number) => {
    const order = HANDLES.map((h) => marks[h.key]), k = HANDLES.findIndex((h) => h.key === key);
    const before = order.slice(0, k).findLast((v) => v !== null) ?? FROM, after = order.slice(k + 1).find((v) => v !== null) ?? to - 1;
    set({ marks: { ...marks, [key]: Math.round(Math.max(before + 2, Math.min(after - 2, at))) } });
  };
  const move = (e: PointerEvent) => {
    if (!grabbed.current || !plot.current) return;
    const r = plot.current.getBoundingClientRect();
    place(grabbed.current, FROM + ((e.clientX - r.left) / r.width) * (to - FROM));
  };
  const keys = (key: keyof Marks, at: number) => (e: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (step) { e.preventDefault(); place(key, at + step * (e.shiftKey ? 5 : 1)); }
  };
  const rows = [
    { key: "pr", name: "PR interval", value: values.pr, range: normal?.pr, scale: [80, 320], none: "No steady P wave" },
    { key: "qrs", name: "QRS duration", value: values.qrs, range: normal?.qrs, scale: [50, 200], none: "" },
    { key: "qtc", name: "QTc (Fridericia)", value: values.qtc, range: normal?.qtc, scale: [300, 560], none: "T wave end not clear" },
  ];
  const known = rows.filter((r) => r.value !== null && r.range), outside = known.filter((r) => r.value! < r.range!.p5 || r.value! > r.range!.p95);
  return (
    <div className="wrap view measure">
      <header className="head"><h1>{values.pr === null ? "No steady P wave" : `PR\u00a0${Math.round(values.pr)}`}, {`QRS\u00a0${Math.round(values.qrs)}`}{values.qtc === null ? "\u00a0ms, T wave end not clear" : `, QTc\u00a0${Math.round(values.qtc)}\u00a0ms`}</h1>
        <p className="lede">{edited ? "Markers moved by hand." : "The edges of the average beat were found automatically. Drag a marker to correct it."}</p></header>
      {ecg.armsSwapped && <p className="notice">Lead I looks like V6 upside down. The arm electrodes may be exchanged, and then the axis below is wrong.</p>}
      <div className="chart beat-plot" ref={plot}>
          <canvas ref={ref} role="img" aria-label="Average beat of all 12 leads laid over each other" />
          {HANDLES.map(({ key, name }) => {
            const at = marks[key];
            return at !== null && (
              <button key={key} className="mark" data-low={key === "on" || key === "t"} data-near={(at - FROM) / (to - FROM) < 0.2} data-side={key === "off" ? "right" : "left"} style={{ left: `${((at - FROM) / (to - FROM)) * 100}%` }} role="slider" aria-label={name} aria-valuenow={((at - PRE) * 1000) / FS} aria-valuetext={`${((at - PRE) * 1000) / FS} ms from the middle of the QRS`}
                onPointerDown={(e) => { grabbed.current = key; e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={move} onPointerUp={() => { grabbed.current = null; }} onPointerCancel={() => { grabbed.current = null; }} onKeyDown={keys(key, at)}>
                <span>{name}</span>
              </button>
            );
          })}
        </div>
        <div className="tools"><label className="picker">Show<select value={focus ?? ""} onChange={(e) => set({ focusLead: e.target.value === "" ? null : +e.target.value })}><option value="">all 12 leads</option>{LEADS.map((l, i) => <option key={l} value={i}>lead {l}</option>)}</select></label>
        <span className="spacer" />
        {edited && kept && JSON.stringify(kept.marks) !== JSON.stringify(edited) && <button className="link" onClick={() => void keepMarks()}>Keep these markers</button>}
        {edited && <button className="link" onClick={() => set({ marks: null })}>Restore automatic markers</button>}
      </div>
      <div className="split wide-left"><table className="interval-table">
        <thead><tr><th>Interval</th><th>This ECG</th><th>Middle 90% of normal test ECGs</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const [lo, hi] = r.scale, x = (v: number) => `${Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100))}%`;
            return (
              <tr key={r.key}>
                <td>{r.name}</td><td><strong>{r.value === null ? r.none : `${Math.round(r.value)} ms`}</strong></td>
                <td>{r.range && <span className="range"><span className="range-bar"><i style={{ left: x(r.range.p5), right: `calc(100% - ${x(r.range.p95)})` }} />{r.value !== null && <b data-out={r.value < r.range.p5 || r.value > r.range.p95} style={{ left: x(r.value) }} />}</span>{r.range.p5} to {r.range.p95} ms</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table><AxisDial axis={values.axis} /></div>
      {known.length > 0 && <p className="reading">{outside.length ? `${outside.map((r) => `${r.name} is ${r.value! > r.range!.p95 ? "longer" : "shorter"} than in most normal test ECGs`).join(". ")}. Check its markers above before relying on it.` : "Every interval measured here falls where most normal test ECGs do."}</p>}
      <div className="mores"><More title="How certain are these numbers?"><p>QT is {values.qt === null ? "not measured" : `${Math.round(values.qt)} ms before rate correction`}. It is the least certain of the three, because the end of the T wave is gradual. Compare with the ranges shown here: other machines place the edges differently.</p></More></div>
    </div>
  );
}
