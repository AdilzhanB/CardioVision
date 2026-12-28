"use client";

import { AnimatePresence, motion, MotionConfig } from "motion/react";
import { usePathname } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { setPlaying } from "@/lib/clock";
import { isGate } from "@/lib/recorder";
import { useSession, watchSession } from "@/lib/session";
import { refreshSaved, start, useStore } from "@/lib/store";
import { Footer, Nav } from "./Nav";
import { Search } from "./Search";

export function play(playing: boolean) { setPlaying(playing); useStore.setState({ playing }); }
export const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Everything that stays on screen while the pages change. */
export function Site({ children }: { children: ReactNode }) {
  const error = useStore((s) => s.error), user = useSession((s) => s.user), ready = useSession((s) => s.ready), gate = isGate(usePathname());
  useEffect(() => { start().catch((e: Error) => useStore.setState({ error: e.message })); void watchSession(); }, []);
  useEffect(() => { if (ready) void refreshSaved(); }, [user, ready]);
  return (
    <MotionConfig reducedMotion="user">
      {!gate && <Nav />}
      <main id="main">{children}</main>
      {!gate && <><Footer /><Search /></>}
      <AnimatePresence>
        {error && <motion.div className="toast" role="alert" initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ opacity: 0 }}><p>{error}</p><button className="link" onClick={() => useStore.setState({ error: null })}>Dismiss</button></motion.div>}
      </AnimatePresence>
    </MotionConfig>
  );
}
