/** Damages an ECG the way paper, cables and electrodes do, so the effect on the scores can be seen. */
import { FS, LEAD_QUARTER, LENGTH, QUARTER, RHYTHM_LEAD, fromPrinted, type EcgSignals } from "./ecg.ts";

export interface Damage {
  /** Muscle noise, RMS in mV. */
  noise: number;
  /** Baseline wander, peak in mV. */
  wander: number;
  /** Height the page is read at: 0.5 means half the true voltage. */
  gain: number;
  /** Printed at 50 mm/s but read as 25 mm/s. */
  fast: boolean;
  /** Left and right arm electrodes exchanged. */
  swap: boolean;
  /** One lead that recorded nothing. */
  lost: number | null;
}
export const NO_DAMAGE: Damage = { noise: 0, wander: 0, gain: 1, fast: false, swap: false, lost: null };
export const isDamaged = (d: Damage) => d.noise > 0 || d.wander > 0 || d.gain !== 1 || d.fast || d.swap || d.lost !== null;

/** Arm swap: I turns over, II and III trade places, and so do aVR and aVL. */
const PARTNER = [0, 2, 1, 4, 3];

/** Ten seconds of repeatable noise per lead, unit RMS. The same noise every time, so sliders move smoothly. */
const cache = new Map<number, Float32Array>();
function noiseOf(lead: number): Float32Array {
  const known = cache.get(lead);
  if (known) return known;
  let seed = 7919 * (lead + 1);
  const random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const white = Float32Array.from({ length: LENGTH + 2 }, () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()));
  const out = Float32Array.from({ length: LENGTH }, (_, i) => (white[i] + white[i + 1] + white[i + 2]) / Math.sqrt(3));
  cache.set(lead, out);
  return out;
}

export function damaged(ecg: EcgSignals, d: Damage): EcgSignals {
  const { printed, strip } = ecg.raw;
  const change = (x: Float32Array, lead: number, start: number) => {
    const noise = noiseOf(lead);
    return x.map((_, i) => {
      if (d.lost === lead) return 0;
      const at = start + i, v = d.fast ? (x[i >> 1] + x[(i + 1) >> 1]) / 2 : x[i];
      return v * d.gain + d.wander * Math.sin(2 * Math.PI * 0.3 * (at / FS) + lead * 1.7) + d.noise * noise[at];
    });
  };
  const source = (lead: number) => {
    if (!d.swap || lead > 4) return printed[lead];
    return lead === 0 ? printed[0].map((v) => -v) : printed[PARTNER[lead]];
  };
  const long = d.swap && ecg.full ? ecg.full[PARTNER[RHYTHM_LEAD]] : strip;
  return fromPrinted(printed.map((_, lead) => change(source(lead), lead, LEAD_QUARTER[lead] * QUARTER)), change(long, RHYTHM_LEAD, 0));
}
