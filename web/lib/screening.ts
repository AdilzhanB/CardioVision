/** What a threshold does to a group of people, from the scores of every test recording. */
export interface Scored { scores: number[]; sick: boolean[] }

export interface Outcome { sensitivity: number; specificity: number }
export function outcomeAt({ scores, sick }: Scored, threshold: number): Outcome {
  let caught = 0, ill = 0, cleared = 0;
  scores.forEach((s, i) => {
    if (sick[i]) { ill++; if (s >= threshold) caught++; } else if (s < threshold) cleared++;
  });
  return { sensitivity: caught / ill, specificity: cleared / (scores.length - ill) };
}

export interface Crowd { caught: number; missed: number; alarms: number; cleared: number }
/** The same rates applied to a group with a chosen share of ill people. */
export function crowd({ sensitivity, specificity }: Outcome, share: number, people = 1000): Crowd {
  const ill = Math.round(people * share), caught = Math.round(ill * sensitivity), alarms = Math.round((people - ill) * (1 - specificity));
  return { caught, missed: ill - caught, alarms, cleared: people - ill - alarms };
}

/** Share of each group in equal score bins. */
export function histogram({ scores, sick }: Scored, bins: number): { ill: number[]; well: number[] } {
  const ill = new Array<number>(bins).fill(0), well = new Array<number>(bins).fill(0);
  scores.forEach((s, i) => { (sick[i] ? ill : well)[Math.min(bins - 1, Math.floor(s * bins))]++; });
  const total = ill.reduce((a, b) => a + b, 0), rest = scores.length - total;
  return { ill: ill.map((v) => v / total), well: well.map((v) => v / rest) };
}
