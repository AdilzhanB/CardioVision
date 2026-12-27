"use client";

import { useCallback, useState } from "react";
import { FS, toCsv } from "@/lib/ecg";
import { paintSheet, sheetSize } from "@/lib/sheet";
import { useStore, type Ecg } from "@/lib/store";
import { font, useCanvas } from "@/components/useCanvas";
import { axisName } from "@/lib/measure";
import { useIntervals } from "./Measure";
import { useFlagged } from "./Findings";

function save(blob: Blob, name: string) {
  const a = document.createElement("a"), url = URL.createObjectURL(blob);
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function Report({ ecg }: { ecg: Ecg }) {
  const values = useIntervals(ecg), marks = useStore((s) => s.marks), rows = useFlagged(), [name, setName] = useState(""), [note, setNote] = useState("");
  const size = sheetSize("sheet"), { rate, rr } = ecg.rhythm;
  const layers = useCallback(() => ({ beats: ecg.rhythm.beats.map((b) => ({ at: b / FS, odd: ecg.shapes.cuts.some((c) => c.beat === b && !c.similar) })), flags: ecg.checks.filter((c) => !c.passed).map((c) => c.at) }), [ecg]);
  const draw = useCallback((g: CanvasRenderingContext2D, w: number) => paintSheet(g, ecg.signals, "sheet", w / size.w, font(Math.max(9, (w / size.w) * 3.4), 600), layers()), [ecg, size.w, layers]);
  const [ref] = useCanvas(draw);
  const file = ecg.title.replace(/\.\w+$/, "").replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase();
  const png = () => {
    const c = document.createElement("canvas"), k = 10; c.width = size.w * k; c.height = size.h * k;
    paintSheet(c.getContext("2d")!, ecg.signals, "sheet", k, font(34, 600), layers());
    c.toBlob((b) => b && save(b, `${file}.png`));
  };
  return (
    <div className="wrap view report">
      <div className="head no-print"><h1>One page to keep</h1><div className="row">
        <button className="button primary" onClick={() => window.print()}>Print or save PDF</button>
        <button className="button" onClick={png}>Save image</button>
        <button className="button" onClick={() => save(new Blob([toCsv(ecg.signals)], { type: "text/csv" }), `${file}.csv`)}>Save signal as CSV</button>
      </div></div>
      <article className="page">
        <header><h2>ECG screening report</h2><p>Research prototype. Not for diagnosis.</p></header>
        <div className="fields">
          <label>Patient or case<input value={name} onChange={(e) => setName(e.target.value)} placeholder={ecg.entry ? `PTB-XL ${ecg.entry.record}` : "Leave blank if unknown"} /></label>
          <p>Source: {ecg.title}</p><p>Printed {new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}</p>
        </div>
        <div className="page-ecg" style={{ aspectRatio: `${size.w} / ${size.h}` }}><canvas ref={ref} role="img" aria-label="12-lead ECG" /></div>
        <div className="report-columns">
          <table><thead><tr><th>Model class</th><th>Score</th><th>Threshold</th><th>Result</th></tr></thead>
            <tbody>{ecg.problem && <tr><td colSpan={4}>Not scored. {ecg.problem}</td></tr>}{rows?.map((r) => <tr key={r.id}><td>{r.name}</td><td>{r.score.toFixed(2)}</td><td>{r.threshold.toFixed(2)}</td><td>{r.above ? "Above" : "Below"}</td></tr>)}</tbody></table>
          <table><tbody>
            <tr><td>Heart rate</td><td>{rate === null ? "Not measurable" : `${Math.round(rate)} per minute`}</td></tr>
            <tr><td>Beat intervals</td><td>{rate === null ? "Not measurable" : `${Math.round(Math.min(...rr))} to ${Math.round(Math.max(...rr))} ms`}</td></tr>
            {values && <tr><td>PR, QRS, QTc{marks && " (markers set by hand)"}</td><td>{values.pr === null ? "no steady P" : Math.round(values.pr)}, {Math.round(values.qrs)}, {values.qtc === null ? "not clear" : Math.round(values.qtc)} ms</td></tr>}
            {values && values.axis !== null && <tr><td>QRS axis</td><td>{Math.round(values.axis)}°, {axisName(values.axis).toLowerCase()}</td></tr>}
            {ecg.armsSwapped && <tr><td>Electrodes</td><td>Arm electrodes may be exchanged</td></tr>}
            <tr><td>Beats with a different shape</td><td>{ecg.shapes.cuts.filter((c) => !c.similar).length} of {ecg.shapes.cuts.length}</td></tr>
            {ecg.checks.map((c) => <tr key={c.name}><td>{c.name}</td><td>{c.passed ? "Agrees" : `Differs near ${c.at.toFixed(1)} s`}</td></tr>)}
          </tbody></table>
        </div>
        <label className="note">Clinician note<textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      </article>
    </div>
  );
}
