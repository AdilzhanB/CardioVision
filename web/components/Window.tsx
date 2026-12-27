"use client";

import { motion } from "motion/react";
import { ArrowsInSimpleIcon, ArrowsOutSimpleIcon, MinusIcon, XIcon, type Icon } from "@phosphor-icons/react";
import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { BAR, closeApp, focusApp, moveWindow, patchWindow, snap, SQUARE, toggleMaximise, type Rect, type Win } from "@/lib/store";

const MIN_W = 320, MIN_H = 260;

export function Window({ win, title, icon: Glyph, active, phone, children }: { win: Win; title: string; icon: Icon; active: boolean; phone: boolean; children: ReactNode }) {
  const [live, setLive] = useState<Rect | null>(null);
  const grab = useRef<{ x: number; y: number; rect: Rect; kind: "move" | "size" } | null>(null);
  const rect = live ?? win.rect;

  const down = (kind: "move" | "size", e: PointerEvent) => {
    if (phone || e.button !== 0 || (kind === "move" && (e.target as HTMLElement).closest("button"))) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { x: e.clientX, y: e.clientY, rect: win.rect, kind };
  };
  const move = (e: PointerEvent) => {
    const g = grab.current;
    if (!g) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!live && Math.hypot(dx, dy) < 4) return;
    setLive(g.kind === "move" ? { ...g.rect, x: g.rect.x + dx, y: Math.max(BAR, g.rect.y + dy) }
      : { ...g.rect, w: Math.max(MIN_W, g.rect.w + dx), h: Math.max(MIN_H, g.rect.h + dy) });
  };
  const up = () => {
    if (grab.current && live) {
      moveWindow(win.app, grab.current.kind === "move" ? { ...live, x: snap(live.x), y: snap(live.y - BAR) + BAR } : { ...live, w: snap(live.w), h: snap(live.h) });
    }
    grab.current = null;
    setLive(null);
  };
  const keys = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!step) return;
    e.preventDefault();
    const [dx, dy] = step.map((v) => v * SQUARE);
    moveWindow(win.app, e.shiftKey ? { ...win.rect, w: Math.max(MIN_W, win.rect.w + dx), h: Math.max(MIN_H, win.rect.h + dy) } : { ...win.rect, x: win.rect.x + dx, y: win.rect.y + dy });
  };

  return (
    <motion.section
      className="window" data-active={active} data-live={!!live} role="dialog" aria-label={title} style={{ zIndex: 10 + win.z }}
      initial={phone ? { opacity: 0, y: 24 } : { ...box(rect), opacity: 0, scale: 0.94 }}
      animate={phone ? { opacity: 1, y: 0 } : { ...box(rect), opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.14 } }}
      transition={live ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 38 }}
      onPointerDownCapture={() => focusApp(win.app)}
    >
      <header tabIndex={phone ? -1 : 0} aria-label={`${title} window. Arrow keys move it, Shift and arrow keys resize it.`}
        onPointerDown={(e) => down("move", e)} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={() => !phone && toggleMaximise(win.app)} onKeyDown={keys}>
        <Glyph size={16} weight="fill" /><span>{title}</span>
        {!phone && <button aria-label={`Minimise ${title}`} onClick={() => patchWindow(win.app, { minimised: true })}><MinusIcon size={14} weight="bold" /></button>}
        {!phone && <button aria-label={win.restore ? `Restore ${title}` : `Maximise ${title}`} onClick={() => toggleMaximise(win.app)}>{win.restore ? <ArrowsInSimpleIcon size={14} weight="bold" /> : <ArrowsOutSimpleIcon size={14} weight="bold" />}</button>}
        <button aria-label={`Close ${title}`} onClick={() => closeApp(win.app)}><XIcon size={14} weight="bold" /></button>
      </header>
      <div className="content">{children}</div>
      {!phone && <div className="grip" onPointerDown={(e) => down("size", e)} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-hidden />}
    </motion.section>
  );
}

const box = (r: Rect) => ({ x: r.x, y: r.y, width: r.w, height: r.h });
