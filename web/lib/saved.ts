/** ECGs the person chose to keep, stored in this browser only. */
import type { TracedPage } from "./store";

export interface SavedEcg {
  id: number; title: string; savedAt: number; kind: "recording" | "digitized" | "import";
  printed: Float32Array[]; strip: Float32Array; full: Float32Array[] | null;
  page: (Omit<TracedPage, "url"> & { image: Blob }) | null;
}

let database: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  database ??= new Promise((done, fail) => {
    const r = indexedDB.open("cardiovision", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("ecgs", { keyPath: "id" });
    r.onsuccess = () => done(r.result);
    r.onerror = () => { database = null; fail(new Error("This browser does not allow saving. Private windows often block it.")); };
  });
  return database;
}

async function request<T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((done, fail) => {
    const t = db.transaction("ecgs", mode), r = act(t.objectStore("ecgs"));
    t.oncomplete = () => done(r.result);
    t.onerror = t.onabort = () => fail(new Error("The ECG could not be saved. The browser may be out of space."));
  });
}

export const listSaved = () => request<SavedEcg[]>("readonly", (s) => s.getAll()).then((all) => all.sort((a, b) => b.savedAt - a.savedAt));
export const putSaved = (ecg: SavedEcg) => request("readwrite", (s) => s.put(ecg));
export const deleteSaved = (id: number) => request("readwrite", (s) => s.delete(id));
