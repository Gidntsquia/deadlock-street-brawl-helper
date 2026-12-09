// Approach C (plan R5, R6): the rows' weights fitted to match results, and the pair row, checked on made-up data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PER_LOGIT, ROWS, fitWeights, rowTable, settingC, sumRows } from '../../../scripts/approach-c.ts';
import { rowsBuilder } from '../../../scripts/measure.ts';
import { seeded } from '../draw.ts';
import { SCORING_057, callFor, gradesOf, rowValues, withScoring, type Scoring } from '../core.ts';
import { draftOf, full, madeUp } from './madeup.ts';

test('the fit of approach C finds the weight of each summed row from match results', () => {
  const beta = [0.4, 0.8, 0, -0.3, 0.5, 1.0];
  const F = beta.length;
  const n = 40000;
  const rnd = seeded(11);
  const X = new Float64Array(n * F);
  const y = new Uint8Array(n);
  const hero = new Int32Array(n);
  for (let r = 0; r < n; r++) {
    hero[r] = r % 2;
    let z = hero[r] ? 0.2 : -0.1;
    for (let j = 0; j < F; j++) {
      X[r * F + j] = rnd() * 2 - 1;
      z += beta[j] * X[r * F + j];
    }
    y[r] = rnd() < 1 / (1 + Math.exp(-z)) ? 1 : 0;
  }
  const fit = fitWeights(X, y, hero, 2);
  assert.ok(fit.converged);
  fit.beta.forEach((b, j) => assert.ok(Math.abs(b - beta[j]) < 0.08, `${ROWS[j]}: ${b} against ${beta[j]}`));
  const s = settingC(fit.beta);
  assert.ok(Math.abs(s.rows.below - PER_LOGIT * fit.beta[1]) < 1e-4);
  assert.ok(Math.abs(s.pair - PER_LOGIT * fit.beta[5]) < 1e-4);
  assert.equal(s.win, 'below');
});

test("approach C on a made-up hero: a player's rows are summed over his picks, the pair row over the items he held before each, and the fitted weights move the card rows", () => {
  const { input, ids, names } = madeUp((k, mean) => mean + [0.02, 0, -0.04][k]);
  // two-item rows of the made-up hero: holding the first and the second together wins 60 of 100
  const both = { item_ids: [ids[0], ids[1]], wins: 60, matches: 100 };
  const withPair = { ...input, analytics: { ...input.analytics, permutation_stats: [both] } } as typeof input;
  const b = rowsBuilder(ids);
  b.add(JSON.stringify({ m: 1, h: 9999, w: 1, t: 0, p: ids.map((id, s) => [s, id, 0]) }));
  const rows = b.done();
  const t = rowTable(withPair, ids);
  const out = new Float64Array(ROWS.length);
  sumRows(rows, 0, t, out, 0);
  const r = ids.map((id) => rowValues(withPair, id)!);
  (['above', 'below', 'pick', 'kit', 'unbacked'] as const).forEach((k, j) => assert.ok(Math.abs(out[j] - r.reduce((a, x) => a + x[k], 0)) < 1e-9, k));
  // the second card was taken holding the first: 10 x the lift of holding both over the second's own rate
  const rate1 = withPair.analytics.item_stats.find((s) => s.item_id === ids[1])!;
  const own = rate1.wins / rate1.matches;
  assert.ok(Math.abs(out[5] - 10 * ((60 + 500 * own) / (100 + 500) - own)) < 1e-6, String(out[5]));
  // a setting that doubles the row under the mean takes twice the gap off the third card and leaves the first alone
  const c057 = withScoring(SCORING_057, () => callFor(input, gradesOf(full.tiers, input.items), draftOf(names)));
  const s: Scoring = { ...SCORING_057, rows: { ...SCORING_057.rows, below: 2 } };
  const c = withScoring(s, () => callFor(input, gradesOf(full.tiers, input.items), draftOf(names)));
  assert.ok(Math.abs((c.plates[2].score as number) - (c057.plates[2].score as number) - r[2].below) <= 0.011);
  assert.equal(c.plates[0].score, c057.plates[0].score);
  // with an item owned the pair row appears under its own name
  const owned = { ...draftOf([names[1], names[2], names[0]]), owned: [ids[0]] };
  const cp = withScoring({ ...SCORING_057, pair: 1 }, () => callFor(withPair, gradesOf(full.tiers, input.items), owned));
  assert.ok(
    cp.plates[0].rows.some((x) => x.startsWith('Win lift with your items')),
    cp.plates[0].rows.join(' | '),
  );
});
