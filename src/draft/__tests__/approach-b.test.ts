// Approach B (plan R3, R4): the ridge regression and its item-value row, checked on a hero the data does not have.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ridgeFit, settingB, valuesOf } from '../../../scripts/approach-b.ts';
import { rowsBuilder } from '../../../scripts/measure.ts';
import { seeded } from '../draw.ts';
import { callFor, gradesOf, itemValuesFrom, withItemValues, withScoring } from '../core.ts';
import { draftOf, full, madeUp } from './madeup.ts';

const rowValue = (rows: string[], start: string): number => {
  const r = rows.find((x) => x.startsWith(start));
  assert.ok(r, rows.join(' | '));
  return Number(r.replace('−', '-').split(' ').pop());
};

test('approach B on a made-up hero: the regression finds what each item adds, net of the items held with it, and the card row shows it', () => {
  const { input, ids, names } = madeUp((_, mean) => mean);
  const [good, plain, poor] = ids;
  const other = 1; // an item of no effect every player holds
  const all = [other, ...ids].sort((a, b) => a - b);
  // 6000 players of hero 9999: each holds the other item and one or two of the three; the good one adds 8 points, the poor one takes 8 off
  const rnd = seeded(7);
  const b = rowsBuilder(all);
  for (let k = 0; k < 6000; k++) {
    const held = [other, ids[k % 3]];
    if (k % 5 === 0) held.push(ids[(k + 1) % 3]);
    const p = 0.5 + (held.includes(good) ? 0.08 : 0) - (held.includes(poor) ? 0.08 : 0);
    b.add(JSON.stringify({ m: k, h: 9999, w: rnd() < p ? 1 : 0, t: 0, p: held.map((id, s) => [s, id, 0]) }));
  }
  const rows = b.done();
  const fit = ridgeFit(rows, () => true, [9999], 1);
  assert.ok(fit.converged);
  const v = valuesOf(fit, rows.ids);
  const at = (id: number): number => v.heroes['9999'][rows.ids.indexOf(id)]! / 100;
  assert.ok(at(good) > 5 && at(good) < 11, `good ${at(good)}`);
  assert.ok(at(poor) < -5 && at(poor) > -11, `poor ${at(poor)}`);
  assert.ok(Math.abs(at(plain)) < 3, `plain ${at(plain)}`);
  // a larger penalty pulls the values toward 0
  const tight = valuesOf(
    ridgeFit(rows, () => true, [9999], 1000),
    rows.ids,
  );
  assert.ok(tight.heroes['9999'][rows.ids.indexOf(good)]! / 100 < at(good));
  // the card's win row is the value x 0.1, named for the hero
  const c = withItemValues(itemValuesFrom(v), () => withScoring(settingB, () => callFor(input, gradesOf(full.tiers, input.items), draftOf(names))));
  const rowGood = rowValue(c.plates[0].rows, 'Item value on Madeup');
  const rowPoor = rowValue(c.plates[2].rows, 'Item value on Madeup');
  assert.ok(Math.abs(rowGood - 0.1 * at(good)) <= 0.011, `${rowGood} ${at(good)}`);
  assert.ok(Math.abs(rowPoor - 0.1 * at(poor)) <= 0.011, `${rowPoor} ${at(poor)}`);
  // the same draft with the two values swapped swaps the order of the two cards' scores by the gap
  const swapped = {
    ids: v.ids,
    heroes: {
      '9999': v.heroes['9999'].map((x, i) =>
        rows.ids[i] === good ? v.heroes['9999'][rows.ids.indexOf(poor)] : rows.ids[i] === poor ? v.heroes['9999'][rows.ids.indexOf(good)] : x,
      ),
    },
  };
  const s = withItemValues(itemValuesFrom(swapped), () => withScoring(settingB, () => callFor(input, gradesOf(full.tiers, input.items), draftOf(names))));
  const gap = 0.1 * (at(good) - at(poor));
  assert.ok(Math.abs((c.plates[0].score as number) - (s.plates[0].score as number) - gap) <= 0.021);
});
