/**
 * Checks the interval, axis and arm-swap code against PTB-XL labels on the whole test fold.
 *   node tests/measure.eval.ts <folder with fold10.npy and fold10_labels.json> [result.json] [use every nth record]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { beatShapes } from "../lib/beats.ts";
import { fromRecording, fromRows, type EcgSignals } from "../lib/ecg.ts";
import { armsSwapped, intervals, measure } from "../lib/measure.ts";
import { summariseRhythm } from "../lib/rhythm.ts";

const root: string = isMainThread ? process.argv[2] : workerData.root, every = Number(process.argv[4] ?? 1);
const labels: { codes: string[]; axis: string | null }[] = JSON.parse(readFileSync(`${root}/fold10_labels.json`, "utf8"));

function rowsOf(full: Float32Array[]) {
  return [0, 1, 2, 3].map((r) => (r === 3 ? full[1] : Float32Array.from({ length: 5000 }, (_, i) => full[Math.floor(i / 1250) * 3 + r][i])));
}
const swap = (f: Float32Array[]) => [f[0].map((v) => -v), f[2], f[1], f[4], f[3], ...f.slice(5)];
const run = (ecg: EcgSignals) => { const r = summariseRhythm(ecg.strip); return measure(ecg, r.beats, beatShapes(ecg.strip, r.beats)); };
const quantile = (v: number[], q: number) => [...v].sort((a, b) => a - b)[Math.floor(q * (v.length - 1))];
const auc = (yes: number[], no: number[]) => { let s = 0; for (const a of yes) for (const b of no) s += a > b ? 1 : a === b ? 0.5 : 0; return s / (yes.length * no.length); };
const round = (v: number, d = 3) => +v.toFixed(d);

const LAYOUTS = ["full_10s", "paper_3x4"] as const;
type Row = (typeof labels)[0] & { v: ReturnType<typeof intervals> | null; arms: boolean; caught: boolean; odd: boolean };

function work(records: number[]): Row[][] {
  const file = readFileSync(`${root}/fold10.npy`), head = 10 + file.readUInt16LE(8);
  const all = new Int16Array(file.buffer.slice(file.byteOffset + head, file.byteOffset + file.byteLength));
  return LAYOUTS.map((layout) => records.map((n) => {
    const make = (f: Float32Array[]) => (layout === "full_10s" ? fromRecording(f) : fromRows(rowsOf(f)));
    const full = Array.from({ length: 12 }, (_, c) => Float32Array.from(all.subarray((n * 12 + c) * 5000, (n * 12 + c + 1) * 5000), (v) => v / 1000));
    const m = run(make(full)), s = run(make(swap(full)));
    return { ...labels[n], v: m && intervals(m), arms: !!m && armsSwapped(m), caught: !!s && armsSwapped(s), odd: n % 2 === 1 };
  }));
}

if (!isMainThread) parentPort!.postMessage(work(workerData.records));
else {
const threads = Math.max(1, availableParallelism() - 4), chosen = labels.map((_, n) => n).filter((n) => n % every === 0);
const parts = await Promise.all(Array.from({ length: threads }, (_, k) => new Promise<Row[][]>((done, fail) =>
  new Worker(new URL(import.meta.url), { workerData: { root, records: chosen.filter((_, i) => i % threads === k) } }).on("message", done).on("error", fail))));
const out: Record<string, unknown> = {};
for (const [index, layout] of LAYOUTS.entries()) {
  const rows = parts.flatMap((p) => p[index]);
  const has = (c: string) => (r: (typeof rows)[0]) => r.codes.includes(c);
  const pick = (key: "pr" | "qrs" | "qtc", keep: (r: (typeof rows)[0]) => boolean) => rows.filter(keep).flatMap((r) => r.v?.[key] ?? []);
  const normal = has("NORM"), not = (f: typeof normal) => (r: (typeof rows)[0]) => !f(r), wide = (r: (typeof rows)[0]) => has("CLBBB")(r) || has("CRBBB")(r);
  const range = (v: number[]) => ({ n: v.length, p5: Math.round(quantile(v, 0.05)), median: Math.round(quantile(v, 0.5)), p95: Math.round(quantile(v, 0.95)) });
  const axis = (a: string) => rows.filter((r) => r.axis === a).flatMap((r) => r.v?.axis ?? []);
  const unseen = rows.filter((r) => r.odd); // the arm-swap limit was set on the even records
  out[layout] = {
    measured: rows.filter((r) => r.v).length, records: rows.length,
    normal: { pr: range(pick("pr", normal)), qrs: range(pick("qrs", normal)), qtc: range(pick("qtc", normal)) },
    pr_auroc_first_degree_block: round(auc(pick("pr", has("1AVB")), pick("pr", not(has("1AVB"))))), pr_first_degree_block: range(pick("pr", has("1AVB"))),
    qrs_auroc_bundle_block: round(auc(pick("qrs", wide), pick("qrs", not(wide)))), qrs_bundle_block: range(pick("qrs", wide)),
    qtc_auroc_long_qt: round(auc(pick("qtc", has("LNGQT")), pick("qtc", not(has("LNGQT"))))), long_qt: range(pick("qtc", has("LNGQT"))),
    pr_withheld_in_atrial_fibrillation: round(rows.filter((r) => has("AFIB")(r) && r.v?.pr == null).length / rows.filter(has("AFIB")).length),
    pr_withheld_in_normal: round(rows.filter((r) => normal(r) && r.v?.pr == null).length / rows.filter(normal).length),
    axis_median_by_label: Object.fromEntries(["ALAD", "LAD", "MID", "RAD", "ARAD"].map((a) => [a, { n: axis(a).length, median: Math.round(quantile(axis(a), 0.5)) }])),
    axis_auroc_left_against_mid: round(1 - auc([...axis("LAD"), ...axis("ALAD")], axis("MID"))),
    arm_swap: { records: unseen.length, caught: round(unseen.filter((r) => r.caught).length / unseen.length), false_alarms: round(unseen.filter((r) => r.arms).length / unseen.length, 4) },
  };
}
console.log(JSON.stringify(out, null, 1));
if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify(out, null, 1) + "\n");
}
