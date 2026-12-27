/** Writes the lead II traces the Library draws and the small figures on Home. Run after training/export_web.py. */
import { readFileSync, writeFileSync } from "node:fs";
import * as ort from "onnxruntime-web/wasm";
import { beatShapes } from "../lib/beats.ts";
import { CLASSES, decodeInt16, fromRecording, LEADS, LENGTH, modelInput, QUARTER, RHYTHM_LEAD } from "../lib/ecg.ts";
import { measure, PRE } from "../lib/measure.ts";
import { hide } from "../lib/occlude.ts";
import { previewOf } from "../lib/preview.ts";
import { summariseRhythm } from "../lib/rhythm.ts";
import { damaged, NO_DAMAGE } from "../lib/whatif.ts";

const at = (name: string) => new URL(`../public/cases/${name}`, import.meta.url);
const cases = JSON.parse(readFileSync(at("index.json"), "utf8")) as { id: string; kind: string }[];
const rowsOf = (id: string, channels: number) => {
  const file = readFileSync(at(`${id}.bin`));
  return decodeInt16(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer, channels);
};
writeFileSync(at("previews.json"), JSON.stringify(Object.fromEntries(cases.map(({ id, kind }) => [id, previewOf(kind === "recording" ? rowsOf(id, 12)[1] : rowsOf(id, 4)[3])]))));

const open = (id: string) => {
  const signals = fromRecording(rowsOf(id, 12)), rhythm = summariseRhythm(signals.strip);
  return { signals, rhythm, measured: measure(signals, rhythm.beats, beatShapes(signals.strip, rhythm.beats))! };
};
const round = (x: ArrayLike<number>) => Array.from(x, (v) => Math.round(v * 1000) / 1000);

// One average beat with its four edges.
const normal = open("normal").measured, from = PRE - 140, to = PRE + 230;
const beat = { wave: round(normal.waves[RHYTHM_LEAD]!.subarray(from, to)), marks: [normal.marks.p, normal.marks.on, normal.marks.off, normal.marks.t].map((m) => (m! - from) / (to - from)) };

// The same patient twice, in the lead that changed most.
const [before, after] = [open("pair-before").measured, open("pair-after").measured];
const gap = (lead: number) => { let s = 0; for (let i = PRE - 30; i < PRE + 180; i++) s += Math.abs(before.waves[lead]![i] - after.waves[lead]![i]); return s; };
const lead = LEADS.map((_, i) => gap(i)).reduce((best, v, i, all) => (v > all[best] ? i : best), 0);
const pair = { lead: LEADS[lead], before: round(before.waves[lead]!.subarray(PRE - 110, PRE + 210)), after: round(after.waves[lead]!.subarray(PRE - 110, PRE + 210)) };

// How far the infarction score falls when each lead is hidden.
ort.env.wasm.wasmBinary = readFileSync(new URL("../public/ort/ort-wasm-simd-threaded.wasm", import.meta.url));
ort.env.wasm.numThreads = 1;
const session = await ort.InferenceSession.create(readFileSync(new URL("../public/model/module_b.onnx", import.meta.url)));
const input = modelInput(open("inferior-mi").signals), batch = new Float32Array(13 * input.length);
for (let i = 0; i < 13; i++) { batch.set(input, i * input.length); if (i) hide(batch, i * input.length, i - 1, 0, i - 1 === RHYTHM_LEAD ? LENGTH : QUARTER); }
const scores = (await session.run({ millivolts: new ort.Tensor("float32", batch, [13, 12, LENGTH]) }, ["scores"])).scores.data as Float32Array;
const mi = CLASSES.indexOf("MI"), why = LEADS.map((_, i) => scores[mi] - scores[(i + 1) * 5 + mi]);

// Muscle noise that grows from nothing to 0.25 mV along the strip.
const clean = open("lbbb").signals, dirty = damaged(clean, { ...NO_DAMAGE, noise: 0.25 });
const stress = previewOf(clean.strip.map((v, i) => v + (dirty.strip[i] - v) * (i / LENGTH)));

writeFileSync(at("figures.json"), JSON.stringify({ beat, pair, why: round(why), rr: open("afib").rhythm.rr.map(Math.round), stress }));
