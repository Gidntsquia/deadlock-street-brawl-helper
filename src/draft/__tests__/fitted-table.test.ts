// the fitted table in the mod, checked on a hero the data does not have.
import { callForAs } from '../../../scripts/old-rules.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { badUiStrings } from '../../../scripts/patch.ts';
import { callFor } from '../call.ts';
import { CLOSE_PROB, FIT_INPUTS, type Fitted, packFit, roundFit, unpackFit } from '../fitted.ts';
import { gradesOf } from '../items.ts';
import { ROW_KEYS } from '../types.ts';
import { draftOf, full, madeUp } from './madeup.ts';

const empty = (): Fitted => ({
  mean: new Array<number>(FIT_INPUTS).fill(0),
  sd: new Array<number>(FIT_INPUTS).fill(1),
  w: new Array<number>(FIT_INPUTS).fill(0),
  card: {},
  heroCard: {},
});

/** The call as the fitted table shows it, before signs and model rows (signs-and-rows.test.ts covers those). */
const plainCall: typeof callFor = (...a) => callForAs(9, ...a);

test('the packed table is the rounded one: values at ten-thousandths, enhanced copies apart, zero values left out', () => {
  const m = roundFit({
    mean: [0.1234567, 2],
    sd: [0.5, 1.0000004],
    w: [0.33335, -1.2],
    card: { '30:0': 0.12344, '30:1': -0.5, '7:0': 2, '9000000001:1': 0.00001 },
    heroCard: { '13|30:1': 0.25, '13|7:0': -1.00006, '2|9000000001:0': 3, '2|30:0': 0 },
  });
  assert.deepEqual(
    [m.mean, m.sd, m.w],
    [
      [0.123457, 2],
      [0.5, 1],
      [0.3334, -1.2],
    ],
  );
  assert.deepEqual(m.card, { '30:0': 0.1234, '30:1': -0.5, '7:0': 2, '9000000001:1': 0 });
  const p = packFit(m);
  assert.deepEqual(p.ids, [7, 30, 9000000001]);
  // card numbers 0 (7 plain), 2 (30 plain), 3 (30 enhanced), each as the step from the one before
  assert.deepEqual(p.card, [0, 20000, 2, 1234, 1, -5000]);
  assert.deepEqual(p.hero, { 2: [4, 30000], 13: [0, -10001, 3, 2500] });
  assert.ok(
    JSON.stringify(p)
      .split(/[^0-9-]+/)
      .every((v) => v === '' || Number.isInteger(Number(v))),
  );
  const back = unpackFit(JSON.parse(JSON.stringify(p)));
  const noZero = (o: Record<string, number>): Record<string, number> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== 0));
  assert.deepEqual(back, { mean: m.mean, sd: m.sd, w: m.w, card: noZero(m.card), heroCard: noZero(m.heroCard) });
  // packing what was unpacked changes nothing
  assert.deepEqual(packFit(back), p);
});

test("the fitted table on a made-up hero: the card with the highest fitted utility is taken, the rule score's rows stay under two new ones, and no table is the rule score's call", () => {
  // the rule score likes the first card best
  const { input, ids, names } = madeUp((k, mean) => mean + [0.06, 0, -0.06][k]);
  const grades = gradesOf(full.tiers, input.items);
  const reads = draftOf(names);
  const ruled = callForAs(8, input, grades, reads);
  assert.equal(ruled.take, 1);
  // no table, or the plain rule score with one: the rule's call whole
  assert.deepEqual(plainCall(input, grades, reads), ruled);
  assert.deepEqual(plainCall(input, grades, reads, { fitted: null }), ruled);
  const m = empty();
  m.heroCard[`9999|${ids[2]}:0`] = 2;
  m.card[`${ids[1]}:0`] = 0.5;
  assert.deepEqual(callForAs(8, input, grades, reads, { fitted: m }), ruled);
  // the table: the third card first, by its hero-card value; the second by its value across heroes
  const c = plainCall(input, grades, reads, { fitted: m });
  assert.deepEqual([c.take, c.tie, c.reroll, c.call], [3, 0, false, `take ${names[2]}`]);
  assert.deepEqual(
    c.plates.map((p) => p.score),
    [0, 0.5, 2],
  );
  assert.deepEqual(
    c.plates.map((p) => p.look),
    ['other', 'other', 'take'],
  );
  const share = [1, Math.exp(0.5), Math.exp(2)].map((v) => Math.round((100 * v) / (1 + Math.exp(0.5) + Math.exp(2))));
  c.plates.forEach((p, i) => {
    assert.deepEqual(p.rows.slice(0, 2), [
      `Kept by high-elo players: ${share[i]}%`,
      `Rule score: ${(ruled.plates[i].score as number).toFixed(2)}, from the rows below`,
    ]);
    assert.deepEqual(p.rows.slice(2), ruled.plates[i].rows);
    assert.ok(!p.notes.some((n) => n.startsWith('Close call with ')));
    // texts for users: none of the characters the build refuses
    for (const s of [...p.rows.slice(0, 2), ...p.notes]) assert.deepEqual(badUiStrings(`x = '${s.replace(/'/g, '')}'`), [], s);
  });
  // a second card within 0.10 of fitted probability is named on both plates
  m.card[`${ids[1]}:0`] = 1.9;
  const close = plainCall(input, grades, reads, { fitted: m });
  assert.deepEqual([close.take, close.tie], [3, 2]);
  assert.ok(Math.exp(2) / (1 + Math.exp(1.9) + Math.exp(2)) - Math.exp(1.9) / (1 + Math.exp(1.9) + Math.exp(2)) <= CLOSE_PROB);
  assert.equal(close.plates[2].notes[0], `Close call with ${names[1]}`);
  assert.equal(close.plates[1].notes[0], `Close call with ${names[2]}`);
  assert.deepEqual(
    close.plates.map((p) => p.look),
    ['other', 'take', 'take'],
  );
  // the context inputs count: a weight on the first input (the rule score's first row) moves the cards by that row
  const w = empty();
  w.w[0] = 1;
  const byRow = plainCall(input, grades, reads, { fitted: w });
  const first = ruled.plates.map((p) => p.nums![ROW_KEYS[0]] ?? 0);
  assert.deepEqual(
    byRow.plates.map((p) => p.score),
    first.map((v) => Math.round(v * 100) / 100),
  );
});

test("the fitted table keeps the rule's re-roll call: no card to take, the utilities still on the plates", () => {
  // three cards the rule score rates low, with a re-roll left
  const { input, ids, names } = madeUp((_k, mean) => mean - 0.2);
  const grades = gradesOf(full.tiers, input.items);
  const reads = draftOf(names, 1);
  const ruled = callForAs(8, input, grades, reads);
  const m = empty();
  m.card[`${ids[1]}:0`] = 1;
  const c = plainCall(input, grades, reads, { fitted: m });
  assert.deepEqual([c.reroll, c.gain, c.hold, c.chance], [ruled.reroll, ruled.gain, ruled.hold, ruled.chance]);
  assert.deepEqual(
    c.plates.map((p) => p.score),
    [0, 1, 0],
  );
  if (ruled.reroll) {
    assert.deepEqual([c.take, c.tie, c.call], [0, 0, 're-roll']);
    assert.ok(c.plates.every((p) => p.look === 'other'));
  } else assert.equal(c.take, 2);
});
