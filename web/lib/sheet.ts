/** Draws an ECG at paper scale: 25 mm/s, 10 mm/mV. Used by the viewer, the report and the PNG export. */
import { FS, LEADS, LEAD_QUARTER, QUARTER, RHYTHM_LEAD, type EcgSignals } from "./ecg";

export const MM_S = 25, MM_MV = 10;
export const LEFT = 10, TOP = 8;
export type Mode = "sheet" | "full";

export interface Row { y: number; parts: { lead: number; from: number; data: Float32Array }[]; label?: string }

export function rowsOf(ecg: EcgSignals, mode: Mode): Row[] {
  if (mode === "full" && ecg.full) return ecg.full.map((data, lead) => ({ y: TOP + 10 + lead * 20, parts: [{ lead, from: 0, data }] }));
  const rows: Row[] = [0, 1, 2].map((r) => ({
    y: TOP + 14 + r * 28,
    parts: [0, 1, 2, 3].map((q) => ({ lead: q * 3 + r, from: LEAD_QUARTER[q * 3 + r] * 2.5, data: ecg.printed[q * 3 + r] })),
  }));
  rows.push({ y: TOP + 14 + 84, parts: [{ lead: RHYTHM_LEAD, from: 0, data: ecg.strip }], label: "II" });
  return rows;
}

export const sheetSize = (mode: Mode) => ({ w: LEFT + 250 + 4, h: mode === "full" ? TOP + 246 : TOP + 116 });

export interface Layers {
  evidence?: { windows: Float32Array; target: number } | null;
  beats?: { at: number; odd: boolean }[] | null;
  flags?: number[] | null;
  focus?: number | null;
}

export function paintSheet(g: CanvasRenderingContext2D, ecg: EcgSignals, mode: Mode, k: number, font: string, layers: Layers = {}) {
  const { w, h } = sheetSize(mode);
  g.fillStyle = "#fffafa";
  g.fillRect(0, 0, w * k, h * k);
  const grid = (step: number, colour: string, width: number) => {
    g.beginPath();
    for (let x = 0; x <= w; x += step) { g.moveTo(x * k, 0); g.lineTo(x * k, h * k); }
    for (let y = 0; y <= h; y += step) { g.moveTo(0, y * k); g.lineTo(w * k, y * k); }
    g.strokeStyle = colour; g.lineWidth = width; g.stroke();
  };
  if (k > 2.4) grid(1, "#fbe3e6", 0.6);
  grid(5, "#f2bfc6", 0.8);
  const rows = rowsOf(ecg, mode);

  if (layers.evidence) {
    const { windows, target } = layers.evidence, base = target * 480;
    let most = 0.02;
    for (let i = 0; i < 480; i++) if (windows[base + i] > most) most = windows[base + i];
    rows.forEach((row) => row.parts.forEach(({ lead, from, data }) => {
      if (lead === RHYTHM_LEAD && !row.label && mode === "sheet") return; // the model reads lead II from the strip
      const count = data.length / (QUARTER / 10);
      for (let i = 0; i < count; i++) {
        const v = windows[base + lead * 40 + Math.round(from * 4) + i];
        if (!(v > most * 0.06)) continue;
        g.fillStyle = `rgba(15,110,120,${0.08 + 0.5 * Math.min(1, v / most)})`;
        const half = mode === "full" ? 9 : 13;
        g.fillRect((LEFT + (from + i / 4) * MM_S) * k, (row.y - half) * k, (MM_S / 4) * k, half * 2 * k);
      }
    }));
  }
  layers.flags?.forEach((at) => {
    g.fillStyle = "rgba(208,138,0,0.28)";
    g.fillRect((LEFT + at * MM_S - 4) * k, (rows[mode === "full" ? 1 : 1].y - 13) * k, 8 * k, 26 * k);
    if (mode === "sheet") g.fillRect((LEFT + at * MM_S - 4) * k, (rows[3].y - 13) * k, 8 * k, 26 * k);
  });

  g.lineJoin = "round"; g.lineCap = "round";
  rows.forEach((row) => {
    g.strokeStyle = "#1b2150"; g.lineWidth = Math.max(1, 0.28 * k);
    g.beginPath(); // calibration pulse: 1 mV tall, 0.2 s wide
    const c = [[1.5, 0], [2.5, 0], [2.5, -10], [7.5, -10], [7.5, 0], [8.5, 0]];
    const tall = mode === "full" ? 1 : 1;
    c.forEach(([x, y], i) => (i ? g.lineTo(x * k, (row.y + y * tall) * k) : g.moveTo(x * k, (row.y + y * tall) * k)));
    g.stroke();
    row.parts.forEach(({ lead, from, data }) => {
      const dim = layers.focus !== null && layers.focus !== undefined && layers.focus !== lead;
      g.globalAlpha = dim ? 0.22 : 1;
      const step = Math.max(1, Math.floor(FS / (MM_S * k * 2)));
      g.beginPath();
      for (let i = 0; i < data.length; i += step) {
        // Keep the extreme of each step so narrow spikes never vanish.
        let v = data[i];
        for (let j = 1; j < step && i + j < data.length; j++) if (Math.abs(data[i + j]) > Math.abs(v)) v = data[i + j];
        const x = (LEFT + (from + i / FS) * MM_S) * k, y = (row.y - v * MM_MV) * k;
        if (i) g.lineTo(x, y); else g.moveTo(x, y);
      }
      g.stroke();
      if (from > 0) { g.beginPath(); g.moveTo((LEFT + from * MM_S) * k, (row.y - 4) * k); g.lineTo((LEFT + from * MM_S) * k, (row.y + 4) * k); g.stroke(); }
      g.fillStyle = "#1b2150"; g.font = font; g.textBaseline = "alphabetic";
      const name = row.label ?? LEADS[lead], tx = (LEFT + from * MM_S + 1.2) * k, ty = (row.y - (mode === "full" ? 5.5 : 9)) * k;
      g.lineWidth = 4; g.strokeStyle = "rgba(255,250,250,.9)"; g.strokeText(name, tx, ty); g.fillText(name, tx, ty);
      g.strokeStyle = "#1b2150"; g.lineWidth = Math.max(1, 0.28 * k);
      g.globalAlpha = 1;
    });
  });
  if (layers.beats) {
    const y = mode === "full" ? rows[1].y + 9 : rows[3].y + 14;
    layers.beats.forEach(({ at, odd }) => {
      const x = (LEFT + at * MM_S) * k;
      g.beginPath();
      if (odd) { g.rect(x - 4, y * k - 4, 8, 8); g.fillStyle = "#c2183c"; } else { g.arc(x, y * k, 3.5, 0, 7); g.fillStyle = "#1b2150"; }
      g.fill();
    });
  }
}
