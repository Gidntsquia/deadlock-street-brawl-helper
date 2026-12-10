import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fit } from '../train/fit059.ts';
import { chooseFit, fitX, holdOut, oldest, pairsOf, utilities, y1X, type XSet } from '../train/fit0510.ts';

/** Hero 1 sees cards 10 and 20; against enemy 7 he keeps 20, otherwise 10. */
const made = (n: number): XSet[] =>
  Array.from({ length: n }, (_, m) => {
    const e = m % 2 ? 7 : 8;
    return {
      m: m + 1,
      hero: 1,
      kept: e === 7 ? 1 : 0,
      cards: ['10:0', '20:0'].map((key) => ({ key, x: [0], pairs: [`e${e}|${key}`] })),
    };
  });

test('a pair term needs its sets, and carries what the card alone cannot (R3)', () => {
  const sets = made(600);
  assert.equal(pairsOf(sets).length, 4);
  assert.equal(pairsOf(sets, 301).length, 0);
  const m = fitX(sets, { l2: 0.5, inputs: 1, pairs: true });
  assert.ok(m.converged);
  assert.equal(y1X(m, sets), 100);
  const u = utilities(m, sets[1]);
  assert.ok(u[1] > u[0]);
  assert.equal(y1X(fitX(sets, { l2: 0.5, inputs: 1, pairs: false }), sets) <= 100, true);
});

test('without pair terms the fit is the 0.5.9 scorer, and the penalty is chosen on the newest matches (R2)', () => {
  const sets = made(500);
  const plain = fitX(sets, { l2: 2, inputs: 0, pairs: false });
  const old = fit(sets, 2, false);
  assert.deepEqual([plain.card, plain.heroCard], [old.card, old.heroCard]);
  assert.deepEqual([holdOut(sets).old.length, holdOut(sets).hold.length], [400, 100]);
  assert.equal(oldest(sets, 0.25).length, 125);
  const c = chooseFit(sets, [0.5, 16], { inputs: 1, pairs: true }, 'made');
  assert.equal(c.model.sets, 500);
  assert.equal(c.holdSets, 100);
});
