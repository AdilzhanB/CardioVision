/** Signal conventions. Mirrors cardiovision/signals.py; tests/engine.test.ts checks the match. */
export const FS = 500;
export const LENGTH = 5000;
export const QUARTER = LENGTH / 4;
export const LEADS = ["I", "II", "III", "aVR", "aVL", "aVF", "V1", "V2", "V3", "V4", "V5", "V6"] as const;
export type Lead = (typeof LEADS)[number];
export const LEAD_QUARTER = [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3];
export const RHYTHM_LEAD = 1;
export const CLASSES = ["NORM", "MI", "STTC", "CD", "HYP"] as const;
export type ClassId = (typeof CLASSES)[number];
export const CLASS_NAMES: Record<ClassId, string> = {
  NORM: "Normal",
  MI: "Infarction",
  STTC: "ST/T change",
  CD: "Conduction disturbance",
  HYP: "Hypertrophy",
};

/** Class name as it reads inside a sentence. */
export const inText = (id: ClassId) => (id === "STTC" ? CLASS_NAMES[id] : CLASS_NAMES[id].toLowerCase());

export interface EcgSignals {
  /** 2.5 s per lead, exactly what a 3x4 sheet prints, in mV. */
  printed: Float32Array[];
  /** 10 s of lead II. */
  strip: Float32Array;
  /** The same traces before tilt removal. Consistency checks compare these. */
  raw: { printed: Float32Array[]; strip: Float32Array };
  /** All 12 leads for 10 s. Only digital recordings have this. */
  full: Float32Array[] | null;
}

/** Lower median, the same convention as torch.median. */
export function median(values: ArrayLike<number>): number {
  const sorted = Float64Array.from(values).sort();
  return sorted.length ? sorted[(sorted.length - 1) >> 1] : 0;
}

/** Remove offset and linear tilt, leaving ST/T shape intact. */
export function cleanSegment(x: Float32Array): Float32Array {
  const n = x.length;
  const edge = Math.max(8, Math.min(80, Math.floor(n / 8)));
  const left = median(x.subarray(0, edge));
  const right = median(x.subarray(n - edge));
  const centre = (edge - 1) / 2;
  const span = n - 1 - 2 * centre;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = x[i] - (left + ((right - left) * (i - centre)) / span);
  const offset = median(out);
  for (let i = 0; i < n; i++) out[i] -= offset;
  return out;
}

const quarterOf = (row: Float32Array, lead: number) =>
  row.subarray(LEAD_QUARTER[lead] * QUARTER, (LEAD_QUARTER[lead] + 1) * QUARTER);

function assemble(printed: Float32Array[], strip: Float32Array, full: Float32Array[] | null): EcgSignals {
  return { printed: printed.map(cleanSegment), strip: cleanSegment(strip), raw: { printed, strip }, full };
}

export function fromRecording(full: Float32Array[]): EcgSignals {
  return assemble(full.map(quarterOf), full[RHYTHM_LEAD], full);
}

/** 2.5 s of each lead plus the 10 s strip, before tilt removal. */
export const fromPrinted = (printed: Float32Array[], strip: Float32Array) => assemble(printed, strip, null);

/** Four traced rows of a 3x4 sheet, 5000 samples each. */
export function fromRows(rows: Float32Array[]): EcgSignals {
  return assemble(LEADS.map((_, i) => quarterOf(rows[i % 3], i)), rows[3], null);
}

/** (12, 5000) millivolt input for the classifier: printed segments tiled, lead II from the strip. */
export function modelInput(ecg: EcgSignals): Float32Array {
  const out = new Float32Array(12 * LENGTH);
  ecg.printed.forEach((segment, lead) => {
    if (lead === RHYTHM_LEAD) out.set(ecg.strip, lead * LENGTH);
    else for (let k = 0; k < 4; k++) out.set(segment, lead * LENGTH + k * QUARTER);
  });
  return out;
}

export function decodeInt16(buffer: ArrayBuffer, channels: number): Float32Array[] {
  const raw = new Int16Array(buffer);
  if (raw.length !== channels * LENGTH) throw new Error(`Expected ${channels * LENGTH} samples, found ${raw.length}`);
  return Array.from({ length: channels }, (_, c) =>
    Float32Array.from(raw.subarray(c * LENGTH, (c + 1) * LENGTH), (v) => v / 1000));
}

/** CSV with a header naming the 12 leads, in mV, 10 s long, any sampling rate from 100 Hz. */
export function parseCsv(text: string): Float32Array[] {
  const lines = text.trim().split(/\r?\n/);
  const split = (line: string) => line.split(/[,;\t]/).map((v) => v.trim().replace(/^"|"$/g, ""));
  const header = split(lines[0]).map((v) => v.toLowerCase());
  const columns = LEADS.map((lead) => header.indexOf(lead.toLowerCase()));
  const missing = LEADS.filter((_, i) => columns[i] < 0);
  if (missing.length) throw new Error(`The first line must name all 12 leads. Missing: ${missing.join(", ")}.`);
  const rows = lines.slice(1).map(split);
  if (rows.length < 1000) throw new Error(`The file has ${rows.length} samples. A 10 second recording needs at least 1,000.`);
  return columns.map((column, lead) => {
    const values = Float32Array.from(rows, (row, i) => {
      const v = Number(row[column]);
      if (row[column] === undefined || row[column] === "" || !Number.isFinite(v))
        throw new Error(`Line ${i + 2} has no number for lead ${LEADS[lead]}.`);
      return v;
    });
    if (values.some((v) => Math.abs(v) > 20)) throw new Error(`Lead ${LEADS[lead]} exceeds 20 mV. Values must be in millivolts.`);
    const out = new Float32Array(LENGTH);
    const step = (values.length - 1) / (LENGTH - 1);
    for (let i = 0; i < LENGTH; i++) {
      const p = i * step, a = Math.floor(p), b = Math.min(a + 1, values.length - 1);
      out[i] = values[a] + (values[b] - values[a]) * (p - a);
    }
    return out;
  });
}

export function toCsv(ecg: EcgSignals): string {
  const lines = ["time_s," + LEADS.join(",")];
  for (let i = 0; i < LENGTH; i++) {
    const cells = LEADS.map((_, lead) => {
      if (ecg.full) return ecg.full[lead][i].toFixed(3);
      if (lead === RHYTHM_LEAD) return ecg.strip[i].toFixed(3);
      const k = i - LEAD_QUARTER[lead] * QUARTER;
      return k >= 0 && k < QUARTER ? ecg.printed[lead][k].toFixed(3) : "";
    });
    lines.push((i / FS).toFixed(3) + "," + cells.join(","));
  }
  return lines.join("\n");
}
