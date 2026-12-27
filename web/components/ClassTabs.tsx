"use client";

import { CLASS_NAMES, CLASSES } from "@/lib/ecg";
import { useStore } from "@/lib/store";

/** Chooses the class that every chart on the page explains. */
export function ClassTabs() {
  const target = useStore((s) => s.target), set = useStore((s) => s.set);
  return (
    <div className="class-tabs" role="group" aria-label="Class">
      {CLASSES.map((c, i) => <button key={c} aria-pressed={target === i} onClick={() => set({ target: i })}>{CLASS_NAMES[c]}</button>)}
    </div>
  );
}
