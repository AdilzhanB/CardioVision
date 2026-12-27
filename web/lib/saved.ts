/** ECGs the person chose to keep: in this browser when signed out, in their account when signed in. */
import { fromPrinted, fromRecording, type EcgSignals } from "./ecg";
import type { Marks } from "./measure";
import { pack, unpack } from "./pack";
import { previewOf } from "./preview";
import type { TracedPage } from "./store";
import { supabase } from "./supabase/client";

export type Kind = "recording" | "digitized" | "import";
export interface SavedEcg { id: string; title: string; savedAt: number; kind: Kind; place: "browser" | "account"; preview: number[]; rate: number | null; marks: Marks | null; hasPhoto: boolean }
type PageLines = Omit<TracedPage, "url">;
export interface NewEcg { title: string; kind: Kind; signals: EcgSignals; rate: number | null; marks: Marks | null; page: (PageLines & { image: Blob }) | null }
export interface Opened { signals: EcgSignals; page: TracedPage | null }

/* This browser */
interface Stored {
  id: string | number; title: string; savedAt: number; kind: Kind; printed: Float32Array[]; strip: Float32Array; full: Float32Array[] | null;
  page: (PageLines & { image: Blob }) | null; rate?: number | null; marks?: Marks | null;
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
const key = (id: string) => (/^\d+$/.test(id) ? Number(id) : id); // the first version used numbers
const signalsOf = (s: Stored) => (s.full ? fromRecording(s.full) : fromPrinted(s.printed, s.strip));

const browser = {
  list: async (): Promise<SavedEcg[]> => (await request<Stored[]>("readonly", (s) => s.getAll())).map((s) => ({
    id: String(s.id), title: s.title, savedAt: s.savedAt, kind: s.kind, place: "browser" as const, preview: previewOf(s.strip), rate: s.rate ?? null, marks: s.marks ?? null, hasPhoto: !!s.page,
  })),
  async add(e: NewEcg) {
    const id = crypto.randomUUID(), { raw, full } = e.signals;
    await request("readwrite", (s) => s.put({ id, savedAt: Date.now(), title: e.title, kind: e.kind, printed: raw.printed.map((x) => x.slice()), strip: raw.strip.slice(), full, page: e.page, rate: e.rate, marks: e.marks } satisfies Stored));
    return id;
  },
  async load(id: string): Promise<Opened> {
    const s = await request<Stored | undefined>("readonly", (t) => t.get(key(id)));
    if (!s) throw new Error("This ECG is no longer saved in this browser.");
    return { signals: signalsOf(s), page: s.page && { ...s.page, url: URL.createObjectURL(s.page.image) } };
  },
  async mark(id: string, marks: Marks) {
    const s = await request<Stored>("readonly", (t) => t.get(key(id)));
    await request("readwrite", (t) => t.put({ ...s, marks }));
  },
  remove: async (id: string) => { await request("readwrite", (s) => s.delete(key(id))); },
};

/* The account */
interface Row { id: string; title: string; kind: Kind; preview: number[]; heart_rate: number | null; marks: Marks | null; has_photo: boolean; created_at: string }
const files = async () => (await supabase()).storage.from("ecgs");
async function owner() {
  const { data } = await (await supabase()).auth.getSession();
  if (!data.session) throw new Error("You are signed out. Sign in again to use your saved ECGs.");
  return data.session.user.id;
}
const names = (user: string, id: string) => ["bin", "jpg", "json"].map((x) => `${user}/${id}.${x}`);
const upload = async (name: string, body: Blob) => { const { error } = await (await files()).upload(name, body, { contentType: body.type }); if (error) throw new Error(`The ECG could not be saved. ${error.message}`); };
const download = async (name: string) => { const { data, error } = await (await files()).download(name); if (error) throw new Error("The ECG did not download. Check the connection and try again."); return data; };

const account = {
  async list(): Promise<SavedEcg[]> {
    const { data, error } = await (await supabase()).from("ecgs").select("id, title, kind, preview, heart_rate, marks, has_photo, created_at").order("created_at", { ascending: false }).limit(500).returns<Row[]>();
    if (error) throw new Error("Your saved ECGs did not load. Check the connection and reload the page.");
    return data.map((r) => ({ id: r.id, title: r.title, savedAt: Date.parse(r.created_at), kind: r.kind, place: "account" as const, preview: r.preview, rate: r.heart_rate, marks: r.marks, hasPhoto: r.has_photo }));
  },
  async add(e: NewEcg) {
    const id = crypto.randomUUID(), user = await owner(), [bin, jpg, json] = names(user, id);
    try {
      await upload(bin, new Blob([pack(e.signals) as BlobPart], { type: "application/octet-stream" }));
      if (e.page) {
        const { image, ...lines } = e.page;
        await Promise.all([upload(jpg, new Blob([image], { type: "image/jpeg" })), upload(json, new Blob([JSON.stringify(lines)], { type: "application/json" }))]);
      }
      const { error } = await (await supabase()).from("ecgs").insert({ id, title: e.title, kind: e.kind, preview: previewOf(e.signals.strip), heart_rate: e.rate, marks: e.marks, has_photo: !!e.page });
      if (error) throw new Error(`The ECG could not be saved. ${error.message}`);
    } catch (problem) { await (await files()).remove([bin, jpg, json]); throw problem; } // leave no files without a row
    return id;
  },
  async load(id: string, hasPhoto: boolean): Promise<Opened> {
    const [bin, jpg, json] = names(await owner(), id);
    const [signal, image, lines] = await Promise.all([download(bin), hasPhoto ? download(jpg) : null, hasPhoto ? download(json) : null]);
    return { signals: unpack(await signal.arrayBuffer()), page: image && lines ? { ...(JSON.parse(await lines.text()) as PageLines), url: URL.createObjectURL(image) } : null };
  },
  async mark(id: string, marks: Marks) {
    const { error } = await (await supabase()).from("ecgs").update({ marks }).eq("id", id);
    if (error) throw new Error("The markers were not saved. Try again.");
  },
  async remove(id: string) {
    const { error } = await (await files()).remove(names(await owner(), id));
    if (error) throw new Error("The ECG was not deleted. Try again.");
    const { error: row } = await (await supabase()).from("ecgs").delete().eq("id", id);
    if (row) throw new Error("The ECG was not deleted. Try again.");
  },
};

export const place = { browser, account };

/** Moves everything kept in this browser into the account. Each ECG leaves the browser only after it is stored. */
export async function moveToAccount() {
  for (const s of await browser.list()) {
    const stored = await request<Stored>("readonly", (t) => t.get(key(s.id)));
    await account.add({ title: s.title.slice(0, 60), kind: s.kind, signals: signalsOf(stored), rate: s.rate, marks: s.marks, page: stored.page });
    await browser.remove(s.id);
  }
}

/** Erases the account: files first, because only their owner can remove them, then the account and its rows. */
export async function deleteAccount() {
  const client = await supabase(), user = await owner(), bucket = await files();
  for (;;) {
    const { data, error } = await bucket.list(user, { limit: 100 });
    if (error) throw new Error("Your files could not be removed, so the account was kept. Try again.");
    if (!data.length) break;
    const { error: failed } = await bucket.remove(data.map((f) => `${user}/${f.name}`));
    if (failed) throw new Error("Your files could not be removed, so the account was kept. Try again.");
  }
  const { error } = await client.rpc("delete_my_account");
  if (error) throw new Error("Your files were removed, but the account was not. Try again.");
  await client.auth.signOut({ scope: "local" });
}
