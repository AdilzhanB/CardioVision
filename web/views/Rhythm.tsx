"use client";

import { useCallback, useMemo, useState } from "react";
import { More } from "@/components/More";
import { AFTER, BEFORE } from "@/lib/beats";
import { seek } from "@/lib/clock";
import { FS } from "@/lib/ecg";
import type { Ecg } from "@/lib/store";
import { RED, font, INK, RULE, SOFT, useCanvas } from "@/components/useCanvas";

function Poincare({ rr }: { rr: number[] }) {
  const draw = useCallback((g: CanvasRenderingContext2D, w: number, h: number) => {
    const lo = Math.min(...rr) * 0.9, hi = Math.max(...rr) * 1.06, s = Math.min(w - 48, h - 40), X = (v: number) => 44 + ((v - lo) / (hi - lo)) * s, Y = (v: number) => 8 + s - ((v - lo) / (hi - lo)) * s;
    g.strokeStyle = RULE; g.lineWidth = 1; g.strokeRect(44, 8, s, s);
    g.beginPath(); g.moveTo(X(lo), Y(lo)); g.lineTo(X(hi), Y(hi)); g.stroke();
    rr.slice(1).forEach((v, i) => { g.beginPath(); g.arc(X(rr[i]), Y(v), 5, 0, 7); g.fillStyle = INK; g.fill(); g.strokeStyle = "#fff"; g.lineWidth = 2; g.stroke(); });
    g.fillStyle = SOFT; g.font = font(13); g.textAlign = "center"; g.fillText("this interval, ms", 44 + s / 2, s + 26);
    g.textAlign = "right"; [lo, hi].forEach((v) => g.fillText(String(Math.round(v)), 40, Y(v) + (v === hi ? 10 : 0)));
    g.save(); g.translate(12, 8 + s / 2); g.rotate(-Math.PI / 2); g.textAlign = "center"; g.fillText("next interval, ms", 0, 0); g.restore(); g.textAlign = "left";
  }, [rr]);
  const [ref] = useCanvas(draw);
  return <div className="chart tall"><canvas ref={ref} role="img" aria-label="Poincaré plot of beat intervals" /></div>;
}

export function Rhythm({ ecg }: { ecg: Ecg }) {
  const { beats, rr, rate } = ecg.rhythm, { cuts, typical } = ecg.shapes;
  const [picked, setPicked] = useState<number | null>(null);
  const odd = useMemo(() => cuts.filter((c) => !c.similar), [cuts]);
  const isOdd = (index: number) => odd.some((c) => c.index === index);

  const beatsPlot = useCallback((g: CanvasRenderingContext2D, w: number, h: number) => {
    const all = cuts.flatMap((c) => Array.from(c.wave)), hi = Math.max(0.5, ...all) * 1.08, lo = Math.min(-0.3, ...all) * 1.08;
    const X = (i: number) => (i / (BEFORE + AFTER)) * w, Y = (v: number) => 8 + ((hi - v) / (hi - lo)) * (h - 30);
    g.strokeStyle = RULE; g.beginPath(); g.moveTo(0, Y(0)); g.lineTo(w, Y(0)); g.stroke();
    const line = (wave: Float32Array, colour: string, width: number) => {
      g.beginPath(); wave.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v))));
      g.strokeStyle = colour; g.lineWidth = width; g.stroke();
    };
    cuts.filter((c) => c.similar).forEach((c) => line(c.wave, "rgba(10,10,10,.2)", 1.5));
    if (typical) line(typical, INK, 2.5);
    odd.forEach((c) => line(c.wave, RED, 2));
    const chosen = cuts.find((c) => c.index === picked);
    if (chosen) line(chosen.wave, chosen.similar ? INK : RED, 4);
    g.fillStyle = SOFT; g.font = font(13);
    g.textAlign = "left"; g.fillText(`${-BEFORE * 2} ms`, 0, h - 4); g.textAlign = "center"; g.fillText("QRS", X(BEFORE), h - 4); g.textAlign = "right"; g.fillText(`${AFTER * 2} ms`, w, h - 4);
    g.textAlign = "left";
  }, [cuts, typical, odd, picked]);
  const [beatRef] = useCanvas(beatsPlot);
  if (rate === null) return <div className="wrap view"><h1>No rhythm to measure</h1><p className="lede">Fewer than three beats were found, so the rate is unknown. Check the rhythm strip on the sheet.</p></div>;
  const longest = Math.max(...rr);
  return (
    <div className="wrap view">
      <header className="head"><h1>{Math.round(rate)} beats per minute</h1><p className="lede">{beats.length} beats in 10 s, {Math.round(Math.min(...rr))} to {Math.round(longest)} ms apart. {odd.length ? `${odd.length} of ${cuts.length} complete beats ${odd.length === 1 ? "has" : "have"} a different shape from the rest.` : "All complete beats share one shape."}</p></header>
      <section className="stack-wide">
        <h2>Time between beats</h2>
        <ol className="intervals">
          {rr.map((v, i) => (
            <li key={i}><button style={{ height: `${(v / longest) * 100}%` }} data-odd={isOdd(i + 1)} aria-label={`Interval ${i + 1}: ${Math.round(v)} ms`} title={`${Math.round(v)} ms`}
              onPointerEnter={() => setPicked(i + 1)} onPointerLeave={() => setPicked(null)} onClick={() => seek(beats[i + 1] / FS - 0.2)}><span>{Math.round(v)}</span></button></li>
          ))}
        </ol>
        <p className="reading">{longest / Math.min(...rr) < 1.15 ? `Even bars mean an even rhythm. The longest gap here is only ${Math.round((longest / Math.min(...rr) - 1) * 100)}% longer than the shortest.` : `Uneven bars mean an uneven rhythm. The longest gap here is ${Math.round((longest / Math.min(...rr) - 1) * 100)}% longer than the shortest.`}</p>
      </section>
      <section className="stack-wide"><h2>Beats laid over each other</h2><div className="chart tall"><canvas ref={beatRef} role="img" aria-label={`${cuts.length} beats aligned, ${odd.length} with a different shape`} /></div>
        <p className="legend"><i className="key ink" /> typical {odd.length > 0 && <><i className="key red" /> different shape</>}</p></section>
      <div className="mores">
        <More title="Each interval against the next"><Poincare rr={rr} /><p className="legend">Points on the diagonal mean a steady rhythm.</p></More>
        {ecg.sokolow !== null && <More title="Voltage"><p>S in V1 plus R in V5 or V6 is {ecg.sokolow.toFixed(2)} mV. 3.5 mV is the usual limit for hypertrophy.</p></More>}
      </div>
    </div>
  );
}
