"use client";

import { motion, useMotionValueEvent, useScroll, useTransform, type MotionValue } from "motion/react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { PhotoTrace } from "@/components/PhotoTrace";
import { calm, play } from "@/components/Site";
import { Strip } from "@/components/Strip";
import { useCanvas } from "@/components/useCanvas";
import { clock, seek, useClock } from "@/lib/clock";
import { decodeInt16, FS, fromRecording } from "@/lib/ecg";
import { intervals, PRE } from "@/lib/measure";
import { describe, useStore, type TracedPage } from "@/lib/store";
import { ecgPath } from "@/lib/views";

const HeartScene = dynamic(() => import("@/components/HeartScene").then((m) => m.HeartScene), { ssr: false });

/** One real beat, in seconds from the start of the recording. */
interface Beat { strip: Float32Array; beats: number[]; p: number; on: number; off: number; t: number; r: number; tall: number; pr: number; qrs: number; qt: number }

/** Evens out recorder steps between waves so the line stays clean at 40 times its size. Steep parts are left alone. */
function steady(strip: Float32Array) {
  return strip.map((v, i) => {
    let lo = v, hi = v, sum = 0, weight = 0;
    for (let d = -8; d <= 8; d++) { const x = strip[Math.max(0, Math.min(strip.length - 1, i + d))], w = 9 - Math.abs(d); lo = Math.min(lo, x); hi = Math.max(hi, x); sum += x * w; weight += w; }
    const keep = Math.max(0, Math.min(1, (hi - lo - 0.08) / 0.12));
    return v * keep + (sum / weight) * (1 - keep);
  });
}

function readBeat(buffer: ArrayBuffer): Beat | null {
  const ecg = describe(fromRecording(decodeInt16(buffer, 12)), { title: "Normal ECG", kind: "recording" }), m = ecg.measured, v = m && intervals(m);
  if (!m || !v || v.pr === null || v.qt === null || m.marks.p === null || m.marks.t === null) return null;
  const { beats } = ecg.rhythm, at = beats[Math.floor(beats.length / 2)], s = (mark: number) => (at + mark - PRE) / FS;
  return { strip: steady(ecg.signals.strip), beats, p: s(m.marks.p), on: s(m.marks.on), off: s(m.marks.off), t: s(m.marks.t), r: at / FS, tall: Math.max(...ecg.signals.strip), pr: v.pr, qrs: v.qrs, qt: v.qt };
}

const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const ease = (k: number) => { const c = Math.max(0, Math.min(1, k)); return c * c * (3 - 2 * c); };
/** Where the pen stands for each scroll position: it slows down inside every wave. */
function penAt(b: Beat, k: number) {
  const stops: [number, number][] = [[0.16, b.p - 0.05], [0.28, b.p + 0.02], [0.42, b.on - 0.01], [0.54, b.r], [0.66, b.off + 0.01], [0.78, mix(b.off, b.t, 0.6)], [0.9, b.t], [1, b.t + 0.08]];
  if (k <= stops[0][0]) return stops[0][1];
  const i = stops.findIndex(([at]) => at >= k), [k0, t0] = stops[i - 1], [k1, t1] = stops[i];
  return mix(t0, t1, (k - k0) / (k1 - k0));
}

/** ECG paper that zooms from ten seconds to a single beat. The squares keep their real size: 0.04 s and 0.1 mV. */
function PaperZoom({ beat, progress }: { beat: Beat; progress: MotionValue<number> }) {
  const family = useRef("");
  const draw = useCallback((g: CanvasRenderingContext2D, w: number, h: number) => {
    family.current ||= getComputedStyle(g.canvas).getPropertyValue("--font-sofia");
    const k = progress.get(), z = ease(k / 0.17), narrow = w < 820, wide = w / (narrow ? 90 : 165);
    const near = Math.max(narrow ? 0.85 : 1.25, (beat.tall * 0.4 * w) / (h * (narrow ? 0.3 : 0.45)));
    const span = Math.exp(mix(Math.log(wide), Math.log(near), z)), s = w / span, mv = s * 0.4;
    const t0 = mix(0, beat.p - near * (narrow ? 0.12 : 0.34), z), base = h * mix(0.84, narrow ? 0.74 : 0.68, z);
    const X = (t: number) => (t - t0) * s, Y = (v: number) => base - v * mv;
    const grid = (step: number, colour: string, alpha: number) => {
      if (alpha <= 0) return;
      const px = step * s; g.globalAlpha = Math.min(1, alpha); g.strokeStyle = colour; g.lineWidth = 1; g.beginPath();
      for (let x = X(Math.ceil(t0 / step) * step); x < w; x += px) { g.moveTo(Math.round(x) + 0.5, 0); g.lineTo(Math.round(x) + 0.5, h); }
      for (let y = base % px; y < h; y += px) { g.moveTo(0, Math.round(y) + 0.5); g.lineTo(w, Math.round(y) + 0.5); }
      g.stroke(); g.globalAlpha = 1;
    };
    grid(0.04, "#f8dde0", (0.04 * s - 7) / 14); grid(0.2, "#f4c9cf", 0.9);
    const pen = clock.t, { strip } = beat, line = (from: number, to: number, alpha: number) => {
      const a = Math.max(0, Math.floor(Math.max(from, t0) * FS) - 1), b = Math.min(strip.length - 1, Math.ceil(Math.min(to, t0 + span) * FS) + 1);
      if (b <= a) return;
      g.beginPath(); for (let i = a; i <= b; i++) g.lineTo(X(i / FS), Y(strip[i]));
      g.globalAlpha = alpha; g.strokeStyle = "#1b2150"; g.lineWidth = mix(2.25, 5, z); g.lineJoin = g.lineCap = "round"; g.stroke(); g.globalAlpha = 1;
    };
    line(0, pen, 1); line(pen, 10, 0.16);
    if (z > 0.98) {
      const size = narrow ? 24 : 38, rows: [number, number, string, number, number][] = [[beat.p, beat.on, `PR ${Math.round(beat.pr)} ms`, beat.on - 0.012, 0], [beat.on, beat.off, `QRS ${Math.round(beat.qrs)} ms`, beat.off, 1], [beat.on, beat.t, `QT ${Math.round(beat.qt)} ms`, beat.t - 0.01, 2]];
      g.font = `700 ${size}px ${family.current}, sans-serif`; g.textBaseline = "top"; g.lineWidth = 3;
      rows.forEach(([from, to, text, after, row]) => {
        if (pen < after) return;
        const y = Y(-0.24 - (narrow ? 0.02 : 0)) + 14 + (row === 2 ? size + 22 : 0), a = X(from), b = X(to);
        g.strokeStyle = "#0f6e78"; g.fillStyle = "#0f6e78"; g.beginPath(); g.moveTo(a, y - 7); g.lineTo(a, y + 7); g.moveTo(a, y); g.lineTo(b, y); g.moveTo(b, y - 7); g.lineTo(b, y + 7); g.stroke();
        g.textAlign = row === 0 ? "right" : "left"; g.fillText(text, row === 0 ? b - 8 : a + 6, y + 10);
      });
      g.textAlign = "left";
    }
    g.beginPath(); g.arc(X(pen), Y(strip[Math.min(strip.length - 1, Math.floor(pen * FS))]), mix(6, 11, z), 0, 7); g.fillStyle = "#c2183c"; g.fill();
  }, [beat, progress]);
  const [ref, paint] = useCanvas(draw);
  useClock(paint);
  useMotionValueEvent(progress, "change", paint);
  return <canvas ref={ref} className="story-paper" aria-hidden />;
}

function Panel({ progress, at, children }: { progress: MotionValue<number>; at: [number, number]; children: ReactNode }) {
  const [a, b] = at, opacity = useTransform(progress, b >= 1 ? [a - 0.03, a + 0.02] : [a - 0.03, a + 0.02, b - 0.02, b + 0.03], b >= 1 ? [0, 1] : [0, 1, 1, 0]), y = useTransform(progress, [a - 0.03, a + 0.02], [24, 0]);
  return <motion.div className="story-panel" style={{ opacity, y }}>{children}</motion.div>;
}

function Story() {
  const ref = useRef<HTMLElement>(null), [beat, setBeat] = useState<Beat | null>(null), [seen, setSeen] = useState(true);
  const { scrollYProgress: progress } = useScroll({ target: ref, offset: ["start start", "end end"] });
  const hero = useTransform(progress, [0, 0.03, 0.1], [1, 1, 0]), heroEvents = useTransform(progress, (k) => (k > 0.08 ? "none" : "auto"));
  const size = useTransform(progress, [0.02, 0.17], [1, 0.6]);
  useEffect(() => { fetch("/cases/normal.bin").then((r) => (r.ok ? r.arrayBuffer() : Promise.reject())).then((b) => setBeat(readBeat(b))).catch(() => {}); }, []);
  useEffect(() => { // no drawing in 3D once the story has scrolled away
    const o = new IntersectionObserver(([e]) => setSeen(e.isIntersecting));
    if (ref.current) o.observe(ref.current);
    return () => o.disconnect();
  }, []);
  const follow = useCallback((k: number) => {
    if (!beat) return;
    if (k < 0.02) { if (!clock.playing && !calm()) play(true); return; }
    if (clock.playing) play(false);
    seek(mix(clock.t, penAt(beat, k), k < 0.16 ? ease((k - 0.02) / 0.14) : 1));
  }, [beat]);
  useMotionValueEvent(progress, "change", follow);
  useEffect(() => { if (calm()) seek(3); follow(progress.get()); return () => play(false); }, [follow, progress]);
  return (
    <section className="story" ref={ref} aria-label="One heartbeat">
      <div className="story-stage">
        {beat && <PaperZoom beat={beat} progress={progress} />}
        <motion.div className="story-heart" style={{ scale: size }} aria-hidden><HeartScene beats={beat?.beats ?? []} controls={false} paused={!seen} /></motion.div>
        <div className="wrap story-text">
          <motion.div className="story-hero" style={{ opacity: hero, pointerEvents: heroEvents }}>
            <h1>From paper to signal</h1>
            <p>Photograph a printed ECG. Measure it, score it, and see why the model gave that score.</p>
            <div className="row"><Link className="button primary large" href="/library">Open an ECG</Link><Link className="button large" href="/ecg/photo">Read an example</Link></div>
          </motion.div>
          <Panel progress={progress} at={[0.2, 0.42]}><h2>The upper chambers squeeze</h2><p>The P wave. From here to the main spike is the PR interval, the time a signal needs to reach the ventricles.</p></Panel>
          <Panel progress={progress} at={[0.48, 0.66]}><h2>Then the ventricles fire</h2><p>The QRS complex. When it is wide, one side of the heart is waiting for the other.</p></Panel>
          <Panel progress={progress} at={[0.72, 1]}><h2>And the muscle resets</h2><p>The T wave. CardioVision finds every one of these edges on your ECG, and you can drag any of them.</p></Panel>
        </div>
      </div>
    </section>
  );
}

const TOOLS = [
  { href: ecgPath("normal", "measure"), id: "normal", name: "Measure the beat", text: "PR, QRS, QTc and heart axis, with every marker in your hands" },
  { href: ecgPath("inferior-mi", "why"), id: "inferior-mi", name: "Ask why", text: "Which quarter seconds and which leads each score depended on" },
  { href: ecgPath("pair-after", "compare"), id: "pair-after", name: "Compare over time", text: "One patient, 18 days apart, beat laid over beat" },
  { href: ecgPath("lbbb", "stress"), id: "lbbb", name: "Break it on purpose", text: "Add noise or swap two electrodes and watch the answer move" },
  { href: "/practice", id: "st-change", name: "Read against it", text: "Sixty ECGs the model never trained on. You go first" },
];

export function Home() {
  const model = useStore((s) => s.model), previews = useStore((s) => s.previews), [page, setPage] = useState<TracedPage | null>(null);
  useEffect(() => { fetch("/cases/photo-page.json").then((r) => (r.ok ? r.json() : Promise.reject())).then(setPage).catch(() => {}); }, []);
  const test = model?.test.paper_3x4;
  return (
    <>
      <Story />
      <section className="home-photo">
        <div className="wrap split"><h2 className="huge">A phone photo becomes twelve leads</h2><p className="lede">The page is flattened, the ink is followed line by line, and the result is voltage over time. Drag across the photo to see the traced line.</p></div>
        <div className="wrap broad">{page && <PhotoTrace page={page} />}</div>
        <p className="wrap status">It is then checked against itself, because a sheet prints lead II twice. On this page a pen mark makes the two disagree near 2.2 seconds, and the site says so.</p>
      </section>
      <section className="home-tools" aria-label="What you can do">
        {TOOLS.map((t) => (
          <Link key={t.name} href={t.href}><span className="wrap"><strong>{t.name}</strong><span>{t.text}</span></span><Strip values={previews[t.id]} className="tool-strip" colour="#c2183c" /></Link>
        ))}
      </section>
      <section className="home-numbers">
        <div className="wrap">
          <p className="monitor">{test ? test.macro_auroc.toFixed(3) : "0.915"}</p>
          <div className="split"><h2 className="big">Average AUROC on {(model?.records.test ?? 2158).toLocaleString("en")} ECGs from patients the model never saw</h2>
            <div className="stack"><p className="lede">Those sheets were drawn from clean signals. Accuracy on real phone photos has not been measured yet, so treat every score as a reason to look, never as a diagnosis.</p><div><Link className="button inverse" href="/accuracy">See every result and limit</Link></div></div></div>
        </div>
      </section>
    </>
  );
}
