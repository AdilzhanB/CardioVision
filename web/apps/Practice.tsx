"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircleIcon, XCircleIcon } from "@phosphor-icons/react";
import { CLASS_NAMES, CLASSES, decodeInt16, fromRows, inText, type ClassId } from "@/lib/ecg";
import { paintSheet, sheetSize } from "@/lib/sheet";
import { arrange, loadEcg, useStore, type CaseEntry } from "@/lib/store";
import { font, useCanvas } from "@/components/useCanvas";

interface PracticeCase extends CaseEntry { described: string[]; referenceScores: number[] }
interface Deck { cases: PracticeCase[]; sheets: ArrayBuffer; topPick: { records: number; right: number; balanced: number } }
const SHEET = 4 * 5000 * 2, STORE = "cardiovision-practice";
let deck: Promise<Deck> | null = null;

const get = async (url: string) => { const r = await fetch(url); if (!r.ok) throw new Error(url); return r; };
const load = () => (deck ??= Promise.all([get("/practice/index.json").then((r) => r.json()), get("/practice/sheets.bin").then((r) => r.arrayBuffer()), get("/data/screening.json").then((r) => r.json())])
  .then(([cases, sheets, s]) => ({ cases, sheets, topPick: s.topPick })).catch((e) => { deck = null; throw e; }));
const remembered = (): number[] => { try { const v = JSON.parse(localStorage.getItem(STORE) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };

export function Practice() {
  const thresholds = useStore((s) => s.model?.thresholds);
  const [data, setData] = useState<Deck | null>(null), [failed, setFailed] = useState(false);
  const [answers, setAnswers] = useState<number[]>(remembered), [shown, setShown] = useState(() => remembered().length);
  useEffect(() => { load().then(setData).catch(() => setFailed(true)); }, []);
  const total = data?.cases.length ?? 0, item = data?.cases[shown], answer = answers[shown];
  const signals = useMemo(() => (data && item ? fromRows(decodeInt16(data.sheets.slice(shown * SHEET, (shown + 1) * SHEET), 4)) : null), [data, item, shown]);
  const size = sheetSize("sheet");
  const draw = useCallback((g: CanvasRenderingContext2D, w: number) => { if (signals) paintSheet(g, signals, "sheet", w / size.w, font(Math.max(9, (w / size.w) * 3.4), 600)); }, [signals, size.w]);
  const [ref] = useCanvas(draw);

  const truth = (c: PracticeCase) => CLASSES.indexOf(c.labels[0] as ClassId);
  const pick = (c: PracticeCase) => { const m = c.referenceScores.map((s, i) => s - (thresholds?.[CLASSES[i]] ?? 0.5)); return m.indexOf(Math.max(...m)); };
  const save = (next: number[]) => { setAnswers(next); try { localStorage.setItem(STORE, JSON.stringify(next)); } catch { /* private windows may block it */ } };
  const restart = () => { save([]); setShown(0); };
  if (failed) return <div className="app"><p className="empty">The practice ECGs did not load. Close this window and open it again.</p></div>;
  if (!data) return <div className="app waiting" role="status"><p>Loading 60 practice ECGs</p></div>;

  const played = data.cases.slice(0, answers.length), you = played.filter((c, i) => answers[i] === truth(c)).length, model = played.filter((c) => pick(c) === truth(c)).length;
  const tally = (
    <div className="tally" role="status">
      <p><strong>{you}</strong> you</p><p><strong>{model}</strong> model</p><p><strong>{played.length}</strong> of {total} read</p>
    </div>
  );
  if (!item) return (
    <div className="app practice"><h2>{you > model ? "You beat the model" : you === model ? "You matched the model" : "The model read more of them correctly"}</h2>{tally}<div><button className="button primary" onClick={restart}>Start again</button></div></div>
  );
  const right = truth(item), guess = pick(item), done = answer !== undefined;
  return (
    <div className="app practice">
      <div className="practice-head"><h2>{done ? (answer === right ? `Correct: ${inText(CLASSES[right])}` : `The label is ${inText(CLASSES[right])}`) : "Which group does this ECG belong to?"}<small>{item.sex}, {item.age}</small></h2>{tally}</div>
      <div className="choices" role="group" aria-label="Your answer">
        {CLASSES.map((c, i) => (
          <button key={c} disabled={done} data-right={done && i === right} data-wrong={done && i === answer && i !== right} onClick={() => save([...answers, i])}>
            {done && i === right && <CheckCircleIcon size={18} weight="fill" />}{done && i === answer && i !== right && <XCircleIcon size={18} weight="fill" />}{CLASS_NAMES[c]}
            {done && <small>{[i === answer && "you", i === guess && "model"].filter(Boolean).join(" and ")}</small>}
          </button>
        ))}
      </div>
      {done && (
        <>
          <p>PTB-XL describes it as {new Intl.ListFormat("en").format(item.described)}. {guess === right ? "The model agrees with the label." : `The model chose ${inText(CLASSES[guess])}, which is wrong.`}</p>
          <div className="row">
            <button className="button primary" onClick={() => setShown(shown + 1)}>Next ECG</button>
            <button className="button" onClick={() => { if (signals) { loadEcg(signals, { title: item.title, kind: "recording", entry: item }); arrange("explain"); } }}>See why the model said so</button>
          </div>
        </>
      )}
      <div style={{ aspectRatio: `${size.w} / ${size.h}` }}><canvas ref={ref} role="img" aria-label="An unlabelled 12-lead ECG" /></div>
      <p className="status">Sixty test ECGs with one label each, 12 per group, drawn at random. The model&apos;s answer is the class furthest above its threshold. Over all {data.topPick.records.toLocaleString("en")} test ECGs with one label it is right {Math.round(data.topPick.right * 100)}% of the time, or {Math.round(data.topPick.balanced * 100)}% when every group counts equally.</p>
    </div>
  );
}
