"use client";

import { PauseIcon, PlayIcon } from "@phosphor-icons/react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { PhotoTrace } from "@/components/PhotoTrace";
import { calm, play } from "@/components/Site";
import { font, INK, RED, RULE, SOFT, useCanvas } from "@/components/useCanvas";
import { clock, seek, useClock } from "@/lib/clock";
import { decodeInt16, FS, fromRecording } from "@/lib/ecg";
import { intervals, PRE } from "@/lib/measure";
import { describe, useStore, type TracedPage } from "@/lib/store";
import { ecgPath } from "@/lib/views";

const HeartScene = dynamic(() => import("@/components/HeartScene").then((m) => m.HeartScene), { ssr: false });

/** One real beat, in seconds from the start of the recording. */
interface Beat { strip: Float32Array; at: number; p: number; on: number; off: number; t: number; pr: number; qrs: number; qt: number }

function readBeat(buffer: ArrayBuffer): Beat | null {
  const ecg = describe(fromRecording(decodeInt16(buffer, 12)), { title: "Normal ECG", kind: "recording" }), m = ecg.measured, v = m && intervals(m);
  if (!m || !v || v.pr === null || v.qt === null || m.marks.p === null || m.marks.t === null) return null;
  const { beats } = ecg.rhythm, at = beats[Math.floor(beats.length / 2)], s = (mark: number) => (at + mark - PRE) / FS;
  return { strip: ecg.signals.strip, at, p: s(m.marks.p), on: s(m.marks.on), off: s(m.marks.off), t: s(m.marks.t), pr: v.pr, qrs: v.qrs, qt: v.qt };
}
const windowOf = (b: Beat) => [b.p - 0.1, b.t + 0.14] as const;
const phaseAt = (b: Beat, t: number) => (t < b.p || t > b.t ? -1 : t < b.on ? 0 : t < b.off ? 1 : 2);

/** One beat drawn slowly. The part under the pen is red here and in the heart beside it. */
function BeatChart({ beat }: { beat: Beat }) {
  const [phase, setPhase] = useState(-1), playing = useStore((s) => s.playing);
  const draw = useCallback((g: CanvasRenderingContext2D, w: number, h: number) => {
    const [from, to] = windowOf(beat), part = beat.strip.subarray(Math.floor(from * FS), Math.ceil(to * FS)), hi = Math.max(...part), lo = Math.min(...part);
    const X = (t: number) => ((t - from) / (to - from)) * w, Y = (v: number) => 30 + ((hi - v) / (hi - lo)) * (h - 40), now = phaseAt(beat, clock.t);
    const edges = [beat.p, beat.on, beat.off, beat.t];
    g.strokeStyle = RULE; g.lineWidth = 1; g.beginPath();
    edges.forEach((e) => { const x = Math.round(X(e)) + 0.5; g.moveTo(x, 0); g.lineTo(x, h); }); g.stroke();
    g.font = font(13, 500); g.textAlign = "center";
    ["P", "QRS", "T"].forEach((name, i) => { g.fillStyle = i === now ? RED : SOFT; g.fillText(name, (X(edges[i]) + X(edges[i + 1])) / 2, 13); });
    const line = (a: number, b: number, colour: string, width: number) => {
      const i0 = Math.max(0, Math.round(a * FS)), i1 = Math.round(b * FS); if (i1 <= i0) return;
      g.beginPath(); for (let i = i0; i <= i1; i++) g.lineTo(X(i / FS), Y(beat.strip[i]));
      g.strokeStyle = colour; g.lineWidth = width; g.lineJoin = g.lineCap = "round"; g.stroke();
    };
    const pen = Math.max(from, Math.min(to, clock.t));
    line(from, to, "#cfcfcf", 2); line(from, pen, INK, 2.5);
    if (now >= 0) line(edges[now], pen, RED, 3.5);
    g.beginPath(); g.arc(X(pen), Y(beat.strip[Math.round(pen * FS)]), 5, 0, 7); g.fillStyle = RED; g.fill();
  }, [beat]);
  const [ref, paint] = useCanvas(draw);
  useClock((t) => {
    const [from, to] = windowOf(beat);
    if (t < from || t > to) seek(from); else { paint(); setPhase(phaseAt(beat, t)); }
  });
  useEffect(() => {
    clock.speed = 0.22;
    if (calm()) seek((beat.on + beat.off) / 2); else { seek(windowOf(beat)[0]); play(true); }
    return () => { clock.speed = 1; play(false); seek(0); };
  }, [beat]);
  const show = (from: number, to: number, k: number) => { play(false); seek(from + (to - from) * k); };
  const steps = [
    { title: "Upper chambers squeeze", text: `The signal takes ${Math.round(beat.pr)} ms to reach the lower chambers. This is the PR interval.`, go: () => show(beat.p, beat.on, 0.45) },
    { title: "Lower chambers fire", text: `All of the big muscle is triggered within ${Math.round(beat.qrs)} ms. A wide QRS means one side is late.`, go: () => show(beat.on, beat.off, 0.6) },
    { title: "The muscle resets", text: `Firing and recovery together take ${Math.round(beat.qt)} ms. This is the QT interval.`, go: () => show(beat.off, beat.t, 0.5) },
  ];
  return (
    <section className="wrap beat" aria-label="One heartbeat, step by step">
      <div className="beat-chart"><canvas ref={ref} role="img" aria-label="One beat of a normal ECG with its P wave, QRS complex and T wave" /></div>
      <div className="beat-steps">{steps.map((s, i) => <button key={s.title} data-now={phase === i} onClick={s.go}><strong>{s.title}</strong><span>{s.text}</span></button>)}</div>
      <div className="beat-foot">
        <button className="tool row" onClick={() => play(!playing)}>{playing ? <PauseIcon size={15} weight="fill" /> : <PlayIcon size={15} weight="fill" />}{playing ? "Pause" : "Play"}</button>
        <p className="status">A real beat from a normal ECG, slowed about 5 times. In the heart above, the working chamber turns red.</p>
      </div>
    </section>
  );
}

interface Figures { beat: { wave: number[]; marks: number[] }; pair: { lead: string; before: number[]; after: number[] }; why: number[]; rr: number[]; stress: number[] }

/** Lines stretched to any width while the stroke keeps its thickness. */
function Lines({ lines, children }: { lines: { values: number[]; colour: string }[]; children?: React.ReactNode }) {
  const all = lines.flatMap((l) => l.values), hi = Math.max(...all), lo = Math.min(...all);
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
      {children}
      {lines.map(({ values, colour }) => <path key={colour} fill="none" stroke={colour} strokeWidth="1.75" strokeLinejoin="round" vectorEffect="non-scaling-stroke" d={values.map((v, i) => `${i ? "L" : "M"}${((i / (values.length - 1)) * 100).toFixed(2)} ${(4 + ((hi - v) / (hi - lo)) * 90).toFixed(2)}`).join("")} />)}
    </svg>
  );
}
function Bars({ values, red }: { values: number[]; red: (v: number) => boolean }) {
  const most = Math.max(...values), step = 100 / values.length;
  return <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>{values.map((v, i) => { const h = Math.max(1.5, (Math.max(0, v) / most) * 94); return <rect key={i} x={i * step + step * 0.12} width={step * 0.76} y={100 - h} height={h} fill={red(v) ? RED : "#c4c4c4"} />; })}</svg>;
}

function Tools({ f, missed }: { f: Figures; missed: number[] | undefined }) {
  const most = Math.max(...f.why), longest = Math.max(...f.rr);
  const tools = [
    { href: ecgPath("normal", "measure"), name: "Measure a beat", text: "Four edges give PR, QRS and QTc. Drag any of them.", figure: <Lines lines={[{ values: f.beat.wave, colour: INK }]}>{f.beat.marks.map((x) => <line key={x} x1={x * 100} x2={x * 100} y1="0" y2="100" stroke={RED} strokeWidth="1.25" vectorEffect="non-scaling-stroke" />)}</Lines> },
    { href: ecgPath("afib", "rhythm"), name: "See the rhythm", text: "Each bar is the wait between two beats. Red marks the longest, here in atrial fibrillation.", figure: <Bars values={f.rr} red={(v) => v === longest} /> },
    { href: ecgPath("inferior-mi", "why"), name: "Ask why", text: "Each bar is a lead. The red one moved this infarction score most.", figure: <Bars values={f.why} red={(v) => v === most} /> },
    { href: ecgPath("pair-after", "compare"), name: "Compare over time", text: `One patient, 18 days apart. The red beat is the later one, in lead ${f.pair.lead}.`, figure: <Lines lines={[{ values: f.pair.before, colour: "#a3a3a3" }, { values: f.pair.after, colour: RED }]} /> },
    { href: ecgPath("lbbb", "stress"), name: "Break it on purpose", text: "Add noise until the answer changes, and learn where it stops being safe.", figure: <Lines lines={[{ values: f.stress, colour: INK }]} /> },
    { href: "/practice", name: "Read against the model", text: "You go first on sixty ECGs. It gets some wrong, like the one drawn here.", figure: missed && <Lines lines={[{ values: missed, colour: INK }]} /> },
  ];
  return <div className="tools-grid">{tools.map((t) => <Link key={t.name} href={t.href}><span className="figure">{t.figure}</span><h3>{t.name}</h3><span>{t.text}</span></Link>)}</div>;
}

const fetched = <T,>(url: string, set: (v: T) => void) => { fetch(url).then((r) => (r.ok ? r.json() : Promise.reject())).then(set).catch(() => {}); };

export function Home() {
  const model = useStore((s) => s.model), previews = useStore((s) => s.previews);
  const [page, setPage] = useState<TracedPage | null>(null), [figures, setFigures] = useState<Figures | null>(null), [beat, setBeat] = useState<Beat | null>(null);
  const heart = useRef<HTMLDivElement>(null), [seen, setSeen] = useState(true);
  useEffect(() => {
    fetched("/cases/photo-page.json", setPage); fetched("/cases/figures.json", setFigures);
    fetch("/cases/normal.bin").then((r) => (r.ok ? r.arrayBuffer() : Promise.reject())).then((b) => setBeat(readBeat(b))).catch(() => {});
    const o = new IntersectionObserver(([e]) => setSeen(e.isIntersecting)); // no 3D drawing while it is off screen
    if (heart.current) o.observe(heart.current);
    return () => o.disconnect();
  }, []);
  const mi = model?.test.paper_3x4.per_class.MI, caught = mi && Math.round(mi.sensitivity * 100);
  return (
    <>
      <section className="wrap hero">
        <div className="hero-text">
          <h1>Read a paper ECG with your phone</h1>
          <p>Photograph a printed ECG. Measure it, score it, and see why the model gave that score.</p>
          <div className="row"><Link className="button primary" href="/library">Open an ECG</Link><Link className="button" href="/ecg/photo">See an example</Link></div>
        </div>
        <div className="hero-heart" ref={heart} aria-hidden><HeartScene beats={beat ? [beat.at] : []} controls={false} paused={!seen} /></div>
      </section>
      {beat ? <BeatChart beat={beat} /> : <div className="wrap beat"><div className="beat-chart" /></div>}
      <section className="wrap home-block">
        <div className="split"><h2 className="big">From photo to signal</h2><p>The page is flattened and the ink is followed line by line. Drag across the photo to see the traced line in red.</p></div>
        {page && <PhotoTrace page={page} />}
        <p className="reading">A sheet prints lead II twice, so the trace can be checked against itself. On this page a pen mark makes the two disagree near 2.2 seconds, and the site says so.</p>
      </section>
      <section className="wrap home-block"><h2 className="big">What you can do with it</h2>{figures && <Tools f={figures} missed={previews.missed} />}</section>
      {mi && caught !== undefined && (
        <section className="wrap home-block split">
          <div className="hundred" role="img" aria-label={`${caught} of 100 dots are black, ${100 - caught} are red`}>{Array.from({ length: 100 }, (_, i) => <i key={i} data-miss={i >= caught} />)}</div>
          <div className="stack">
            <h2 className="big">Of 100 ECGs with an infarction, it finds {caught} and misses {100 - caught}</h2>
            <p>Measured on {mi.positives} infarction ECGs from patients the model never saw, drawn as sheets from clean signals. Accuracy on real phone photos has not been measured, so a score is a reason to look, never a diagnosis.</p>
            <Link className="link" href="/accuracy">See every result and limit</Link>
          </div>
        </section>
      )}
    </>
  );
}
