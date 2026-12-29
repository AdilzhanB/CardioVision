// Match server/app.py. The web host also imposes a smaller request limit than the tracer.
export const MAX_JPEG_BYTES = 4_200_000;
export const MAX_SIDE = 3000;
export const MIN_SIDE = 500;
export const RECOMMENDED_SIDE = 800;

export function uploadSize(width: number, height: number, limit = MAX_SIDE) {
  const scale = Math.min(1, limit / Math.max(width, height));
  const w = Math.round(width * scale), h = Math.round(height * scale);
  if (Math.min(w, h) < MIN_SIDE) {
    const reason = scale < 1 ? "The image is too narrow after resizing." : "The image is too small.";
    throw new Error(`${reason} The upload would be ${w} × ${h} px. Use the original whole sheet with at least ${MIN_SIDE} px on the shorter side after resizing.`);
  }
  return { width: w, height: h };
}
