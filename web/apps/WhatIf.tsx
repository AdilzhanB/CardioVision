"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CLASSES, inText, LEADS } from "@/lib/ecg";
import { paintSheet, sheetSize } from "@/lib/sheet";
import { describe, probe, useStore, type Ecg } from "@/lib/store";
import { damaged, isDamaged, NO_DAMAGE, type Damage } from "@/lib/whatif";
import { CARMINE, font, INK, RULE, SOFT, useCanvas } from "@/components/useCanvas";
import { ClassPicker } from "./Evidence";
import { useFlagged } from "./Findings";

const SLIDERS = [
  { key: "noise", name: "Muscle noise", max: 0.4, min: 0, step: 0.02, unit: "mV" },
  { key: "wander", name: "Baseline wander", max: 1.6, min: 0, step: 0.05, unit: "mV" },
  { key: "gain", name: "Height read as", max: 2, min: 0.4, step: 0.05, unit: "times" },
] as const;
type Kind = (typeof SLIDERS)[number]["key"];
const POINTS = 9;

/** One class score as a single disturbance grows. */
function Curve({ curve, kind, value, threshold, name }: { curve: number[][] | null; kind: (typeof SLIDERS)[number]; value: number; threshold: number; name: string }) {
  const target = useStore((s) => s.target);
  const draw = useCallback((g: CanvasRenderingContext2D, w: number, h: number) => {
    const L = 30, R = 76, X = (v: number) => L + ((v - kind.min) / (kind.max - kind.min)) * (w - L - R), Y = (v: number) => 8 + (1 - v) * (h - 32);
    g.font = font(12); g.textBaseline = "middle"; g.lineWidth = 1; g.strokeStyle = RULE; g.fillStyle = SOFT;
    [0, 0.5, 1].forEach((v) => { g.beginPath(); g.moveTo(L, Y(v)); g.lineTo(w - R, Y(v)); g.stroke(); g.fillText(v.toFixed(1), 2, Y(v)); });
    g.fillText(String(kind.min), L, h - 7); g.textAlign = "right"; g.fillText(`${kind.max} ${kind.unit}`, w - R, h - 7); g.textAlign = "left";
    g.strokeStyle = INK; g.setLineDash([5, 4]); g.beginPath(); g.moveTo(L, Y(threshold)); g.lineTo(w - R, Y(threshold)); g.stroke(); g.setLineDash([]);
    g.fillStyle = INK; g.fillText("threshold", w - R + 6, Y(threshold));
    if (!curve) return;
    g.strokeStyle = CARMINE; g.lineWidth = 2; g.lineJoin = "round"; g.beginPath();
    curve.forEach((s, i) => { const x = X(kind.min + ((kind.max - kind.min) * i) / (POINTS - 1)); if (i) g.lineTo(x, Y(s[target])); else g.moveTo(x, Y(s[target])); });
    g.stroke();
    const p = ((value - kind.min) / (kind.max - kind.min)) * (POINTS - 1), a = Math.floor(p), b = Math.min(POINTS - 1, a + 1), y = curve[a][target] + (curve[b][target] - curve[a][target]) * (p - a);
    g.beginPath(); g.arc(X(value), Y(y), 5.5, 0, 7); g.fillStyle = CARMINE; g.fill(); g.strokeStyle = "#fff"; g.lineWidth = 2; g.stroke();
  }, [curve, kind, value, threshold, target]);
  const [ref] = useCanvas(draw);
  return <canvas ref={ref} role="img" aria-label={`${name} score as ${kind.name.toLowerCase()} grows`} />;
}

export function WhatIf({ ecg }: { ecg: Ecg }) {
  const rows = useFlagged(), target = useStore((s) => s.target);
  const [damage, setDamage] = useState<Damage>(NO_DAMAGE), [kind, setKind] = useState<Kind>("noise");
  const [scores, setScores] = useState<number[] | null>(null), [curve, setCurve] = useState<{ key: string; data: number[][] } | null>(null), [failed, setFailed] = useState(false);
  const change = (patch: Partial<Damage>) => setDamage((d) => ({ ...d, ...patch }));
  const slider = SLIDERS.find((s) => s.key === kind)!;
  const after = useMemo(() => describe(damaged(ecg.signals, damage), { title: ecg.title, kind: ecg.kind }), [ecg, damage]);
  // The curve depends on everything except the slider it sweeps.
  const curveKey = JSON.stringify({ ...damage, [kind]: 0, kind });

  useEffect(() => {
    let live = true;
    const id = setTimeout(() => probe([after.signals]).then(([s]) => { if (live) setScores(s); }).catch(() => live && setFailed(true)), 60);
    return () => { live = false; clearTimeout(id); };
  }, [after]);
  useEffect(() => {
    let live = true;
    const { kind: k, ...rest } = JSON.parse(curveKey) as Damage & { kind: Kind }, s = SLIDERS.find((v) => v.key === k)!;
    const id = setTimeout(() => {
      const steps = Array.from({ length: POINTS }, (_, i) => damaged(ecg.signals, { ...rest, [k]: s.min + ((s.max - s.min) * i) / (POINTS - 1) }));
      probe(steps).then((data) => { if (live) setCurve({ key: curveKey, data }); }).catch(() => live && setFailed(true));
    }, 160);
    return () => { live = false; clearTimeout(id); };
  }, [ecg, curveKey]);

  const size = sheetSize("sheet");
  const draw = useCallback((g: CanvasRenderingContext2D, w: number) => paintSheet(g, after.signals, "sheet", w / size.w, font(Math.max(9, (w / size.w) * 3.4), 600)), [after, size.w]);
  const [ref] = useCanvas(draw);
  if (!rows) return <div className="app waiting" role="status"><p>Waiting for the first scores</p></div>;

  const now = rows.map((r) => ({ ...r, now: scores?.[r.index] ?? r.score }));
  const changed = now.filter((r) => r.above !== r.now >= r.threshold), hurt = isDamaged(damage), ready = curve?.key === curveKey ? curve.data : null;
  const caught = after.problem ?? (after.armsSwapped && !ecg.armsSwapped ? "CardioVision notices: the arm electrodes look exchanged." : null);
  const name = inText(CLASSES[target]);
  return (
    <div className="app whatif">
      <h2>{!hurt ? "Damage this ECG and watch the scores" : after.problem ? "This ECG would be refused" : changed.length ? `The answer changes: ${changed.map((r) => `${inText(r.id)} ${r.above ? "drops below" : "rises above"} its threshold`).join(", ")}` : "The answer holds"}</h2>
      <div className="whatif-body">
        <section className="controls">
          {SLIDERS.map((s) => (
            <label key={s.key}><span>{s.name}<output>{damage[s.key].toFixed(2)} {s.unit}</output></span>
              <input type="range" min={s.min} max={s.max} step={s.step} value={damage[s.key]} onChange={(e) => { change({ [s.key]: +e.target.value }); setKind(s.key); }} onFocus={() => setKind(s.key)} /></label>
          ))}
          <label className="check"><input type="checkbox" checked={damage.swap} disabled={!ecg.signals.full} onChange={(e) => change({ swap: e.target.checked })} />Arm electrodes exchanged{!ecg.signals.full && " (needs a digital recording)"}</label>
          <label className="check"><input type="checkbox" checked={damage.fast} onChange={(e) => change({ fast: e.target.checked })} />Printed at 50 mm/s, read as 25</label>
          <label className="picker">Lead with no signal<select value={damage.lost ?? ""} onChange={(e) => change({ lost: e.target.value === "" ? null : +e.target.value })}><option value="">None</option>{LEADS.map((l, i) => <option key={l} value={i}>{l}</option>)}</select></label>
          <button className="button" disabled={!hurt} onClick={() => setDamage(NO_DAMAGE)}>Repair the ECG</button>
        </section>
        <section className="whatif-view">
          <div style={{ aspectRatio: `${size.w} / ${size.h}` }}><canvas ref={ref} role="img" aria-label="The damaged ECG" /></div>
          {caught && <p className="notice" role="status">{caught}</p>}
        </section>
      </div>
      <div className="whatif-body">
        <ul className="scores compact" data-refused={!!after.problem}>
          {now.map((r) => (
            <li key={r.id}><span className="score-name">{r.name}</span><span className="score-value">{r.now.toFixed(2)}{Math.abs(r.now - r.score) >= 0.01 && <small> was {r.score.toFixed(2)}</small>}</span>
              <span className="track"><span className="fill" data-above={r.now >= r.threshold} style={{ width: `${r.now * 100}%` }} /><span className="limit" style={{ left: `${r.threshold * 100}%` }} /></span></li>
          ))}
        </ul>
        <section>
          <div className="tools"><ClassPicker /><span className="status">as {slider.name.toLowerCase()} changes</span></div>
          <div className="chart short"><Curve curve={ready} kind={slider} value={damage[kind]} threshold={rows[target].threshold} name={name} /></div>
        </section>
      </div>
      {failed && <p className="error" role="alert">The model could not score the damaged ECG. Close this window and open it again.</p>}
      <p className="status">Simulated damage on this one ECG. It shows where this answer breaks, not how often the model fails on real photos.</p>
    </div>
  );
}
