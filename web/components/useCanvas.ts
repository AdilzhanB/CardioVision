import { useCallback, useEffect, useRef } from "react";

export type Draw = (g: CanvasRenderingContext2D, w: number, h: number) => void;

/** A crisp 2D canvas that redraws when its size or its draw function changes. Returns its ref and a redraw. */
export function useCanvas(draw: Draw) {
  const ref = useRef<HTMLCanvasElement>(null);
  const latest = useRef(draw);
  const paint = useCallback(() => {
    const c = ref.current, g = c?.getContext("2d");
    if (!c || !g || !c.clientWidth) return;
    const d = Math.min(2, window.devicePixelRatio || 1), w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
    g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, w, h);
    latest.current(g, w, h);
  }, []);
  useEffect(() => { latest.current = draw; paint(); }, [draw, paint]);
  // A callback ref, because some canvases appear only after their data has loaded.
  const attach = useCallback((c: HTMLCanvasElement | null) => {
    ref.current = c;
    if (!c) return;
    const o = new ResizeObserver(paint);
    o.observe(c);
    return () => { o.disconnect(); ref.current = null; };
  }, [paint]);
  return [attach, paint] as const;
}

/** Black and greys carry the data. Red is kept for the one thing to look at. */
export const INK = "#0a0a0a", SOFT = "#666666", RED = "#e3122a", MID = "#8c8c8c", PALE = "#dcdcdc", RULE = "#e8e8e8";

/** Canvas cannot read CSS variables, so resolve the font family once. */
export function font(size: number, weight = 400) {
  const family = getComputedStyle(document.body).fontFamily;
  return `${weight} ${size}px ${family}`;
}
