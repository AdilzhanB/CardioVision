"use client";

import { AnimatePresence, motion, MotionConfig } from "motion/react";
import { Command } from "cmdk";
import {
  ArrowsLeftRightIcon, ChartScatterIcon, CompassIcon, FlaskIcon, CommandIcon, FileTextIcon, FolderOpenIcon, GraphIcon, HeartIcon, HeartbeatIcon, IdentificationCardIcon,
  ListChecksIcon, MagnifyingGlassIcon, PauseIcon, PlayIcon, RulerIcon, SpeakerHighIcon, SpeakerSlashIcon, StudentIcon, UsersThreeIcon, WaveformIcon, type Icon,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { CaseMap } from "@/apps/CaseMap";
import { Compare } from "@/apps/Compare";
import { Evidence } from "@/apps/Evidence";
import { Findings } from "@/apps/Findings";
import { Heart } from "@/apps/Heart";
import { Measure } from "@/apps/Measure";
import { Network } from "@/apps/Network";
import { Open } from "@/apps/Open";
import { Practice } from "@/apps/Practice";
import { Record as ModelRecordApp } from "@/apps/Record";
import { Report } from "@/apps/Report";
import { Rhythm } from "@/apps/Rhythm";
import { Screening } from "@/apps/Screening";
import { Sheet } from "@/apps/Sheet";
import { TraceCheck } from "@/apps/TraceCheck";
import { WhatIf } from "@/apps/WhatIf";
import { clock, DURATION, seek, setPlaying, useClock } from "@/lib/clock";
import { FS } from "@/lib/ecg";
import { beatSound, startSound } from "@/lib/sound";
import { arrange, focusApp, isPhone, openApp, openCase, refit, start, useStore, type AppId, type Ecg, type LayoutId } from "@/lib/store";
import { HeartScene } from "./HeartScene";
import { startTour, Tour } from "./Tour";
import { useCanvas } from "./useCanvas";
import { Window } from "./Window";

export const APPS: { id: AppId; name: string; hint: string; icon: Icon; view: ComponentType<{ ecg: Ecg }>; group?: boolean }[] = [
  { id: "open", name: "Open", hint: "Photo, CSV or example", icon: FolderOpenIcon, view: Open },
  { id: "sheet", name: "ECG", hint: "12 leads with calipers", icon: WaveformIcon, view: Sheet },
  { id: "findings", name: "Findings", hint: "Scores and thresholds", icon: ListChecksIcon, view: Findings },
  { id: "measure", name: "Measure", hint: "Intervals and heart axis", icon: CompassIcon, view: Measure },
  { id: "rhythm", name: "Rhythm", hint: "Rate and beat shapes", icon: HeartbeatIcon, view: Rhythm },
  { id: "check", name: "Trace check", hint: "Does the page agree with itself", icon: RulerIcon, view: TraceCheck },
  { id: "compare", name: "Compare", hint: "This ECG against an earlier one", icon: ArrowsLeftRightIcon, view: Compare },
  { id: "evidence", name: "Evidence", hint: "What drove a score", icon: MagnifyingGlassIcon, view: Evidence, group: true },
  { id: "heart", name: "Heart", hint: "Vector loop and leads in 3D", icon: HeartIcon, view: Heart },
  { id: "map", name: "Case map", hint: "Similar recordings in 3D", icon: ChartScatterIcon, view: CaseMap },
  { id: "network", name: "Inside", hint: "Activity inside the model", icon: GraphIcon, view: Network },
  { id: "whatif", name: "What if", hint: "Damage the ECG and watch the scores", icon: FlaskIcon, view: WhatIf, group: true },
  { id: "screening", name: "Screening", hint: "Outcomes for 1,000 people at any threshold", icon: UsersThreeIcon, view: Screening },
  { id: "practice", name: "Practice", hint: "You against the model", icon: StudentIcon, view: Practice },
  { id: "record", name: "Track record", hint: "Test results, limits and credits", icon: IdentificationCardIcon, view: ModelRecordApp, group: true },
  { id: "report", name: "Report", hint: "Print and export", icon: FileTextIcon, view: Report },
];
const LAYOUTS: { id: LayoutId; name: string }[] = [{ id: "read", name: "Read" }, { id: "explain", name: "Explain" }, { id: "explore", name: "Explore" }, { id: "test", name: "Test" }];

const NEEDS_SCORES = new Set<AppId>(["findings", "evidence", "map", "network", "whatif"]);

function NotScored({ problem }: { problem: string }) {
  return (
    <div className="app"><h2>Not scored</h2><p>{problem} The model would still give an answer, but it would mean nothing.</p>
      <p>Look at the trace on the ECG sheet, or open a clearer recording.</p>
      <div><button className="button" onClick={() => openApp("open")}>Open another ECG</button></div></div>
  );
}

function togglePlay() {
  const playing = !useStore.getState().playing;
  setPlaying(playing);
  useStore.setState({ playing });
}

/** The rhythm strip written across the desktop paper, following playback. */
function PaperTrace({ ecg }: { ecg: Ecg }) {
  const draw = useCallback((g: CanvasRenderingContext2D, w: number, h: number) => {
    const { strip } = ecg.signals, px = w < 700 ? w / 5 : w / 10, span = w / px, mv = 40, mid = h * 0.62;
    const pen = clock.t, page = Math.floor(pen / span) * span;
    g.lineWidth = 2.25; g.lineJoin = "round"; g.strokeStyle = "#1b2150";
    const stroke = (from: number, to: number, alpha: number) => {
      g.globalAlpha = alpha; g.beginPath();
      for (let i = Math.max(0, Math.floor(from * FS)); i < Math.min(strip.length, to * FS); i += 2) {
        const x = (i / FS - page) * px, y = mid - strip[i] * mv;
        if (i === Math.floor(from * FS)) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke(); g.globalAlpha = 1;
    };
    stroke(page, pen, 0.9);
    stroke(pen + 0.12, page + span, 0.16);
    g.fillStyle = "#c2183c"; g.beginPath(); g.arc((pen - page) * px, mid - strip[Math.min(strip.length - 1, Math.floor(pen * FS))] * mv, 5, 0, 7); g.fill();
  }, [ecg]);
  const [ref, paint] = useCanvas(draw);
  useClock(paint);
  return <canvas ref={ref} className="paper-trace" aria-hidden />;
}

function Sound({ ecg }: { ecg: Ecg | null }) {
  const [on, setOn] = useState(false);
  const beats = useMemo(() => ecg?.rhythm.beats.map((b) => ({ at: b / FS, odd: ecg.shapes.cuts.some((c) => c.beat === b && !c.similar) })) ?? [], [ecg]);
  useClock((t) => { if (on) beatSound(t, beats); });
  return <button className="icon" aria-pressed={on} title="Sound on each beat" aria-label="Sound on each beat" onClick={() => { if (!on) startSound(); setOn(!on); }}>{on ? <SpeakerHighIcon size={17} weight="fill" /> : <SpeakerSlashIcon size={17} />}</button>;
}

function Playback({ ecg }: { ecg: Ecg | null }) {
  const playing = useStore((s) => s.playing), range = useRef<HTMLInputElement>(null), time = useRef<HTMLSpanElement>(null);
  useClock((t) => { if (range.current) range.current.value = String(t); if (time.current) time.current.textContent = `${t.toFixed(1)} s`; });
  return (
    <div className="playback">
      <button className="icon" disabled={!ecg} onClick={togglePlay} aria-label={playing ? "Pause playback" : "Play the ECG"}>{playing ? <PauseIcon size={16} weight="fill" /> : <PlayIcon size={16} weight="fill" />}</button>
      <input ref={range} type="range" min={0} max={DURATION} step={0.01} defaultValue={0} aria-label="Playback position" onChange={(e) => seek(+e.target.value)} />
      <span ref={time} className="time">0.0 s</span>
    </div>
  );
}

function Palette({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const library = useStore((s) => s.library);
  const run = (f: () => void) => () => { onOpenChange(false); f(); };
  return (
    <Command.Dialog open={open} onOpenChange={onOpenChange} label="Search views and examples" className="palette" overlayClassName="palette-back">
      <Command.Input placeholder="Find a view, layout or example" />
      <Command.List>
        <Command.Empty>Nothing matches. Try “rhythm” or “infarction”.</Command.Empty>
        <Command.Group heading="Views">{APPS.map((a) => <Command.Item key={a.id} value={`${a.name} ${a.hint}`} onSelect={run(() => openApp(a.id))}><a.icon size={18} /><span>{a.name}</span><small>{a.hint}</small></Command.Item>)}</Command.Group>
        <Command.Group heading="Help"><Command.Item value="tour guided show me around" onSelect={run(startTour)}><span>Take the tour</span><small>Eight steps</small></Command.Item></Command.Group>
        <Command.Group heading="Layouts">{LAYOUTS.map((l) => <Command.Item key={l.id} value={`layout ${l.name}`} onSelect={run(() => arrange(l.id))}><span>{l.name}</span></Command.Item>)}</Command.Group>
        <Command.Group heading="Examples">{library.map((c) => <Command.Item key={c.id} value={`example ${c.title}`} onSelect={run(() => void openCase(c))}><span>{c.title}</span></Command.Item>)}</Command.Group>
      </Command.List>
    </Command.Dialog>
  );
}

export function Desktop() {
  const ecg = useStore((s) => s.ecg), windows = useStore((s) => s.windows), error = useStore((s) => s.error), opening = useStore((s) => s.opening);
  const [palette, setPalette] = useState(false), [phone, setPhone] = useState(isPhone);
  const visible = windows.filter((w) => !w.minimised), top = visible.reduce((z, w) => Math.max(z, w.z), 0);

  useEffect(() => {
    start().then(() => {
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setPlaying(true); useStore.setState({ playing: true }); }
    }).catch((e: Error) => useStore.setState({ error: e.message }));
    const key = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.closest("input, textarea, select, button, a, [contenteditable]");
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((v) => !v); }
      else if (e.key === " " && !typing) { e.preventDefault(); togglePlay(); }
    };
    const size = () => { setPhone(isPhone()); refit(); };
    window.addEventListener("keydown", key); window.addEventListener("resize", size);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("resize", size); };
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <main className="desktop">
        <h1 className="sr">CardioVision</h1>
        <div className="wall" data-covered={visible.length > 0} inert={visible.length > 0}>
          {ecg && <PaperTrace ecg={ecg} />}
          <motion.div className="wall-heart" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.9, ease: [0.2, 0.8, 0.2, 1] }}>
            <HeartScene paused={visible.length > 0} />
          </motion.div>
          <div className="welcome">
            <p className="welcome-title">From paper to signal</p>
            <p>Photograph a printed ECG. Measure it, score it, and see why the model gave that score.</p>
            <div className="row">
              <button className="button primary" onClick={() => openApp("open")}>Open an ECG</button>
              <button className="button" disabled={!ecg} onClick={startTour}>Take the tour</button>
            </div>
            {ecg && <p className="welcome-note">This heart is beating to the ECG below: {ecg.title.toLowerCase()}, {ecg.rhythm.rate ? `${Math.round(ecg.rhythm.rate)} beats per minute` : "rate not measurable"}.</p>}
          </div>
        </div>

        <header className="bar">
          <button className="brand" onClick={() => useStore.setState({ windows: windows.map((w) => ({ ...w, minimised: true })) })} aria-label="CardioVision, show the desktop">CardioVision</button>
          <button className="case" onClick={() => openApp("open")} title="Open another ECG">{opening ? `Opening ${opening}` : ecg?.title ?? "No ECG open"}</button>
          <span className="spacer" />
          <div className="segmented layouts" role="group" aria-label="Arrange windows">{LAYOUTS.map((l) => <button key={l.id} disabled={!ecg} onClick={() => arrange(l.id)}>{l.name}</button>)}</div>
          <Playback ecg={ecg} />
          <Sound ecg={ecg} />
          <button className="icon find" onClick={() => setPalette(true)} aria-label="Search, Control K"><CommandIcon size={17} /></button>
        </header>

        <AnimatePresence>
          {(phone ? visible.filter((w) => w.z === top) : visible).map((w) => {
            const app = APPS.find((a) => a.id === w.app)!, View = app.view;
            return (
              <Window key={w.app} win={w} title={app.name} icon={app.icon} active={w.z === top} phone={phone}>
                {w.app === "open" ? <Open /> : ecg?.problem && NEEDS_SCORES.has(w.app) ? <NotScored problem={ecg.problem} /> : ecg ? <View key={ecg.key} ecg={ecg} /> : <p className="empty">Open an ECG first.</p>}
              </Window>
            );
          })}
        </AnimatePresence>

        <nav className="dock" aria-label="Views">
          {APPS.map((a) => {
            const w = windows.find((v) => v.app === a.id);
            return (
              <motion.button key={a.id} whileTap={{ scale: 0.92 }} data-group={!!a.group} data-open={!!w} data-active={!!w && !w.minimised && w.z === top} title={a.hint}
                onClick={() => (w && !w.minimised && w.z === top && !phone ? useStore.setState({ windows: windows.map((v) => (v === w ? { ...v, minimised: true } : v)) }) : w && !w.minimised ? focusApp(a.id) : openApp(a.id))}>
                <a.icon size={22} weight={w ? "fill" : "regular"} /><span>{a.name}</span>
              </motion.button>
            );
          })}
        </nav>
        <AnimatePresence>
          {error && <motion.div className="toast" role="alert" initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ opacity: 0 }}><p>{error}</p><button className="link" onClick={() => useStore.setState({ error: null })}>Dismiss</button></motion.div>}
        </AnimatePresence>
        <Tour />
        <Palette open={palette} onOpenChange={setPalette} />
      </main>
    </MotionConfig>
  );
}
