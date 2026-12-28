"use client";

import { useCallback, useEffect, useState } from "react";
import { ModelTabs } from "@/components/ModelTabs";
import { More } from "@/components/More";
import { CLASSES, CLASS_NAMES } from "@/lib/ecg";
import { useStore, type ModelRecord } from "@/lib/store";
import { font, INK, MID, RULE, SOFT, useCanvas } from "@/components/useCanvas";

function Learning({ model }: { model: ModelRecord }) {
  const [tip, setTip] = useState<{ x: number; text: string } | null>(null);
  const rows = model.history.filter((h) => h.normalisation === "millivolt" && h.seed === 1);
  const draw = useCallback((g: CanvasRenderingContext2D, w: number, h: number) => {
    const lo = 0.84, hi = 0.94, X = (e: number) => 38 + ((e - 1) / (rows.length - 1)) * (w - 140), Y = (v: number) => 8 + ((hi - v) / (hi - lo)) * (h - 32);
    g.font = font(13); g.textBaseline = "middle";
    [0.84, 0.88, 0.92].forEach((v) => { g.strokeStyle = RULE; g.beginPath(); g.moveTo(38, Y(v)); g.lineTo(w - 102, Y(v)); g.stroke(); g.fillStyle = SOFT; g.fillText(v.toFixed(2), 0, Y(v)); });
    ([["val_full_10s", MID, "full 10 s"], ["val_paper_3x4", INK, "3 by 4 sheet"]] as const).forEach(([key, colour, label]) => {
      g.beginPath(); rows.forEach((r, i) => { const y = Y(Math.max(lo, r[key])); if (i) g.lineTo(X(r.epoch), y); else g.moveTo(X(r.epoch), y); });
      g.strokeStyle = colour; g.lineWidth = 2; g.lineJoin = "round"; g.stroke();
      g.fillStyle = INK; g.fillText(label, w - 94, Y(rows[rows.length - 1][key]));
    });
    g.fillStyle = SOFT; g.fillText("epoch 1", 38, h - 8); g.textAlign = "right"; g.fillText(String(rows.length), X(rows.length), h - 8); g.textAlign = "left";
  }, [rows]);
  const [ref] = useCanvas(draw);
  return <div className="chart tall"><canvas ref={ref} role="img" aria-label="Validation AUROC by training epoch" onPointerLeave={() => setTip(null)} onPointerMove={(e) => {
    const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left, i = Math.round(((x - 38) / (r.width - 140)) * (rows.length - 1)), row = rows[i];
    setTip(row ? { x, text: `Epoch ${row.epoch}: sheet ${row.val_paper_3x4.toFixed(3)}, full ${row.val_full_10s.toFixed(3)}` } : null);
  }} />{tip && <div className="tip" style={{ left: tip.x, top: 30 }}>{tip.text}</div>}</div>;
}

interface Checked { pr_auroc_first_degree_block: number; pr_first_degree_block: { n: number }; qrs_auroc_bundle_block: number; qrs_bundle_block: { n: number }; qtc_auroc_long_qt: number; long_qt: { n: number }; arm_swap: { records: number; caught: number; false_alarms: number } }

function Measurements({ input }: { input: "paper_3x4" | "full_10s" }) {
  const [all, setAll] = useState<{ [key: string]: Checked } | null>(null);
  useEffect(() => { fetch("/data/measurements.json").then((r) => r.json()).then(setAll).catch(() => {}); }, []);
  if (!all) return null;
  const m = all[input];
  return (
    <More title="Are the measurements right?">
      <table><thead><tr><th>Measurement</th><th>Separates</th><th>AUROC</th><th>ECGs with it</th></tr></thead><tbody>
        <tr><td>PR interval</td><td>First-degree block</td><td>{m.pr_auroc_first_degree_block.toFixed(3)}</td><td>{m.pr_first_degree_block.n}</td></tr>
        <tr><td>QRS duration</td><td>Bundle branch block</td><td>{m.qrs_auroc_bundle_block.toFixed(3)}</td><td>{m.qrs_bundle_block.n}</td></tr>
        <tr><td>QTc</td><td>Long QT</td><td>{m.qtc_auroc_long_qt.toFixed(3)}</td><td>{m.long_qt.n}, too few to be sure</td></tr>
      </tbody></table>
      <p className="status">The arm electrode check catches {Math.round(m.arm_swap.caught * 100)}% of simulated swaps and wrongly warns on {(m.arm_swap.false_alarms * 100).toFixed(1)}% of {m.arm_swap.records.toLocaleString("en")} ECGs. The intervals were not compared with a cardiologist&apos;s measurements.</p>
    </More>
  );
}

export function Accuracy() {
  const model = useStore((s) => s.model);
  const [input, setInput] = useState<"paper_3x4" | "full_10s">("paper_3x4");
  if (!model) return null;
  const test = model.test[input], [lo, hi] = test.macro_auroc_ci95;
  return (
    <div className="wrap view solo">
      <ModelTabs on="results" />
      <div className="head"><h1>{test.macro_auroc.toFixed(3)} average AUROC on {model.records.test.toLocaleString("en")} test ECGs</h1>
        <p className="lede">The chance that the model scores a random ECG with a label above a random ECG without it. The 95% interval runs from {lo.toFixed(3)} to {hi.toFixed(3)}. No test patient was used in training.</p>
      </div>
      <div className="stack-wide">
        <div className="segmented" role="group" aria-label="Input">
          <button aria-pressed={input === "paper_3x4"} onClick={() => setInput("paper_3x4")}>3 by 4 sheet</button>
          <button aria-pressed={input === "full_10s"} onClick={() => setInput("full_10s")}>Full 10 seconds</button></div>
      <div className="table-scroll"><table className="big-table">
        <thead><tr><th>Class</th><th>AUROC</th><th>Caught</th><th>Correctly cleared</th><th>Test ECGs</th></tr></thead>
        <tbody>{CLASSES.map((c) => { const p = test.per_class[c]; return <tr key={c}><td>{CLASS_NAMES[c]}</td><td>{p.auroc.toFixed(3)}</td><td>{Math.round(p.sensitivity * 100)}%</td><td>{Math.round(p.specificity * 100)}%</td><td>{p.positives}</td></tr>; })}</tbody>
      </table></div></div>
      <section className="block split">
        <h2 className="big">What has not been tested</h2>
        <ul className="plain">
          <li>Sheets were simulated from clean signals. Accuracy after photographing real paper has not been measured.</li>
          <li>All data comes from one German collection, PTB-XL. Other hospitals and machines are untested.</li>
          <li>Five broad classes only. Rhythm disorders such as atrial fibrillation are not among them.</li>
        </ul>
      </section>
      <div className="mores">
        <Measurements input={input} />
        <More title="How did it learn?"><p>Validation AUROC after each pass over the training ECGs.</p><Learning model={model} /></More>
      </div>
      <section className="block split" id="credits">
        <h2 className="big">Credits</h2>
        <ul className="plain">
          <li>Photo tracing: Takashi Someya (stage 2) and hengck23 (stages 0 and 1), PhysioNet ECG digitization challenge.</li>
          <li>ECG data: PTB-XL 1.0.3, Wagner et al., PhysioNet, CC BY 4.0.</li>
          <li>3D heart: Visible Human female heart, Human Reference Atlas, HuBMAP, CC BY 4.0.</li>
          <li>Classifier, checks and this site: © 2026 CardioVision.</li>
        </ul>
      </section>
    </div>
  );
}
