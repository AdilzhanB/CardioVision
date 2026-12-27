/** Self-consistency checks. Mirrors cardiovision/quality.py. */
import { FS, LEADS, QUARTER, type EcgSignals } from "./ecg.ts";

export const MAX_MISMATCH = 0.25;

export interface Check {
  name: string;
  mismatch: number;
  at: number;
  passed: boolean;
}

const middle = (x: Float32Array) => {
  const v = Float64Array.from(x).sort(), n = v.length;
  return (v[(n - 1) >> 1] + v[n >> 1]) / 2;
};

/** Largest 60 ms mean absolute gap, after aligning each window by up to 30 ms. */
function compare(name: string, a: Float32Array, b: Float32Array): Check {
  const n = a.length, ma = middle(a), mb = middle(b), size = Math.floor(0.06 * FS), left = size / 2;
  const gaps = new Float64Array(n).fill(Infinity), d = new Float64Array(n);
  for (let s = -15; s <= 15; s += 3) {
    for (let i = 0; i < n; i++) d[i] = Math.abs(a[i] - ma - (b[Math.min(n - 1, Math.max(0, i - s))] - mb));
    const at = (i: number) => d[i < 0 ? -i - 1 : i >= n ? 2 * n - 1 - i : i];
    let sum = 0;
    for (let k = 0; k < size; k++) sum += at(k - left);
    for (let i = 0; i < n; i++) {
      gaps[i] = Math.min(gaps[i], sum / size);
      sum += at(i + size - left) - at(i - left);
    }
  }
  const where = gaps.indexOf(gaps.reduce((x, y) => Math.max(x, y)));
  return { name, mismatch: gaps[where], at: where / FS, passed: gaps[where] <= MAX_MISMATCH };
}

export function checkConsistency({ raw: { printed, strip } }: EcgSignals): Check[] {
  const reference = strip.subarray(0, QUARTER);
  const sum = printed[0].map((v, i) => v + printed[2][i]);
  return [
    compare("Lead II against the rhythm strip", printed[1], reference),
    compare("Leads I + III against the rhythm strip", sum, reference),
  ];
}

/** Why this trace must not be scored, or null. The classifier answers for any input, even a flat line. */
export function unreadable({ printed }: EcgSignals, beats: number): string | null {
  const flat = LEADS.filter((_, i) => {
    let low = Infinity, high = -Infinity;
    for (const v of printed[i]) { low = Math.min(low, v); high = Math.max(high, v); }
    return high - low < 0.05;
  });
  if (flat.length > 1) return `No signal in leads ${flat.join(", ")}.`;
  if (beats < 3) return "Fewer than three heartbeats were found in the rhythm strip.";
  return null;
}
