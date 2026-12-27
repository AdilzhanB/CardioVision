"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect } from "react";
import { setPlaying } from "@/lib/clock";
import { arrange, isPhone, openApp, openCase, setEarlier, useStore, type AppId } from "@/lib/store";

const example = (id: string) => useStore.getState().library.find((c) => c.id === id);
const only = (app: AppId) => { useStore.setState({ windows: [] }); openApp(app); };

/** Each step sets the workspace up by itself, so it can also be read out loud at a stand. */
const STEPS: { title: string; text: string; go: (still: () => boolean) => void | Promise<void> }[] = [
  { title: "A paper ECG becomes a signal", text: "This began as a phone photo. The line was traced back into 12 leads of voltage over time. Turn on Photo to see the trace over the page.", go: async (still) => { const c = example("photo"); if (c) await openCase(c); if (still()) only("sheet"); } },
  { title: "The page is checked first", text: "Some leads can be worked out from others. Where they disagree, the trace is wrong. Here it finds a pen mark near 2.1 seconds.", go: () => only("check") },
  { title: "Five scores, with limits", text: "Each score has its own threshold. Below them is how often the model was right about that class on test recordings.", go: () => arrange("read") },
  { title: "Why it said that", text: "Each quarter second is hidden in turn. Dark cells are the parts the score depended on. The heart shows which leads they came from.", go: () => arrange("explain") },
  { title: "Has the patient changed?", text: "The same patient 18 days apart. Grey is the earlier beat, dark blue is now, and the shaded area is the change.", go: async (still) => { const a = example("pair-before"), b = example("pair-after"); if (still()) only("compare"); if (a && b) { await openCase(b); if (still()) await setEarlier(a); } } },
  { title: "Try to break it", text: "Add noise, exchange the arm electrodes or misread the paper speed. The scores answer as you move the sliders.", go: () => only("whatif") },
  { title: "What it would mean in a clinic", text: "Each dot is a person. Move the threshold to trade missed patients against false alarms.", go: () => only("screening") },
  { title: "Your turn", text: "Sixty ECGs the model never trained on. Read them yourself and see who does better.", go: () => only("practice") },
];

export function Tour() {
  const step = useStore((s) => s.tour), set = useStore((s) => s.set);
  useEffect(() => {
    let live = true;
    if (step !== null) void STEPS[step].go(() => live); // a slow step must not undo a later one
    return () => { live = false; };
  }, [step]);
  const end = () => set({ tour: null });
  return (
    <AnimatePresence>
      {step !== null && (
        <motion.aside className="tour" data-phone={isPhone()} role="dialog" aria-label="Guided tour" initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 20, opacity: 0 }}
          onKeyDown={(e) => { if (e.key === "Escape") end(); }}>
          <div role="status"><h2>{STEPS[step].title}</h2><p>{STEPS[step].text}</p></div>
          <progress max={STEPS.length} value={step + 1} aria-label={`Step ${step + 1} of ${STEPS.length}`} />
          <div className="row">
            <button className="button" disabled={step === 0} onClick={() => set({ tour: step - 1 })}>Back</button>
            {step < STEPS.length - 1 ? <button className="button primary" autoFocus onClick={() => set({ tour: step + 1 })}>Next</button> : <button className="button primary" onClick={end}>Finish</button>}
            <span className="spacer" />{step < STEPS.length - 1 && <button className="link" onClick={end}>End tour</button>}
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

export function startTour() { setPlaying(true); useStore.setState({ playing: true, tour: 0 }); }
