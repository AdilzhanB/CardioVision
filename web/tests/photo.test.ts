import assert from "node:assert/strict";
import { test } from "node:test";
import { uploadSize, RECOMMENDED_SIDE } from "../lib/photoSize.ts";

test("downsizing preserves aspect ratio and uses the server's available resolution", () => {
  assert.deepEqual(uploadSize(6000, 4000), { width: 3000, height: 2000 });
  assert.deepEqual(uploadSize(4000, 6000), { width: 2000, height: 3000 });
  assert.deepEqual(uploadSize(1200, 800), { width: 1200, height: 800 });
});

test("a large source can still fall below the recommended upload resolution", () => {
  const result = uploadSize(6000, 1500);
  assert.equal(result.height, 750);
  assert.ok(result.height < RECOMMENDED_SIDE);
  assert.equal(uploadSize(6000, 1600).height, RECOMMENDED_SIDE);
});

test("apply the minimum after scaling, including a retry for the byte limit", () => {
  assert.equal(uploadSize(3000, 500).height, 500);
  assert.throws(() => uploadSize(900, 499), /900 × 499/);
  assert.throws(() => uploadSize(800, 6000), /400 × 3000/);
  assert.throws(() => uploadSize(6000, 1000, 2600), /2600 × 433/);
});
