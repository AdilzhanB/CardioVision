/** One saved ECG as 16-bit microvolts: all 12 leads for 10 s, or the 2.5 s segments followed by the strip. */
import { decodeInt16, fromPrinted, fromRecording, LENGTH, QUARTER, type EcgSignals } from "./ecg.ts";

const PRINTED = 12 * QUARTER + LENGTH;

export function pack({ full, raw }: EcgSignals): Int16Array {
  const parts = full ?? [...raw.printed, raw.strip], out = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) for (const v of p) out[at++] = Math.max(-32767, Math.min(32767, Math.round(v * 1000)));
  return out;
}

export function unpack(buffer: ArrayBuffer): EcgSignals {
  if (buffer.byteLength === 12 * LENGTH * 2) return fromRecording(decodeInt16(buffer, 12));
  if (buffer.byteLength !== PRINTED * 2) throw new Error("This saved ECG is damaged and cannot be opened.");
  const all = Float32Array.from(new Int16Array(buffer), (v) => v / 1000);
  return fromPrinted(Array.from({ length: 12 }, (_, i) => all.slice(i * QUARTER, (i + 1) * QUARTER)), all.slice(12 * QUARTER));
}
