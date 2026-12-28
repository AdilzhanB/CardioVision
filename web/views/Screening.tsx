"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ModelTabs } from "@/components/ModelTabs";
import { More } from "@/components/More";
import { CLASSES, inText } from "@/lib/ecg";
import { crowd, histogram, outcomeAt, type Scored } from "@/lib/screening";
import { useStore } from "@/lib/store";
import { RED, font, INK, MID, PALE, RULE, SOFT, useCanvas } from "@/components/useCanvas";
import { ClassPicker } from "@/components/ClassPicker";

interface File { scores: number[][]; labels: string[] }
const BINS = 40;

/** Test scores with the label above the line and without it below. */
function Spread({ bars, limit, name }: { bars: ReturnType<typeof histogram>; limit: number; name: string }) {
  const draw = useCallback((g: CanvasRenderingContext2D, w: number, h: number) => {
    const mid = h / 2, most = Math.max(...bars.ill, ...bars.well), bar = w / BINS;
    bars.ill.forEach((v, i) => {
      const past = (i + 0.5) / BINS >= limit;
      g.fillStyle = past ? INK : RED; g.fillRect(i * bar + 1, mid - 1 - (v / most) * (mid - 18), bar - 2, (v / most) * (mid - 18));
      g.fillStyle = past ? MID : PALE; g.fillRect(i * bar + 1, mid + 1, bar - 2, (bars.well[i] / most) * (mid - 18));
    });
    g.strokeStyle = RULE; g.beginPath(); g.moveTo(0, mid); g.lineTo(w, mid); g.stroke();
    g.font = font(13); g.fillStyle = SOFT; g.fillText(`labelled ${name}`, 2, 12); g.fillText("not labelled", 2, h - 5);
    g.strokeStyle = INK; g.lineWidth = 2; g.beginPath(); g.moveTo(limit * w, 0); g.lineTo(limit * w, h); g.stroke();
  }, [bars, limit, name]);
  const [ref] = useCanvas(draw);
  return <div className="chart tall"><canvas ref={ref} role="img" aria-label={`Scores of test recordings with and without ${name}`} /></div>;
}

export function Screening() {
  const target = useStore((s) => s.target), model = useStore((s) => s.model);
  const [file, setFile] = useState<File | null>(null), [failed, setFailed] = useState(false);
  const [limits, setLimits] = useState<Record<number, number>>({}), [share, setShare] = useState(0.1);
  useEffect(() => { fetch("/data/screening.json").then((r) => (r.ok ? r.json() : Promise.reject())).then(setFile).catch(() => setFailed(true)); }, []);
  const id = CLASSES[target], name = id === "NORM" ? "a normal ECG" : inText(id), standard = model?.thresholds[id] ?? 0.5, limit = limits[target] ?? standard;
  const data = useMemo<Scored | null>(() => file && { scores: file.scores[target].map((v) => v / 1000), sick: Array.from(file.labels[target], (v) => v === "1") }, [file, target]);
  const bars = useMemo(() => data && histogram(data, BINS), [data]);
  const rates = useMemo(() => data && outcomeAt(data, limit), [data, limit]);
  const group = useMemo(() => rates && crowd(rates, share), [rates, share]);

  const people = useCallback((g: CanvasRenderingContext2D, w: number, h: number) => {
    if (!group) return;
    const columns = Math.max(20, Math.round(Math.sqrt((1000 * w) / h))), rows = Math.ceil(1000 / columns), step = Math.min(w / columns, h / rows), r = step * 0.36;
    const kinds: [number, string][] = [[group.caught, INK], [group.missed, RED], [group.alarms, MID], [group.cleared, PALE]];
    let n = 0;
    kinds.forEach(([count, colour]) => {
      for (let k = 0; k < count; k++, n++) {
        g.beginPath(); g.arc((Math.floor(n / rows) + 0.5) * step, ((n % rows) + 0.5) * step, r, 0, 7);
        g.fillStyle = colour; g.fill();
      }
    });
  }, [group]);
  const [peopleRef] = useCanvas(people);
  if (failed) return <div className="wrap view solo"><h1>The test scores did not load</h1><p className="lede">Check the connection and reload the page.</p></div>;

  const flagged = group ? group.caught + group.alarms : 0;
  return (
    <div className="wrap view solo screening">
      <ModelTabs on="clinic" />
      <div className="head"><h1>{group ? `Of 1,000 people, ${group.caught + group.missed} have ${name}. The model finds ${group.caught} and misses ${group.missed}.` : "What would it mean in a clinic?"}</h1>
        <ClassPicker /></div>
      <div className="people"><canvas ref={peopleRef} role="img" aria-label={group ? `${group.caught} found, ${group.missed} missed, ${group.alarms} false alarms, ${group.cleared} correctly cleared` : ""} /></div>
      {group && <p className="legend"><i className="dot black" /> found ({group.caught}) <i className="dot red" /> missed ({group.missed}) <i className="dot mid" /> false alarm ({group.alarms}) <i className="dot pale" /> correctly cleared ({group.cleared})</p>}
      <div className="split">
        <div className="stack">
          <p className="lede">{flagged ? `${flagged} people are flagged, and ${Math.round((group!.caught / flagged) * 100)}% of them really have it.` : "Nobody is flagged at this threshold."}</p>
          <p className="status">{rates && `At this threshold the model catches ${Math.round(rates.sensitivity * 100)}% and correctly clears ${Math.round(rates.specificity * 100)}% of the 2,158 test recordings.`}</p>
        </div>
        <div className="stack">
          <label className="slider"><span>How common is it in this group<output>{Math.round(share * 100)}%</output></span><input type="range" min={0.01} max={0.5} step={0.01} value={share} onChange={(e) => setShare(+e.target.value)} /></label>
          <label className="slider"><span>Threshold for a flag<output>{limit.toFixed(2)}</output></span><input type="range" min={0.01} max={0.99} step={0.01} value={limit} onChange={(e) => setLimits({ ...limits, [target]: +e.target.value })} /></label>
          {limit !== standard && <button className="link" onClick={() => setLimits({ ...limits, [target]: standard })}>Return to {standard.toFixed(2)}</button>}
        </div>
      </div>
      <div className="mores">
        <More title="Where does the threshold cut?">{bars && <Spread bars={bars} limit={limit} name={name} />}</More>
        <More title="What this leaves out"><p>These are hospital recordings, printed from clean signals. Real screening would meet different people and real photos, so expect different numbers. Moving the threshold here does not change the scores of any ECG.</p></More>
      </div>
    </div>
  );
}
