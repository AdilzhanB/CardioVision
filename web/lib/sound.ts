/** A short tone on every heartbeat, in time with playback. Ectopic beats sound lower. */
import { clock } from "./clock";

let audio: AudioContext | null = null;
let last = 0;

export function startSound() {
  audio ??= new AudioContext();
  void audio.resume();
  last = clock.t;
}

export function beatSound(t: number, beats: { at: number; odd: boolean }[]) {
  const from = last;
  last = t;
  if (!audio || !clock.playing || t <= from || t - from > 0.3) return; // jumped or wrapped
  const beat = beats.find((b) => b.at > from && b.at <= t);
  if (!beat) return;
  const tone = audio.createOscillator(), volume = audio.createGain(), now = audio.currentTime;
  tone.frequency.value = beat.odd ? 440 : 880;
  volume.gain.setValueAtTime(0.0001, now);
  volume.gain.exponentialRampToValueAtTime(0.12, now + 0.008);
  volume.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
  tone.connect(volume).connect(audio.destination);
  tone.start(now); tone.stop(now + 0.1);
}
