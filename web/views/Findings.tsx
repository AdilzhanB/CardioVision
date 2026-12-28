"use client";

import Link from "next/link";
import { More } from "@/components/More";
import { CLASSES, CLASS_NAMES, inText, type ClassId } from "@/lib/ecg";
import { useStore, type Ecg } from "@/lib/store";
import { ecgPath } from "@/lib/views";

export const listOf = (words: string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(words);

export function useFlagged() {
  const result = useStore((s) => s.result), model = useStore((s) => s.model);
  if (!result || !model) return null;
  return CLASSES.map((c, i) => ({ id: c, index: i, name: CLASS_NAMES[c], score: result.scores[i], threshold: model.thresholds[c], test: model.test.paper_3x4.per_class[c] }))
    .map((r) => ({ ...r, above: r.score >= r.threshold }));
}

export function Waiting() {
  const download = useStore((s) => s.download);
  return <div className="wrap view reader-wait" role="status"><p>{download < 1 ? `Loading the model, ${Math.round(download * 100)}%` : "Reading the ECG"}</p><progress max={1} value={download < 1 ? download : undefined} /></div>;
}

/** The page heading: what the model found, in words. */
export function Headline({ ecg }: { ecg: Ecg }) {
  const rows = useFlagged(), download = useStore((s) => s.download);
  if (ecg.problem) return <h1>Not scored</h1>;
  if (!rows) return <h1 className="pending" role="status">{download < 1 ? `Loading the model, ${Math.round(download * 100)}%` : "Reading the ECG"}</h1>;
  const above = rows.filter((r) => r.above);
  return (
    <>
      <h1>{above.length ? `Scored as ${listOf(above.map((r) => inText(r.id)))}` : "No score reaches its threshold"}</h1>
      {ecg.rhythm.rate !== null && <p className="lede">{Math.round(ecg.rhythm.rate)} beats per minute</p>}
    </>
  );
}

export function Notices({ ecg }: { ecg: Ecg }) {
  const failed = ecg.checks.find((c) => !c.passed);
  return (
    <>
      {ecg.problem && <p className="notice">{ecg.problem} The model would still answer, but the answer would mean nothing.</p>}
      {failed && <a className="notice" href="#trace-check">The trace disagrees with itself near {failed.at.toFixed(1)} s. Check it before using these scores.</a>}
      {ecg.armsSwapped && <Link className="notice" href={ecgPath(ecg.id, "measure")} scroll={false}>The arm electrodes may be exchanged. Check lead I before using these scores.</Link>}
    </>
  );
}

/** Five scores against their thresholds. Choosing one says how far to trust it. */
export function Scores({ ecg }: { ecg: Ecg }) {
  const rows = useFlagged(), target = useStore((s) => s.target), set = useStore((s) => s.set);
  if (ecg.problem) return null;
  if (!rows) return <ul className="scores" aria-hidden>{CLASSES.map((c) => <li key={c}><div className="score-wait"><span className="score-name">{CLASS_NAMES[c]}</span><span className="track" /></div></li>)}</ul>;
  const chosen = rows[target];
  return (
    <section className="stack" aria-label="Scores">
      <ul className="scores">
        {rows.map((r) => (
          <li key={r.id}>
            <button aria-pressed={target === r.index} onClick={() => set({ target: r.index })}>
              <span className="score-name">{r.name}</span><span className="score-value">{r.score.toFixed(2)}</span>
              <span className="track"><span className="fill" data-above={r.above} style={{ width: `${r.score * 100}%` }} /><span className="limit" style={{ left: `${r.threshold * 100}%` }} /></span>
            </button>
          </li>
        ))}
      </ul>
      <p className="legend"><i className="limit-key" /> threshold for a flag</p>
      <p>In tests the model found {Math.round(chosen.test.sensitivity * 100)}% of ECGs labelled {inText(chosen.id)} and cleared {Math.round(chosen.test.specificity * 100)}% of the rest.</p>
    </section>
  );
}

export function About({ entry }: { entry: NonNullable<Ecg["entry"]> }) {
  return (
    <More title="How this example is labelled">
      <p className="lede">PTB-XL record {entry.record} is labelled {listOf(entry.labels.map((l) => inText(l as ClassId)))}.
        {entry.fold <= 8 ? " The model trained on this record, so it shows the workflow, not accuracy." : " The model never saw this patient."}</p>
    </More>
  );
}
