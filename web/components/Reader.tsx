"use client";

import Link from "next/link";
import { useParams, useRouter, useSelectedLayoutSegment } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useSession } from "@/lib/session";
import { OPEN, openEcg, saveCurrent, useStore, type Ecg } from "@/lib/store";
import { ecgPath, VIEWS } from "@/lib/views";
import { calm, play } from "./Site";
import { Timeline } from "./Timeline";

/** Pages where something follows the playback. */
const MOVING = new Set(["", "rhythm", "why", "similar"]);

/** The ECG named in the address, once it is open. */
export function useEcg(): Ecg | null {
  const { id } = useParams<{ id: string }>(), ecg = useStore((s) => s.ecg);
  return ecg?.id === decodeURIComponent(id) ? ecg : null;
}

function Save({ ecg }: { ecg: Ecg }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [photo, setPhoto] = useState(false), router = useRouter();
  const email = useSession((s) => s.email), field = useRef<HTMLInputElement>(null);
  if (ecg.id !== OPEN) return null;
  if (!open) return <button className="button" onClick={() => setOpen(true)}>Save this ECG</button>;
  return (
    <form className="save" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true);
      const id = await saveCurrent(field.current?.value.trim() || ecg.title.slice(0, 60), photo);
      setBusy(false);
      if (id) router.replace(ecgPath(id));
    }}>
      <label>Name<input ref={field} autoFocus defaultValue={ecg.title.slice(0, 60)} maxLength={60} /></label>
      {ecg.page && <label className="check"><input type="checkbox" checked={photo} onChange={(e) => setPhoto(e.target.checked)} />Keep the photo too</label>}
      <button className="button primary" disabled={busy}>{busy ? "Saving" : "Save"}</button>
      <p className="status">{email ? "Goes to your account. Use a code instead of a patient's name." : "Stays in this browser. Anyone using this device can open it."}</p>
    </form>
  );
}

export function Reader({ children }: { children: ReactNode }) {
  const { id: raw } = useParams<{ id: string }>(), id = decodeURIComponent(raw), slug = useSelectedLayoutSegment() ?? "";
  const ecg = useEcg(), opening = useStore((s) => s.opening), failed = useStore((s) => s.failed), tabs = useRef<HTMLElement>(null), bar = useRef<HTMLDivElement>(null);
  useEffect(() => { void openEcg(id); }, [id]);
  useEffect(() => { play(!calm()); }, []);
  useEffect(() => {
    const row = tabs.current, on = row?.querySelector<HTMLElement>("[aria-current]");
    // A new page starts at its top, just under the two bars that stay in place.
    const head = bar.current?.previousElementSibling?.getBoundingClientRect().bottom ?? 0, nav = document.querySelector(".nav")?.clientHeight ?? 0;
    if (head < nav) window.scrollTo({ top: window.scrollY + head - nav, behavior: "instant" });
    if (row && on) row.scrollTo({ left: on.offsetLeft - row.clientWidth / 2 + on.offsetWidth / 2 });
  }, [slug]);
  const at = VIEWS.findIndex((v) => v.slug === slug), next = VIEWS[at + 1], entry = ecg?.entry;
  if (!ecg && !opening && failed) return <div className="wrap view solo"><h1>This ECG did not open</h1><p className="lede">{failed}</p><div><Link className="button primary" href="/library">Go to the library</Link></div></div>;
  return (
    <>
      <div className="reader-head wrap">
        <p><Link href="/library">Library</Link><strong>{ecg?.title ?? "Opening the ECG"}</strong>{entry && <span>{entry.sex}, {entry.age}</span>}</p>
        {ecg ? <Save ecg={ecg} /> : <span />}
      </div>
      <div className="reader-bar" ref={bar}>
        <nav className="tabs wrap" ref={tabs} aria-label="Pages of this ECG">
          {VIEWS.map((v) => <Link key={v.slug} href={ecgPath(id, v.slug)} scroll={false} aria-current={v.slug === slug ? "page" : undefined}>{v.name}</Link>)}
        </nav>
      </div>
      <div className="reader-body">
        {ecg ? children : <div className="wrap view reader-wait" role="status"><p>Opening the ECG</p><progress /></div>}
        {ecg && MOVING.has(slug) && <div className="player"><div className="wrap"><Timeline ecg={ecg} /></div></div>}
      </div>
      {ecg && (next
        ? <Link className="next" scroll={false} href={ecgPath(id, next.slug)}><span className="wrap"><small>Next</small><strong>{next.next}</strong><span>{next.hint}</span></span></Link>
        : <Link className="next" href="/library"><span className="wrap"><small>Finished</small><strong>Open another ECG</strong><span>Eleven examples, or your own photo</span></span></Link>)}
    </>
  );
}
