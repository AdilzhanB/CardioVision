"use client";

import { useCallback, useMemo, useState } from "react";
import { More } from "@/components/More";
import { CLASSES, inText, LEADS, LEAD_QUARTER, RHYTHM_LEAD } from "@/lib/ecg";
import { useStore, type Ecg } from "@/lib/store";
import { seek } from "@/lib/clock";
import { ClassPicker } from "@/components/ClassPicker";
import { HeartScene } from "@/components/HeartScene";
import { font, INK, RED, SOFT, useCanvas } from "@/components/useCanvas";

const NAME = 40, SIDE = 92, HEAD = 4, FOOT = 20;

export function Evidence({ ecg }: { ecg: Ecg }) {
  const evidence = useStore((s) => s.evidence), progress = useStore((s) => s.evidenceProgress), target = useStore((s) => s.target);
  const result = useStore((s) => s.result), set = useStore((s) => s.set);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [place, setPlace] = useState<"sheet" | "heart">("sheet"), [show, setShow] = useState({ loop: true, leads: true, glass: true });
  const toggle = (key: keyof typeof show) => setShow((v) => ({ ...v, [key]: !v[key] }));
  const name = inText(CLASSES[target]);
  const data = useMemo(() => {
    if (!evidence) return null;
    const cells = evidence.windows.subarray(target * 480, target * 480 + 480), leads = evidence.leads.subarray(target * 12, target * 12 + 12);
    return { cells, leads, most: Math.max(0.02, ...Array.from(cells).filter(Number.isFinite)), leadMost: Math.max(0.02, ...leads) };
  }, [evidence, target]);

  const draw = useCallback((g: CanvasRenderingContext2D, w: number, h: number) => {
    if (!data) return;
    const cw = (w - NAME - SIDE) / 40, rh = (h - HEAD - FOOT) / 12;
    g.font = font(w < 700 ? 12 : 14); g.textBaseline = "middle";
    for (let l = 0; l < 12; l++) {
      const y = HEAD + l * rh;
      g.fillStyle = INK; g.fillText(LEADS[l], 2, y + rh / 2);
      for (let i = 0; i < 40; i++) {
        const v = data.cells[l * 40 + i];
        if (Number.isNaN(v)) continue;
        const a = Math.max(0, v) / data.most;
        g.fillStyle = a > 0.04 ? `rgba(227,18,42,${0.1 + 0.9 * a})` : "#f3f3f3";
        g.fillRect(NAME + i * cw + 0.75, y + 1, cw - 1.5, rh - 2);
      }
      const drop = Math.max(0, data.leads[l]), bar = (drop / data.leadMost) * (SIDE - 48);
      g.fillStyle = RED; g.beginPath(); g.roundRect(w - SIDE + 10, y + rh * 0.25, Math.max(1, bar), rh * 0.5, [0, 3, 3, 0]); g.fill();
      if (drop >= data.leadMost * 0.5) { g.fillStyle = INK; g.fillText(drop.toFixed(2), w - SIDE + 15 + bar, y + rh / 2); }
    }
    g.fillStyle = SOFT;
    for (let s = 0; s <= 10; s += 2.5) { g.textAlign = s === 10 ? "right" : "left"; g.fillText(`${s} s`, NAME + s * 4 * cw, h - 8); }
    g.textAlign = "left"; g.fillText("whole lead", w - SIDE + 10, h - 8);
  }, [data]);
  const [ref] = useCanvas(draw);

  if (!data) return <div className="wrap view reader-wait" role="status"><p>{result ? `Hiding one piece at a time, ${Math.round(progress * 100)}%` : "Waiting for the first scores"}</p><progress max={1} value={progress} /></div>;
  const best = LEADS.map((l, i) => ({ l, v: data.leads[i] })).sort((a, b) => b.v - a.v)[0];
  return (
    <div className="view">
      <div className="wrap head"><h1>{best.v >= 0.02 ? `Hiding lead ${best.l} lowers the ${name} score most, by ${best.v.toFixed(2)}` : `Hiding any single lead barely changes the ${name} score`}</h1></div>
      <div className="wrap tools"><ClassPicker /><div className="segmented" role="group" aria-label="Show">
        <button aria-pressed={place === "sheet"} onClick={() => setPlace("sheet")}>On the ECG</button>
        <button aria-pressed={place === "heart"} onClick={() => setPlace("heart")}>On the heart</button>
      </div>
      {place === "heart" && <><span className="spacer" />
        <button className="tool" aria-pressed={show.loop} disabled={!ecg.loop} onClick={() => toggle("loop")}>Vector loop</button>
        <button className="tool" aria-pressed={show.leads} onClick={() => toggle("leads")}>Leads</button>
        <button className="tool" aria-pressed={show.glass} onClick={() => toggle("glass")}>See through</button></>}
      </div>
      {place === "sheet" ? <>
      <div className="wrap"><div className="chart heat">
        <canvas ref={ref} role="img" aria-label={`Score fall for ${name} when each quarter second of each lead is hidden`}
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
            const l = Math.floor((y - HEAD) / ((r.height - HEAD - FOOT) / 12)), i = Math.floor((x - NAME) / ((r.width - NAME - SIDE) / 40));
            if (l < 0 || l > 11) return setTip(null);
            const v = i >= 0 && i < 40 ? data.cells[l * 40 + i] : i >= 40 ? data.leads[l] : NaN;
            setTip(Number.isNaN(v) ? null : { x, y, text: `${LEADS[l]}, ${i >= 40 ? "whole lead" : `${(i / 4).toFixed(2)} to ${((i + 1) / 4).toFixed(2)} s`}: ${v >= 0 ? "score falls" : "score rises"} ${Math.abs(v).toFixed(3)}` });
          }}
          onPointerLeave={() => setTip(null)}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const l = Math.floor((e.clientY - r.top - HEAD) / ((r.height - HEAD - FOOT) / 12)), t = ((e.clientX - r.left - NAME) / (r.width - NAME - SIDE)) * 10;
            if (l >= 0 && l < 12) set({ focusLead: l });
            if (t >= 0 && t < 10) seek(t);
          }} />
        {tip && <div className="tip" style={{ left: tip.x, top: tip.y }}>{tip.text}</div>}
      </div></div>
      <div className="wrap why-note"><p className="reading">Redder means the score fell further when that quarter second was replaced by a straight line. It shows what the model used, not where disease is.</p></div>
      <div className="wrap mores"><More title="Show as a table">
        <table><thead><tr><th>Lead</th><th>Score fall when hidden</th><th>Most sensitive moment</th></tr></thead>
          <tbody>{LEADS.map((l, i) => {
            const from = i === RHYTHM_LEAD ? 0 : LEAD_QUARTER[i] * 10, row = Array.from(data.cells.subarray(i * 40 + from, i * 40 + from + (i === RHYTHM_LEAD ? 40 : 10)));
            const top = row.indexOf(Math.max(...row));
            return <tr key={l}><td>{l}</td><td>{data.leads[i].toFixed(3)}</td><td>{((from + top) / 4).toFixed(2)} s</td></tr>;
          })}</tbody></table>
      </More></div>
      </> : <>
      <div className="wrap"><div className="stage"><HeartScene glass={show.glass} leads={show.leads} loop={show.loop && !!ecg.loop} /></div></div>
      <div className="wrap why-note"><p className="reading">Larger, redder markers are the leads that mattered more to the {name} score. {show.loop && ecg.loop && "The dark loop is the heart's electrical direction over one beat. "}Drag to turn it. This is a reference heart, not the patient&apos;s.</p></div>
      </>}
    </div>
  );
}
