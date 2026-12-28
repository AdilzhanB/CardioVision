"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { CameraIcon, FileCsvIcon, ImageIcon, TrashIcon, CheckCircleIcon, WarningIcon } from "@phosphor-icons/react";
import { fromRecording, inText, parseCsv, type ClassId } from "@/lib/ecg";
import { preparePhoto, tracePhoto, type Prepared } from "@/lib/photo";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Strip } from "@/components/Strip";
import { useSession } from "@/lib/session";
import { loadEcg, OPEN, removeSaved, useStore } from "@/lib/store";
import { hasAccounts } from "@/lib/supabase/config";
import { ecgPath } from "@/lib/views";

/** One ECG as a strip of paper. The strip grows into the reader when it is opened. */
function Paper({ id, title, detail, values }: { id: string; title: string; detail: string; values: number[] | undefined }) {
  return (
    <Link className="paper-row" href={ecgPath(id)}>
      <span className="paper-text"><strong>{title}</strong><span>{detail}</span></span>
      <span className="paper-strip"><Strip values={values} /></span>
    </Link>
  );
}

export function Library({ hosted, members }: { hosted: boolean; members: boolean }) {
  const library = useStore((s) => s.library), previews = useStore((s) => s.previews), saved = useStore((s) => s.saved), current = useStore((s) => s.ecg);
  const email = useSession((s) => s.email), ready = useSession((s) => s.ready), locked = members && ready && !email, router = useRouter(), [doomed, setDoomed] = useState<string | null>(null);
  const [photo, setPhoto] = useState<Prepared | null>(null), [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState<number | null>(null), [seconds, setSeconds] = useState(0), [over, setOver] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    if (started === null) return;
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(id);
  }, [started]);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);

  const done = () => router.push(ecgPath(OPEN));
  const take = async (file: File | undefined) => {
    if (!file) return;
    setError(null); setPhoto(null);
    try {
      if (/\.(csv|txt|tsv)$/i.test(file.name)) {
        if (file.size > 20_000_000) throw new Error("The file is larger than 20 MB.");
        loadEcg(fromRecording(parseCsv(await file.text())), { title: file.name, kind: "import" });
        done();
      } else setPhoto(await preparePhoto(file));
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const trace = async () => {
    if (!photo) return;
    abort.current = new AbortController();
    setError(null); setSeconds(0); setStarted(Date.now());
    try { await tracePhoto(photo, abort.current.signal); done(); }
    catch (e) { if (!abort.current.signal.aborted) setError(e instanceof Error ? e.message : String(e)); }
    finally { setStarted(null); }
  };
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files[0]); };

  const day = (t: number) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  const file = (accept: string, camera = false) => <input type="file" accept={accept} capture={camera ? "environment" : undefined} onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ""; }} />;

  return (
    <div className="view solo library" data-over={over} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }} onDrop={drop}>
      <section className="intake">
        <div className="wrap">
          {photo ? (
            <div className="photo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo.url} alt="Your ECG photo" data-busy={started !== null} />
              <div className="stack">
                <h1>{started !== null ? "Tracing the photo" : "Ready to trace"}</h1>
                {started !== null
                  ? <p className="lede" role="status">{seconds} s so far. {hosted ? "The first photo after a break takes about half a minute, the next ones about ten seconds." : "A laptop without a graphics card needs one to two minutes."}</p>
                  : <ul className="photo-checks">{photo.checks.map((c) => <li key={c.text} data-ok={c.ok}>{c.ok ? <CheckCircleIcon size={22} weight="fill" /> : <WarningIcon size={22} weight="fill" />}{c.text}</li>)}</ul>}
                <div className="row">
                  {started !== null ? <button className="button" onClick={() => abort.current?.abort()}>Stop tracing</button>
                    : <>{locked ? <Link className="button primary" href="/sign-in?next=/library">Sign in to trace</Link> : <button className="button primary" onClick={trace}>Trace photo</button>}<button className="button" onClick={() => setPhoto(null)}>Choose another</button></>}
                </div>
              </div>
            </div>
          ) : (
            <>
              <h1>{over ? "Drop it here" : "Open an ECG"}</h1>
              <div className="sources">
                <label className="button primary"><CameraIcon size={22} />Take a photo{file("image/*", true)}</label>
                <label className="button"><ImageIcon size={22} />Choose a photo{file("image/*")}</label>
                <label className="button"><FileCsvIcon size={22} />Import a CSV{file(".csv,.tsv,.txt")}</label>
              </div>
              <div className="split intake-help">
                <p>Photos need a standard 3 by 4 sheet with a rhythm strip, at 25 mm/s and 10 mm/mV. Cover names first: a photo is sent to the tracing service, which does not store it.{locked && <> Tracing needs an account: <Link className="link" href="/sign-in?next=/library">sign in first</Link>.</>}</p>
                <p>CSV files need 12 named columns in millivolts. They are read in this browser and not uploaded.</p>
              </div>
            </>
          )}
          {error && <p className="error" role="alert">{error}</p>}
        </div>
      </section>

      <section className="wrap block">
        <div className="head side"><h2 className="big">Your ECGs</h2>
          <p className="status">{email ? "Kept in your account." : <>Kept in this browser, where anyone using the device can open them. {hasAccounts && <><Link className="link" href="/sign-in">Sign in</Link> to keep them in an account.</>}</>}</p></div>
        {current?.id === OPEN && <p className="notice">{current.title} is open but not saved. <Link className="link" href={ecgPath(OPEN)}>Return to it</Link></p>}
        {saved.length > 0 ? <ul className="papers">{saved.map((s) => (
          <li key={s.id}><Paper id={s.id} title={s.title} detail={`${day(s.savedAt)}${s.rate ? `, ${Math.round(s.rate)} beats per minute` : ""}${email && s.place === "browser" ? ", only in this browser" : ""}`} values={s.preview} />
            {doomed === s.id
              ? <span className="paper-end"><button className="link danger" onClick={() => { setDoomed(null); void removeSaved(s); }}>Delete for good</button><button className="link" onClick={() => setDoomed(null)}>Keep</button></span>
              : <button className="icon paper-end" aria-label={`Delete ${s.title}`} onClick={() => setDoomed(s.id)}><TrashIcon size={20} /></button>}</li>))}</ul>
          : <p className="lede">Nothing saved yet. Open a photo or CSV, then choose “Save this ECG”.</p>}
      </section>

      <section className="wrap block">
        <div className="head side"><h2 className="big">Examples</h2><p className="status">Real recordings from PTB-XL. The model trained on the printed photo; it never saw the others.</p></div>
        <ul className="papers">{library.map((c) => <li key={c.id}><Paper id={c.id} title={c.title} detail={`${c.sex}, ${c.age}. Labelled ${c.labels.map((l) => inText(l as ClassId)).join(", ")}`} values={previews[c.id]} /></li>)}</ul>
      </section>
    </div>
  );
}
