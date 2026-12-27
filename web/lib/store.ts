import { create } from "zustand";
import { beatShapes, leadBeats, vectorLoop, voltages, type BeatShapes } from "./beats";
import { CLASSES, decodeInt16, fromPrinted, fromRecording, fromRows, modelInput, type EcgSignals } from "./ecg";
import type { Reply, Request } from "./engine.worker";
import { armsSwapped, measure, type Marks, type Measured } from "./measure";
import { deleteSaved, listSaved, putSaved, type SavedEcg } from "./saved";
import { checkConsistency, unreadable, type Check } from "./quality";
import { summariseRhythm, type Rhythm } from "./rhythm";
import { seek } from "./clock";

export type AppId = "open" | "sheet" | "findings" | "evidence" | "rhythm" | "heart" | "map" | "network" | "check" | "record" | "report"
  | "measure" | "whatif" | "compare" | "practice" | "screening";

export interface CaseEntry {
  id: string; title: string; kind: "recording" | "digitized" | "sheet"; record: number; age: number; sex: string;
  labels: string[]; statements: string[]; fold: number; referenceScores: number[] | null;
}

export interface TracedPage { url: string; width: number; height: number; lines: number[][]; x0: number; x1: number }

export interface Ecg {
  key: number;
  title: string;
  kind: "recording" | "digitized" | "import";
  entry: CaseEntry | null;
  page: TracedPage | null;
  signals: EcgSignals;
  rhythm: Rhythm;
  shapes: BeatShapes;
  leadBeats: (Float32Array | null)[];
  loop: [number, number, number][] | null;
  sokolow: number | null;
  measured: Measured | null;
  /** Lead I looks like the opposite of V6, as it does when the arm electrodes are exchanged. */
  armsSwapped: boolean;
  checks: Check[];
  /** Set when the trace must not be scored. */
  problem: string | null;
}

/** The earlier ECG in Compare. */
export interface Earlier { ecg: Ecg; scores: number[] | null }

export interface Result { scores: number[]; embedding: Float32Array; features: Float32Array; ms: number }
export interface Evidence { windows: Float32Array; leads: Float32Array }

export interface ModelRecord {
  thresholds: Record<string, number>;
  records: { train: number; val: number; test: number };
  test: Record<"full_10s" | "paper_3x4", {
    macro_auroc: number; macro_auroc_ci95: [number, number]; macro_f1: number;
    per_class: Record<string, { auroc: number; sensitivity: number; specificity: number; positives: number }>;
  }>;
  history: { normalisation: string; seed: number; epoch: number; val_paper_3x4: number; val_full_10s: number }[];
}

export interface Rect { x: number; y: number; w: number; h: number }
export interface Win { app: AppId; rect: Rect; z: number; minimised: boolean; restore: Rect | null }

interface State {
  library: CaseEntry[];
  model: ModelRecord | null;
  ecg: Ecg | null;
  opening: string | null;
  error: string | null;
  download: number;
  result: Result | null;
  evidence: Evidence | null;
  evidenceProgress: number;
  target: number;
  focusLead: number | null;
  windows: Win[];
  playing: boolean;
  /** Interval markers moved by hand, or null while the automatic ones stand. */
  marks: Marks | null;
  earlier: Earlier | null;
  saved: SavedEcg[];
  tour: number | null;
  set: (patch: Partial<State>) => void;
}

export const useStore = create<State>((set) => ({
  library: [], model: null, ecg: null, opening: null, error: null, download: 0, result: null, evidence: null,
  evidenceProgress: 0, target: 1, focusLead: null, windows: [], playing: false, marks: null,
  earlier: null, saved: [], tour: null, set,
}));

const { getState: get, setState: set } = useStore;

let worker: Worker | null = null;
let ticket = 0;

function engine(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
  worker.onerror = () => set({ error: "The model could not start in this browser. Update the browser or try another one." });
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    if (data.type === "probed") {
      const p = waiting.get(data.id);
      waiting.delete(data.id);
      return data.scores ? p?.done(data.scores) : p?.fail(new Error(data.message));
    }
    if (data.type === "download") return set({ download: data.done / data.total });
    if (data.id !== ticket) return;
    if (data.type === "failed") return set({ error: data.message });
    if (data.type === "explaining") return set({ evidenceProgress: data.done / data.total });
    if (data.type === "explained") return set({ evidence: data, evidenceProgress: 1 });
    const thresholds = get().model?.thresholds;
    // Start on the strongest finding: the class furthest above its own threshold.
    const margin = data.scores.map((s, i) => s - (thresholds?.[CLASSES[i]] ?? 0.5));
    set({ result: data, download: 1, target: margin.indexOf(Math.max(...margin)) });
    send({ type: "explain", id: ticket, input: modelInput(get().ecg!.signals) });
  };
  return worker;
}

const waiting = new Map<number, { done: (scores: number[][]) => void; fail: (e: Error) => void }>();
let probeId = 0;

/** Score other signals without touching the open ECG. */
export function probe(signals: EcgSignals[]): Promise<number[][]> {
  const input = new Float32Array(signals.length * 12 * 5000);
  signals.forEach((s, i) => input.set(modelInput(s), i * 12 * 5000));
  const id = ++probeId;
  return new Promise((done, fail) => { waiting.set(id, { done, fail }); send({ type: "probe", id, input, batch: signals.length }); });
}

const send = (request: Request) => engine().postMessage(request);

type About = Pick<Ecg, "title" | "kind"> & Partial<Pick<Ecg, "entry" | "page">>;

/** Everything measured from the signal alone, without the model. */
export function describe(signals: EcgSignals, about: About, key = 0): Ecg {
  const rhythm = summariseRhythm(signals.strip);
  const shapes = beatShapes(signals.strip, rhythm.beats);
  const beats = leadBeats(signals, rhythm.beats, shapes);
  const measured = measure(signals, rhythm.beats, shapes);
  return {
    key, entry: null, page: null, ...about, signals, rhythm, shapes, leadBeats: beats, loop: vectorLoop(beats),
    sokolow: voltages(beats).sokolow, measured, armsSwapped: !!measured && armsSwapped(measured),
    checks: checkConsistency(signals), problem: unreadable(signals, rhythm.beats.length),
  };
}

export function loadEcg(signals: EcgSignals, about: About) {
  const old = get().ecg?.page?.url;
  if (old?.startsWith("blob:") && old !== about.page?.url) URL.revokeObjectURL(old);
  ticket += 1;
  const ecg = describe(signals, about, ticket);
  set({ ecg, result: null, evidence: null, evidenceProgress: 0, error: null, opening: null, focusLead: null, marks: null });
  seek(0);
  if (!ecg.problem) send({ type: "analyse", id: ticket, input: modelInput(signals) });
}

async function json<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} did not load (${r.status}).`);
  return r.json();
}

export async function start() {
  if (get().library.length) return;
  const [library, model] = await Promise.all([json<CaseEntry[]>("/cases/index.json"), json<ModelRecord>("/data/model.json")]);
  set({ library, model });
  void refreshSaved();
  await openCase(library[0]);
}

async function readCase(entry: CaseEntry): Promise<[EcgSignals, About]> {
  const r = await fetch(`/cases/${entry.id}.bin`);
  if (!r.ok) throw new Error(`"${entry.title}" did not load (${r.status}). Check the connection and open it again.`);
  const buffer = await r.arrayBuffer();
  const page = entry.id === "photo" ? await json<TracedPage>("/cases/photo-page.json").catch(() => null) : null;
  const signals = entry.kind === "recording" ? fromRecording(decodeInt16(buffer, 12)) : fromRows(decodeInt16(buffer, 4));
  return [signals, { title: entry.title, kind: entry.kind === "digitized" ? "digitized" : "recording", entry, page }];
}

export async function openCase(entry: CaseEntry) {
  set({ opening: entry.title, error: null });
  try {
    const [signals, about] = await readCase(entry);
    if (get().opening === entry.title) loadEcg(signals, about);
  } catch (e) {
    set({ opening: null, error: e instanceof Error ? e.message : String(e) });
  }
}

/* Saved ECGs. */
const report = (e: unknown) => set({ error: e instanceof Error ? e.message : String(e) });
export const refreshSaved = () => listSaved().then((saved) => set({ saved })).catch(() => {});

export async function saveCurrent(title: string) {
  const { ecg } = get();
  if (!ecg) return;
  try {
    const { page, signals } = ecg, now = Date.now();
    const image = page && await fetch(page.url).then((r) => r.blob());
    await putSaved({
      id: now, savedAt: now, title, kind: ecg.kind, printed: signals.raw.printed.map((x) => x.slice()), strip: signals.raw.strip.slice(), full: signals.full,
      page: page && image ? { width: page.width, height: page.height, lines: page.lines, x0: page.x0, x1: page.x1, image } : null,
    });
    await refreshSaved();
  } catch (e) { report(e); }
}
export const removeSaved = (id: number) => deleteSaved(id).then(refreshSaved).catch(report);

const restore = (s: SavedEcg) => (s.full ? fromRecording(s.full) : fromPrinted(s.printed, s.strip));
export function openSaved(s: SavedEcg) {
  const page = s.page && { ...s.page, url: URL.createObjectURL(s.page.image) };
  loadEcg(restore(s), { title: s.title, kind: s.kind, page });
}

/** Choose the earlier ECG in Compare: an example, a saved ECG or the open one. */
export async function setEarlier(source: CaseEntry | SavedEcg | "current") {
  try {
    const now = get().ecg;
    let ecg: Ecg;
    if (source === "current") { if (!now) return; ecg = { ...now, page: null }; }
    else if ("record" in source) { const [signals, about] = await readCase(source); ecg = describe(signals, about); }
    else ecg = describe(restore(source), { title: source.title, kind: source.kind });
    set({ earlier: { ecg, scores: null } });
    if (ecg.problem) return;
    const [scores] = await probe([ecg.signals]);
    if (get().earlier?.ecg === ecg) set({ earlier: { ecg, scores } });
  } catch (e) { report(e); }
}

/* Windows. Everything snaps to the 20 px squares of the desktop paper. */
export const SQUARE = 20, BAR = 44, DOCK = 84;
export const snap = (v: number) => Math.round(v / SQUARE) * SQUARE;

const SIZE: Record<AppId, [number, number]> = {
  open: [760, 560], sheet: [880, 560], findings: [400, 520], evidence: [720, 480], rhythm: [560, 560], heart: [560, 560],
  map: [640, 560], network: [680, 500], check: [620, 480], record: [660, 600], report: [760, 680],
  measure: [760, 560], whatif: [860, 600], compare: [860, 620], practice: [900, 600], screening: [720, 620],
};

const area = () => ({ w: window.innerWidth, h: window.innerHeight - BAR - DOCK });
export const isPhone = () => window.innerWidth < 820;

function place(rect: Rect): Rect {
  const { w: W, h: H } = area();
  const w = Math.min(rect.w, W - 8), h = Math.min(rect.h, H - 4);
  return { w, h, x: Math.max(4, Math.min(rect.x, W - w - 4)), y: Math.max(BAR + 4, Math.min(rect.y, BAR + H - h)) };
}

const top = (windows: Win[]) => windows.reduce((z, w) => Math.max(z, w.z), 0) + 1;

export function openApp(app: AppId) {
  const { windows } = get();
  const found = windows.find((w) => w.app === app);
  if (found) return set({ windows: windows.map((w) => (w === found ? { ...w, minimised: false, z: top(windows) } : w)) });
  const [w, h] = SIZE[app], { w: W, h: H } = area(), step = (windows.length % 5) * SQUARE * 2;
  const rect = place({ w, h, x: snap((W - w) / 2) + step - 40, y: BAR + snap((H - h) / 2) + step - 20 });
  set({ windows: [...windows, { app, rect, z: top(windows), minimised: false, restore: null }] });
}

export const focusApp = (app: AppId) => {
  const { windows } = get(), w = windows.find((v) => v.app === app);
  if (w && w.z !== top(windows) - 1) set({ windows: windows.map((v) => (v === w ? { ...v, z: top(windows) } : v)) });
};
export const closeApp = (app: AppId) => set({ windows: get().windows.filter((w) => w.app !== app) });
export const patchWindow = (app: AppId, patch: Partial<Win>) =>
  set({ windows: get().windows.map((w) => (w.app === app ? { ...w, ...patch } : w)) });
export const moveWindow = (app: AppId, rect: Rect) => patchWindow(app, { rect: place(rect), restore: null });

export function toggleMaximise(app: AppId) {
  const w = get().windows.find((v) => v.app === app);
  if (!w) return;
  if (w.restore) return patchWindow(app, { rect: place(w.restore), restore: null });
  const { w: W, h: H } = area();
  patchWindow(app, { rect: { x: 4, y: BAR + 4, w: W - 8, h: H - 4 }, restore: w.rect });
}

export type LayoutId = "read" | "explain" | "explore" | "test";
const LAYOUTS: Record<LayoutId, [AppId, number, number, number, number][]> = {
  read: [["sheet", 0, 0, 0.7, 0.58], ["findings", 0.7, 0, 0.3, 1], ["measure", 0, 0.58, 0.7, 0.42]],
  explain: [["sheet", 0, 0, 0.6, 0.48], ["evidence", 0, 0.48, 0.6, 0.52], ["heart", 0.6, 0, 0.4, 0.58], ["findings", 0.6, 0.58, 0.4, 0.42]],
  explore: [["map", 0, 0, 0.5, 1], ["network", 0.5, 0, 0.5, 0.5], ["record", 0.5, 0.5, 0.5, 0.5]],
  test: [["whatif", 0, 0, 0.56, 1], ["screening", 0.56, 0, 0.44, 1]],
};

export function arrange(layout: LayoutId) {
  const plan = LAYOUTS[layout];
  if (isPhone()) return openApp(plan[0][0]);
  const { w: W, h: H } = area(), gap = 8;
  set({
    windows: plan.map(([app, x, y, w, h], i) => ({
      app, z: plan.length - i, minimised: false, restore: null,
      rect: { x: x * W + gap / 2, y: BAR + y * H + gap / 2, w: w * W - gap, h: h * H - gap },
    })),
  });
}

/** Keep windows reachable after the browser is resized. */
export const refit = () => set({ windows: get().windows.map((w) => ({ ...w, rect: place(w.rect) })) });
