/** A 10 second lead II small enough for a list: 500 values in microvolts, keeping the extreme of each step. */
export const PREVIEW = 500;

export function previewOf(strip: Float32Array): number[] {
  const step = Math.floor(strip.length / PREVIEW);
  return Array.from({ length: PREVIEW }, (_, i) => {
    let v = strip[i * step];
    for (let j = 1; j < step; j++) if (Math.abs(strip[i * step + j]) > Math.abs(v)) v = strip[i * step + j];
    return Math.max(-32767, Math.min(32767, Math.round(v * 1000)));
  });
}
