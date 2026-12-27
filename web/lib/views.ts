/** The pages of one ECG, in reading order. */
export const VIEWS = [
  { slug: "", name: "Overview", next: "Read the whole sheet", hint: "The sheet and five scores" },
  { slug: "measure", name: "Measure", next: "Measure the beat", hint: "PR, QRS, QTc and heart axis" },
  { slug: "rhythm", name: "Rhythm", next: "Follow the rhythm", hint: "Rate, spacing and beat shapes" },
  { slug: "why", name: "Why", next: "Ask why it scored that way", hint: "The parts of the ECG each score depended on" },
  { slug: "similar", name: "Similar", next: "Find similar recordings", hint: "2,158 test ECGs as the model sees them" },
  { slug: "compare", name: "Compare", next: "Compare with an earlier ECG", hint: "Two ECGs, beat over beat" },
  { slug: "stress", name: "Stress test", next: "Try to break the answer", hint: "Noise, wrong scale, exchanged electrodes" },
  { slug: "report", name: "Report", next: "Print the report", hint: "One page, an image or the signal" },
] as const;
export type Slug = (typeof VIEWS)[number]["slug"];
export const ecgPath = (id: string, slug: Slug | string = "") => `/ecg/${encodeURIComponent(id)}${slug && `/${slug}`}`;
