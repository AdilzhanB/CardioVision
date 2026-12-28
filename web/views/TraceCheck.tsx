"use client";

import { useCallback } from "react";
import { More } from "@/components/More";
import { FS, QUARTER } from "@/lib/ecg";
import { MAX_MISMATCH } from "@/lib/quality";
import type { Ecg } from "@/lib/store";
import { RED, font, INK, RULE, SOFT, useCanvas } from "@/components/useCanvas";

function Overlay({ ecg }: { ecg: Ecg }) {
  const { printed, strip } = ecg.signals.raw;
  const draw = useCallback((g: CanvasRenderingContext2D, w: number, h: number) => {
    const a = printed[1], b = strip.subarray(0, QUARTER), all = [...a, ...b], hi = Math.max(...all) + 0.1, lo = Math.min(...all) - 0.1;
    const X = (i: number) => (i / QUARTER) * w, Y = (v: number) => 4 + ((hi - v) / (hi - lo)) * (h - 26);
    const bad = ecg.checks[0];
    if (!bad.passed) { g.fillStyle = "rgba(227,18,42,.1)"; g.fillRect(X((bad.at - 0.12) * FS), 0, X(0.24 * FS), h - 20); }
    g.strokeStyle = RULE; g.beginPath(); g.moveTo(0, Y(0)); g.lineTo(w, Y(0)); g.stroke();
    ([[b, INK, 4, 0.35], [a, RED, 1.75, 1]] as const).forEach(([x, colour, width, alpha]) => {
      g.beginPath(); for (let i = 0; i < QUARTER; i += 2) { if (i) g.lineTo(X(i), Y(x[i])); else g.moveTo(X(i), Y(x[i])); }
      g.globalAlpha = alpha; g.strokeStyle = colour; g.lineWidth = width; g.stroke(); g.globalAlpha = 1;
    });
    g.fillStyle = SOFT; g.font = font(13); g.fillText("0 s", 0, h - 4); g.textAlign = "right"; g.fillText("2.5 s", w, h - 4); g.textAlign = "left";
  }, [printed, strip, ecg.checks]);
  const [ref] = useCanvas(draw);
  return <div className="chart tall"><canvas ref={ref} role="img" aria-label="Lead II from its row drawn over the same seconds of the rhythm strip" /></div>;
}

export function TraceCheck({ ecg }: { ecg: Ecg }) {
  const passed = ecg.checks.every((c) => c.passed);
  return (
    <More id="trace-check" start={!passed} title={passed ? "The trace agrees with itself" : `Look at the page near ${ecg.checks.find((c) => !c.passed)!.at.toFixed(1)} s`}>
      <Overlay ecg={ecg} />
      <p className="legend"><i className="key red" /> lead II in its row <i className="key pale" /> same seconds on the rhythm strip</p>
      <div className="split"><p className="lede">A 12-lead sheet prints lead II twice, and lead I plus lead III must equal lead II. A stain, fold or pen mark breaks that.</p>
      <table>
        <thead><tr><th>Check</th><th>Largest gap</th><th>Result</th></tr></thead>
        <tbody>{ecg.checks.map((c) => <tr key={c.name}><td>{c.name}</td><td>{c.mismatch.toFixed(2)} mV</td><td>{c.passed ? "Agrees" : `Differs at ${c.at.toFixed(1)} s`}</td></tr>)}</tbody>
      </table></div>
      <p className="status">A gap over {MAX_MISMATCH} mV held for 60 ms is flagged. Marks on V1 to V6 cannot be caught this way.</p>
    </More>
  );
}
