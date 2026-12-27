"use client";

import { useCallback } from "react";
import { INK, useCanvas } from "./useCanvas";

/** Ten seconds of lead II as one line, with no paper behind it. Values are in microvolts. */
export function Strip({ values, className = "strip", colour = INK }: { values: number[] | undefined; className?: string; colour?: string }) {
  const draw = useCallback((g: CanvasRenderingContext2D, w: number, h: number) => {
    if (!values) return;
    const hi = Math.max(600, ...values), lo = Math.min(-300, ...values), y = (v: number) => 3 + ((hi - v) / (hi - lo)) * (h - 6);
    g.beginPath();
    values.forEach((v, i) => { const x = (i / (values.length - 1)) * w; if (i) g.lineTo(x, y(v)); else g.moveTo(x, y(v)); });
    g.strokeStyle = colour; g.lineWidth = 1.5; g.lineJoin = "round"; g.stroke();
  }, [values, colour]);
  const [ref] = useCanvas(draw);
  return <canvas ref={ref} className={className} aria-hidden />;
}
