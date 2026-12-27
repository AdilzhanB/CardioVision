/** Beat shape: which beats look alike, the typical beat of each lead, and the 3D loop it traces. */
import { FS, LEAD_QUARTER, QUARTER, median, type EcgSignals } from "./ecg.ts";

export const BEFORE = 125, AFTER = 225;

function cut(x: Float32Array, beat: number): Float32Array | null {
  if (beat - BEFORE < 0 || beat + AFTER > x.length) return null;
  const out = x.slice(beat - BEFORE, beat + AFTER);
  const base = median(out.subarray(0, 40));
  return out.map((v) => v - base);
}

function medianBeat(cuts: Float32Array[]): Float32Array {
  return Float32Array.from({ length: BEFORE + AFTER }, (_, i) => {
    const v = cuts.map((c) => c[i]).sort((a, b) => a - b), m = v.length >> 1;
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  });
}

function correlation(a: Float32Array, b: Float32Array): number {
  const n = a.length, ma = a.reduce((s, v) => s + v, 0) / n, mb = b.reduce((s, v) => s + v, 0) / n;
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < n; i++) { ab += (a[i] - ma) * (b[i] - mb); aa += (a[i] - ma) ** 2; bb += (b[i] - mb) ** 2; }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}

export interface BeatShapes {
  /** Every complete beat of the strip, aligned on its QRS. */
  cuts: { beat: number; index: number; wave: Float32Array; similar: boolean }[];
  typical: Float32Array | null;
}

export function beatShapes(strip: Float32Array, beats: number[]): BeatShapes {
  const cuts = beats.flatMap((beat, index) => {
    const wave = cut(strip, beat);
    return wave ? [{ beat, index, wave, similar: true }] : [];
  });
  if (cuts.length < 3) return { cuts, typical: cuts.length ? medianBeat(cuts.map((c) => c.wave)) : null };
  const typical = medianBeat(cuts.map((c) => c.wave));
  cuts.forEach((c) => { c.similar = correlation(c.wave, typical) >= 0.8; });
  const kept = cuts.filter((c) => c.similar);
  return { cuts, typical: kept.length ? medianBeat(kept.map((c) => c.wave)) : typical };
}

/** The typical beat of all 12 leads, using only beats that look like the majority. */
export function leadBeats(ecg: EcgSignals, beats: number[], shapes: BeatShapes): (Float32Array | null)[] {
  const odd = new Set(shapes.cuts.filter((c) => !c.similar).map((c) => c.beat));
  const good = beats.filter((b) => !odd.has(b));
  return ecg.printed.map((segment, lead) => {
    const start = ecg.full ? 0 : LEAD_QUARTER[lead] * QUARTER;
    const x = ecg.full ? ecg.full[lead] : segment;
    const cuts = good.flatMap((b) => cut(x, b - start) ?? []);
    return cuts.length ? medianBeat(cuts) : null;
  });
}

// Inverse Dower matrix, columns V1-V6, I, II.
const DOWER = [
  [-0.172, -0.074, 0.122, 0.231, 0.239, 0.194, 0.156, -0.01],
  [0.057, -0.019, -0.106, -0.022, 0.041, 0.048, -0.227, 0.887],
  [-0.229, -0.31, -0.246, -0.063, 0.055, 0.108, 0.022, 0.102],
];

/** Estimated 3D heart vector over one beat, in mV: x to the patient's left, y to the feet, z to the back. */
export function vectorLoop(beats: (Float32Array | null)[]): [number, number, number][] | null {
  const used = [6, 7, 8, 9, 10, 11, 0, 1].map((i) => beats[i]);
  if (used.some((b) => !b)) return null;
  return Array.from({ length: BEFORE + AFTER }, (_, i) =>
    DOWER.map((row) => row.reduce((s, w, k) => s + w * used[k]![i], 0)) as [number, number, number]);
}

export interface Voltages { sokolow: number | null }

/** S wave in V1 plus the taller R wave of V5 and V6. */
export function voltages(beats: (Float32Array | null)[]): Voltages {
  const [v1, v5, v6] = [beats[6], beats[10], beats[11]];
  if (!v1 || !v5 || !v6) return { sokolow: null };
  const qrs = (w: Float32Array) => w.subarray(BEFORE - 0.06 * FS, BEFORE + 0.06 * FS);
  return { sokolow: Math.max(0, -Math.min(...qrs(v1))) + Math.max(0, ...qrs(v5), ...qrs(v6)) };
}
