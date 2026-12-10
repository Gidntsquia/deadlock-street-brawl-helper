import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Call, Plate, Reads } from '../../src/draft/core.ts';
import { fullData } from '../slim.ts';
import { readMatch, type DemoRow, type DraftMatch, type DraftPlayer, type DraftSet, type MetaPlayer } from '../train/drafts.ts';
import {
  bootstrap,
  countOf,
  gameFactsOf,
  highGap,
  highOrder,
  marginFor,
  pairCount,
  readsOf,
  rowsOf,
  sharesOf,
  splitMatches,
  tokensOf,
  within,
  yardstick,
  type GameFacts,
  type Scored,
  type SetRow,
} from '../train/yardstick.ts';

const FIX = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'match-149525546.json'), 'utf8')) as {
  match: number;
  win: number;
  rows: DemoRow[];
  players: { hero: number; team: number; slot: number; items: [number, number, number, number][] }[];
};
const players: MetaPlayer[] = FIX.players.map((p) => ({ acc: 0, ...p }));
const real = gameFactsOf(fullData());
const fixture = (): DraftMatch =>
  readMatch({ m: FIX.match, t: 0, dur: 0, win: FIX.win }, players, FIX.rows, () => ({ badge: 80, games: 0, wins: 0, earlier: 20 }), real.draftable);

test('a set as 0.5.8 reads it: round, choice, owned items bought before it opened, re-rolls left, the other team (R8)', () => {
  const rows = rowsOf(fixture(), real).filter((r) => r.hero === 72);
  assert.deepEqual(
    rows.map((r) => [r.round, r.choice]),
    [
      [2, 2],
      [2, 3],
      [3, 2],
      [3, 3],
      [4, 2],
      [4, 3],
    ],
  );
  // R14: bought before the set's first tick. Round 2 choice 2 opened after the choice-1 card (bought at 293 s); its own
  // kept card was bought at 297 s, 0.4 s after choice 3 opened (296.6 s), so it is owned only from round 3 on
  assert.ok(rows[0].owned.includes(2463960640));
  assert.ok(!rows[0].owned.includes(2095565695));
  assert.ok(!rows[1].owned.includes(2095565695));
  assert.ok(rows[2].owned.includes(2095565695));
  assert.equal(rows[0].enemies.length, 4);
  const team = (h: number) => FIX.players.find((p) => p.hero === h)!.team;
  assert.ok(rows[0].enemies.every((h) => team(h) !== team(72)));
  assert.ok(rows.every((r) => r.rerolls === real.rerollsPerRound[r.round - 1]));
  // a set with an empty slot shows two cards
  assert.deepEqual(
    rows[5].cards.map((c) => c.id),
    [1152158042, 951866250],
  );
  const reads = readsOf(rows[1], real) as Reads;
  assert.deepEqual(Object.keys(reads).sort(), ['cards', 'choice', 'enemies', 'hero', 'owned', 'ownedEnhanced', 'rerolls', 'round', 'seq']);
  assert.equal(reads.round, 2);
  assert.equal(reads.choice, 3);
  assert.deepEqual(reads.owned, rows[1].owned);
  assert.ok(reads.cards.every((c) => typeof c.name === 'string' && c.name.length > 0));
});

test('a re-roll used earlier in the round leaves one fewer for the next sets', () => {
  const rows = rowsOf(fixture(), real).filter((r) => r.hero === 87 && r.round === 3);
  const n = real.rerollsPerRound[2];
  assert.deepEqual(
    rows.map((r) => [r.rer, r.kept === null, r.rerolls]),
    [
      ['yes', true, n],
      ['no', false, n - 1],
      ['no', false, n - 1],
    ],
  );
});

test('the model tokens: ability points by bar and tier, plain draftable items', () => {
  const bar = [500, 600];
  assert.deepEqual(
    tokensOf(
      bar,
      [
        [1, 600, 0, 3],
        [2, 777, 0, 1],
        [3, 600, 0, 7],
        [4, 888, 0, 3],
      ],
      () => true,
    ),
    [-4, 777, -5],
  );
});

test('Fit holds the older 70% of matches by id, Test the newer', () => {
  const s = splitMatches([5, 1, 9, 3, 7, 2, 8, 4, 6, 10]);
  assert.deepEqual([...s.fit], [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual([...s.test], [8, 9, 10]);
});

const row = (hero: number, cards: [number, boolean][], kept: number | null, m = 1, won = true): SetRow => ({
  m,
  hero,
  won,
  round: 1,
  choice: 1,
  rerolls: 0,
  enemies: [],
  owned: [],
  ownedEnhanced: [],
  seq: [],
  cards: cards.map(([id, enhanced]) => ({ id, enhanced })),
  kept,
  rer: 'no',
  s: 1,
});
const plain = (...ids: number[]): [number, boolean][] => ids.map((id) => [id, false]);

test('a card scores kept over offered in the hero own sets, an enhanced copy apart; no other hero enters (R1, R2)', () => {
  const rows = [
    row(1, plain(10, 20, 30), 10),
    row(1, plain(10, 20, 30), 20),
    row(1, plain(30, 10, 40), 10),
    row(
      1,
      [
        [10, true],
        [20, false],
        [50, false],
      ],
      20,
    ),
    row(1, plain(10, 20, 30), null),
    // another hero keeps card 30 every time: hero 1's counts do not move
    row(2, plain(10, 20, 30), 30),
    row(2, plain(10, 20, 30), 30),
  ];
  const sh = sharesOf(rows);
  // by hand from the rows above (the kept-unknown set does not count)
  assert.deepEqual(countOf(sh, 1, { id: 10, enhanced: false }), [2, 3]);
  assert.deepEqual(countOf(sh, 1, { id: 10, enhanced: true }), [0, 1]);
  assert.deepEqual(countOf(sh, 1, { id: 20, enhanced: false }), [2, 3]);
  assert.deepEqual(countOf(sh, 1, { id: 30, enhanced: false }), [0, 3]);
  assert.deepEqual(countOf(sh, 2, { id: 30, enhanced: false }), [2, 2]);
  assert.deepEqual(countOf(sh, 1, { id: 99, enhanced: false }), [0, 0]);
  const o = highOrder(sh, 1, [
    { id: 30, enhanced: false },
    { id: 10, enhanced: true },
    { id: 20, enhanced: false },
  ]);
  assert.deepEqual(
    o.map((c) => [c.slot, c.share, c.offers]),
    [
      [3, 2 / 3, 3],
      [1, 0, 3],
      [2, 0, 1],
    ],
  );
});

test('a card never offered to the hero ranks last; ties go to more offers, then the earlier slot', () => {
  const sh = sharesOf([row(1, plain(1, 2, 3), 1), row(1, plain(1, 2, 3), 2), row(1, plain(4, 5, 6), 4), row(1, plain(3, 5, 7), 3)]);
  // 1: 1 of 2, 2: 1 of 2, 3: 1 of 3, 4: 1 of 1, 5: 0 of 2, 6: 0 of 1, 8 never offered
  const order = (...ids: number[]) =>
    highOrder(
      sh,
      1,
      ids.map((id) => ({ id, enhanced: false })),
    ).map((c) => c.id);
  assert.deepEqual(order(8, 6, 5), [5, 6, 8]);
  assert.deepEqual(order(2, 1, 3), [2, 1, 3]);
  assert.deepEqual(order(3, 4, 8), [4, 3, 8]);
  assert.deepEqual(order(8, 9, 2), [2, 8, 9]);
  // the gap to the second card: two never offered are level, a never offered second is out of any margin
  const gap = (...ids: number[]) =>
    highGap(
      highOrder(
        sh,
        1,
        ids.map((id) => ({ id, enhanced: false })),
      ),
    );
  assert.equal(gap(8, 9, 2), Infinity);
  assert.equal(gap(8, 9), 0);
  assert.equal(gap(3, 5), 1 / 3);
});

test('the margin: the smallest that names a second card on at least the wanted count of sets, ties included (R5)', () => {
  const gaps = [0.3, Infinity, 0.1, 0.1, 0, 0.5];
  assert.equal(marginFor(gaps, 1), 0);
  assert.equal(marginFor(gaps, 3), 0.1);
  assert.equal(marginFor(gaps, 4), 0.3);
  assert.equal(marginFor(gaps, 9), 0.5);
  assert.equal(marginFor(gaps, 0), 0);
  assert.equal(gaps.filter((g) => within(g, marginFor(gaps, 2))).length, 3);
  assert.ok(within(0.1 + 0.2 - 0.2, 0.1));
});

test('the bootstrap: the same matches drawn for every scorer, so the difference has its own SE; seeded', () => {
  const a: Scored[] = [];
  const b: Scored[] = [];
  for (let m = 1; m <= 20; m++)
    for (let k = 0; k < 3; k++) {
      const hit = (m + k) % 2;
      a.push({ m, y1: hit, ec: hit, y2: hit, won: m % 3 === 0 });
      b.push({ m, y1: hit, ec: 1, y2: hit, won: m % 3 === 0 });
    }
  const r = bootstrap([a, b], [1, 0], 200, 3);
  assert.deepEqual(r, bootstrap([a, b], [1, 0], 200, 3));
  assert.equal(r.rows[0].y1, 50);
  assert.equal(r.rows[1].ec, 100);
  assert.equal(r.diff.ec, 50);
  // the same Y1 on every set: the paired difference never moves, while each row's own Y1 does
  assert.equal(r.diff.y1, 0);
  assert.equal(r.diff.y1se, 0);
  assert.ok((r.rows[0].y1se ?? 0) > 0);
});

test('the card pairs: sets offering both, and what was kept', () => {
  const rows = [
    row(85, plain(1, 2, 3), 1),
    row(85, plain(2, 1, 4), 2, 9),
    row(85, plain(1, 2, 5), 5),
    row(85, plain(1, 2, 6), null),
    row(85, plain(1, 3, 6), 1),
  ];
  rows[3].rer = 'yes';
  assert.deepEqual(pairCount(rows, [1, 2], ['A', 'B'], new Set([9])), {
    cards: ['A', 'B'],
    sets: 4,
    fit: 3,
    test: 1,
    kept: [1, 1],
    other: 1,
    unknown: 0,
    rerolled: 1,
  });
});

/** A made-up match id m with one qualifying player per hero, each with one set of three plain cards and a kept card. */
const draftMatch = (m: number, sets: { hero: number; o: number[]; kept: number; won: boolean }[]): DraftMatch => ({
  m,
  t: 0,
  dur: 0,
  win: 0,
  tickRate: 64,
  tickAssumed: true,
  offset: 0,
  players: sets.map(({ hero, o, kept, won }, i): DraftPlayer => ({
    acc: hero,
    hero,
    team: i % 2,
    won,
    badge: 80,
    games: 0,
    wins: 0,
    earlier: 20,
    marks: { badge: true, wr: false },
    high: true,
    qual: true,
    pawn: i,
    out: null,
    rounds: 1,
    items: [],
    sets: [
      {
        r: 1,
        rr: 3,
        id: 1,
        o,
        rare: [false, false, false],
        ub: [2, 2, 2],
        t0: 64,
        t1: 128,
        s: 1,
        z: false,
        choice: 1,
        round: 1,
        credit: 1,
        kept,
        kt: 2,
        rer: 'no',
      } satisfies DraftSet,
    ],
  })),
});

test('the three rows on made-up matches: Y1, either card and Y2 by hand (R3 to R7)', () => {
  const g: GameFacts = { name: (id) => `card ${id}`, draftable: () => true, bar: () => [], rerollsPerRound: [1, 1, 1, 1, 1] };
  const ds: DraftMatch[] = [];
  // Fit, matches 1 to 7: hero 1 keeps card 20 five times and card 10 twice; hero 2 keeps card 30 every time
  for (let m = 1; m <= 7; m++)
    ds.push(
      draftMatch(m, [
        { hero: 1, o: [10, 20, 30], kept: m <= 5 ? 20 : 10, won: true },
        { hero: 2, o: [10, 20, 30], kept: 30, won: true },
      ]),
    );
  // Test, matches 8 to 10: hero 1 keeps 20, 10, 30 and wins, wins, loses
  ds.push(draftMatch(8, [{ hero: 1, o: [10, 20, 30], kept: 20, won: true }]));
  ds.push(draftMatch(9, [{ hero: 1, o: [10, 20, 30], kept: 10, won: true }]));
  ds.push(draftMatch(10, [{ hero: 1, o: [10, 20, 30], kept: 30, won: false }]));
  // a stand-in for 0.5.8: take slot 1; the second card (slot 2) named on match 8's set only, by its owned list
  const seen: Reads[] = [];
  const score = (r: Reads): Call => {
    seen.push(r);
    const plates = r.cards.map((c, k) => ({ slot: k + 1, name: c.name, itemId: Number(c.name.slice(5)), score: 3 - k }) as unknown as Plate);
    return { plates, take: 1, reroll: false, call: `take ${r.cards[0].name}`, tie: r.owned.length ? 0 : 2, gain: null, hold: null, chance: null };
  };
  ds[8].players[0].items = [[0.5, 77, 0, 0]];
  ds[9].players[0].items = [[0.5, 77, 0, 0]];
  const y = yardstick(
    ds,
    g,
    score,
    () => null,
    () => null,
  );
  assert.equal(y.sets.test, 3);
  assert.equal(y.sets.fit, 14);
  assert.equal(y.unread, 0);
  const [rnd, v058, high] = y.rows;
  // hero 1's own Fit counts put card 20 (5 of 7) first and 10 (2 of 7) second; pooled with hero 2, card 30 would lead
  assert.deepEqual(y.shares['1'], { '10:0': [2, 7], '20:0': [5, 7], '30:0': [0, 7] });
  // 0.5.8 names a second card on 1 Test set; the high-elo row's margin is the smallest giving 1: its gap of 3/7, on all 3
  assert.equal(v058.twoCard, 1);
  assert.ok(Math.abs((high.margin ?? 0) - 3 / 7) < 1e-12);
  assert.equal(high.twoCard, 3);
  const near = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  // random: 1 in 3; either card (1 + 1/3) / 3
  near(rnd.y1, 100 / 3);
  near(rnd.ec, (100 * (1 + 1 / 3)) / 3);
  assert.ok((rnd.y1se ?? 1) < 1e-9);
  // 0.5.8 puts card 10 first: kept on match 9; its second card (20) on match 8 is kept too
  near(v058.y1, 100 / 3);
  near(v058.ec, 200 / 3);
  // agreeing on match 9 (won) against matches 8 (won) and 10 (lost): 100 minus 50
  near(v058.y2, 50);
  // the high-elo row puts 20 first (kept on match 8) and 10 second (kept on match 9)
  near(high.y1, 100 / 3);
  near(high.ec, 200 / 3);
  near(high.y2, 50);
  near(y.diff.y1, 0);
  // 0.5.8 read round, choice, re-rolls left and owned items
  assert.ok(seen.some((r) => r.owned.includes(77)) && seen.every((r) => r.round === 1 && r.choice === 1 && r.rerolls === 1));
});
