import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LOGGED } from '../../../src/draft/core/__tests__/fixtures.ts';
import { jobOf, slice, SLICE_MS, type Steps } from '../../../src/draft/core/slices.ts';
import { gameCalls } from '../call-time.ts';

function sliced<T>(steps: Steps<T>, stepMs: number): { value: T; slices: number[]; workMs: number } {
  let clock = 0;
  let reads = 0;
  const job = jobOf(steps, 0);
  const slices: number[] = [];
  for (;;) {
    reads = 0;
    const before = job.workMs;
    const result = slice(job, () => (reads++ ? (clock += stepMs) : clock));
    slices.push(job.workMs - before);
    if (result.done) return { value: result.value, slices, workMs: job.workMs };
  }
}
function* count(to: number): Steps<number> {
  for (let i = 0; i < to; i++) yield;
  return to;
}

test('no slice runs over the limit, itself under 25 ms, on a fake clock, whatever one step costs up to half of it', () => {
  assert.ok(SLICE_MS <= 25);
  for (const stepMs of [1, 2, 3, 5]) {
    const ran = sliced(count(100), stepMs);
    assert.equal(ran.value, 100);
    assert.ok(Math.max(...ran.slices) <= SLICE_MS, `${stepMs} ms steps: ${Math.max(...ran.slices)}`);
    assert.equal(ran.workMs, 101 * stepMs);
    assert.equal(ran.slices.length, Math.ceil(101 / Math.floor(SLICE_MS / stepMs)));
  }
});

test('the deal estimate of a logged set runs in slices within the limit and gives the unsliced call', () => {
  const runs: number[][] = [];
  const inSlices = gameCalls((steps) => {
    const ran = sliced(steps, 2);
    runs.push(ran.slices);
    return ran.value;
  });
  const whole = gameCalls();
  const split = inSlices(LOGGED[0]);
  whole(LOGGED[1]);
  assert.ok(split && split.deals !== null);
  assert.deepEqual(split, whole(LOGGED[0]));
  assert.ok(runs[0].length > 40, `${runs[0].length} slices`);
  assert.ok(Math.max(...runs[0]) <= SLICE_MS);
});
