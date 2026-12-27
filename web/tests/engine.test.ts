import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { cleanSegment, decodeInt16, fromRecording, fromRows, modelInput, parseCsv, toCsv, LENGTH } from "../lib/ecg.ts";
import { checkConsistency, unreadable } from "../lib/quality.ts";
import { beatShapes } from "../lib/beats.ts";
import { armsSwapped, axisName, intervals, measure } from "../lib/measure.ts";
import { crowd, outcomeAt } from "../lib/screening.ts";
import { damaged, NO_DAMAGE } from "../lib/whatif.ts";
import { detectBeats, summariseRhythm } from "../lib/rhythm.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url));
const index = JSON.parse(read("../public/cases/index.json").toString());
const reference = JSON.parse(read("./reference.json").toString());

function load(entry: { id: string; kind: string }) {
  const file = read(`../public/cases/${entry.id}.bin`);
  const buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
  return entry.kind === "recording" ? fromRecording(decodeInt16(buffer, 12)) : fromRows(decodeInt16(buffer, 4));
}

for (const entry of index.filter((e: { id: string }) => reference[e.id])) {
  const expected = reference[entry.id];
  test(`${entry.id}: model input matches Python`, () => {
    const x = modelInput(load(entry));
    for (let lead = 0; lead < 12; lead++)
      expected.input[lead].forEach((v: number, k: number) => assert.ok(Math.abs(v - x[lead * LENGTH + k * 500]) < 2e-3));
  });
  test(`${entry.id}: beats match Python`, () => {
    const beats = detectBeats(load(entry).strip);
    assert.equal(beats.length, expected.beats.length);
    beats.forEach((b, i) => assert.ok(Math.abs(b - expected.beats[i]) <= 2, `${b} vs ${expected.beats[i]}`));
  });
  test(`${entry.id}: quality checks match Python`, () => {
    checkConsistency(load(entry)).forEach((c, i) => assert.ok(Math.abs(c.mismatch - expected.checks[i][0]) < 0.02, `${c.mismatch} vs ${expected.checks[i][0]}`));
  });
}

test("a mark across lead II is flagged where it was drawn", () => {
  const file = read("../public/cases/normal.bin");
  const full = decodeInt16(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer, 12);
  const ecg = fromRecording(full);
  const marked = ecg.raw.printed.map((x) => x.slice());
  for (let i = 0; i < 50; i++) marked[1][800 + i] += 0.6; // 0.6 mV for 100 ms at 1.6 s
  const [strip, einthoven] = checkConsistency({ ...ecg, raw: { ...ecg.raw, printed: marked } });
  assert.ok(!strip.passed && Math.abs(strip.at - 1.65) < 0.1, `${strip.mismatch} at ${strip.at}`);
  assert.ok(einthoven.passed);
});
test("the pen scribble on the photo is flagged", () => {
  const [strip, einthoven] = checkConsistency(load({ id: "photo", kind: "digitized" }));
  assert.ok(!strip.passed && Math.abs(strip.at - 2.15) < 0.1);
  assert.ok(einthoven.passed);
});
test("a flat line is refused and every example is accepted", () => {
  const flat = fromRecording(Array.from({ length: 12 }, () => new Float32Array(LENGTH)));
  assert.match(unreadable(flat, 0)!, /No signal/);
  for (const entry of index) { const ecg = load(entry); assert.equal(unreadable(ecg, detectBeats(ecg.strip).length), null); }
});
test("a flat line has no beats and no rate", () => assert.equal(summariseRhythm(new Float32Array(LENGTH)).rate, null));
test("tilt is removed", () => assert.ok(cleanSegment(Float32Array.from({ length: 1250 }, (_, i) => i / 100 + 5)).every((v) => Math.abs(v) < 0.02)));
test("CSV survives a round trip and explains bad files", () => {
  const ecg = load({ id: "normal", kind: "recording" });
  const back = parseCsv(toCsv(ecg));
  assert.ok(back[7].every((v, i) => Math.abs(v - ecg.full![7][i]) < 1e-3));
  assert.throws(() => parseCsv("a,b\n1,2"), /Missing/);
});

const measured = (ecg: ReturnType<typeof load>) => { const r = summariseRhythm(ecg.strip); return measure(ecg, r.beats, beatShapes(ecg.strip, r.beats))!; };
test("intervals and axis are plausible on known examples", () => {
  const normal = intervals(measured(load({ id: "normal", kind: "recording" }))), block = intervals(measured(load({ id: "lbbb", kind: "recording" })));
  assert.ok(normal.qrs >= 70 && normal.qrs <= 110 && normal.pr! >= 120 && normal.pr! <= 200, JSON.stringify(normal));
  assert.equal(axisName(normal.axis!), "Normal axis");
  assert.ok(block.qrs >= 120, `bundle branch block QRS ${block.qrs}`);
  assert.equal(intervals(measured(load({ id: "afib", kind: "recording" }))).pr, null);
});
test("the next beat's P wave is not taken for the T wave", () => {
  const cases = JSON.parse(read("../public/practice/index.json").toString()), file = read("../public/practice/sheets.bin");
  for (const record of [9167, 17226, 11125]) {
    const at = file.byteOffset + cases.findIndex((c: { record: number }) => c.record === record) * 40_000;
    const v = intervals(measured(fromRows(decodeInt16(file.buffer.slice(at, at + 40_000) as ArrayBuffer, 4))));
    assert.ok(v.qt! < 420, `${record}: QT ${v.qt}`);
  }
});
test("no damage changes nothing, and swapping the arms twice restores the ECG", () => {
  const ecg = load({ id: "normal", kind: "recording" }), same = modelInput(damaged(ecg, NO_DAMAGE)), before = modelInput(ecg);
  assert.ok(same.every((v, i) => Math.abs(v - before[i]) < 1e-6));
  const swapped = damaged(ecg, { ...NO_DAMAGE, swap: true });
  assert.ok(armsSwapped(measured(swapped)) && !armsSwapped(measured(ecg)));
  const back = damaged(swapped, { ...NO_DAMAGE, swap: true });
  assert.ok(back.printed.every((x, lead) => x.every((v, i) => Math.abs(v - ecg.printed[lead][i]) < 1e-6)));
});
test("one lost lead is still read, two are refused", () => {
  const one = damaged(load({ id: "normal", kind: "recording" }), { ...NO_DAMAGE, lost: 7 });
  assert.equal(unreadable(one, 10), null);
  assert.match(unreadable(damaged(one, { ...NO_DAMAGE, lost: 9 }), 10)!, /V2, V4/);
});
test("screening rates match the published test results", () => {
  const file = JSON.parse(read("../public/data/screening.json").toString()), model = JSON.parse(read("../public/data/model.json").toString());
  ["NORM", "MI", "STTC", "CD", "HYP"].forEach((c, i) => {
    const r = outcomeAt({ scores: file.scores[i].map((v: number) => v / 1000), sick: Array.from(file.labels[i] as string, (v) => v === "1") }, model.thresholds[c]), p = model.test.paper_3x4.per_class[c];
    assert.ok(Math.abs(r.sensitivity - p.sensitivity) < 0.006 && Math.abs(r.specificity - p.specificity) < 0.006, `${c} ${JSON.stringify(r)}`);
  });
  assert.deepEqual(crowd({ sensitivity: 0.8, specificity: 0.9 }, 0.1), { caught: 80, missed: 20, alarms: 90, cleared: 810 });
});
