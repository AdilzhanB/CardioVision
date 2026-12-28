"use client";

import dynamic from "next/dynamic";
import type { ComponentType } from "react";
import { More } from "@/components/More";
import { useEcg } from "@/components/Reader";
import type { Ecg } from "@/lib/store";
import type { Slug } from "@/lib/views";
import { Compare } from "./Compare";
import { About, Headline, Notices, Scores } from "./Findings";
import { Measure } from "./Measure";
import { Report } from "./Report";
import { Rhythm } from "./Rhythm";
import { Sheet } from "./Sheet";
import { TraceCheck } from "./TraceCheck";
import { WhatIf } from "./WhatIf";

const loading = () => <div className="wrap view reader-wait" role="status"><p>Preparing the 3D view</p><progress /></div>;
const Why = dynamic(() => import("./Evidence").then((m) => m.Evidence), { ssr: false, loading });
const CaseMap = dynamic(() => import("./CaseMap").then((m) => m.CaseMap), { ssr: false, loading });
const Network = dynamic(() => import("./Network").then((m) => m.Network), { ssr: false });

function Overview({ ecg }: { ecg: Ecg }) {
  return (
    <div className="view">
      <div className="wrap head"><Headline ecg={ecg} /><Notices ecg={ecg} /></div>
      <div className="wrap result" data-alone={!!ecg.problem}><Sheet ecg={ecg} /><Scores ecg={ecg} /></div>
      <div className="wrap mores">
        {ecg.kind === "digitized" && <TraceCheck ecg={ecg} />}
        {ecg.entry && <About entry={ecg.entry} />}
      </div>
    </div>
  );
}

const Similar = () => <><CaseMap /><div className="wrap mores"><More title="Look inside the model"><Network /></More></div></>;
const PAGES: Record<Slug, ComponentType<{ ecg: Ecg }>> = { "": Overview, measure: Measure, rhythm: Rhythm, why: Why, similar: Similar, compare: Compare, stress: WhatIf, report: Report };
const NEEDS_SCORES = new Set<Slug>(["why", "similar", "stress"]);

export function EcgView({ slug }: { slug: Slug }) {
  const ecg = useEcg(), Page = PAGES[slug];
  if (!ecg) return null;
  if (ecg.problem && NEEDS_SCORES.has(slug)) return <div className="wrap view"><h1>Not scored</h1><p className="lede">{ecg.problem} There is no score to explain or test. Look at the trace on the Result page, or open a clearer recording.</p></div>;
  return <Page key={ecg.key} ecg={ecg} />;
}
