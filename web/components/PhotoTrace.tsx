"use client";

import { useMemo, useState } from "react";
import type { TracedPage } from "@/lib/store";

/** The flattened photo with the traced line over it. The whole picture is the slider. */
export function PhotoTrace({ page }: { page: TracedPage }) {
  const [split, setSplit] = useState(55);
  const path = useMemo(() => page.lines.map((line) => line.map((y, i) => `${i ? "L" : "M"}${(page.x0 + ((page.x1 - page.x0) * i) / line.length).toFixed(1)} ${y}`).join("")).join(""), [page]);
  return (
    <div className="traced" style={{ aspectRatio: `${page.width} / ${page.height}` }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={page.url} alt="The photographed page, flattened" />
      <svg viewBox={`0 0 ${page.width} ${page.height}`} style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} aria-hidden><path d={path} fill="none" stroke="#c2183c" strokeWidth="3.5" strokeLinejoin="round" /></svg>
      <div className="traced-edge" style={{ left: `${split}%` }}><span>Drag</span></div>
      <input type="range" min={0} max={100} step={0.5} value={split} onChange={(e) => setSplit(+e.target.value)} aria-label="How much of the photo is covered by the traced line" />
    </div>
  );
}
