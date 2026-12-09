import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ENH, MIN_HELD, bestByRank, blocksOf, change, keeps, makeBoot, measure, pearson, ranks, rowsBuilder, type Block, type Numbers } from '../measure.ts';

/** A made-up block of one hero: players (match, won, items in the order taken), one group per list, and M5's sets. */
function blockFrom(I: number, players: { m: number; w: number; items: number[] }[], groups: number[][], sets: number[][]): Block {
  const ids = Array.from({ length: I }, (_, i) => 100 + i);
  const pOff = [0];
  const pItem: number[] = [];
  const wins = new Float64Array(I);
  const picks = new Float64Array(I);
  for (const p of players) {
    for (const i of p.items) {
      pItem.push(i);
      picks[i]++;
      wins[i] += p.w;
    }
    pOff.push(pItem.length);
  }
  const valid = Uint8Array.from(picks, (x) => (x >= MIN_HELD ? 1 : 0));
  const groupOf = new Int32Array(I).fill(-1);
  groups.forEach((g, k) => g.forEach((i) => (groupOf[i] = k)));
  return {
    name: 'test',
    ids,
    itemIx: new Map(ids.map((id, i) => [id, i])),
    I,
    heroes: [1],
    H: 1,
    M: Math.max(...players.map((p) => p.m)) + 1,
    P: players.length,
    pMatch: Int32Array.from(players.map((p) => p.m)),
    pHero: new Int32Array(players.length),
    pWin: Uint8Array.from(players.map((p) => p.w)),
    pOff: Int32Array.from(pOff),
    pItem: Uint16Array.from(pItem),
    wins,
    picks,
    heroRows: Float64Array.of(players.length),
    valid,
    groupOf,
    groups: groups.map((items) => ({ h: 0, tier: 1, items })),
    setHero: new Int32Array(sets.length),
    setCard: Int32Array.from(sets.flat()),
    setOk: Uint8Array.from(sets, (s) => (s.every((i) => valid[i]) ? 1 : 0)),
  };
}

// 60 matches of 4 against 4; in 40 the winners took these sets of items, in 20 the losers did
const strong = [
  [0, 2, 3],
  [1, 2, 4],
  [0, 3, 5],
  [1, 4, 5],
];
const weak = [
  [2, 3, 4],
  [3, 4, 5],
  [2, 5, 0],
  [1, 3, 4],
];
const players: { m: number; w: number; items: number[] }[] = [];
for (let m = 0; m < 60; m++) {
  const swap = m >= 40;
  for (const items of strong) players.push({ m, w: swap ? 0 : 1, items });
  for (const items of weak) players.push({ m, w: swap ? 1 : 0, items });
}
const sets = [
  [0, 2, 5],
  [1, 3, 4],
  [0, 1, 2],
];
const block = blockFrom(6, players, [[0, 1, 2, 3, 4, 5]], sets);
const boot = makeBoot(block, 30, 1);
const score = Float64Array.of(6, 5, 4, 3, 2, 1);

test('M1 and the top-third rate are the win rates of picks in and out of the top third of the group', () => {
  const r = measure(block, boot, score);
  // top third: items 0 and 1. Winners' picks of them: 4 a match in 40 matches, 2 in 20; 6 picks a match
  const top = (40 * 4 + 20 * 2) / (60 * 6);
  const rest = (40 * 8 + 20 * 10) / (60 * 18);
  assert.ok(Math.abs(r.value.top - 100 * top) < 1e-9);
  assert.ok(Math.abs(r.value.m1 - 100 * (top - rest)) < 1e-9);
  assert.ok(r.se.m1 > 0 && Number.isFinite(r.se.m1));
});

test('M3 is the share of matches won by the team whose players rank higher on average', () => {
  // the players who took the strong sets average 0.5 of the way up, the others 0.4: they win 40 of 60
  const r = measure(block, boot, score);
  assert.ok(Math.abs(r.value.m3 - (100 * 40) / 60) < 1e-9);
  // a score that ranks the items the other way round picks the other team
  const back = measure(block, boot, Float64Array.of(1, 2, 3, 4, 5, 6));
  assert.ok(Math.abs(back.value.m3 - (100 * 20) / 60) < 1e-9);
});

test('M5 is the held-out rate of the card the score ranks first minus the set mean; M6 the rank correlation in the group', () => {
  const rate = Array.from(block.wins, (w, i) => w / block.picks[i]);
  const r = measure(block, boot, score);
  const gain = (top: number, s: number[]): number => rate[top] - (rate[s[0]] + rate[s[1]] + rate[s[2]]) / 3;
  const want = (100 * (gain(0, sets[0]) + gain(1, sets[1]) + gain(0, sets[2]))) / 3;
  assert.ok(Math.abs(r.value.m5 - want) < 1e-9);
  assert.ok(Math.abs(r.value.m6 - pearson(ranks(score), ranks(rate))) < 1e-9);
  // the block's own rates rank perfectly
  const hind = measure(block, boot, Float64Array.from(rate));
  assert.ok(Math.abs(hind.value.m6 - 1) < 1e-9);
  assert.ok(hind.value.m5 >= r.value.m5);
});

test('a pair row ranks each pick with the items held before it', () => {
  // item 3 after item 2: a big lift lifts it into the top third for those picks only
  const lifts = new Float32Array(36);
  lifts[3 * 6 + 2] = 1;
  const plain = measure(block, boot, score);
  const paired = measure(block, boot, score, { weight: 1, lifts: [lifts] });
  // the picks of 3 after 2: strong [0, 2, 3] (won in 40 matches) and weak [2, 3, 4] (won in 20)
  const top = (40 * 4 + 20 * 2 + 40 + 20) / (60 * 8);
  assert.ok(Math.abs(paired.value.top - 100 * top) < 1e-9);
  // the boost lifts both teams' means here (0.55 against 0.43, from 0.5 against 0.4): the same team ranks higher
  assert.equal(paired.value.m3, plain.value.m3);
  // M5 and M6 score a card with nothing owned
  assert.equal(paired.value.m5, plain.value.m5);
  assert.equal(paired.value.m6, plain.value.m6);
});

test('a change is paired over the same resamples, and the keep rule needs 3 rises past 2 SE and no fall past 2 SE', () => {
  const r = measure(block, boot, score);
  const same = change(r, r);
  for (const k of ['m1', 'm3', 'm5', 'm6'] as const) assert.equal(same.se[k], 0);
  const n = (m1: number, m3: number, m5: number, m6: number): Numbers => ({ m1, m3, m5, m6, top: 0 });
  const se = n(1, 1, 1, 1);
  assert.equal(keeps({ value: n(3, 3, 3, 0), se }), true);
  assert.equal(keeps({ value: n(3, 3, 3, -2.5), se }), false);
  assert.equal(keeps({ value: n(3, 3, 1, 0), se }), false);
  assert.equal(keeps({ value: n(3, 3, 3, 3), se }), true);
});

test('the setting with the lowest mean rank over the 4 numbers is kept, the earlier one on a tie', () => {
  const n = (m1: number, m3: number, m5: number, m6: number): Numbers => ({ m1, m3, m5, m6, top: 0 });
  assert.equal(bestByRank([n(1, 1, 1, 1), n(2, 2, 0, 0), n(2, 2, 2, 2)]).best, 2);
  assert.equal(bestByRank([n(1, 1, 1, 1), n(2, 2, 2, 2), n(2, 2, 2, 2)]).best, 1);
  assert.equal(bestByRank([n(2, 0, 2, 0), n(0, 2, 0, 2)]).best, 0);
});

test('rows keep the first copy of each draft item, mark it enhanced at upgrade bits 3, and drop rows with none', () => {
  const b = rowsBuilder([10, 20, 30]);
  b.add('{"m":5,"h":1,"w":1,"t":100,"p":[[1,20,3],[2,99,1],[3,20,7],[4,10,1]]}');
  b.add('{"m":5,"h":2,"w":0,"t":100,"p":[[1,99,1]]}');
  b.add('{"m":7,"h":3,"w":0,"t":200,"p":[[1,30,1]]}');
  const r = b.done();
  assert.equal(r.n, 2);
  assert.equal(r.matches, 2);
  assert.deepEqual([...r.pick], [1 | ENH, 0, 2]);
  assert.deepEqual([...r.off], [0, 2, 3]);
  assert.deepEqual([...r.match], [0, 1]);
  assert.deepEqual([...r.win], [1, 0]);
});

test('blocks run from midnight to midnight Eastern time', () => {
  const at = (iso: string): number => Date.parse(iso) / 1000;
  const b = rowsBuilder([10]);
  const times = [
    '2026-11-25T04:59:59Z',
    '2026-11-25T05:00:00Z',
    '2026-12-03T04:59:59Z',
    '2026-12-03T05:00:00Z',
    '2026-12-09T04:59:59Z',
    '2026-12-09T05:00:00Z',
  ];
  times.forEach((iso, i) => b.add(JSON.stringify({ m: i, h: 1, w: 0, t: at(iso), p: [[1, 10, 1]] })));
  assert.deepEqual([...blocksOf(b.done())], [-1, 0, 0, 1, 2, -1]);
});
