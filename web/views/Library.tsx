"use client";

import { TrashIcon } from "@phosphor-icons/react";
import Link from "next/link";
import { useState } from "react";
import { Strip } from "@/components/Strip";
import { inText, type ClassId } from "@/lib/ecg";
import { useSession } from "@/lib/session";
import { OPEN, removeSaved, useStore } from "@/lib/store";
import { hasAccounts } from "@/lib/supabase/config";
import { ecgPath } from "@/lib/views";

/** One ECG as a strip of paper. */
function Paper({ id, title, detail, values }: { id: string; title: string; detail: string; values: number[] | undefined }) {
  return (
    <Link className="paper-row" href={ecgPath(id)}>
      <span className="paper-text"><strong>{title}</strong><span>{detail}</span></span>
      <span className="paper-strip"><Strip values={values} /></span>
    </Link>
  );
}

const day = (t: number) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

function Mine({ stay }: { stay: () => void }) {
  const saved = useStore((s) => s.saved), current = useStore((s) => s.ecg), email = useSession((s) => s.email), [doomed, setDoomed] = useState<string | null>(null);
  return (
    <>
      {current?.id === OPEN && <p className="notice good">{current.title} is open but not saved. <Link className="link" href={ecgPath(OPEN)}>Return to it</Link></p>}
      {saved.length > 0 ? (
        <>
          <ul className="papers">{saved.map((s) => (
            <li key={s.id}><Paper id={s.id} title={s.title} detail={`${day(s.savedAt)}${s.rate ? `, ${Math.round(s.rate)} beats per minute` : ""}${email && s.place === "browser" ? ", only in this browser" : ""}`} values={s.preview} />
              {doomed === s.id
                ? <span className="paper-end"><button className="link danger" onClick={() => { setDoomed(null); stay(); void removeSaved(s); }}>Delete for good</button><button className="link" onClick={() => setDoomed(null)}>Keep</button></span>
                : <button className="icon paper-end" aria-label={`Delete ${s.title}`} onClick={() => setDoomed(s.id)}><TrashIcon size={20} /></button>}</li>))}</ul>
          <p className="status">{email ? "Kept in your account." : <>Kept in this browser, where anyone using the device can open them. {hasAccounts && <><Link className="link" href="/sign-in?next=/library">Sign in</Link> to keep them in an account.</>}</>}</p>
        </>
      ) : <div className="nothing"><h2>No saved ECGs yet</h2><p>Upload one, then choose “Save this ECG” on its result.</p><Link className="button primary" href="/upload">Upload an ECG</Link></div>}
    </>
  );
}

function Examples() {
  const library = useStore((s) => s.library), previews = useStore((s) => s.previews);
  return (
    <>
      <ul className="papers">{library.map((c) => <li key={c.id}><Paper id={c.id} title={c.title} detail={`${c.sex}, ${c.age}. Labelled ${c.labels.map((l) => inText(l as ClassId)).join(", ")}`} values={previews[c.id]} /></li>)}</ul>
      <p className="status">Real recordings from PTB-XL. The model trained on the printed photo; it never saw the others.</p>
    </>
  );
}

export function Library() {
  const own = useStore((s) => s.saved.length + (s.ecg?.id === OPEN ? 1 : 0)), [asked, setAsked] = useState<"mine" | "examples" | null>(null);
  const tab = asked ?? (own ? "mine" : "examples"); // starts where there is something to open
  return (
    <div className="wrap view solo library">
      <div className="head side"><h1>Library</h1>
        <div className="segmented" role="group" aria-label="Show">
          <button aria-pressed={tab === "mine"} onClick={() => setAsked("mine")}>Your ECGs</button>
          <button aria-pressed={tab === "examples"} onClick={() => setAsked("examples")}>Examples</button>
        </div></div>
      {tab === "mine" ? <Mine stay={() => setAsked("mine")} /> : <Examples />}
    </div>
  );
}
