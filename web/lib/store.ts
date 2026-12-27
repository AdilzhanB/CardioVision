import { create } from "zustand";
import { beatShapes, leadBeats, vectorLoop, voltages, type BeatShapes } from "./beats";
import { CLASSES, decodeInt16, fromRecording, fromRows, modelInput, type EcgSignals } from "./ecg";
import type { Reply, Request } from "./engine.worker";
import { checkConsistency, unreadable, type Check } from "./quality";
import { summariseRhythm, type Rhythm } from "./rhythm";
import { seek } from "./clock";

export type AppId = "open" | "sheet" | "findings" | "evidence" | "rhythm" | "heart" | "map" | "network" | "check" | "record" | "report";

export interface CaseEntry {
  id: string; title: string; kind: "recording" | "digitized"; record: number; age: number; sex: string;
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
  checks: Check[];
  /** Set when the trace must not be scored. */
  problem: string | null;
}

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
  set: (patch: Partial<State>) => void;
}

export const useStore = create<State>((set) => ({
  library: [], model: null, ecg: null, opening: null, error: null, download: 0, result: null, evidence: null,
  evidenceProgress: 0, target: 1, focusLead: null, windows: [], playing: false, set,
}));

const { getState: get, setState: set } = useStore;

let worker: Worker | null = null;
let ticket = 0;

function engine(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
  worker.onerror = () => set({ error: "The model could not start in this browser. Update the browser or try another one." });
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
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

const send = (request: Request) => engine().postMessage(request);

export function loadEcg(signals: EcgSignals, about: Pick<Ecg, "title" | "kind"> & Partial<Pick<Ecg, "entry" | "page">>) {
  const rhythm = summariseRhythm(signals.strip);
  const shapes = beatShapes(signals.strip, rhythm.beats);
  const beats = leadBeats(signals, rhythm.beats, shapes);
  const old = get().ecg?.page?.url;
  if (old?.startsWith("blob:")) URL.revokeObjectURL(old);
  const problem = unreadable(signals, rhythm.beats.length);
  ticket += 1;
  set({
    ecg: {
      key: ticket, entry: null, page: null, ...about, signals, rhythm, shapes, leadBeats: beats,
      loop: vectorLoop(beats), sokolow: voltages(beats).sokolow, checks: checkConsistency(signals), problem,
    },
    result: null, evidence: null, evidenceProgress: 0, error: null, opening: null, focusLead: null,
  });
  seek(0);
  if (!problem) send({ type: "analyse", id: ticket, input: modelInput(signals) });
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
  await openCase(library[0]);
}

export async function openCase(entry: CaseEntry) {
  set({ opening: entry.title, error: null });
  try {
    const r = await fetch(`/cases/${entry.id}.bin`);
    if (!r.ok) throw new Error(`"${entry.title}" did not load (${r.status}). Check the connection and open it again.`);
    const buffer = await r.arrayBuffer();
    if (get().opening !== entry.title) return;
    const page = entry.id === "photo" ? await json<TracedPage>("/cases/photo-page.json").catch(() => null) : null;
    const signals = entry.kind === "recording" ? fromRecording(decodeInt16(buffer, 12)) : fromRows(decodeInt16(buffer, 4));
    loadEcg(signals, { title: entry.title, kind: entry.kind, entry, page });
  } catch (e) {
    set({ opening: null, error: e instanceof Error ? e.message : String(e) });
  }
}

/* Windows. Everything snaps to the 20 px squares of the desktop paper. */
export const SQUARE = 20, BAR = 44, DOCK = 84;
export const snap = (v: number) => Math.round(v / SQUARE) * SQUARE;

const SIZE: Record<AppId, [number, number]> = {
  open: [760, 560], sheet: [880, 560], findings: [400, 520], evidence: [720, 480], rhythm: [560, 560], heart: [560, 560],
  map: [640, 560], network: [680, 500], check: [620, 480], record: [660, 600], report: [760, 680],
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

export type LayoutId = "read" | "explain" | "explore";
const LAYOUTS: Record<LayoutId, [AppId, number, number, number, number][]> = {
  read: [["sheet", 0, 0, 0.7, 0.64], ["findings", 0.7, 0, 0.3, 1], ["check", 0, 0.64, 0.35, 0.36], ["rhythm", 0.35, 0.64, 0.35, 0.36]],
  explain: [["sheet", 0, 0, 0.6, 0.48], ["evidence", 0, 0.48, 0.6, 0.52], ["heart", 0.6, 0, 0.4, 0.58], ["findings", 0.6, 0.58, 0.4, 0.42]],
  explore: [["map", 0, 0, 0.5, 1], ["network", 0.5, 0, 0.5, 0.5], ["record", 0.5, 0.5, 0.5, 0.5]],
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
