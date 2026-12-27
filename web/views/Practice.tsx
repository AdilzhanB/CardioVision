"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircleIcon, XCircleIcon } from "@phosphor-icons/react";
import { CLASS_NAMES, CLASSES, inText, type ClassId } from "@/lib/ecg";
import { clearAnswers, keepLocal, localAnswers, sendAnswer, syncAnswers, type Answers } from "@/lib/practice";
import { useSession } from "@/lib/session";
import { paintSheet, sheetSize } from "@/lib/sheet";
import { practiceDeck, practiceSignals, useStore, type Deck, type PracticeCase } from "@/lib/store";
import { ecgPath } from "@/lib/views";
import { font, useCanvas } from "@/components/useCanvas";

const truth = (c: PracticeCase) => CLASSES.indexOf(c.labels[0] as ClassId);

export function Practice() {
  const thresholds = useStore((s) => s.model?.thresholds), user = useSession((s) => s.user), ready = useSession((s) => s.ready), router = useRouter();
  const [data, setData] = useState<Deck | null>(null), [failed, setFailed] = useState(false);
  const [answers, setAnswers] = useState<Answers | null>(null), [shown, setShown] = useState(0);
  useEffect(() => { practiceDeck().then(setData).catch(() => setFailed(true)); }, []);
  useEffect(() => {
    if (!data || !ready) return;
    let live = true;
    const begin = (a: Answers) => { if (!live) return; const i = data.cases.findIndex((c) => !(c.record in a)); setAnswers(a); setShown(i < 0 ? data.cases.length : i); };
    if (user) syncAnswers().then(begin).catch(() => begin(localAnswers())); else begin(localAnswers());
    return () => { live = false; };
  }, [data, ready, user]);
  const item = data?.cases[shown], answer = item && answers?.[item.record];
  const signals = useMemo(() => (data && item ? practiceSignals(data, shown) : null), [data, item, shown]);
  const size = sheetSize("sheet");
  const draw = useCallback((g: CanvasRenderingContext2D, w: number) => { if (signals) paintSheet(g, signals, "sheet", w / size.w, font(Math.max(9, (w / size.w) * 3.4), 600)); }, [signals, size.w]);
  const [ref] = useCanvas(draw);

  const pick = (c: PracticeCase) => { const m = c.referenceScores.map((s, i) => s - (thresholds?.[CLASSES[i]] ?? 0.5)); return m.indexOf(Math.max(...m)); };
  const give = (record: number, value: number) => { const next = { ...answers, [record]: value }; setAnswers(next); keepLocal(next); if (user) void sendAnswer(record, value); };
  const restart = () => { setAnswers({}); keepLocal({}); setShown(0); if (user) void clearAnswers(); };
  if (failed) return <div className="wrap view solo"><h1>The practice ECGs did not load</h1><p className="lede">Check the connection and reload the page.</p></div>;
  if (!data || !answers) return <div className="wrap view solo reader-wait" role="status"><p>Loading 60 practice ECGs</p><progress /></div>;

  const played = data.cases.filter((c) => c.record in answers), you = played.filter((c) => answers[c.record] === truth(c)).length, model = played.filter((c) => pick(c) === truth(c)).length;
  const next = () => { const i = data.cases.findIndex((c) => !(c.record in answers)); setShown(i < 0 ? data.cases.length : i); };
  const tally = (
    <dl className="tally" role="status">
      <div><dd>{you}</dd><dt>you</dt></div><div><dd>{model}</dd><dt>model</dt></div><div><dd>{played.length}</dd><dt>of {data.cases.length} read</dt></div>
    </dl>
  );
  if (!item) return (
    <div className="wrap view solo"><div className="head side"><h1>{you > model ? "You beat the model" : you === model ? "You matched the model" : "The model read more of them correctly"}</h1>{tally}</div><div><button className="button primary" onClick={restart}>Start again</button></div></div>
  );
  const right = truth(item), guess = pick(item), done = answer !== undefined;
  return (
    <div className="wrap view solo practice">
      <div className="head side"><h1>{done ? (answer === right ? `Correct: ${inText(CLASSES[right])}` : `The label is ${inText(CLASSES[right])}`) : "Which group does this ECG belong to?"}</h1>{tally}</div>
      <div className="choices" role="group" aria-label="Your answer">
        {CLASSES.map((c, i) => (
          <button key={c} disabled={done} data-right={done && i === right} data-wrong={done && i === answer && i !== right} onClick={() => give(item.record, i)}>
            {done && i === right && <CheckCircleIcon size={20} weight="fill" />}{done && i === answer && i !== right && <XCircleIcon size={20} weight="fill" />}{CLASS_NAMES[c]}
            {done && <small>{[i === answer && "you", i === guess && "model"].filter(Boolean).join(" and ")}</small>}
          </button>
        ))}
      </div>
      {done && (
        <div className="split">
          <p className="lede">PTB-XL describes it as {new Intl.ListFormat("en").format(item.described)}. {guess === right ? "The model agrees with the label." : `The model chose ${inText(CLASSES[guess])}, which is wrong.`}</p>
          <div className="row">
            <button className="button primary" onClick={next}>Next ECG</button>
            <button className="button" onClick={() => router.push(ecgPath(`practice-${item.record}`, "why"))}>See why the model said so</button>
          </div>
        </div>
      )}
      <figure className="sheet-figure"><div style={{ aspectRatio: `${size.w} / ${size.h}` }}><canvas ref={ref} role="img" aria-label="An unlabelled 12-lead ECG" /></div><figcaption>{item.sex}, {item.age}. 25 mm/s, 10 mm/mV</figcaption></figure>
      <p className="status">Sixty test ECGs with one label each, 12 per group, drawn at random. The model&apos;s answer is the class furthest above its threshold. Over all {data.topPick.records.toLocaleString("en")} test ECGs with one label it is right {Math.round(data.topPick.right * 100)}% of the time, or {Math.round(data.topPick.balanced * 100)}% when every group counts equally.</p>
    </div>
  );
}
