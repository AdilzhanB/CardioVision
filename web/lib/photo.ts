/** Prepares a photo in the browser and sends it to the tracing service. */
import { fromRows } from "./ecg";
import { loadEcg, useStore, type TracedPage } from "./store";

export interface PhotoCheck { ok: boolean; text: string }
export interface Prepared { blob: Blob; url: string; checks: PhotoCheck[] }

/** The service answered, but this image holds no sheet it can read, so sending it again cannot help. */
export class Unreadable extends Error {}

export async function preparePhoto(file: Blob): Promise<Prepared> {
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch { throw new Error("This file is not a photo the browser can read. Use a JPEG or PNG."); }
  const scale = Math.min(1, 2600 / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bitmap.width * scale); c.height = Math.round(bitmap.height * scale);
  c.getContext("2d")!.drawImage(bitmap, 0, 0, c.width, c.height);
  const encode = (quality: number) => new Promise<Blob>((done, fail) => c.toBlob((b) => (b ? done(b) : fail(new Error("The photo could not be prepared."))), "image/jpeg", quality));
  let blob = await encode(0.93);
  for (const quality of [0.85, 0.75, 0.6]) if (blob.size > 4_200_000) blob = await encode(quality); // the host refuses requests above 4.5 MB

  // Measure sharpness and lighting on a fixed-size copy so the limits mean the same for every camera.
  const s = document.createElement("canvas"), k = 1000 / Math.max(c.width, c.height);
  s.width = Math.round(c.width * k); s.height = Math.round(c.height * k);
  const g = s.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(c, 0, 0, s.width, s.height);
  const { data } = g.getImageData(0, 0, s.width, s.height), n = s.width * s.height, grey = new Float32Array(n);
  let blown = 0, sum = 0;
  for (let i = 0; i < n; i++) { grey[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]; sum += grey[i]; if (grey[i] > 252) blown++; }
  let edge = 0, count = 0;
  for (let y = 1; y < s.height - 1; y++) for (let x = 1; x < s.width - 1; x++) {
    const i = y * s.width + x;
    edge += (4 * grey[i] - grey[i - 1] - grey[i + 1] - grey[i - s.width] - grey[i + s.width]) ** 2; count++;
  }
  const wide = bitmap.width >= bitmap.height, small = Math.min(bitmap.width, bitmap.height);
  const checks: PhotoCheck[] = [
    { ok: small >= 800, text: small >= 800 ? `Resolution is enough (${bitmap.width} by ${bitmap.height})` : `Resolution is low (${bitmap.width} by ${bitmap.height}). Move closer.` },
    { ok: edge / count > 60, text: edge / count > 60 ? "Lines look sharp" : "The photo looks blurred. Hold still and tap to focus." },
    { ok: blown / n < 0.2 && sum / n > 70, text: sum / n <= 70 ? "The photo is dark. Add light." : blown / n >= 0.2 ? "Large areas are overexposed. Tilt away from the light." : "Lighting is usable" },
    { ok: wide, text: wide ? "The sheet is sideways, as it should be" : "Turn the phone sideways so the sheet fills the frame." },
  ];
  bitmap.close();
  return { blob, url: URL.createObjectURL(blob), checks };
}

export async function tracePhoto(photo: Prepared, signal: AbortSignal) {
  useStore.setState({ error: null });
  const r = await fetch("/api/digitize", { method: "POST", body: photo.blob, signal });
  const body = await r.json().catch(() => null) as { rows?: number[][]; page?: TracedPage; detail?: string } | null;
  if (r.status === 422) throw new Unreadable(body?.detail ?? "This image could not be read.");
  if (!r.ok || !body?.rows || body.rows.length !== 4) throw new Error(body?.detail ?? `Tracing failed (${r.status}).`);
  loadEcg(fromRows(body.rows.map((row) => Float32Array.from(row, (v) => v / 1000))), { title: "Your photo", kind: "digitized", page: body.page ?? null });
}
