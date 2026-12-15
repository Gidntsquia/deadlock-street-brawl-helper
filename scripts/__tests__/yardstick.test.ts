import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Call, Plate } from '../../src/draft/types.ts';
import { scored } from '../train/yardstick.ts';
import { firstCard, hitOf } from '../train/yardstick-quick.ts';

/** A made-up call: plates with these scores, the take the best by score (the earlier slot on a tie), the close call `tie`. */
const madeCall = (ids: number[], scores: (number | null)[], tie = 0, reroll = false): Call => {
  const plates = ids.map((id, k) => ({ slot: k + 1, name: `card ${id}`, itemId: id, score: scores[k], notes: [], rows: [] }) as unknown as Plate);
  let best = -1;
  scores.forEach((x, k) => {
    if (x !== null && (best < 0 || x > (scores[best] as number))) best = k;
  });
  return { plates, take: reroll ? 0 : best + 1, reroll, call: reroll ? 're-roll' : `take card ${ids[best]}`, tie, gain: null, hold: null, chance: null };
};

test('a made-up tie for first holding the kept card scores a hit; a card 0.01 behind does not', () => {
  // 20 ties the taken card 10 at 2 decimals (2.304 and 2.3 are both 2.30)
  const tie = firstCard(madeCall([10, 20, 30], [2.304, 2.3, 1]));
  assert.deepEqual(tie, { tied: [10, 20], second: null });
  assert.ok(tie);
  assert.deepEqual(hitOf(tie, 20), { y1: true, either: true });
  // 0.01 behind is no tie: a miss on Y1, and either card only through the close call
  const behind = firstCard(madeCall([10, 20, 30], [2.31, 2.3, 1]));
  assert.deepEqual(behind?.tied, [10]);
  assert.ok(behind);
  assert.deepEqual(hitOf(behind, 20), { y1: false, either: false });
  const close = firstCard(madeCall([10, 20, 30], [2.31, 2.3, 1], 2));
  assert.ok(close);
  assert.deepEqual(hitOf(close, 20), { y1: false, either: true });
  // a three-way tie holds every card; on a re-roll call the best scored card is first
  assert.deepEqual(firstCard(madeCall([10, 20, 30], [1, 1, 1]))?.tied, [10, 20, 30]);
  assert.deepEqual(firstCard(madeCall([10, 20, 30], [1, 3, 2], 0, true))?.tied, [20]);
  // an unread card has no score and never ties
  assert.deepEqual(firstCard(madeCall([10, 20, 30], [2, null, 2]))?.tied, [10, 30]);
});

test('the rates and their SEs: whole matches resampled, seeded, no SE when every set agrees', () => {
  const hits = [];
  for (let m = 1; m <= 20; m++) for (let k = 0; k < 3; k++) hits.push({ m, y1: (m + k) % 2 === 1, either: true });
  const s = scored(hits);
  assert.deepEqual(s, scored(hits));
  assert.equal(s.sets, 60);
  assert.equal(s.matches, 20);
  assert.equal(s.y1.value, 50);
  assert.ok(s.y1.se > 0);
  assert.deepEqual(s.either, { value: 100, se: 0 });
});
