import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Call, Plate, Reads } from '../../src/draft/core.ts';
import { fullData } from '../slim.ts';
import { readMatch, type DemoRow, type DraftMatch, type DraftPlayer, type DraftSet, type MetaPlayer } from '../train/drafts.ts';
import {
  bootstrap,
  gameFactsOf,
  readsOf,
  rowsOf,
  scoredOf,
  splitMatches,
  tiedFirst,
  tokensOf,
  yardstick,
  type Builds,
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
  p: 0,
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

/** A made-up call: plates with these scores, the take the best by score (the earlier slot on a tie), the close call `tie`. */
const madeCall = (ids: number[], scores: (number | null)[], tie = 0, reroll = false): Call => {
  const plates = ids.map((id, k) => ({ slot: k + 1, name: `card ${id}`, itemId: id, score: scores[k] }) as unknown as Plate);
  let best = -1;
  scores.forEach((x, k) => {
    if (x !== null && (best < 0 || x > (scores[best] as number))) best = k;
  });
  return { plates, take: reroll ? 0 : best + 1, reroll, call: reroll ? 're-roll' : `take card ${ids[best]}`, tie, gain: null, hold: null, chance: null };
};

test('a made-up tie for first holding the kept card scores a hit; a card 0.01 behind does not (R6)', () => {
  const r = row(1, plain(10, 20, 30), 20, 4, true);
  // 20 ties the taken card 10 at 2 decimals (2.304 and 2.3 are both 2.30): Y1, either card and Y2 all hit
  const tie = madeCall([10, 20, 30], [2.304, 2.3, 1]);
  assert.deepEqual(tiedFirst(tie), [10, 20]);
  assert.deepEqual(scoredOf(tie, r), { m: 4, y1: 1, ec: 1, y2: 1, won: true });
  // 0.01 behind is no tie: a miss on Y1 and Y2, and either card only through the close call
  const behind = madeCall([10, 20, 30], [2.31, 2.3, 1]);
  assert.deepEqual(tiedFirst(behind), [10]);
  assert.deepEqual(scoredOf(behind, r), { m: 4, y1: 0, ec: 0, y2: 0, won: true });
  assert.deepEqual(scoredOf(madeCall([10, 20, 30], [2.31, 2.3, 1], 2), r), { m: 4, y1: 0, ec: 1, y2: 0, won: true });
  // a three-way tie holds every card; on a re-roll call the best scored card is first
  assert.deepEqual(tiedFirst(madeCall([10, 20, 30], [1, 1, 1])), [10, 20, 30]);
  assert.deepEqual(tiedFirst(madeCall([10, 20, 30], [1, 3, 2], 0, true)), [20]);
  // an unread card has no score and never ties
  assert.deepEqual(tiedFirst(madeCall([10, 20, 30], [2, null, 2])), [10, 30]);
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

const g: GameFacts = { name: (id) => `card ${id}`, draftable: () => true, bar: () => [], rerollsPerRound: [1, 1, 1, 1, 1] };
const builds = (s058: Builds['s058'], s059: Builds['s059'], extra: Partial<Builds> = {}): Builds => ({
  s058,
  s059,
  offers: () => 0,
  heroName: (id) => `hero ${id}`,
  coverage: {
    cards: 0,
    cardsRated: 0,
    items: 0,
    itemsRated: 0,
    pairsRated: 0,
    vsRated: 0,
    enhancedRated: 0,
    modelHeroes: [],
    fitPlayers: 0,
    fitSets: 0,
    metaPlayers: 0,
  },
  ...extra,
});
const idsOf = (r: Reads): number[] => r.cards.map((c) => Number(c.name.slice(5)));

test('the three rows on made-up matches: Y1, either card and Y2 by hand, ties counted, the well-covered sample', () => {
  const ds: DraftMatch[] = [];
  for (let m = 1; m <= 7; m++) ds.push(draftMatch(m, [{ hero: 1, o: [10, 20, 30], kept: 20, won: true }]));
  // Test, matches 8 to 10: hero 1 keeps 20, 10, 30 and wins, wins, loses
  ds.push(draftMatch(8, [{ hero: 1, o: [10, 20, 30], kept: 20, won: true }]));
  ds.push(draftMatch(9, [{ hero: 1, o: [10, 20, 30], kept: 10, won: true }]));
  ds.push(draftMatch(10, [{ hero: 1, o: [10, 20, 30], kept: 30, won: false }]));
  ds[8].players[0].items = [[0.5, 77, 0, 0]];
  ds[9].players[0].items = [[0.5, 77, 0, 0]];
  const seen: Reads[] = [];
  // 0.5.8 takes slot 1 (card 10); names slot 2 as its close call when nothing is owned (match 8)
  const s058 = (r: Reads): Call => {
    seen.push(r);
    return madeCall(idsOf(r), [3, 2, 1], r.owned.length ? 0 : 2);
  };
  // 0.5.9 ties cards 20 and 30 for first at 2 decimals
  const s059 = (r: Reads): Call => madeCall(idsOf(r), [1, 2.301, 2.299]);
  // card 30 has under 50 offers, so no Test set is well covered unless 30 is left out
  const y = yardstick(ds, g, builds(s058, s059, { offers: (_h, c) => (c.id === 30 ? 49 : 50), port058: s058 }));
  assert.equal(y.sets.test, 3);
  assert.equal(y.sets.fit, 7);
  assert.equal(y.unread, 0);
  const [rnd, v058, v059] = y.rows;
  const near = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  near(rnd.y1, 100 / 3);
  near(rnd.ec, (100 * (1 + 1 / 3)) / 3);
  assert.ok((rnd.y1se ?? 1) < 1e-9);
  // 0.5.8 puts card 10 first: kept on match 9; its second card (20) on match 8 is kept too
  near(v058.y1, 100 / 3);
  near(v058.ec, 200 / 3);
  near(v058.y2, 50);
  // 0.5.9's tie holds 20 (match 8, won) and 30 (match 10, lost): Y1 2 of 3; Y2 50 minus 100
  near(v059.y1, 200 / 3);
  near(v059.ec, 200 / 3);
  near(v059.y2, -50);
  assert.equal(v059.tied, 3);
  assert.equal(v058.tied, 0);
  near(y.diff.y1, 100 / 3);
  assert.equal(y.covered.sets, 0);
  assert.deepEqual(y.port, { sets: 3, mismatches: 0 });
  assert.equal(y.reroll['0.5.8'].sets, 3);
  // 0.5.8 read round, choice, re-rolls left and owned items
  assert.ok(seen.some((r) => r.owned.includes(77)) && seen.every((r) => r.round === 1 && r.choice === 1 && r.rerolls === 1));
  const all = yardstick(ds, g, builds(s058, s059, { offers: () => 50 }));
  assert.equal(all.covered.sets, 3);
  near(all.covered.rows[2].y1, 200 / 3);
});

test('per hero with 200+ Test sets, and the ship checks: 0.5.9 below by over 2 SE on one hero fails', () => {
  const ds: DraftMatch[] = [];
  // 1000 matches, 300 Test: hero 1 on every one, hero 2 on every fifth
  for (let m = 1; m <= 1000; m++) {
    const sets = [{ hero: 1, o: [10, 20, 30], kept: m % 4 ? 10 : 20, won: m % 2 === 0 }];
    if (m % 5 === 0) sets.push({ hero: 2, o: [10, 20, 30], kept: 10, won: true });
    ds.push(draftMatch(m, sets));
  }
  // 0.5.8 takes card 10; 0.5.9 takes card 10 for hero 2 and card 20 for hero 1
  const s058 = (r: Reads): Call => madeCall(idsOf(r), [3, 2, 1]);
  const s059 = (r: Reads): Call => madeCall(idsOf(r), r.hero === 1 ? [2, 3, 1] : [3, 2, 1]);
  const y = yardstick(ds, g, builds(s058, s059, { heroName: (id) => (id === 1 ? 'Abrams' : 'Bebop') }));
  assert.equal(y.sets.test, 360);
  assert.deepEqual(
    y.perHero.map((h) => [h.name, h.sets, h.below]),
    [['Abrams', 300, true]],
  );
  // hero 1 keeps 10 on 3 of 4 Test sets: 0.5.8 has 75%, 0.5.9 25%
  assert.equal(y.perHero[0].y058, 75);
  assert.equal(y.perHero[0].y059, 25);
  assert.equal(y.ship.beats, false);
  assert.equal(y.ship.y1.ok, false);
  assert.deepEqual(y.ship.heroes, { named: ['Abrams'], ok: false });
  // the same build twice: level everywhere, so Y1 is not above by over 2 SE and nobody is named
  const same = yardstick(ds, g, builds(s058, s058));
  assert.deepEqual(same.ship.heroes, { named: [], ok: true });
  assert.equal(same.ship.y2.ok, true);
  assert.equal(same.ship.y1.ok, false);
  assert.equal(same.ship.beats, false);
});
