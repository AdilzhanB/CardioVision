"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { CameraIcon, FileCsvIcon, ImageIcon, TrashIcon, CheckCircleIcon, WarningIcon } from "@phosphor-icons/react";
import { fromRecording, inText, parseCsv, type ClassId } from "@/lib/ecg";
import { preparePhoto, tracePhoto, type Prepared } from "@/lib/photo";
import { arrange, closeApp, loadEcg, openCase, openSaved, removeSaved, saveCurrent, useStore } from "@/lib/store";

export function Open() {
  const library = useStore((s) => s.library), current = useStore((s) => s.ecg), saved = useStore((s) => s.saved);
  const [name, setName] = useState("");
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

  const done = () => { closeApp("open"); arrange("read"); };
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

  return (
    <div className="app open" data-over={over} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
      {photo ? (
        <section className="photo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.url} alt="Your ECG photo" data-busy={started !== null} />
          <div>
            <h2>{started !== null ? "Tracing the photo" : "Ready to trace"}</h2>
            {started !== null
              ? <p role="status">{seconds} s so far. A laptop without a graphics card needs one to two minutes.</p>
              : <ul className="photo-checks">{photo.checks.map((c) => <li key={c.text} data-ok={c.ok}>{c.ok ? <CheckCircleIcon size={18} weight="fill" /> : <WarningIcon size={18} weight="fill" />}{c.text}</li>)}</ul>}
            <div className="row">
              {started !== null ? <button className="button" onClick={() => abort.current?.abort()}>Stop tracing</button>
                : <><button className="button primary" onClick={trace}>Trace photo</button><button className="button" onClick={() => setPhoto(null)}>Choose another</button></>}
            </div>
          </div>
        </section>
      ) : (
        <section className="sources">
          <label className="source"><CameraIcon size={26} /><span>Take a photo</span><input type="file" accept="image/*" capture="environment" onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ""; }} /></label>
          <label className="source"><ImageIcon size={26} /><span>Choose a photo</span><input type="file" accept="image/*" onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ""; }} /></label>
          <label className="source"><FileCsvIcon size={26} /><span>Import a CSV</span><input type="file" accept=".csv,.tsv,.txt" onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ""; }} /></label>
        </section>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <p className="status">Photos need a standard 3 by 4 sheet with a rhythm strip, at 25 mm/s and 10 mm/mV. Cover names first: a photo is sent to the tracing service, which does not store it. CSV files need 12 named columns in millivolts and never leave this browser.</p>
      <section className="saved">
        <h3>Saved in this browser</h3>
        {current && <form className="tools" onSubmit={(e) => { e.preventDefault(); void saveCurrent(name.trim() || current.title); setName(""); }}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={current.title} aria-label="Name for the open ECG" maxLength={60} /><button className="button">Save the open ECG</button></form>}
        {saved.length > 0 ? <ul className="cases">{saved.map((s) => (
          <li key={s.id} className="saved-item"><button disabled={started !== null} onClick={() => { openSaved(s); done(); }}><strong>{s.title}</strong><span>{new Date(s.savedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span></button>
            <button className="icon" aria-label={`Delete ${s.title}`} onClick={() => void removeSaved(s.id)}><TrashIcon size={17} /></button></li>))}</ul>
          : <p className="status">Nothing saved yet. Saved ECGs stay on this device, so anyone using this browser can open them.</p>}
      </section>
      <h3>Examples from PTB-XL</h3>
      <ul className="cases">
        {library.map((c) => (
          <li key={c.id}><button aria-current={current?.entry?.id === c.id} disabled={started !== null} onClick={async () => { await openCase(c); done(); }}>
            <strong>{c.title}</strong><span>{c.sex}, {c.age}. Labelled {c.labels.map((l) => inText(l as ClassId)).join(", ")}</span>
          </button></li>
        ))}
      </ul>
    </div>
  );
}
