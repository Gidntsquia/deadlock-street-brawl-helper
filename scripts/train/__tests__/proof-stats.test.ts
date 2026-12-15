import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calibration, hitOfPacked, marginOf, rerollAgreement, sampleOf, sharesOf, SLICES, type Packed, type ProofSet } from '../proof-stats.ts';

const card = (enhanced: boolean): ProofSet['cards'][number] => ({ active: false, slot: 'weapon', tier: 2, enhanced });
const set = (kept: number, rerolled = false): ProofSet => ({ m: 1, round: 3, rerolls: 1, rerolled, kept, cards: [card(true), card(false)] });

test('a packed call: the kept card among the tied cards is a hit, the second card counts only for either-card', () => {
  const call: Packed = [[0], 1, 0, [120, 100]];
  assert.deepEqual(hitOfPacked(call, 0), { y1: true, either: true });
  assert.deepEqual(hitOfPacked(call, 1), { y1: false, either: true });
  assert.deepEqual(hitOfPacked([[0], -1, 0, [120, 100]], 1), { y1: false, either: false });
});

test('the margin is the gap of the two best scores in points, and the slices read it and the signs', () => {
  assert.ok(Math.abs(marginOf([[2], -1, 0, [-50, 10, 55]]) - 0.45) < 1e-9);
  assert.equal(marginOf([[0], -1, 0, [10]]), Infinity);
  assert.deepEqual(
    SLICES.map((s) => s.has([[1], -1, 0, [-50, -10]])),
    [true, true],
  );
  assert.deepEqual(
    SLICES.map((s) => s.has([[1], -1, 0, [-50, 10]])),
    [false, false],
  );
});

test('predicted shares are the softmax of the scores, and calibration sets them beside the kept share per group', () => {
  const p = sharesOf([100, 0]);
  assert.ok(Math.abs(p[0] - 1 / (1 + Math.exp(-1))) < 1e-12);
  assert.ok(Math.abs(p[0] + p[1] - 1) < 1e-12);
  const rows = calibration(
    [set(0), set(0), set(1), set(-1)],
    [
      [[0], -1, 0, [100, 0]],
      [[0], -1, 0, [100, 0]],
      [[0], -1, 0, [100, 0]],
      [[0], -1, 0, [100, 0]],
    ],
  );
  const yes = rows.find((r) => r.group === 'Enhanced: yes');
  assert.ok(yes);
  assert.equal(yes.offers, 3);
  assert.ok(Math.abs(yes.predicted - 100 * p[0]) < 1e-9);
  assert.ok(Math.abs(yes.kept - 200 / 3) < 1e-9);
  assert.deepEqual(
    rows.map((r) => r.group.split(':')[0]).filter((g, i, a) => a.indexOf(g) === i),
    ['Activation', 'Slot', 'Tier', 'Round', 'Enhanced'],
  );
});

test('re-roll agreement counts a call that matches what the player did, and the sample is seeded', () => {
  const sets = [set(-1, true), set(0), set(0), set(-1, true)];
  const calls: (Packed | null)[] = [[[0], -1, 1, [1, 0]], [[0], -1, 0, [1, 0]], [[0], -1, 1, [1, 0]], null];
  assert.deepEqual(rerollAgreement(sets, calls, [0, 1, 2, 3]), { sets: 4, rerolled: 2, called: 2, agree: 2 });
  const from = Array.from({ length: 50 }, (_, i) => i);
  assert.deepEqual(sampleOf(from, 10, 14), sampleOf(from, 10, 14));
  assert.notDeepEqual(sampleOf(from, 10, 14), sampleOf(from, 10, 15));
  assert.equal(new Set(sampleOf(from, 10, 14)).size, 10);
});
