// The table with two more inputs and pair terms in the mod, checked on a hero the data does not have.
import { callForAs } from '../../../scripts/old-rules.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callFor } from '../call.ts';
import { type Fitted, packFit, PAIRED_FIT_INPUTS, unpackFit } from '../fitted.ts';
import { gradesOf } from '../items.ts';
import { draftOf, full, madeUp } from './madeup.ts';

const empty = (): Fitted => ({
  mean: new Array<number>(PAIRED_FIT_INPUTS).fill(0),
  sd: new Array<number>(PAIRED_FIT_INPUTS).fill(1),
  w: new Array<number>(PAIRED_FIT_INPUTS).fill(0),
  card: {},
  heroCard: {},
  pair: {},
});

/** The call as the pair-term table shows it. */
const pairedCall: typeof callFor = (...a) => callForAs(10, ...a);

test("the pair-term table on a made-up hero: an enemy hero and an owned item move their cards, the rule score above the best other card counts, the rule score's rows stay", () => {
  const { input, ids, names } = madeUp((k, mean) => mean + [0.06, 0, -0.06][k]);
  const grades = gradesOf(full.tiers, input.items);
  const reads = { ...draftOf(names), enemies: [7], owned: [ids[0]] };
  const ruled = callForAs(8, input, grades, reads);
  assert.equal(ruled.take, 1);
  const m = empty();
  // an empty table with pair lists leaves every card at 0
  assert.deepEqual(
    pairedCall(input, grades, reads, { fitted: m }).plates.map((p) => p.score),
    [0, 0, 0],
  );
  m.pair = { [`e7|${ids[2]}:0`]: 2, [`e8|${ids[1]}:0`]: 9, [`o${ids[0]}|${ids[1]}:0`]: 0.5 };
  // the table as the mod carries it: packed, then read back
  const carried = unpackFit(JSON.parse(JSON.stringify(packFit(m))));
  const c = pairedCall(input, grades, reads, { fitted: carried });
  assert.deepEqual([c.take, c.call, c.reroll], [3, `take ${names[2]}`, false]);
  assert.deepEqual(
    c.plates.map((p) => p.score),
    [0, 0.5, 2],
  );
  c.plates.forEach((p, i) => assert.deepEqual(p.rows.slice(2), ruled.plates[i].rows));
  // another enemy team: the pair term is gone and the owned-item term decides
  assert.equal(pairedCall(input, grades, { ...reads, enemies: [9] }, { fitted: carried }).take, 2);
  // the last input is the rule score above the best other card: with a weight on it alone, the rule score's order comes back
  const w = empty();
  w.w[PAIRED_FIT_INPUTS - 1] = 1;
  const s = ruled.plates.map((p) => p.score as number);
  const above = s.map((v, i) => v - Math.max(...s.filter((_, j) => j !== i)));
  assert.deepEqual(
    pairedCall(input, grades, reads, { fitted: w }).plates.map((p) => p.score),
    above.map((v) => Math.round(v * 100) / 100),
  );
});
