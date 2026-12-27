/** Intervals and electrical axis from the average beat of all 12 leads. Checked on the test fold by tests/measure.eval.ts. */
import type { BeatShapes } from "./beats.ts";
import { FS, LEAD_QUARTER, QUARTER, median, type EcgSignals } from "./ecg.ts";

/** Samples kept before and after each QRS. */
export const PRE = 180, POST = 320;
const SIZE = PRE + POST;

/** Sample positions inside the average beat. */
export interface Marks { p: number | null; on: number; off: number; t: number | null }
export interface Measured { waves: (Float32Array | null)[]; marks: Marks; rr: number }
export interface Intervals { pr: number | null; qrs: number; qt: number | null; qtc: number | null; axis: number | null }

function average(x: Float32Array, start: number, beats: number[]): Float32Array | null {
  const cuts = beats.flatMap((b) => {
    const at = b - start, quiet: number[] = [];
    for (let i = at - 40; i < at - 25; i++) if (i >= 0 && i < x.length) quiet.push(x[i]);
    return quiet.length > 8 && at + 60 < x.length ? [{ at, base: median(quiet) }] : [];
  });
  if (!cuts.length) return null;
  const out = new Float32Array(SIZE).fill(NaN);
  for (let i = 0; i < SIZE; i++) {
    const v: number[] = [];
    for (const c of cuts) { const j = c.at - PRE + i; if (j >= 0 && j < x.length) v.push(x[j] - c.base); }
    if (v.length) { v.sort((a, b) => a - b); const m = v.length >> 1; out[i] = v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; }
  }
  // Hold the edge value where a short printed segment ends inside the window.
  let first = 0, last = SIZE - 1;
  while (Number.isNaN(out[first])) first++;
  while (Number.isNaN(out[last])) last--;
  out.fill(out[first], 0, first); out.fill(out[last], last + 1);
  return out;
}

function smooth(x: Float64Array, half: number): Float64Array {
  return x.map((_, i) => {
    let s = 0, n = 0;
    for (let k = Math.max(0, i - half); k <= Math.min(x.length - 1, i + half); k++) { s += x[k]; n++; }
    return s / n;
  });
}

/** Root mean square over leads of the distance from each lead's own level at [from, to). */
function spread(waves: Float32Array[], from: number, to: number): Float64Array {
  const out = new Float64Array(SIZE);
  for (const w of waves) { const base = median(w.subarray(from, to)); for (let i = 0; i < SIZE; i++) out[i] += (w[i] - base) ** 2; }
  return smooth(out.map((v) => Math.sqrt(v / waves.length)), 4);
}

const argBest = (x: Float64Array, from: number, to: number, sign: 1 | -1) => {
  let best = from;
  for (let i = from; i < to; i++) if (sign * x[i] > sign * x[best]) best = i;
  return best;
};

/** Where the steepest line on one side of a wave meets the level beyond it. */
function tangent(x: Float64Array, peak: number, limit: number): number {
  const step = limit > peak ? 1 : -1, low = argBest(x, Math.min(peak, limit), Math.max(peak, limit), -1);
  let steep = 0, where = peak;
  for (let i = peak; i !== low; i += step) {
    const fall = (x[Math.max(0, i - 2)] - x[Math.min(SIZE - 1, i + 2)]) * step / 4;
    if (fall > steep) { steep = fall; where = i; }
  }
  return steep ? Math.round(Math.min(Math.abs(low - peak), Math.abs(where - peak) + (x[where] - x[low]) / steep) * step + peak) : low;
}

/** Share of the beat-to-beat signal before the QRS that repeats. Low when there is no steady P wave. */
function repeats(strip: Float32Array, beats: number[], from: number, to: number): number {
  const cuts = beats.filter((b) => b - PRE + from >= 0).map((b) => {
    const c = strip.subarray(b - PRE + from, b - PRE + to), m = c.reduce((s, v) => s + v, 0) / c.length;
    return c.map((v) => v - m);
  });
  if (cuts.length < 3) return 0;
  let shared = 0, total = 0;
  for (let i = 0; i < to - from; i++) {
    let s = 0, q = 0;
    for (const c of cuts) { s += c[i]; q += c[i] ** 2; }
    shared += (s * s - q) / (cuts.length * (cuts.length - 1)); total += q / cuts.length;
  }
  return total ? shared / total : 0;
}

export function measure(ecg: EcgSignals, beats: number[], shapes: BeatShapes): Measured | null {
  const odd = new Set(shapes.cuts.filter((c) => !c.similar).map((c) => c.beat)), good = beats.filter((b) => !odd.has(b));
  if (beats.length < 3 || good.length < 2) return null;
  const rr = median(beats.slice(1).map((b, i) => b - beats[i]));
  const waves = ecg.printed.map((segment, lead) =>
    ecg.full ? average(ecg.full[lead], 0, good) : average(segment, LEAD_QUARTER[lead] * QUARTER, good));
  const used = waves.filter((w) => w !== null);
  if (used.length < 6) return null;

  const speed = smooth(Float64Array.from({ length: SIZE }, (_, i) => {
    let s = 0;
    for (const w of used) s += (w[Math.min(SIZE - 1, i + 2)] - w[Math.max(0, i - 2)]) ** 2;
    return Math.sqrt(s / used.length);
  }), 2);
  const peak = argBest(speed, PRE - 35, PRE + 36, 1);
  const quiet = median(Float64Array.from(speed.subarray(PRE - 90, PRE - 30)).sort().subarray(0, 30));
  const limit = Math.max(quiet * 1.8, quiet + 0.045 * (speed[peak] - quiet));
  const edge = (step: 1 | -1) => {
    let i = peak;
    for (let calm = 0; calm < 7 && Math.abs(i - peak) < 75; i += step) calm = speed[i] < limit ? calm + 1 : 0;
    return i - 7 * step;
  };
  const on = edge(-1), off = edge(1);

  const rest = spread(used, on - 10, on - 2);
  let t: number | null = null;
  // A T wave peaks within this time even when QT is long. Later bumps are the next beat's P wave.
  const tLimit = Math.min(SIZE - 6, PRE + Math.round(Math.min(rr * 0.72, 0.46 * FS * Math.sqrt(rr / FS)))), tFrom = off + 30;
  if (tLimit - tFrom > 40) {
    const top = argBest(rest, tFrom, tLimit, 1), end = tangent(rest, top, Math.min(SIZE - 1, top + 85, PRE + Math.round(rr * 0.85)));
    if (rest[top] > 0.03 && top > tFrom + 3 && top < tLimit - 3) t = end;
  }

  let p: number | null = null;
  const from = Math.max(4, on - 150, PRE - rr + (t ?? PRE + Math.round(rr * 0.5)) - PRE + 5), to = on - 14;
  if (to - from > 25) {
    const top = argBest(rest, from, to, 1), start = tangent(rest, top, Math.max(from, top - 55));
    if (rest[top] > 0.025 && top > from + 5 && repeats(ecg.strip, good, Math.max(0, start - 10), on - 4) > 0.45) p = start;
  }
  return { waves, marks: { p, on, off, t }, rr };
}

const toMs = (samples: number) => (samples * 1000) / FS;

/** Mean QRS axis in degrees, 0 pointing left and 90 pointing to the feet. */
export function axisOf(waves: (Float32Array | null)[], { on, off }: Marks): number | null {
  const [i, avf] = [waves[0], waves[5]];
  if (!i || !avf) return null;
  const area = (w: Float32Array) => { const base = w[on]; let s = 0; for (let k = on; k <= off; k++) s += w[k] - base; return s / FS; };
  const x = area(i), y = (area(avf) * 2) / Math.sqrt(3);
  return Math.hypot(x, y) < 0.002 ? null : (Math.atan2(y, x) * 180) / Math.PI;
}

export function intervals({ waves, marks, rr }: Measured): Intervals {
  const qt = marks.t === null ? null : toMs(marks.t - marks.on);
  return {
    pr: marks.p === null ? null : toMs(marks.on - marks.p), qrs: toMs(marks.off - marks.on), qt,
    qtc: qt === null ? null : qt / Math.cbrt(rr / FS), // Fridericia
    axis: axisOf(waves, marks),
  };
}

export type AxisName = "Normal axis" | "Left axis" | "Right axis" | "Extreme axis";
export const axisName = (a: number): AxisName => (a >= -30 && a <= 90 ? "Normal axis" : a > 90 ? "Right axis" : a >= -90 ? "Left axis" : "Extreme axis");

/**
 * Swapping the arm electrodes turns lead I upside down, so over QRS and T it becomes the opposite of V6.
 * The -0.5 limit was set on the even test records and is reported on the odd ones.
 */
export function armsSwapped({ waves, marks: { on, off, t } }: Measured): boolean {
  const [i, v6] = [waves[0], waves[11]];
  if (!i || !v6) return false;
  const level = (w: Float32Array) => median(w.subarray(on - 10, on - 2)), a0 = level(i), b0 = level(v6);
  let ab = 0, aa = 0, bb = 0;
  for (let k = on; k < Math.min(SIZE, t ?? off + 100); k++) { const a = i[k] - a0, b = v6[k] - b0; ab += a * b; aa += a * a; bb += b * b; }
  return aa > 0 && bb > 0 && ab / Math.sqrt(aa * bb) < -0.5;
}
