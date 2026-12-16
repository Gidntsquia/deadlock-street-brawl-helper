import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fullData } from '../../build/bundle-data.ts';
import { creditSets, type DraftSet, type Purchase } from '../replays/read-match.ts';
import { repairSets } from '../replays/repair.ts';
import { gameFactsOf, rowsOf } from '../sets.ts';

const g = gameFactsOf(fullData());
const MAGIC_CARPET = 2800629741;
const MYSTIC_REVERB = 3577481646;
const EXTRA_REGEN = 2829638276;
const EXTRA_SPIRIT = 968099481;
const BOUNDLESS_SPIRIT = 2519598785;
const RATE = 64;
const CLOSE_S = 100;

const set = (o: number[]): DraftSet => ({
  r: 3,
  rr: 1,
  id: 73,
  o,
  rare: [false, false, false],
  ub: [2, 2, 2],
  t0: (CLOSE_S - 4) * RATE,
  t1: CLOSE_S * RATE,
  s: 4,
  z: false,
  choice: 3,
  round: 3,
  credit: 0,
  kept: null,
  kt: null,
  rer: 'no',
});

function repaired(o: number[], items: Purchase[]): DraftSet {
  const sets = [set(o)];
  creditSets(sets, items, 0, RATE);
  repairSets(sets, items, (t) => t / RATE, 10, g);
  return sets[0];
}

test('a bonus id in an option slot goes back to the main item bought at the close with its owned part used up', () => {
  const s = repaired(
    [MAGIC_CARPET, EXTRA_REGEN, MYSTIC_REVERB],
    [
      [37, EXTRA_SPIRIT, CLOSE_S, 0],
      [CLOSE_S, EXTRA_REGEN, 0, 0],
      [CLOSE_S, BOUNDLESS_SPIRIT, 0, 0],
    ],
  );
  assert.deepEqual(s.o, [MAGIC_CARPET, BOUNDLESS_SPIRIT, MYSTIC_REVERB]);
  assert.deepEqual(s.bonus, [0, EXTRA_REGEN, 0]);
  assert.deepEqual([s.kept, s.kt, s.fix, s.bad], [BOUNDLESS_SPIRIT, CLOSE_S, 'bought', undefined]);
});

test('with another card kept, the bonus slot becomes the one set-tier item that has an owned part of the bonus tier', () => {
  const s = repaired(
    [MAGIC_CARPET, EXTRA_REGEN, MYSTIC_REVERB],
    [
      [37, EXTRA_SPIRIT, 0, 0],
      [CLOSE_S, MAGIC_CARPET, 0, 0],
    ],
  );
  const mains = g.shop.filter((m) => g.tier(m) >= 4 && g.parts(m).includes(EXTRA_SPIRIT));
  if (mains.length === 1) assert.deepEqual([s.o[1], s.fix, s.kept], [mains[0], 'part', MAGIC_CARPET]);
  else assert.equal(s.bad, 'tier spread');
});

test('a re-rolled set with a bonus id stays marked and is left out of the rows', () => {
  const s = repaired([MAGIC_CARPET, EXTRA_REGEN, MYSTIC_REVERB], [[37, EXTRA_SPIRIT, 0, 0]]);
  assert.deepEqual([s.o[1], s.bad], [EXTRA_REGEN, 'tier spread']);
  const player = { acc: 0, hero: 12, team: 0, won: true, qual: true, out: null, rounds: 3, items: [], sets: [s] };
  const match = { m: 1, t: 0, dur: 0, win: 0, tickRate: RATE, tickAssumed: false, offset: 0, players: [player] };
  assert.equal(rowsOf(match as never, g).length, 0);
});

test('a hidden card is filled from the unshown set-tier buy at the close; without one the set is dropped', () => {
  const filled = repaired([MAGIC_CARPET, 0, MYSTIC_REVERB], [[CLOSE_S + 2, BOUNDLESS_SPIRIT, 0, 0]]);
  assert.deepEqual([filled.o[1], filled.kept, filled.fix, filled.bad], [BOUNDLESS_SPIRIT, BOUNDLESS_SPIRIT, 'filled', undefined]);
  const late = repaired([MAGIC_CARPET, 0, MYSTIC_REVERB], [[CLOSE_S + 8, BOUNDLESS_SPIRIT, 0, 0]]);
  assert.deepEqual([late.o[1], late.bad], [0, 'zero slot']);
});
