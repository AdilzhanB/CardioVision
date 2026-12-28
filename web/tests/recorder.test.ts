/** The recorder on the account pages: keys, a loose wire and the rate it shows. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { gainFor, isGate, Recorder } from "../lib/recorder.ts";

const run = (r: Recorder, seconds: number) => { for (let i = 0; i < Math.round(seconds * 60); i++) r.step(1 / 60); };
const peak = (r: Recorder, from: number, to: number) => { let top = -Infinity; for (let t = from; t < to; t += 0.002) top = Math.max(top, r.at(t)); return top; };

test("at rest it beats about once a second", () => {
  const r = new Recorder(); run(r, 10);
  assert.ok(r.rate! >= 58 && r.rate! <= 68, String(r.rate));
});
test("typing raises the rate, and the queue of beats stays short", () => {
  const r = new Recorder(); run(r, 3);
  for (let i = 0; i < 40; i++) { r.key(); run(r, 0.1); }
  assert.ok(r.rate! > 150 && r.rate! <= 200, String(r.rate));
  run(r, 6); assert.ok(r.rate! < 70, String(r.rate));
});
test("a loose wire stops the beats until a key is pressed", () => {
  const r = new Recorder(); run(r, 3); r.unplug(); run(r, 2);
  assert.equal(r.rate, null); assert.ok(peak(r, r.now - 1.8, r.now) < 0.3);
  r.key(); run(r, 2);
  assert.equal(r.isLoose, false); assert.ok(peak(r, r.now - 1.8, r.now) > 0.9);
});
test("beats grow with the password and stop at the needed length", () => {
  assert.ok(gainFor(0) < gainFor(4) && gainFor(4) < gainFor(8)); assert.equal(gainFor(8), 1); assert.equal(gainFor(30), 1);
});
test("only the account pages hide the navigation", () => {
  assert.deepEqual(["/sign-in", "/sign-up", "/reset-password", "/", "/sign-inside", "/account"].map(isGate), [true, true, true, false, false, false]);
});
