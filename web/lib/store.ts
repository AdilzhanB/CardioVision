import { create } from "zustand";
import { beatShapes, leadBeats, vectorLoop, voltages, type BeatShapes } from "./beats";
import { CLASSES, decodeInt16, fromRecording, fromRows, modelInput, type EcgSignals } from "./ecg";
import type { Reply, Request } from "./engine.worker";
import { armsSwapped, measure, type Marks, type Measured } from "./measure";
import { place, type Kind, type SavedEcg } from "./saved";
import { useSession, watchSession } from "./session";
import { checkConsistency, unreadable, type Check } from "./quality";
import { summariseRhythm, type Rhythm } from "./rhythm";
import { seek } from "./clock";

export interface CaseEntry {
  id: string; title: string; kind: "recording" | "digitized" | "sheet"; record: number; age: number; sex: string;
  labels: string[]; statements: string[]; fold: number; referenceScores: number[] | null;
}

export interface TracedPage { url: string; width: number; height: number; lines: number[][]; x0: number; x1: number }

export interface Ecg {
  key: number;
  /** The name of this ECG in the address bar. */
  id: string;
  title: string;
  kind: Kind;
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


interface State {
  library: CaseEntry[];
  model: ModelRecord | null;
  ecg: Ecg | null;
  opening: string | null;
  error: string | null;
  /** Why the ECG in the address bar did not open. */
  failed: string | null;
  download: number;
  result: Result | null;
  evidence: Evidence | null;
  evidenceProgress: number;
  target: number;
  focusLead: number | null;
  playing: boolean;
  /** Interval markers moved by hand, or null while the automatic ones stand. */
  marks: Marks | null;
  earlier: Earlier | null;
  saved: SavedEcg[];
  /** Small lead II traces of the examples, by id. */
  previews: Record<string, number[]>;
  set: (patch: Partial<State>) => void;
}

export const useStore = create<State>((set) => ({
  library: [], model: null, ecg: null, opening: null, error: null, failed: null, download: 0, result: null, evidence: null,
  evidenceProgress: 0, target: 1, focusLead: null, playing: false, marks: null,
  earlier: null, saved: [], previews: {}, set,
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

type About = Pick<Ecg, "title" | "kind"> & Partial<Pick<Ecg, "id" | "entry" | "page">>;

/** An imported ECG that has not been saved yet. It is gone after a reload. */
export const OPEN = "unsaved";

/** Everything measured from the signal alone, without the model. */
export function describe(signals: EcgSignals, about: About, key = 0): Ecg {
  const rhythm = summariseRhythm(signals.strip);
  const shapes = beatShapes(signals.strip, rhythm.beats);
  const beats = leadBeats(signals, rhythm.beats, shapes);
  const measured = measure(signals, rhythm.beats, shapes);
  return {
    key, id: OPEN, entry: null, page: null, ...about, signals, rhythm, shapes, leadBeats: beats, loop: vectorLoop(beats),
    sokolow: voltages(beats).sokolow, measured, armsSwapped: !!measured && armsSwapped(measured),
    checks: checkConsistency(signals), problem: unreadable(signals, rhythm.beats.length),
  };
}

export function loadEcg(signals: EcgSignals, about: About, marks: Marks | null = null) {
  const old = get().ecg?.page?.url;
  if (old?.startsWith("blob:") && old !== about.page?.url) URL.revokeObjectURL(old);
  ticket += 1;
  const ecg = describe(signals, about, ticket);
  set({ ecg, result: null, evidence: null, evidenceProgress: 0, error: null, opening: null, focusLead: null, marks });
  seek(0);
  if (!ecg.problem) send({ type: "analyse", id: ticket, input: modelInput(signals) });
}

async function json<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} did not load (${r.status}).`);
  return r.json();
}

let starting: Promise<void> | null = null;
/** Loads the list of examples and the model's record once. */
export const start = () => (starting ??= Promise.all([json<CaseEntry[]>("/cases/index.json"), json<ModelRecord>("/data/model.json"), json<Record<string, number[]>>("/cases/previews.json")])
  .then(([library, model, previews]) => set({ library, model, previews })).catch((e) => { starting = null; throw e; }));

async function readCase(entry: CaseEntry): Promise<[EcgSignals, About]> {
  const r = await fetch(`/cases/${entry.id}.bin`);
  if (!r.ok) throw new Error(`"${entry.title}" did not load (${r.status}). Check the connection and open it again.`);
  const buffer = await r.arrayBuffer();
  const page = entry.id === "photo" ? await json<TracedPage>("/cases/photo-page.json").catch(() => null) : null;
  const signals = entry.kind === "recording" ? fromRecording(decodeInt16(buffer, 12)) : fromRows(decodeInt16(buffer, 4));
  return [signals, { title: entry.title, kind: entry.kind === "digitized" ? "digitized" : "recording", id: entry.id, entry, page }];
}

export interface PracticeCase extends CaseEntry { described: string[]; referenceScores: number[] }
export interface Deck { cases: PracticeCase[]; sheets: ArrayBuffer; topPick: { records: number; right: number; balanced: number } }
let deck: Promise<Deck> | null = null;
export const practiceDeck = () => (deck ??= Promise.all([
  json<PracticeCase[]>("/practice/index.json"), fetch("/practice/sheets.bin").then((r) => { if (!r.ok) throw new Error("The practice ECGs did not load."); return r.arrayBuffer(); }), json<Pick<Deck, "topPick">>("/data/screening.json"),
]).then(([cases, sheets, { topPick }]) => ({ cases, sheets, topPick })).catch((e) => { deck = null; throw e; }));
export const practiceSignals = ({ sheets }: Deck, i: number) => fromRows(decodeInt16(sheets.slice(i * 40_000, (i + 1) * 40_000), 4));

async function find(id: string): Promise<[EcgSignals, About, Marks | null]> {
  await start();
  const entry = get().library.find((c) => c.id === id);
  if (entry) return [...await readCase(entry), null];
  if (id.startsWith("practice-")) {
    const d = await practiceDeck(), i = d.cases.findIndex((c) => `practice-${c.record}` === id);
    if (i >= 0) return [practiceSignals(d, i), { id, title: d.cases[i].title, kind: "recording", entry: d.cases[i] }, null];
  }
  if (id === OPEN) throw new Error("This ECG was not saved, so it closed when the page reloaded. Import it again.");
  await refreshSaved();
  const kept = get().saved.find((s) => s.id === id);
  if (!kept) throw new Error("This ECG is not in your library. It may belong to another account or browser.");
  const { signals, page } = kept.place === "account" ? await place.account.load(id, kept.hasPhoto) : await place.browser.load(id);
  return [signals, { id, title: kept.title, kind: kept.kind, page }, kept.marks];
}

/** Opens whatever the address bar names. A slower earlier request never replaces a later one. */
export async function openEcg(id: string) {
  if (get().ecg?.id === id) return set({ opening: null, failed: null });
  set({ opening: id, failed: null });
  try {
    const [signals, about, marks] = await find(id);
    if (get().opening === id) loadEcg(signals, about, marks);
  } catch (e) {
    if (get().opening === id) set({ opening: null, failed: e instanceof Error ? e.message : String(e) });
  }
}

/* Saved ECGs. */
const report = (e: unknown) => set({ error: e instanceof Error ? e.message : String(e) });
const here = () => (useSession.getState().user ? place.account : place.browser);

export async function refreshSaved() {
  try {
    await watchSession();
    const own = useSession.getState().user ? await place.account.list() : [], local = await place.browser.list().catch(() => []);
    set({ saved: [...own, ...local].sort((a, b) => b.savedAt - a.savedAt) });
  } catch (e) { report(e); }
}

/** Saves the open ECG and returns its new id. */
export async function saveCurrent(title: string, withPhoto: boolean): Promise<string | null> {
  const { ecg, marks } = get();
  if (!ecg) return null;
  try {
    const { page, signals, kind, rhythm } = ecg;
    const kept = page && withPhoto ? { width: page.width, height: page.height, lines: page.lines, x0: page.x0, x1: page.x1, image: await fetch(page.url).then((r) => r.blob()) } : null;
    const id = await here().add({ title, kind, signals, rate: rhythm.rate, marks, page: kept });
    if (get().ecg === ecg) set({ ecg: { ...ecg, id, title } });
    await refreshSaved();
    return id;
  } catch (e) { report(e); return null; }
}
/** Stores hand-moved markers with the saved ECG. */
export async function keepMarks() {
  const { ecg, marks, saved } = get(), kept = saved.find((s) => s.id === ecg?.id);
  if (kept && marks) await place[kept.place].mark(kept.id, marks).then(refreshSaved).catch(report);
}
export const removeSaved = (s: SavedEcg) => place[s.place].remove(s.id).then(refreshSaved).catch(report);

/** Choose the earlier ECG in Compare, by id. */
export async function setEarlier(id: string) {
  try {
    const now = get().ecg;
    let ecg: Ecg;
    if (now?.id === id) ecg = { ...now, page: null };
    else { const [signals, { page, ...about }] = await find(id); if (page?.url.startsWith("blob:")) URL.revokeObjectURL(page.url); ecg = describe(signals, about); }
    set({ earlier: { ecg, scores: null } });
    if (ecg.problem) return;
    const [scores] = await probe([ecg.signals]);
    if (get().earlier?.ecg === ecg) set({ earlier: { ecg, scores } });
  } catch (e) { report(e); }
}
