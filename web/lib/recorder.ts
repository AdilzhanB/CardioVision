/** The chart recorder on the account pages. Keys become beats, a failed sign-in becomes a loose electrode. Times are in seconds. */
interface Beat { t: number; k: number; gain: number }
export interface Mark { t: number; text: string; alert: boolean }

const WIRE = 0.16, FASTEST = 0.3, KEEP = 14;
const bump = (t: number, at: number, width: number, height: number) => height * Math.exp(-(((t - at) / width) ** 2) / 2);

/** A drawn beat, not a recorded one: P, QRS and T. A smaller k brings P and T closer to the QRS, as a fast heart does. */
function beat(t: number, k: number) {
  const r = 0.21 * k;
  return bump(t, 0.08 * k, 0.022 * k, 0.13) + bump(t, r - 0.027, 0.009, -0.1) + bump(t, r, 0.011, 1) + bump(t, r + 0.028, 0.011, -0.24) + bump(t, r + 0.25 * k, 0.045 * k, 0.28);
}
/** What a loose electrode looks like: drift with a tremble on it. */
const noise = (t: number) => 0.13 * Math.sin(3.1 * t) + 0.06 * Math.sin(47 * t) + 0.05 * Math.sin(83 * t + 1);

export class Recorder {
  now = 0; gain = 1; busy = false;
  marks: Mark[] = [];
  /** Moments when a key was pressed whose pulse is still in the wire. */
  pulses: number[] = [];
  /** Called after each key. Lets a page without animation redraw. */
  private heard: (() => void) | null = null;
  private beats: Beat[] = [];
  private loose: { from: number; to: number }[] = [];

  update(change: { busy?: boolean; gain?: number }) { Object.assign(this, change); }
  get isLoose() { return this.loose.at(-1)?.to === Infinity; }
  key() { this.plug(); if (this.pulses.length < 3) this.pulses.push(this.now); this.heard?.(); }
  onKey(heard: (() => void) | null) { this.heard = heard; }
  plug() { if (this.isLoose) this.loose.at(-1)!.to = this.now; }
  unplug() { if (!this.isLoose) { this.loose.push({ from: this.now, to: Infinity }); this.pulses = []; this.beats = this.beats.filter((b) => b.t <= this.now); } }
  mark(text: string, alert = false) { if (this.marks.at(-1)?.text !== text || alert) this.marks.push({ t: this.now, text, alert }); }
  /** How far along the wire a pulse is, 0 at the electrode and 1 at the pen. */
  along(pulse: number) { return Math.min(1, (this.now - pulse) / WIRE); }

  step(dt: number) {
    this.now += dt;
    const { now } = this, last = this.beats.at(-1)?.t ?? -1, arrived = this.pulses.filter((p) => now - p >= WIRE);
    this.pulses = this.pulses.filter((p) => now - p < WIRE);
    if (!this.isLoose) {
      if (arrived.length) { const t = Math.max(now, last + FASTEST); if (t - now < 0.6) this.beats.push({ t, k: 0.62, gain: this.gain }); }
      else if (now - last > (this.busy ? 0.5 : 0.92 + 0.05 * Math.sin(1.5 * now))) this.beats.push({ t: now, k: this.busy ? 0.75 : 1, gain: this.gain });
    }
    this.beats = this.beats.filter((b) => now - b.t < KEEP); this.marks = this.marks.filter((m) => now - m.t < KEEP); this.loose = this.loose.filter((l) => now - l.to < KEEP);
  }

  /** Height of the line at a past moment. A full beat is 1 high. */
  at(t: number) {
    if (this.loose.some((l) => t >= l.from && t < l.to)) return noise(t);
    let sum = 0;
    for (const b of this.beats) if (b.t <= t && t - b.t < 0.75) sum += b.gain * beat(t - b.t, b.k);
    return sum;
  }

  /** Beats per minute over the last few beats, or null while the electrode is loose. */
  get rate(): number | null {
    const seen = this.beats.filter((b) => b.t <= this.now).slice(-5);
    return this.isLoose || seen.length < 2 ? null : Math.round((60 * (seen.length - 1)) / (seen.at(-1)!.t - seen[0].t));
  }
}

/** Sign-up beats reach full height once the password is long enough. */
export const MIN_PASSWORD = 8;
export const gainFor = (length: number) => 0.2 + 0.8 * Math.min(1, length / MIN_PASSWORD);
export const isGate = (path: string) => /^\/(sign-in|sign-up|reset-password)(\/|$)/.test(path);
