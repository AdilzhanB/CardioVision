/** The pages of one ECG in reading order, grouped into four steps. */
export const VIEWS = [
  { slug: "", step: "Result", name: "Result", next: "Back to the result", hint: "The sheet and five scores" },
  { slug: "measure", step: "Measure", name: "Beat", next: "Measure the beat", hint: "PR, QRS, QTc and heart axis" },
  { slug: "rhythm", step: "Measure", name: "Rhythm", next: "Follow the rhythm", hint: "Rate, spacing and beat shapes" },
  { slug: "compare", step: "Measure", name: "Compare", next: "Compare with an earlier ECG", hint: "Two ECGs, beat over beat" },
  { slug: "why", step: "Explain", name: "Why", next: "See why it scored that way", hint: "The parts of the ECG each score depended on" },
  { slug: "similar", step: "Explain", name: "Similar ECGs", next: "Find similar ECGs", hint: "2,158 test ECGs as the model sees them" },
  { slug: "stress", step: "Explain", name: "Stress test", next: "Try to break the answer", hint: "Noise, wrong scale, exchanged electrodes" },
  { slug: "report", step: "Report", name: "Report", next: "Make the report", hint: "One page, an image or the signal" },
] as const;
export const STEPS = [...new Set(VIEWS.map((v) => v.step))].map((name) => ({ name, views: VIEWS.filter((v) => v.step === name) }));
export type Slug = (typeof VIEWS)[number]["slug"];
export const ecgPath = (id: string, slug: Slug | string = "") => `/ecg/${encodeURIComponent(id)}${slug && `/${slug}`}`;
