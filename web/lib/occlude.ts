import { LENGTH, QUARTER, RHYTHM_LEAD } from "./ecg.ts";

/** Replace samples [from, to) of one lead with a straight line, in every copy the model sees. */
export function hide(x: Float32Array, offset: number, lead: number, from: number, to: number) {
  const copies = lead === RHYTHM_LEAD ? 1 : 4;
  const span = lead === RHYTHM_LEAD ? LENGTH : QUARTER;
  for (let k = 0; k < copies; k++) {
    const base = offset + lead * LENGTH + k * QUARTER;
    const a = x[base + Math.max(0, from - 1)], b = x[base + Math.min(span - 1, to)];
    for (let i = from; i < to; i++) x[base + i] = a + ((b - a) * (i - from + 1)) / (to - from + 1);
  }
}
