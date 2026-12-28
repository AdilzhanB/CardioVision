"use client";

import { useRouter } from "next/navigation";
import { useCallback, useMemo } from "react";
import { More } from "@/components/More";
import { CLASS_NAMES, CLASSES, LEADS } from "@/lib/ecg";
import { axisName, intervals, PRE, type Measured } from "@/lib/measure";
import { setEarlier, useStore, type Earlier, type Ecg } from "@/lib/store";
import { ecgPath } from "@/lib/views";
import { font, INK, SOFT, useCanvas } from "@/components/useCanvas";
import { useIntervals } from "./Measure";

const FROM = PRE - 110, TO = PRE + 210;
const GREY = "#a3a3a3";

/** Average distance between two beats, in mV, over QRS and T. */
function gap(a: Measured, b: Measured, lead: number) {
  const x = a.waves[lead], y = b.waves[lead];
  if (!x || !y) return 0;
  let s = 0;
  for (let i = PRE - 30; i < PRE + 180; i++) s += Math.abs(x[i] - y[i]);
  return s / 210;
}

function Beats({ before, after, lead, scale, most }: { before: Measured; after: Measured; lead: number; scale: [number, number]; most: boolean }) {
  const [lo, hi] = scale;
  const draw = useCallback((g: CanvasRenderingContext2D, w: number, h: number) => {
    const a = before.waves[lead], b = after.waves[lead], X = (i: number) => ((i - FROM) / (TO - FROM)) * w, Y = (v: number) => 4 + ((hi - v) / (hi - lo)) * (h - 8);
    if (a && b) {
      g.beginPath();
      for (let i = FROM; i < TO; i++) g.lineTo(X(i), Y(a[i]));
      for (let i = TO - 1; i >= FROM; i--) g.lineTo(X(i), Y(b[i]));
      g.fillStyle = "rgba(227,18,42,.22)"; g.fill();
    }
    ([[a, GREY], [b, INK]] as const).forEach(([v, colour]) => {
      if (!v) return;
      g.beginPath(); for (let i = FROM; i < TO; i++) g.lineTo(X(i), Y(v[i]));
      g.strokeStyle = colour; g.lineWidth = 1.8; g.lineJoin = "round"; g.stroke();
    });
    g.font = font(13, 700); g.fillStyle = INK; g.fillText(LEADS[lead], 6, 16);
    if (!a || !b) { g.font = font(13); g.fillStyle = SOFT; g.fillText("no steady beat", 6, 32); }
  }, [before, after, lead, lo, hi]);
  const [ref] = useCanvas(draw);
  return <div className="beat-cell" data-most={most}><canvas ref={ref} role="img" aria-label={`Lead ${LEADS[lead]}, earlier and now`} /></div>;
}

function Source({ ecg }: { ecg: Ecg }) {
  const library = useStore((s) => s.library), saved = useStore((s) => s.saved), chosen = useStore((s) => s.earlier?.ecg.title);
  return (
    <label className="picker">Earlier ECG
      <select value="" onChange={(e) => {
        void setEarlier(e.target.value);
      }}>
        <option value="" disabled>{chosen ?? "Choose"}</option>
        <option value={ecg.id}>The ECG open now</option>
        {saved.length > 0 && <optgroup label="Your ECGs">{saved.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</optgroup>}
        <optgroup label="Examples">{library.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</optgroup>
      </select>
    </label>
  );
}

function Body({ ecg, earlier }: { ecg: Ecg; earlier: Earlier }) {
  const model = useStore((s) => s.model), result = useStore((s) => s.result), now = useIntervals(ecg);
  const a = earlier.ecg.measured, b = ecg.measured;
  const view = useMemo(() => {
    if (!a || !b) return null;
    const all = [...a.waves, ...b.waves].flatMap((v) => (v ? Array.from(v.subarray(FROM, TO)) : [])).sort((x, y) => x - y);
    const gaps = LEADS.map((_, i) => gap(a, b, i));
    return { scale: [Math.min(-0.3, all[0] * 1.05), Math.max(0.4, all[all.length - 1] * 1.05)] as [number, number], gaps, most: gaps.indexOf(Math.max(...gaps)) };
  }, [a, b]);
  const old = a && intervals(a), ms = (v: number | null | undefined) => (v == null ? "Not clear" : `${Math.round(v)} ms`);
  const rate = (e: Ecg) => (e.rhythm.rate === null ? "Not clear" : `${Math.round(e.rhythm.rate)} per minute`);
  const delta = (x: number | null | undefined, y: number | null | undefined) => (x == null || y == null ? "" : `${y - x >= 0 ? "+" : "−"}${Math.abs(Math.round(y - x))}`);
  const rows = [
    ["Heart rate", rate(earlier.ecg), rate(ecg), delta(earlier.ecg.rhythm.rate, ecg.rhythm.rate)],
    ["PR interval", ms(old?.pr), ms(now?.pr), delta(old?.pr, now?.pr)],
    ["QRS duration", ms(old?.qrs), ms(now?.qrs), delta(old?.qrs, now?.qrs)],
    ["QTc", ms(old?.qtc), ms(now?.qtc), delta(old?.qtc, now?.qtc)],
    ["Axis", old?.axis == null ? "Not clear" : `${Math.round(old.axis)}°, ${axisName(old.axis).toLowerCase()}`, now?.axis == null ? "Not clear" : `${Math.round(now.axis)}°, ${axisName(now.axis).toLowerCase()}`, ""],
  ];
  return (
    <>
      <div className="head"><h1>{view ? view.gaps[view.most] < 0.01 ? "The two ECGs have the same beat shape" : `The beat changed most in lead ${LEADS[view.most]}` : "One of the ECGs has no steady beat to compare"}</h1>
      <p className="legend"><i className="key pale" /> {earlier.ecg.title} <i className="key ink" /> now: {ecg.title} <i className="swatch" /> difference</p></div>
      {view && a && b && <div className="beat-grid">{[0, 3, 6, 9, 1, 4, 7, 10, 2, 5, 8, 11].map((lead) => <Beats key={lead} before={a} after={b} lead={lead} scale={view.scale} most={view.most === lead && view.gaps[lead] >= 0.01} />)}</div>}
      <table><thead><tr><th>Measured</th><th>Earlier</th><th>Now</th><th>Change</th></tr></thead><tbody>{rows.map(([n, x, y, d]) => <tr key={n}><td>{n}</td><td>{x}</td><td>{y}</td><td>{d}</td></tr>)}</tbody></table>
      <div className="mores"><More title="How the model scores changed">
        <table><thead><tr><th>Model score</th><th>Earlier</th><th>Now</th></tr></thead><tbody>{CLASSES.map((c, i) => {
          const t = model?.thresholds[c] ?? 1, cell = (s: number | undefined) => (s === undefined ? "…" : <span data-above={s >= t} className="score-cell">{s.toFixed(2)}{s >= t && " above"}</span>);
          return <tr key={c}><td>{CLASS_NAMES[c]}</td><td>{earlier.ecg.problem ? "Not scored" : cell(earlier.scores?.[i])}</td><td>{ecg.problem ? "Not scored" : cell(result?.scores[i])}</td></tr>;
        })}</tbody></table>
      </More></div>
      {ecg.entry?.id === "pair-after" && earlier.ecg.entry?.id === "pair-before" && <p className="status">PTB-XL labels the first ECG normal and the second an inferior infarction. This patient was picked because the model reads both correctly. For other patients in the test set it does not always do so.</p>}
      <p className="status">Electrode placement, posture and heart rate also change the beat shape, so a difference is a reason to look, not a finding.</p>
    </>
  );
}

export function Compare({ ecg }: { ecg: Ecg }) {
  const earlier = useStore((s) => s.earlier), router = useRouter();
  const pair = () => { void setEarlier("pair-before"); router.push(ecgPath("pair-after", "compare")); };
  return (
    <div className="wrap view compare">
      {!earlier && <div className="head"><h1>Has anything changed?</h1><p className="lede">Choose an earlier ECG to lay it under this one.</p></div>}
      <div className="tools"><Source ecg={ecg} /><button className="link" onClick={pair}>Or see one patient, 18 days apart</button></div>
      {earlier && <Body ecg={ecg} earlier={earlier} />}
    </div>
  );
}
