import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DraftMatch } from '../replays/read-match.ts';
import { type MarginBin, sharesUnder, smallestNear, tieMarginOf } from '../fit-tables.ts';
import { markWindow, metaPickOf } from '../qualifying-players.ts';
import { FIRST_TEST, MIN_NEW_MATCHES, PATCH, windowsOf } from '../sets.ts';

const match = (m: number, t: number): DraftMatch => ({ m, t, dur: 0, win: 0, tickRate: 64, tickAssumed: true, offset: 0, players: [] });
const bin = (under: number, sets: number, top: number): MarginBin => ({ under, sets, top });

test('the metadata: who qualifies in a window match (badge or win rate, and 10 earlier games on the hero) and the join on match and hero', () => {
  const win = [
    {
      m: 100,
      t: 0,
      dur: 0,
      win: 0,
      p: [
        [1, 11, 0, 0],
        [2, 12, 0, 1],
        [3, 13, 1, 2],
        [4, 14, 1, 3],
        [5, 15, 0, 4],
        [6, 15, 1, 5],
      ] as [number, number, number, number][],
    },
  ];
  const hs = {
    '1': { games: 10, wins: 2, heroes: { '11': [10] } },
    '2': { games: 100, wins: 55, heroes: { '12': [9, 90, 95, 120] } },
    '3': { games: 50, wins: 40, heroes: { '13': [9] } },
    '4': { games: 200, wins: 108, heroes: { '14': [30] } },
    '5': { games: 0, wins: 0, heroes: { '15': [30] } },
    '6': { games: 0, wins: 0, heroes: { '15': [30] } },
  };
  const badges: Record<number, number> = { 1: 70, 3: 70, 4: 69, 5: 90, 6: 90 };
  const marked = markWindow(win, hs, (a) => badges[a]);
  const row = (h: number, w: number) => ({ m: 100, h, w, p: [[30, 4000000000, 1] as [number, number, number]] });
  assert.deepEqual(metaPickOf(marked, row(11, 1)), { m: 100, h: 11, w: 1, e: [13, 14, 15], p: [[30, 4000000000, 0, 1]] });
  assert.equal((metaPickOf(marked, row(12, 1)) as { h: number }).h, 12);
  assert.equal(metaPickOf(marked, row(13, 0)), 'not qualifying');
  assert.equal(metaPickOf(marked, row(14, 0)), 'not qualifying');
  assert.equal(metaPickOf(marked, row(11, 0)), 'mismatch');
  assert.equal(metaPickOf(marked, row(15, 1)), null);
  assert.equal(metaPickOf(marked, { ...row(11, 1), m: 101 }), null);
});

test('the Fit window: matches from the patch on and below the first Test match; new matches join only at 300, less their newest fifth', () => {
  const old = [match(FIRST_TEST - 2, PATCH - 1), match(FIRST_TEST - 1, PATCH), match(FIRST_TEST, PATCH + 5)];
  const fresh = [match(FIRST_TEST + 10, PATCH + 9)];
  const late = (n: number): DraftMatch[] => [fresh[0], ...Array.from({ length: n }, (_, i) => match(FIRST_TEST + 1000 + i, PATCH + 100 + i))];
  const few = windowsOf(old, fresh, late(MIN_NEW_MATCHES - 1));
  assert.equal(few.withNew, false);
  assert.deepEqual(
    few.fit.map((d) => d.m),
    [FIRST_TEST - 1],
  );
  assert.equal(few.newTest.length, MIN_NEW_MATCHES - 1);
  assert.deepEqual(
    few.frozen.map((d) => d.m),
    [FIRST_TEST],
  );
  const many = windowsOf(old, fresh, late(MIN_NEW_MATCHES).reverse());
  assert.equal(many.withNew, true);
  assert.equal(many.fit.length, 1 + MIN_NEW_MATCHES * 0.8);
  assert.equal(many.newTest.length, MIN_NEW_MATCHES * 0.2);
  assert.ok(Math.min(...many.newTest.map((d) => d.m)) > Math.max(...many.fit.map((d) => d.m)));
  assert.ok(!many.fresher.some((d) => d.m === fresh[0].m));
});

test('the tie margin: the widest margin bin whose top card is kept within 2 SE of half the time, and never under the first', () => {
  assert.deepEqual(
    sharesUnder([bin(0.1, 400, 200), bin(0.2, 400, 240)]).map((x) => [x.under, x.sets, Math.round(x.share)]),
    [
      [0.1, 400, 50],
      [0.2, 800, 55],
    ],
  );
  assert.equal(tieMarginOf([bin(0.1, 400, 196), bin(0.2, 400, 208), bin(0.3, 400, 260), bin(0.4, 400, 260)]), 0.2);
  assert.equal(tieMarginOf([bin(0.1, 400, 240), bin(0.2, 400, 240)]), 0.1);
  assert.equal(tieMarginOf([bin(0.1, 400, 240), bin(0.2, 400, 200)]), 0.2);
  assert.equal(tieMarginOf([bin(0.1, 0, 0), bin(0.2, 100, 52)]), 0.2);
  assert.equal(tieMarginOf([0.1, 0.2, 0.3, 0.4, 0.5].map((u) => bin(u, 100, 52))), 0.5);
});

test('the pair scale: the smallest tried one within the slack of the best', () => {
  const tried = [0, 0.25, 0.5, 0.75, 1].map((scale, i) => ({ scale, y1: [69.0, 69.5, 69.72, 69.8, 69.6][i] }));
  assert.equal(smallestNear(tried, 0.1).scale, 0.5);
  assert.equal(smallestNear(tried, 0).scale, 0.75);
  assert.equal(smallestNear(tried, 1).scale, 0);
});
