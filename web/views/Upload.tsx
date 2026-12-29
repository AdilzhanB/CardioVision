"use client";

import { CameraIcon, CheckCircleIcon, UploadSimpleIcon, WarningIcon } from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ChangeEvent } from "react";
import { create } from "zustand";
import { fromRecording, parseCsv } from "@/lib/ecg";
import { preparePhoto, tracePhoto, Unreadable, type Prepared } from "@/lib/photo";
import { useSession } from "@/lib/session";
import { loadEcg, OPEN } from "@/lib/store";
import { ecgPath } from "@/lib/views";

/** The chosen photo lives outside the page, so it is still there after a visit to the sign-in page. */
const usePicked = create<{ photo: Prepared | null }>(() => ({ photo: null }));
function pick(photo: Prepared | null) {
  const old = usePicked.getState().photo;
  if (old) URL.revokeObjectURL(old.url);
  usePicked.setState({ photo });
}

const STAGES = ["Choose", "Check", "Trace"];
const ROWS = [["I", "aVR", "V1", "V4"], ["II", "aVL", "V2", "V5"], ["III", "aVF", "V3", "V6"]];
const BEAT = "h14q4 -6 8 0h5l2 2 3 -20 3 25 2 -7h8q6 -10 12 0h9";

/** The one paper layout the tracer reads, drawn so nobody has to read a description of it. */
function Layout() {
  return (
    <figure className="drop-layout">
      <svg viewBox="0 0 300 176" role="img" aria-label="Three rows of four leads, with a long lead II underneath">
        {ROWS.map((row, r) => row.map((lead, c) => <g key={lead}><text x={c * 75 + 2} y={r * 44 + 11}>{lead}</text><path d={`M${c * 75} ${r * 44 + 34}${BEAT}`} /></g>))}
        <text x={2} y={143}>II</text><path d={`M0 166${`${BEAT}h9`.repeat(3)}${BEAT}`} />
      </svg>
      <figcaption>The sheet it can read: 3 rows of 4 leads and a long lead II</figcaption>
    </figure>
  );
}

export function Upload({ hosted, members }: { hosted: boolean; members: boolean }) {
  const photo = usePicked((s) => s.photo), router = useRouter();
  const locked = useSession((s) => members && s.ready && !s.email);
  const [reading, setReading] = useState(false), [over, setOver] = useState(false), [error, setError] = useState<string | null>(null), [unreadable, setUnreadable] = useState(false);
  const [started, setStarted] = useState<number | null>(null), [seconds, setSeconds] = useState(0);
  const abort = useRef<AbortController | null>(null), any = useRef<HTMLInputElement>(null), camera = useRef<HTMLInputElement>(null);
  const finished = useRef(false), tracing = started !== null, stage = tracing ? 2 : photo ? 1 : 0;

  useEffect(() => {
    if (started === null) return;
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(id);
  }, [started]);
  useEffect(() => () => { abort.current?.abort(); if (finished.current) pick(null); }, []);

  const done = () => router.push(ecgPath(OPEN));
  const take = async (file: File | undefined) => {
    if (!file || tracing || reading) return;
    setError(null); setUnreadable(false); setReading(true); pick(null);
    try {
      if (/\.(csv|txt|tsv)$/i.test(file.name)) {
        if (file.size > 20_000_000) throw new Error("The file is larger than 20 MB.");
        loadEcg(fromRecording(parseCsv(await file.text())), { title: file.name, kind: "import" });
        done();
      } else pick(await preparePhoto(file));
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setReading(false);
  };
  const clear = () => { setError(null); setUnreadable(false); pick(null); };
  const trace = async () => {
    if (!photo) return;
    const run = abort.current = new AbortController();
    setError(null); setUnreadable(false); setSeconds(0); setStarted(Date.now());
    try { await tracePhoto(photo, run.signal); finished.current = true; done(); }
    catch (e) { setStarted(null); if (!run.signal.aborted) { setError(e instanceof Error ? e.message : String(e)); setUnreadable(e instanceof Unreadable); } }
  };

  // The whole window accepts the file, so a near miss never makes the browser leave the page to show the photo.
  // A layout effect, because a plain one leaves a moment when the zone is visible but not listening.
  const receive = useEffectEvent((file: File | undefined) => void take(file));
  useLayoutEffect(() => {
    const files = (e: DragEvent) => e.dataTransfer?.types.includes("Files");
    const drag = (e: DragEvent) => { if (files(e)) { e.preventDefault(); setOver(true); } };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setOver(false); };
    const drop = (e: DragEvent) => { if (files(e)) { e.preventDefault(); setOver(false); receive(e.dataTransfer?.files[0]); } };
    const paste = (e: ClipboardEvent) => { const f = e.clipboardData?.files[0]; if (f) { e.preventDefault(); receive(f); } };
    window.addEventListener("dragover", drag); window.addEventListener("dragleave", leave); window.addEventListener("drop", drop); window.addEventListener("paste", paste);
    return () => { window.removeEventListener("dragover", drag); window.removeEventListener("dragleave", leave); window.removeEventListener("drop", drop); window.removeEventListener("paste", paste); };
  }, []);
  const chosen = (e: ChangeEvent<HTMLInputElement>) => { void take(e.target.files?.[0]); e.target.value = ""; };

  const problems = photo?.checks.filter((c) => !c.ok) ?? [];
  return (
    <div className="wrap view solo upload">
      <div className="head side">
        <h1>{["Upload an ECG", unreadable ? "This image could not be traced" : problems.length ? "This photo may trace badly" : "Ready to trace", "Tracing the lines"][stage]}</h1>
        <ol className="stages" aria-label="Progress">{STAGES.map((s, i) => <li key={s} aria-current={i === stage ? "step" : undefined} data-done={i < stage}><i>{i + 1}</i>{s}</li>)}</ol>
      </div>
      <input ref={any} type="file" accept="image/*,.csv,.tsv,.txt" onChange={chosen} hidden aria-label="Choose a photo or CSV file" />
      <input ref={camera} type="file" accept="image/*" capture="environment" onChange={chosen} hidden aria-label="Take a photo" />
      {error && <p className="error" role="alert">{error}</p>}

      {!photo ? (
        <>
          {/* The buttons inside do the same for the keyboard; clicking anywhere is a shortcut for the mouse. */}
          <div className="drop" data-over={over} aria-busy={reading} onClick={() => any.current?.click()}>
            <div className="drop-main">
              <span className="drop-icon"><UploadSimpleIcon size={28} /></span>
              <p className="drop-title">{reading ? "Reading the file" : over ? "Let go to add it" : <><span className="for-mouse">Drop a photo of the sheet here</span><span className="for-touch">Photograph the whole sheet</span></>}</p>
              <div className="row" onClick={(e) => e.stopPropagation()}>
                <button className="button primary for-touch" disabled={reading} onClick={() => camera.current?.click()}><CameraIcon size={20} />Take a photo</button>
                <button className="button drop-choose" disabled={reading} onClick={() => any.current?.click()}>Choose a file</button>
              </div>
              <p className="status">JPEG, PNG or CSV<span className="for-mouse">. You can also paste an image.</span></p>
            </div>
            <Layout />
          </div>
          <div className="upload-foot">
            <p>Cover the patient&apos;s name first. The photo is sent away to be traced and is not stored.{locked && <> Tracing needs an account, so <Link className="link" href="/sign-in?next=/upload">sign in</Link> now or after choosing.</>}</p>
            <p>No ECG at hand? <Link className="link" href="/ecg/photo">Open an example photo</Link></p>
          </div>
        </>
      ) : (
        <div className="photo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <div className="photo-frame" data-busy={tracing}><img src={photo.url} alt="Your ECG photo" /></div>
          <div className="stack">
            {tracing ? (
              <>
                <p className="lede" role="status">{hosted ? "The first photo after a break takes about half a minute, the next ones about ten seconds." : "A laptop without a graphics card needs one to two minutes."}</p>
                <progress aria-label="Tracing" /><p className="status">{seconds} s so far. Keep this page open.</p>
                <button className="button" onClick={() => abort.current?.abort()}>Stop</button>
              </>
            ) : unreadable ? (
              <>
                <p className="lede">Try an image of the whole sheet, seen straight on and without shadows.</p>
                <div className="row">
                  <button className="button primary" onClick={clear}>Choose another</button>
                  <Link className="button" href="/ecg/photo">Open an example photo</Link>
                </div>
              </>
            ) : (
              <>
                <p className="status">{photo.dimensions}</p>
                {problems.length
                  ? <ul className="photo-checks">{problems.map((c) => <li key={c.text}><WarningIcon size={22} weight="fill" />{c.text}</li>)}</ul>
                  : <p className="photo-fine"><CheckCircleIcon size={22} weight="fill" />Sharp, bright and large enough</p>}
                <p className="status">Is the patient&apos;s name covered, and is the whole sheet in view?</p>
                <div className="row">
                  {locked ? <Link className="button primary" href="/sign-in?next=/upload">Sign in to trace</Link> : <button className="button primary" onClick={trace}>Trace this photo</button>}
                  <button className="button" onClick={clear}>Choose another</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
