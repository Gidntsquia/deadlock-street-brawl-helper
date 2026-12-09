// Approach A (plan R2): the flat win row, checked on a hero the data does not have.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gridA, settingA } from '../../../scripts/approach-a.ts';
import { callFor, gradesOf, winTable, withScoring } from '../core.ts';
import { draftOf, full, madeUp } from './madeup.ts';

const rowValue = (rows: string[], start: string): number => {
  const r = rows.find((x) => x.startsWith(start));
  assert.ok(r, rows.join(' | '));
  return Number(r.replace('−', '-').split(' ').pop());
};

test('approach A on a made-up hero: the win row is weight x (shrunk rate minus the mean) on both sides, with no pick-share multiplier', () => {
  const { input, ids, names } = madeUp((k, mean) => mean + [0.03, 0.001, -0.04][k]);
  const s = settingA(0.2, 500, 0.1);
  const c = withScoring(s, () => callFor(input, gradesOf(full.tiers, input.items), draftOf(names)));
  const t = winTable(input);
  const want = ids.map((id) => {
    const w = t.rows.get(id)!;
    return 0.2 * 100 * ((w.wins + 500 * w.prior) / (w.matches + 500) - t.mean);
  });
  // 3 points over the mean: about +0.5 (the same rate at 0.5.7 earned it a few hundredths, scaled by the pick share)
  assert.ok(want[0] > 0.4 && want[2] < -0.5, want.join(' '));
  const above = rowValue(c.plates[0].rows, 'Wins above Madeup average');
  const below = rowValue(c.plates[2].rows, 'Wins below Madeup average');
  assert.ok(Math.abs(above - want[0]) <= 0.011, `${above} ${want[0]}`);
  assert.ok(Math.abs(below - want[2]) <= 0.011, `${below} ${want[2]}`);
  // raising the weight moves both sides alike
  const c3 = withScoring(settingA(0.3, 500, 0.1), () => callFor(input, gradesOf(full.tiers, input.items), draftOf(names)));
  for (const k of [0, 2]) {
    const d = (c3.plates[k].score as number) - (c.plates[k].score as number);
    assert.ok(Math.abs(d - want[k] / 2) <= 0.011, `${k}: ${d}`);
  }
});

test("approach A's grid is the plan's 27 settings, weight first, then K, then popularity", () => {
  const g = gridA();
  assert.equal(g.length, 27);
  assert.deepEqual(
    [g[0], g[1], g[3], g[9], g[26]].map((x) => [x.setting.perPoint, x.setting.k, x.setting.popularity]),
    [
      [0.1, 200, 0],
      [0.1, 200, 0.1],
      [0.1, 500, 0],
      [0.2, 200, 0],
      [0.3, 2000, 0.2],
    ],
  );
  assert.ok(g.every((x) => x.setting.win === 'flat' && x.setting.pair === 0));
});
