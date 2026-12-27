/** Runs the classifier off the main thread. Nothing leaves the browser. */
import * as ort from "onnxruntime-web/wasm";
import { LEAD_QUARTER, LENGTH, QUARTER, RHYTHM_LEAD } from "./ecg";

export const WINDOW = QUARTER / 10; // 0.25 s

export type Request =
  | { type: "analyse"; id: number; input: Float32Array }
  | { type: "explain"; id: number; input: Float32Array }
  | { type: "probe"; id: number; input: Float32Array; batch: number };

export type Reply =
  | { type: "download"; done: number; total: number }
  | { type: "analysed"; id: number; scores: number[]; embedding: Float32Array; features: Float32Array; ms: number }
  | { type: "explaining"; id: number; done: number; total: number }
  | { type: "explained"; id: number; windows: Float32Array; leads: Float32Array }
  | { type: "probed"; id: number; scores: number[][] | null; message: string }
  | { type: "failed"; id: number; message: string };

const scope = self as unknown as { postMessage(m: Reply): void; onmessage: ((e: MessageEvent<Request>) => void) | null };
const post = (m: Reply) => scope.postMessage(m);

let session: Promise<ort.InferenceSession> | null = null;

async function load(): Promise<ort.InferenceSession> {
  ort.env.wasm.wasmPaths = `${self.location.origin}/ort/`;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(6, Math.max(1, (navigator.hardwareConcurrency || 2) >> 1)) : 1;
  const response = await fetch("/model/module_b.onnx");
  if (!response.ok || !response.body) throw new Error(`The model file did not load (${response.status}).`);
  const total = Number(response.headers.get("content-length")) || 16_345_287;
  const chunks: Uint8Array[] = [];
  let done = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    chunks.push(value);
    done += value.length;
    post({ type: "download", done, total: Math.max(total, done) });
  }
  const bytes = new Uint8Array(done);
  let at = 0;
  for (const c of chunks) { bytes.set(c, at); at += c.length; }
  return ort.InferenceSession.create(bytes, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
}

async function run(input: Float32Array, batch: number, outputs: string[]) {
  session ??= load();
  let ready: ort.InferenceSession;
  try { ready = await session; } catch (e) { session = null; throw e; }
  return ready.run({ millivolts: new ort.Tensor("float32", input, [batch, 12, LENGTH]) }, outputs);
}

/** Replace samples [from, to) of one lead with a straight line, in every copy the model sees. */
function hide(x: Float32Array, offset: number, lead: number, from: number, to: number) {
  const copies = lead === RHYTHM_LEAD ? 1 : 4;
  const span = lead === RHYTHM_LEAD ? LENGTH : QUARTER;
  for (let k = 0; k < copies; k++) {
    const base = offset + lead * LENGTH + k * QUARTER;
    const a = x[base + Math.max(0, from - 1)], b = x[base + Math.min(span - 1, to)];
    for (let i = from; i < to; i++) x[base + i] = a + ((b - a) * (i - from + 1)) / (to - from + 1);
  }
}

let current = 0;

/** Side questions from What if and Compare. Answered between explanation steps, so they never wait for a whole explanation. */
const probes: Extract<Request, { type: "probe" }>[] = [];
async function answerProbes() {
  for (let p = probes.shift(); p; p = probes.shift()) {
    try {
      const data = (await run(p.input, p.batch, ["scores"])).scores.data as Float32Array;
      post({ type: "probed", id: p.id, message: "", scores: Array.from({ length: p.batch }, (_, i) => Array.from(data.subarray(i * 5, i * 5 + 5))) });
    } catch (e) { post({ type: "probed", id: p.id, scores: null, message: e instanceof Error ? e.message : String(e) }); }
  }
}

/** Occlusion: hide a piece, run again, record how far each score falls. */
async function explain(id: number, input: Float32Array) {
  const jobs: { lead: number; from: number; to: number; slot: number }[] = [];
  for (let lead = 0; lead < 12; lead++) {
    const strip = lead === RHYTHM_LEAD, first = strip ? 0 : LEAD_QUARTER[lead] * 10;
    for (let w = 0; w < (strip ? 40 : 10); w++) jobs.push({ lead, from: w * WINDOW, to: (w + 1) * WINDOW, slot: lead * 40 + first + w });
  }
  for (let lead = 0; lead < 12; lead++) jobs.push({ lead, from: 0, to: lead === RHYTHM_LEAD ? LENGTH : QUARTER, slot: -1 - lead });
  const base = (await run(input, 1, ["scores"])).scores.data as Float32Array;
  const windows = new Float32Array(5 * 12 * 40).fill(NaN), leads = new Float32Array(5 * 12);
  const size = 6;
  for (let start = 0; start < jobs.length; start += size) {
    if (current !== id) return;
    const batch = jobs.slice(start, start + size);
    const x = new Float32Array(batch.length * input.length);
    batch.forEach((job, i) => { x.set(input, i * input.length); hide(x, i * input.length, job.lead, job.from, job.to); });
    const scores = (await run(x, batch.length, ["scores"])).scores.data as Float32Array;
    batch.forEach((job, i) => {
      for (let c = 0; c < 5; c++) {
        const drop = base[c] - scores[i * 5 + c];
        if (job.slot >= 0) windows[c * 480 + job.slot] = drop;
        else leads[c * 12 + job.lead] = drop;
      }
    });
    post({ type: "explaining", id, done: start + batch.length, total: jobs.length });
    await new Promise((r) => setTimeout(r)); // let a newer request in
    await answerProbes();
  }
  post({ type: "explained", id, windows, leads });
}

let queue = Promise.resolve();
scope.onmessage = ({ data }) => {
  if (data.type === "probe") { probes.push(data); queue = queue.then(answerProbes); return; }
  current = data.id;
  queue = queue.then(async () => {
    if (data.id !== current) return;
    try {
      if (data.type === "explain") return await explain(data.id, data.input);
      const started = performance.now();
      const out = await run(data.input, 1, ["scores", "embedding", "features"]);
      post({
        type: "analysed", id: data.id, ms: performance.now() - started,
        scores: Array.from(out.scores.data as Float32Array),
        embedding: (out.embedding.data as Float32Array).slice(), features: (out.features.data as Float32Array).slice(),
      });
    } catch (e) {
      post({ type: "failed", id: data.id, message: e instanceof Error ? e.message : String(e) });
    }
  });
};
