"use client";

import dynamic from "next/dynamic";

const Desktop = dynamic(() => import("./Desktop").then((m) => m.Desktop), {
  ssr: false,
  loading: () => <main className="boot"><p>Starting CardioVision</p></main>,
});

export const Shell = () => <Desktop />;
