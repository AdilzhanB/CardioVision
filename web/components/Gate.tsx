"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { create } from "zustand";
import { Recorder } from "@/lib/recorder";
import { calm } from "./Site";
import { font, INK, RED, SOFT, useCanvas } from "./useCanvas";

/** What the forms tell the recorder. The wire hangs on `field`. */
export const useGate = create<{ recorder: Recorder; field: HTMLElement | null; done: boolean }>(() => ({ recorder: new Recorder(), field: null, done: false }));

const MM = 7, SPEED = 25 * MM; // the paper runs at the usual 25 mm/s
const ARM = 30; // from the pen tip to the recorder's body

function drawPaper(g: CanvasRenderingContext2D, w: number, h: number, r: Recorder) {
  const pen = w - ARM, base = h * 0.58, tall = h * 0.42, travelled = r.now * SPEED, X = (t: number) => pen - (r.now - t) * SPEED, Y = (v: number) => base - v * tall;
  for (const [mm, colour] of [[1, "#f1f1f1"], [5, "#dedede"]] as const) {
    const d = mm * MM; g.strokeStyle = colour; g.lineWidth = 1; g.beginPath();
    for (let x = pen - (travelled % d); x > 0; x -= d) { g.moveTo(x, 0); g.lineTo(x, h); }
    for (let x = pen - (travelled % d) + d; x < w; x += d) { g.moveTo(x, 0); g.lineTo(x, h); }
    for (let y = 0.5; y < h; y += d) { g.moveTo(0, y); g.lineTo(w, y); }
    g.stroke();
  }
  // Notes along the lower edge say what was happening. A note without room is left out.
  g.font = font(13, 500); g.textAlign = "left"; let free = -Infinity;
  for (const m of r.marks) {
    const x = X(m.t), width = g.measureText(m.text).width;
    if (x < free) continue;
    free = x + width + 24;
    g.fillStyle = "#fff"; g.fillRect(x, h - 30, width + 12, 22);
    g.fillStyle = m.alert ? RED : SOFT; g.fillRect(x, h - 34, 1.5, 26); g.fillText(m.text, x + 8, h - 14);
  }
  const from = Math.max(0, pen - travelled), ink = g.createLinearGradient(pen - 170, 0, pen, 0);
  ink.addColorStop(0, INK); ink.addColorStop(1, RED); // the ink is red while wet
  g.beginPath(); for (let x = from; x <= pen; x += 1) g.lineTo(x, Y(r.at(r.now - (pen - x) / SPEED)));
  g.strokeStyle = ink; g.lineWidth = 2.5; g.lineJoin = "round"; g.stroke();
  const tip = Y(r.at(r.now));
  g.beginPath(); g.moveTo(w - 6, base); g.lineTo(pen, tip); g.strokeStyle = INK; g.lineWidth = 2; g.stroke();
  g.beginPath(); g.arc(pen, tip, 5, 0, 7); g.fillStyle = RED; g.fill();
}

/** The account pages: a recorder on one side, the form on the other, and a wire between them. */
export function Gate({ children }: { children: ReactNode }) {
  const recorder = useGate((s) => s.recorder), done = useGate((s) => s.done), [rate, setRate] = useState<number | null>(null);
  const room = useRef<HTMLDivElement>(null), body = useRef<HTMLSpanElement>(null), wire = useRef<SVGPathElement>(null), plug = useRef<SVGGElement>(null), dots = useRef<SVGGElement>(null);
  const [paper, paint] = useCanvas(useCallback((g, w, h) => drawPaper(g, w, h, recorder), [recorder]));

  useEffect(() => {
    useGate.setState({ recorder: new Recorder(), done: false });
    return () => useGate.setState({ done: false });
  }, []);

  useEffect(() => {
    const still = calm(), end = { x: 0, y: 0, vx: 0, vy: 0, placed: false };
    /** Hangs the wire between the recorder and the field. Its end swings into place on a spring. */
    const hang = (dt: number) => {
      const { field, done } = useGate.getState(), box = room.current, b = body.current, w = wire.current;
      if (!box || !b || !w || !plug.current || !dots.current) return;
      const show = Boolean(field?.isConnected) && !done;
      w.ownerSVGElement!.style.opacity = show ? "1" : "0";
      if (!show) return;
      const o = box.getBoundingClientRect(), m = b.getBoundingClientRect(), f = field!.getBoundingClientRect(), beside = f.left > m.right;
      const s = beside ? { x: m.right - o.left, y: m.top + m.height / 2 - o.top } : { x: m.left + m.width / 2 - o.left, y: m.bottom - o.top };
      const to = recorder.isLoose ? { x: s.x + (beside ? 26 : -4), y: s.y + (beside ? 130 : 56) } : { x: (beside ? f.left : f.right) - o.left, y: f.top + f.height / 2 - o.top };
      if (still || !end.placed) { Object.assign(end, still ? to : { x: s.x + (beside ? 20 : 0), y: s.y + 90 }); end.placed = true; }
      else for (let left = dt; left > 0; left -= 0.008) {
        const h = Math.min(left, 0.008);
        end.vx += ((to.x - end.x) * 190 - end.vx * 17) * h; end.vy += ((to.y - end.y) * 190 - end.vy * 17) * h; end.x += end.vx * h; end.y += end.vy * h;
      }
      const reach = beside ? Math.max(24, (end.x - s.x) * 0.55) : Math.min(60, Math.max(8, (o.width - end.x) * 1.1)), sag = 46;
      w.setAttribute("d", recorder.isLoose ? `M${s.x} ${s.y}C${s.x + (beside ? 34 : 0)} ${s.y + (beside ? 6 : 20)} ${end.x} ${end.y - 60} ${end.x} ${end.y}` : beside ? `M${s.x} ${s.y}C${s.x + reach} ${s.y + sag} ${end.x - reach} ${end.y + sag} ${end.x} ${end.y}` : `M${s.x} ${s.y}C${s.x} ${s.y + 60} ${end.x + reach} ${end.y} ${end.x} ${end.y}`);
      plug.current.setAttribute("transform", `translate(${end.x} ${end.y})`);
      const length = w.getTotalLength();
      [...dots.current.children].forEach((dot, i) => {
        const p = recorder.pulses[i];
        dot.setAttribute("opacity", p === undefined ? "0" : "1");
        if (p !== undefined) { const at = w.getPointAtLength(length * (1 - recorder.along(p))); dot.setAttribute("transform", `translate(${at.x} ${at.y})`); }
      });
    };
    const show = () => { setRate(recorder.rate); };
    if (still) { // one finished strip, and a wire that moves only when the field changes
      while (recorder.now < 12) recorder.step(1 / 30);
      const settle = () => { hang(0); paint(); };
      const first = requestAnimationFrame(() => { settle(); show(); }), off = useGate.subscribe(settle);
      recorder.onKey(() => { for (let i = 0; i < 20; i++) recorder.step(1 / 30); settle(); show(); });
      window.addEventListener("resize", settle);
      return () => { cancelAnimationFrame(first); off(); recorder.onKey(null); window.removeEventListener("resize", settle); };
    }
    let last = performance.now(), frame = requestAnimationFrame(function tick(t) {
      const dt = Math.min(0.2, Math.max(0, (t - last) / 1000)); last = t;
      recorder.step(dt); paint(); hang(dt); frame = requestAnimationFrame(tick);
    });
    const slow = setInterval(show, 300);
    return () => { cancelAnimationFrame(frame); clearInterval(slow); };
  }, [recorder, paint]);

  return (
    <div className="gate" data-done={done} ref={room}>
      <section className="recorder" aria-label="About this page">
        <Link className="brand" href="/">CardioVision</Link>
        <div className="paper"><canvas ref={paper} aria-hidden /><span className="recorder-body" ref={body} aria-hidden /></div>
        {done ? <p className="recorder-done" role="status">You are in</p> : (
          <div className="recorder-note">
            <p className="recorder-rate" aria-hidden><strong>{rate ?? "–"}</strong> beats per minute</p>
            <p className="status">Each key you press is one beat. A real ECG works the same way: an electrode, a wire, a pen and moving paper.</p>
          </div>
        )}
      </section>
      <div className="gate-side" inert={done}>{children}</div>
      <svg className="wire" aria-hidden>
        <path ref={wire} />
        <g ref={dots}>{[0, 1, 2].map((i) => <circle key={i} r="5" opacity="0" />)}</g>
        <g ref={plug}><circle className="plug-ring" r="10" /><circle r="4" /></g>
      </svg>
    </div>
  );
}
