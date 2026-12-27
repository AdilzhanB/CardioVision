/** Practice answers by PTB-XL record. The browser keeps a copy; an account keeps them across devices. */
import { supabase } from "./supabase/client";

export type Answers = Record<number, number>;
const STORE = "cardiovision-practice-2";

export const localAnswers = (): Answers => { try { const v = JSON.parse(localStorage.getItem(STORE) ?? "{}"); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; } catch { return {}; } };
export const keepLocal = (a: Answers) => { try { localStorage.setItem(STORE, JSON.stringify(a)); } catch { /* private windows may block it */ } };

/** Joins the answers of this browser and the account, and stores the missing ones in the account. */
export async function syncAnswers(): Promise<Answers> {
  const client = await supabase(), local = localAnswers();
  const { data, error } = await client.from("practice_answers").select("record, answer");
  if (error) throw error;
  const remote = Object.fromEntries(data.map((r) => [r.record, r.answer])) as Answers;
  const missing = Object.entries(local).filter(([record]) => !(record in remote));
  if (missing.length) await client.from("practice_answers").insert(missing.map(([record, answer]) => ({ record: +record, answer })));
  const all = { ...local, ...remote };
  keepLocal(all);
  return all;
}
export const sendAnswer = async (record: number, answer: number) => (await supabase()).from("practice_answers").insert({ record, answer });
export const clearAnswers = async () => (await supabase()).from("practice_answers").delete().gt("record", 0);
