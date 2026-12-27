/** Writes the small lead II traces the Library draws for the examples. Run after training/export_web.py. */
import { readFileSync, writeFileSync } from "node:fs";
import { decodeInt16 } from "../lib/ecg.ts";
import { previewOf } from "../lib/preview.ts";

const at = (name: string) => new URL(`../public/cases/${name}`, import.meta.url);
const cases = JSON.parse(readFileSync(at("index.json"), "utf8")) as { id: string; kind: string }[];
const out = Object.fromEntries(cases.map(({ id, kind }) => {
  const file = readFileSync(at(`${id}.bin`)), full = kind === "recording";
  const rows = decodeInt16(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer, full ? 12 : 4);
  return [id, previewOf(rows[full ? 1 : 3])];
}));
writeFileSync(at("previews.json"), JSON.stringify(out));
