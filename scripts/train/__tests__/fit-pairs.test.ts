import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scoreSet } from '../../../src/draft/core/fit-table.ts';
import { fitX, holdOut, pairsOf } from '../fit-pairs.ts';
import type { XSet } from '../fit-sets.ts';
import { scaledPairs, y1Of } from '../fit-tables.ts';

const made = (n: number): XSet[] =>
  Array.from({ length: n }, (_, m) => {
    const e = m % 2 ? 7 : 8;
    return {
      m: m + 1,
      hero: 1,
      kept: e === 7 ? 1 : 0,
      cards: ['10:0', '20:0'].map((key) => ({ key, inputs: [0], pairs: [`e${e}|${key}`] })),
    };
  });

test('a pair term needs its sets, and carries what the card alone cannot', () => {
  const sets = made(600);
  assert.equal(pairsOf(sets).length, 4);
  assert.equal(pairsOf(sets, 301).length, 0);
  const m = fitX(sets, { l2: 0.5, inputs: 1, pairs: true });
  assert.ok(m.converged);
  assert.equal(y1Of(m, sets), 100);
  const u = scoreSet(m, sets[1].hero, sets[1].cards).utility;
  assert.ok(u[1] > u[0]);
  const alone = scoreSet(fitX(sets, { l2: 0.5, inputs: 1, pairs: false }), sets[1].hero, sets[1].cards).utility;
  assert.ok(Math.abs(alone[0] - alone[1]) < 0.01);
});

test('the newest fifth of the matches is held out, and a pair scale of 0 leaves the card terms alone', () => {
  const sets = made(500);
  assert.deepEqual([holdOut(sets).old.length, holdOut(sets).hold.length], [400, 100]);
  const m = fitX(sets, { l2: 0.5, inputs: 1, pairs: true });
  const none = scaledPairs(m, 0);
  assert.ok(Object.values(none.pair).every((v) => v === 0));
  assert.deepEqual(none.card, m.card);
  assert.equal(y1Of(none, sets), y1Of(fitX(sets, { l2: 0.5, inputs: 1, pairs: false }), sets));
  const half = scaledPairs(m, 0.5);
  for (const k of Object.keys(m.pair)) assert.ok(Math.abs(half.pair[k] - m.pair[k] / 2) < 0.006);
});
