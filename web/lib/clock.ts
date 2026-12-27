/** One 10 second playback clock shared by every view, kept outside React so frames never re-render. */
import { useEffect, useRef } from "react";

export const DURATION = 10;
type Listener = (t: number) => void;
const listeners = new Set<Listener>();
let raf = 0, last = 0;

export const clock = { t: 0, playing: false, speed: 1 };

function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (clock.playing) clock.t = (clock.t + dt * clock.speed) % DURATION;
  listeners.forEach((f) => f(clock.t));
  raf = clock.playing && listeners.size ? requestAnimationFrame(frame) : 0;
}

function wake() {
  if (!raf) {
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
}

export function setPlaying(playing: boolean) {
  clock.playing = playing;
  wake();
}

export function seek(t: number) {
  clock.t = Math.min(DURATION - 0.001, Math.max(0, t));
  wake();
}

export function useClock(listener: Listener) {
  const latest = useRef(listener);
  useEffect(() => { latest.current = listener; });
  useEffect(() => {
    const f: Listener = (t) => latest.current(t);
    listeners.add(f);
    wake();
    return () => { listeners.delete(f); };
  }, []);
}
