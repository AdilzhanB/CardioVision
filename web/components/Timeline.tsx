"use client";

import { PauseIcon, PlayIcon, SpeakerHighIcon, SpeakerSlashIcon } from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clock, DURATION, seek, useClock } from "@/lib/clock";
import { FS } from "@/lib/ecg";
import { beatSound, startSound } from "@/lib/sound";
import { useStore, type Ecg } from "@/lib/store";
import { play } from "./Site";
import { CARMINE, INK, useCanvas } from "./useCanvas";

/** The rhythm strip of the open ECG. It plays, and dragging along it moves through the ten seconds. */
export function Timeline({ ecg }: { ecg: Ecg }) {
  const playing = useStore((s) => s.playing), [sound, setSound] = useState(false), range = useRef<HTMLInputElement>(null);
  const strip = ecg.signals.strip;
  const [lo, hi] = useMemo(() => [Math.min(-0.3, ...strip), Math.max(0.6, ...strip)], [strip]);
  const beats = useMemo(() => ecg.rhythm.beats.map((b) => ({ at: b / FS, odd: ecg.shapes.cuts.some((c) => c.beat === b && !c.similar) })), [ecg]);
  const draw = useCallback((g: CanvasRenderingContext2D, w: number, h: number) => {
    const X = (t: number) => (t / DURATION) * w, Y = (v: number) => 5 + ((hi - v) / (hi - lo)) * (h - 10);
    const line = (from: number, to: number, alpha: number) => {
      g.beginPath();
      for (let i = Math.floor(from * FS); i < Math.min(strip.length, to * FS); i += 3) g.lineTo(X(i / FS), Y(strip[i]));
      g.globalAlpha = alpha; g.strokeStyle = INK; g.lineWidth = 1.75; g.lineJoin = "round"; g.stroke(); g.globalAlpha = 1;
    };
    line(0, clock.t, 1); line(clock.t, DURATION, 0.25);
    g.beginPath(); g.arc(X(clock.t), Y(strip[Math.min(strip.length - 1, Math.floor(clock.t * FS))]), 4.5, 0, 7); g.fillStyle = CARMINE; g.fill();
  }, [strip, lo, hi]);
  const [ref, paint] = useCanvas(draw);
  useClock((t) => { paint(); if (range.current) range.current.value = String(t); if (sound) beatSound(t, beats); });
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.closest("input, textarea, select, button, a, [contenteditable]");
      if (e.key === " " && !typing) { e.preventDefault(); play(!useStore.getState().playing); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return (
    <div className="timeline">
      <button className="icon" onClick={() => play(!playing)} aria-label={playing ? "Pause playback" : "Play the ECG"}>{playing ? <PauseIcon size={18} weight="fill" /> : <PlayIcon size={18} weight="fill" />}</button>
      <div className="timeline-line"><canvas ref={ref} aria-hidden /><input ref={range} type="range" min={0} max={DURATION} step={0.01} defaultValue={0} aria-label="Playback position in seconds" onChange={(e) => seek(+e.target.value)} /></div>
      <button className="icon" aria-pressed={sound} aria-label="Sound on each beat" title="Sound on each beat" onClick={() => { if (!sound) startSound(); setSound(!sound); }}>{sound ? <SpeakerHighIcon size={18} weight="fill" /> : <SpeakerSlashIcon size={18} />}</button>
    </div>
  );
}
