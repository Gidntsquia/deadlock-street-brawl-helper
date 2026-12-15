import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agreed, clusterRate, hitOfSet, pairedGain, slicesText, type RerollScore, type SetScore } from '../loop-stats.ts';

const set = (row: number, m: number, hit: number, round = 1): SetScore => ({ row, m, hit, margin: 0.2, round, hero: 7, tier: 3, enhanced: 0, loss: 0.5 });
const reroll = (row: number, called: number, rerolled: number): RerollScore => ({ row, m: row, round: 2, rerolled, called });

test('a rate over sets with its match-cluster SE: no spread when every match has the same share', () => {
  const same = clusterRate([1, 2, 3, 4].flatMap((m) => [1, 0].map((v) => ({ m, v }))));
  assert.deepEqual([same.value, same.se, same.sets, same.matches], [50, 0, 8, 4]);
  const spread = clusterRate([1, 2, 3, 4].flatMap((m) => [m % 2, m % 2].map((v) => ({ m, v }))));
  assert.equal(spread.value, 50);
  assert.ok(spread.se > 10);
  assert.deepEqual(clusterRate([]), { value: 0, se: 0, sets: 0, matches: 0 });
});

test('a paired gain compares the same rows only', () => {
  const ref = [set(1, 10, 0), set(2, 10, 1), set(3, 11, 0), set(4, 11, 1)];
  const now = [set(1, 10, 1), set(2, 10, 1), set(3, 11, 1), set(4, 11, 1), set(9, 12, 0)];
  const g = pairedGain(now, ref, hitOfSet);
  assert.deepEqual([g.value, g.sets, g.matches, g.se], [50, 4, 2, 0]);
  assert.equal(pairedGain(now, [], hitOfSet).sets, 0);
});

test('re-roll agreement is the call matching what the player did, and the slices name every group with its set count', () => {
  assert.deepEqual([reroll(1, 1, 1), reroll(2, 0, 1), reroll(3, 0, 0)].map(agreed), [1, 0, 1]);
  const now = { y1: [set(1, 10, 1), set(2, 11, 0, 3)], rerolls: [reroll(1, 1, 1), reroll(2, 1, 0)] };
  const text = slicesText(now, { y1: [set(1, 10, 0)], rerolls: [] }, () => 'Abrams');
  assert.match(text, /\| 3 \| 1 \| 0\.00 \| 0\.00 \| \+0\.00 \(SE 0\.00\) \|/);
  assert.match(text, /\| 1 \| 1 \| 100\.00 \| 0\.00 \| \+100\.00 \(SE 0\.00\) \|/);
  assert.match(text, /\| Abrams \| 2 \| 50\.00 /);
  assert.match(text, /\| 0\.1 to 0\.3 \| 2 \|/);
  assert.match(text, /\| re-rolled \| 1 \| 100\.00 /);
  assert.match(
    slicesText(now, null, () => 'Abrams'),
    /\| none \|/,
  );
});
