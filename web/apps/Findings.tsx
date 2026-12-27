"use client";

import { CLASSES, CLASS_NAMES, inText, type ClassId } from "@/lib/ecg";
import { openApp, useStore, type Ecg } from "@/lib/store";

export const listOf = (words: string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(words);

export function useFlagged() {
  const result = useStore((s) => s.result), model = useStore((s) => s.model);
  if (!result || !model) return null;
  return CLASSES.map((c, i) => ({ id: c, index: i, name: CLASS_NAMES[c], score: result.scores[i], threshold: model.thresholds[c], test: model.test.paper_3x4.per_class[c] }))
    .map((r) => ({ ...r, above: r.score >= r.threshold }));
}

export function Findings({ ecg }: { ecg: Ecg }) {
  const rows = useFlagged(), target = useStore((s) => s.target), download = useStore((s) => s.download), set = useStore((s) => s.set);
  if (!rows) return (
    <div className="app waiting" role="status">
      <p>{download < 1 ? `Loading the model, ${Math.round(download * 100)}%` : "Reading the ECG"}</p>
      <progress max={1} value={download < 1 ? download : undefined} />
    </div>
  );
  const above = rows.filter((r) => r.above), chosen = rows[target], failed = ecg.checks.filter((c) => !c.passed);
  return (
    <div className="app findings">
      <h2>{above.length ? `${listOf(above.map((r, i) => (i ? inText(r.id) : r.name)))} above threshold` : "No class above its threshold"}</h2>
      {failed.length > 0 && <button className="notice" onClick={() => openApp("check")}>The trace disagrees with itself near {failed[0].at.toFixed(1)} s. Check it before using these scores.</button>}
      {ecg.armsSwapped && <button className="notice" onClick={() => openApp("measure")}>The arm electrodes may be exchanged. Check lead I before using these scores.</button>}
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
      <p className="legend"><span className="limit-key" /> Threshold chosen on validation data</p>
      <section className="chosen">
        <h3>How far to trust {inText(chosen.id)}</h3>
        <p>On {chosen.test.positives} test recordings with this label, the model caught {Math.round(chosen.test.sensitivity * 100)}%. It correctly cleared {Math.round(chosen.test.specificity * 100)}% of the others.</p>
        <button className="link" onClick={() => openApp("evidence")}>See what drove this score</button>
      </section>
      {ecg.entry && (
        <section>
          <h3>Reference label</h3>
          <p>PTB-XL record {ecg.entry.record} is labelled {listOf(ecg.entry.labels.map((l) => inText(l as ClassId)))}.
            {ecg.entry.fold <= 8 ? " The model trained on this record, so this shows the workflow, not accuracy." : " The model never saw this patient."}</p>
        </section>
      )}
      <p className="caution">Research prototype. Not for diagnosis.</p>
    </div>
  );
}
