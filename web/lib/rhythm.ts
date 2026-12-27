/** Beat detection. Mirrors cardiovision/rhythm.py. */
import { FS } from "./ecg.ts";

// scipy.signal.butter(2, [5, 25], "bandpass", fs=500, output="sos")
const SOS: number[][] = [[0.0133592000278565, 0.026718400055713, 0.0133592000278565, 1.0, -1.686278256753083, 0.753714473246724], [1.0, -2.0, 1.0, 1.0, -1.9250515947328444, 0.9299234737648037]];
const ZI: number[][] = [[0.7790458738313034, -0.5838879728139317], [-0.7924050738591721, 0.7924050738591712]];

function sosfilt(x: Float64Array, start: number): Float64Array {
  let input = x;
  let level = start;
  SOS.forEach(([b0, b1, b2, , a1, a2], s) => {
    let z0 = ZI[s][0] * level, z1 = ZI[s][1] * level;
    const out = new Float64Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const v = input[i], y = b0 * v + z0;
      z0 = b1 * v - a1 * y + z1;
      z1 = b2 * v - a2 * y;
      out[i] = y;
    }
    input = out;
    level = start; // ZI already includes the gain of earlier sections
  });
  return input;
}

function bandpass(x: ArrayLike<number>): Float64Array {
  const n = x.length, pad = 15;
  const ext = new Float64Array(n + 2 * pad);
  for (let i = 0; i < pad; i++) {
    ext[i] = 2 * x[0] - x[pad - i];
    ext[n + pad + i] = 2 * x[n - 1] - x[n - 2 - i];
  }
  for (let i = 0; i < n; i++) ext[pad + i] = x[i];
  const forward = sosfilt(ext, ext[0]).reverse();
  const both = sosfilt(forward, forward[0]).reverse();
  return both.slice(pad, pad + n);
}

/** scipy.ndimage.uniform_filter1d with reflected edges. */
function movingMean(x: Float64Array, size: number): Float64Array {
  const n = x.length, left = Math.floor(size / 2);
  const at = (i: number) => x[i < 0 ? -i - 1 : i >= n ? 2 * n - 1 - i : i];
  const out = new Float64Array(n);
  let sum = 0;
  for (let k = 0; k < size; k++) sum += at(k - left);
  for (let i = 0; i < n; i++) {
    out[i] = sum / size;
    sum += at(i + size - left) - at(i - left);
  }
  return out;
}

/** Local maxima at least `distance` apart, keeping the tallest first, as scipy.find_peaks does. */
function findPeaks(x: Float64Array, distance: number): number[] {
  const peaks: number[] = [];
  for (let i = 1; i < x.length - 1; i++) {
    if (x[i - 1] >= x[i]) continue;
    let j = i;
    while (j < x.length - 1 && x[j + 1] === x[i]) j++;
    if (j < x.length - 1 && x[j + 1] < x[i]) peaks.push((i + j) >> 1);
    i = j;
  }
  const keep = new Uint8Array(peaks.length).fill(1);
  const order = peaks.map((_, i) => i).sort((a, b) => x[peaks[b]] - x[peaks[a]] || b - a);
  for (const i of order) {
    if (!keep[i]) continue;
    for (let k = i - 1; k >= 0 && peaks[i] - peaks[k] < distance; k--) keep[k] = 0;
    for (let k = i + 1; k < peaks.length && peaks[k] - peaks[i] < distance; k++) keep[k] = 0;
  }
  return peaks.filter((_, i) => keep[i]);
}

export function detectBeats(x: Float32Array): number[] {
  let low = Infinity, high = -Infinity;
  for (const v of x) { low = Math.min(low, v); high = Math.max(high, v); }
  if (x.length < FS || high - low < 1e-6) return [];
  const filtered = bandpass(x), n = x.length;
  const power = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    power[i] = (((filtered[b] - filtered[a]) / (b - a)) * FS) ** 2;
  }
  const envelope = movingMean(power, Math.floor(0.1 * FS)).map((v) => Math.sqrt(Math.max(v, 0)));
  const candidates = findPeaks(envelope, 0.25 * FS);

  const windows = Math.max(1, Math.round(n / FS));
  const maxima = Array.from({ length: windows }, (_, w) =>
    envelope.subarray(Math.round((w * n) / windows), Math.round(((w + 1) * n) / windows)).reduce((a, b) => Math.max(a, b), 0));
  const sorted = [...maxima].sort((a, b) => a - b);
  const middle = (sorted[(windows - 1) >> 1] + sorted[windows >> 1]) / 2;

  const beats: number[] = [];
  for (const c of candidates) {
    if (envelope[c] <= 0.35 * middle) continue;
    const previous = beats[beats.length - 1];
    if (previous !== undefined && c - previous < 0.4 * FS && envelope[c] < 0.5 * envelope[previous]) continue;
    beats.push(c);
  }
  const half = Math.floor(0.06 * FS);
  const refined = beats.map((b) => {
    let best = Math.max(0, b - half);
    for (let i = best; i <= Math.min(n - 1, b + half); i++) if (Math.abs(filtered[i]) > Math.abs(filtered[best])) best = i;
    return best;
  });
  return [...new Set(refined)].sort((a, b) => a - b);
}

export interface Rhythm {
  beats: number[];
  rr: number[];
  rate: number | null;
}

export function summariseRhythm(strip: Float32Array): Rhythm {
  const beats = detectBeats(strip);
  const rr = beats.slice(1).map((b, i) => ((b - beats[i]) / FS) * 1000);
  return { beats, rr, rate: rr.length >= 2 ? 60000 / (rr.reduce((a, b) => a + b) / rr.length) : null };
}
