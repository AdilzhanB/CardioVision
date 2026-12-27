"use client";

import { useCallback, useState } from "react";
import { CLASSES, CLASS_NAMES } from "@/lib/ecg";
import { useStore, type ModelRecord } from "@/lib/store";
import { font, INK, PETROL, RULE, SOFT, useCanvas } from "@/components/useCanvas";

function Learning({ model }: { model: ModelRecord }) {
  const [tip, setTip] = useState<{ x: number; text: string } | null>(null);
  const rows = model.history.filter((h) => h.normalisation === "millivolt" && h.seed === 1);
  const draw = useCallback((g: CanvasRenderingContext2D, w: number, h: number) => {
    const lo = 0.84, hi = 0.94, X = (e: number) => 38 + ((e - 1) / (rows.length - 1)) * (w - 140), Y = (v: number) => 8 + ((hi - v) / (hi - lo)) * (h - 32);
    g.font = font(12); g.textBaseline = "middle";
    [0.84, 0.88, 0.92].forEach((v) => { g.strokeStyle = RULE; g.beginPath(); g.moveTo(38, Y(v)); g.lineTo(w - 102, Y(v)); g.stroke(); g.fillStyle = SOFT; g.fillText(v.toFixed(2), 0, Y(v)); });
    ([["val_full_10s", PETROL, "full 10 s"], ["val_paper_3x4", INK, "3 by 4 sheet"]] as const).forEach(([key, colour, label]) => {
      g.beginPath(); rows.forEach((r, i) => { const y = Y(Math.max(lo, r[key])); if (i) g.lineTo(X(r.epoch), y); else g.moveTo(X(r.epoch), y); });
      g.strokeStyle = colour; g.lineWidth = 2; g.lineJoin = "round"; g.stroke();
      g.fillStyle = INK; g.fillText(label, w - 94, Y(rows[rows.length - 1][key]));
    });
    g.fillStyle = SOFT; g.fillText("epoch 1", 38, h - 8); g.textAlign = "right"; g.fillText(String(rows.length), X(rows.length), h - 8); g.textAlign = "left";
  }, [rows]);
  const [ref] = useCanvas(draw);
  return <div className="chart short"><canvas ref={ref} role="img" aria-label="Validation AUROC by training epoch" onPointerLeave={() => setTip(null)} onPointerMove={(e) => {
    const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left, i = Math.round(((x - 38) / (r.width - 140)) * (rows.length - 1)), row = rows[i];
    setTip(row ? { x, text: `Epoch ${row.epoch}: sheet ${row.val_paper_3x4.toFixed(3)}, full ${row.val_full_10s.toFixed(3)}` } : null);
  }} />{tip && <div className="tip" style={{ left: tip.x, top: 30 }}>{tip.text}</div>}</div>;
}

export function Record() {
  const model = useStore((s) => s.model);
  const [input, setInput] = useState<"paper_3x4" | "full_10s">("paper_3x4");
  if (!model) return null;
  const test = model.test[input], [lo, hi] = test.macro_auroc_ci95;
  return (
    <div className="app record">
      <div className="tools"><div className="segmented" role="group" aria-label="Input">
        <button aria-pressed={input === "paper_3x4"} onClick={() => setInput("paper_3x4")}>3 by 4 sheet</button>
        <button aria-pressed={input === "full_10s"} onClick={() => setInput("full_10s")}>Full 10 seconds</button></div></div>
      <p className="headline">{test.macro_auroc.toFixed(3)}<span>average AUROC on {model.records.test.toLocaleString("en")} test recordings, 95% interval {lo.toFixed(3)} to {hi.toFixed(3)}</span></p>
      <table>
        <thead><tr><th>Class</th><th>AUROC</th><th>Caught</th><th>Correctly cleared</th><th>Test ECGs</th></tr></thead>
        <tbody>{CLASSES.map((c) => { const p = test.per_class[c]; return <tr key={c}><td>{CLASS_NAMES[c]}</td><td>{p.auroc.toFixed(3)}</td><td>{Math.round(p.sensitivity * 100)}%</td><td>{Math.round(p.specificity * 100)}%</td><td>{p.positives}</td></tr>; })}</tbody>
      </table>
      <h3>Validation AUROC while training</h3>
      <Learning model={model} />
      <h3>What this does not show</h3>
      <ul className="plain">
        <li>Sheets were simulated from clean signals. Accuracy after photographing real paper has not been measured.</li>
        <li>All data comes from one German collection, PTB-XL. Other hospitals and machines are untested.</li>
        <li>Five broad classes only. Rhythm disorders such as atrial fibrillation are not among them.</li>
      </ul>
      <h3>Credits</h3>
      <ul className="plain">
        <li>Photo tracing: Takashi Someya (stage 2) and hengck23 (stages 0 and 1), PhysioNet ECG digitization challenge.</li>
        <li>ECG data: PTB-XL 1.0.3, Wagner et al., PhysioNet, CC BY 4.0.</li>
        <li>3D heart: Visible Human female heart, Human Reference Atlas, HuBMAP, CC BY 4.0.</li>
        <li>Classifier, checks and this workspace: Baidalin Adilzhan and Kurmangali Nurasyl, NIS Almaty.</li>
      </ul>
    </div>
  );
}
