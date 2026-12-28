"use client";

import { CLASS_NAMES, CLASSES } from "@/lib/ecg";
import { useStore } from "@/lib/store";

/** Chooses the class that every chart on the page explains. */
export function ClassPicker() {
  const target = useStore((s) => s.target), set = useStore((s) => s.set);
  return (
    <label className="picker">Class
      <select value={target} onChange={(e) => set({ target: +e.target.value })}>{CLASSES.map((c, i) => <option key={c} value={i}>{CLASS_NAMES[c]}</option>)}</select>
    </label>
  );
}
