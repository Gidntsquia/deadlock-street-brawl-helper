import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DraftMatch } from '../replays/read-match.ts';
import { clusterRate, type MarginBin, sharesUnder, tieMarginOf } from '../fit-tables.ts';
import { markWindow, metaPickOf } from '../qualifying-players.ts';
import { FIRST_TEST, PATCH, windowsOf } from '../sets.ts';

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

test('the Fit window: matches from the patch on and below the first Test match; new matches are New Test however many there are', () => {
  const old = [match(FIRST_TEST - 2, PATCH - 1), match(FIRST_TEST - 1, PATCH), match(FIRST_TEST, PATCH + 5)];
  const fresh = [match(FIRST_TEST + 10, PATCH + 9)];
  const late = [fresh[0], ...Array.from({ length: 400 }, (_, i) => match(FIRST_TEST + 1000 + i, PATCH + 100 + i))].reverse();
  const w = windowsOf(old, fresh, late);
  assert.deepEqual(
    w.fit.map((d) => d.m),
    [FIRST_TEST - 1],
  );
  assert.deepEqual(
    w.frozen.map((d) => d.m),
    [FIRST_TEST],
  );
  assert.equal(w.newTest.length, 400);
  assert.equal(w.newTest[0].m, FIRST_TEST + 1000);
  assert.ok(!w.newTest.some((d) => d.m === fresh[0].m));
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

test('a rate over sets with its match-cluster SE: no spread when every match has the same share', () => {
  const same = clusterRate([1, 2, 3, 4].flatMap((m) => [1, 0].map((v) => ({ m, v }))));
  assert.deepEqual([same.value, same.se, same.sets, same.matches], [50, 0, 8, 4]);
  const spread = clusterRate([1, 2, 3, 4].flatMap((m) => [m % 2, m % 2].map((v) => ({ m, v }))));
  assert.equal(spread.value, 50);
  assert.ok(spread.se > 10);
  assert.deepEqual(clusterRate([]), { value: 0, se: 0, sets: 0, matches: 0 });
});
