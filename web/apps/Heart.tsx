"use client";

import { useState } from "react";
import { HeartScene } from "@/components/HeartScene";
import { CLASSES, inText } from "@/lib/ecg";
import { useStore, type Ecg } from "@/lib/store";

export function Heart({ ecg }: { ecg: Ecg }) {
  const [show, setShow] = useState({ loop: true, leads: true, glass: true });
  const target = useStore((s) => s.target), evidence = useStore((s) => s.evidence);
  const toggle = (key: keyof typeof show) => setShow((s) => ({ ...s, [key]: !s[key] }));
  return (
    <div className="app heart-app">
      <div className="tools">
        <button className="tool" aria-pressed={show.loop} disabled={!ecg.loop} onClick={() => toggle("loop")}>Vector loop</button>
        <button className="tool" aria-pressed={show.leads} onClick={() => toggle("leads")}>Leads</button>
        <button className="tool" aria-pressed={show.glass} onClick={() => toggle("glass")}>See through</button>
      </div>
      <div className="stage"><HeartScene {...show} loop={show.loop && !!ecg.loop} /></div>
      <p className="status">
        {show.loop && ecg.loop ? "The dark loop is the heart's electrical direction over one typical beat, estimated from 8 leads. " : ""}
        {show.leads && evidence ? `Larger lead markers matter more to the ${inText(CLASSES[target])} score. ` : ""}
        The anatomy is a reference heart, not this patient&apos;s. Lead positions are schematic.
      </p>
    </div>
  );
}
