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
  solidOf,
  yardstick,
  type Builds,
  type FitFacts,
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
const facts: FitFacts = {
  sets: 7,
  matches: 7,
  newest: 7,
  before: 8,
  l2: 0.5,
  perCardL2: 2,
  tried: [],
  holdSets: 1,
  heroCards: 3,
  cards: 3,
  inputs: 48,
  weights: [],
  bytes: 0,
};
/** Builds whose fitted scorers ignore 0.5.8's call; the per-card fit is 0.5.9 unless given. */
const builds = (s058: Builds['s058'], s059: (r: Reads) => Call, extra: Partial<Builds> = {}): Builds => ({
  s058,
  s059: (r) => s059(r),
  perCard: (r) => s059(r),
  offers: () => 0,
  heroName: (id) => `hero ${id}`,
  fit: facts,
  ...extra,
});
const idsOf = (r: Reads): number[] => r.cards.map((c) => Number(c.name.slice(5)));

test('the four rows on made-up matches: Y1, either card and Y2 by hand, ties counted, the covered sets at 50 and at 100 offers', () => {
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
  // 0.5.9 ties cards 20 and 30 for first at 2 decimals; the per-card fit takes card 30
  const s059 = (r: Reads): Call => madeCall(idsOf(r), [1, 2.301, 2.299]);
  const perCard: Builds['perCard'] = (r, c) => {
    // a fitted scorer is handed 0.5.8's call on the same draft
    assert.equal(c.plates[0].score, 3);
    return madeCall(idsOf(r), [1, 2, 3]);
  };
  // card 30 has under 50 offers, so no Test set is covered unless 30 is left out
  const y = yardstick(ds, g, builds(s058, s059, { perCard, offers: (_h, c) => (c.id === 30 ? 49 : 50), port058: s058 }));
  assert.equal(y.sets.test, 3);
  assert.equal(y.sets.fit, 7);
  assert.equal(y.firstTest, 8);
  assert.equal(y.unread, 0);
  assert.deepEqual(
    y.rows.map((r) => r.name),
    ['random', '0.5.8', 'per-card fit', '0.5.9'],
  );
  const [rnd, v058, vpc, v059] = y.rows;
  const near = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  near(rnd.y1, 100 / 3);
  near(rnd.ec, (100 * (1 + 1 / 3)) / 3);
  assert.ok((rnd.y1se ?? 1) < 1e-9);
  // 0.5.8 puts card 10 first: kept on match 9; its second card (20) on match 8 is kept too
  near(v058.y1, 100 / 3);
  near(v058.ec, 200 / 3);
  near(v058.y2, 50);
  // the per-card fit puts card 30 first: kept on match 10, which was lost
  near(vpc.y1, 100 / 3);
  near(vpc.y2, -100);
  // 0.5.9's tie holds 20 (match 8, won) and 30 (match 10, lost): Y1 2 of 3; Y2 50 minus 100
  near(v059.y1, 200 / 3);
  near(v059.ec, 200 / 3);
  near(v059.y2, -50);
  assert.equal(v059.tied, 3);
  assert.equal(v058.tied, 0);
  // the difference is 0.5.9 minus 0.5.8
  near(y.diff.y1, 100 / 3);
  assert.equal(y.covered.sets, 0);
  assert.equal(y.covered100.sets, 0);
  assert.equal(y.shuffled, null);
  assert.deepEqual(y.port, { sets: 3, mismatches: 0 });
  assert.equal(y.reroll.sets, 3);
  assert.equal(y.fit, facts);
  // 0.5.8 read round, choice, re-rolls left and owned items
  assert.ok(seen.some((r) => r.owned.includes(77)) && seen.every((r) => r.round === 1 && r.choice === 1 && r.rerolls === 1));
  const all = yardstick(ds, g, builds(s058, s059, { offers: () => 50 }));
  assert.equal(all.covered.sets, 3);
  assert.equal(all.covered100.sets, 0);
  near(all.covered.rows[3].y1, 200 / 3);
  near(all.covered.diff.y1, 100 / 3);
  assert.deepEqual([all.coverage.cards, all.coverage.cards50, all.coverage.cards100], [3, 3, 0]);
  assert.equal(yardstick(ds, g, builds(s058, s059, { offers: () => 100 })).covered100.sets, 3);
});

test('per hero on the covered sets, and the verdict: 5.0 points on all Test sets and over 2 SE on the covered sets (R9)', () => {
  const ds: DraftMatch[] = [];
  // 1000 matches, 300 Test: hero 1 on every one, hero 2 on every fifth, hero 3 on every twentieth
  for (let m = 1; m <= 1000; m++) {
    const sets = [{ hero: 1, o: [10, 20, 30], kept: m % 4 ? 10 : 20, won: m % 2 === 0 }];
    if (m % 5 === 0) sets.push({ hero: 2, o: [10, 20, 30], kept: 10, won: true });
    if (m % 20 === 0) sets.push({ hero: 3, o: [10, 20, 30], kept: 10, won: true });
    ds.push(draftMatch(m, sets));
  }
  // 0.5.8 takes card 10; 0.5.9 takes card 10 for heroes 2 and 3 and card 20 for hero 1
  const s058 = (r: Reads): Call => madeCall(idsOf(r), [3, 2, 1]);
  const s059 = (r: Reads): Call => madeCall(idsOf(r), r.hero === 1 ? [2, 3, 1] : [3, 2, 1]);
  const names = { heroName: (id: number) => ['', 'Abrams', 'Bebop', 'Calico'][id] };
  // only heroes 1 and 2 have covered sets; hero 3 has 15 Test sets, under the 30 a line needs
  const y = yardstick(ds, g, builds(s058, s059, { ...names, offers: () => 50 }));
  assert.equal(y.sets.test, 375);
  assert.equal(y.minHeroSets, 30);
  assert.deepEqual(
    y.perHero.map((h) => [h.name, h.sets, h.y058, h.y059, h.d]),
    [
      // hero 1 keeps 10 on 3 of 4 Test sets: 0.5.8 has 75%, 0.5.9 25%
      ['Abrams', 300, 75, 25, -50],
      ['Bebop', 60, 100, 100, 0],
    ],
  );
  assert.ok((y.perHero[0].se ?? 0) > 0);
  assert.deepEqual([y.solid.solid, y.solid.all.ok, y.solid.covered.ok], [false, false, false]);
  assert.ok(Math.abs((y.solid.all.short ?? 0) - (5 - (y.diff.y1 as number))) < 1e-9);
  // a hero's line counts its covered sets only: with hero 1 uncovered it has none
  const part = yardstick(ds, g, builds(s058, s059, { ...names, offers: (h) => (h === 1 ? 0 : 50) }));
  assert.deepEqual(
    part.perHero.map((h) => [h.name, h.sets]),
    [['Bebop', 60]],
  );
  assert.equal(part.covered.sets, 75);
  // the builds the other way round: 0.5.9 far above on all and on the covered sets
  const up = yardstick(ds, g, builds(s059, s058, { offers: () => 50 }));
  assert.deepEqual([up.solid.solid, up.solid.all.short, up.solid.covered.short], [true, 0, 0]);
  // the same build twice: level, so not solid on either count
  const same = yardstick(ds, g, builds(s058, s058, { offers: () => 50 }));
  assert.deepEqual([same.solid.solid, same.solid.all.ok, same.solid.covered.ok, same.solid.all.short], [false, false, false, 5]);
});

test('the verdict by hand: 4.95 rounds to 5.0 and counts, 4.94 does not, and the covered gap must be over 2 SE', () => {
  const w = (y1: number | null, y1se: number | null) => ({ y1, y1se, ec: null, ecse: null, y2: null, y2se: null });
  assert.equal(solidOf(w(5, 0.4), w(4.1, 2)).solid, true);
  assert.equal(solidOf(w(4.95, 0.4), w(4.1, 2)).solid, true);
  const a = solidOf(w(4.94, 0.4), w(4.1, 2));
  assert.deepEqual([a.solid, a.all.ok, a.covered.ok], [false, false, true]);
  assert.ok(Math.abs((a.all.short as number) - 0.06) < 1e-9);
  const b = solidOf(w(6, 0.4), w(4, 2));
  assert.deepEqual([b.solid, b.all.ok, b.covered.ok, b.covered.short], [false, true, false, 0]);
  const c = solidOf(w(6, 0.4), w(2.9, 2.1));
  assert.ok(Math.abs((c.covered.short as number) - 1.3) < 1e-9);
  assert.deepEqual([solidOf(w(null, null), w(null, null)).solid, solidOf(w(6, 1), w(null, null)).covered.short], [false, null]);
});

test('the shuffled fits on Test: a k-way tie for first counts 1 / k, the mean of the fits against a random pick, within 2 SE is ok (Done 2)', () => {
  const ds: DraftMatch[] = [];
  // 600 matches, 180 Test; the kept card goes round the three slots
  for (let m = 1; m <= 600; m++) ds.push(draftMatch(m, [{ hero: 1, o: [10, 20, 30], kept: [10, 20, 30][m % 3], won: true }]));
  const s058 = (r: Reads): Call => madeCall(idsOf(r), [3, 2, 1]);
  const flatFit = (r: Reads): Call => madeCall(idsOf(r), [0, 0, 0]);
  const firstFit = (r: Reads): Call => madeCall(idsOf(r), [3, 2, 1]);
  const near = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  // a shuffled fit that learnt nothing ties all three cards: whole ties would score 100, 1 / k scores 33.3
  const flat = yardstick(ds, g, builds(s058, s058, { shuffles: [flatFit] })).shuffled!;
  near(flat.all.y1, 100 / 3);
  near(flat.all.chance, 100 / 3);
  assert.deepEqual([flat.fits, flat.all.sets, flat.three.sets, flat.all.y1Ties, flat.all.tied, flat.all.ok, flat.ok], [1, 180, 180, 100, 180, true, true]);
  // one fit has no spread of fits
  assert.equal(flat.all.seFits, 0);
  // one that always puts card 10 first scores a third as well
  const one = yardstick(ds, g, builds(s058, s058, { shuffles: [firstFit] })).shuffled!;
  near(one.all.y1, 100 / 3);
  assert.ok(one.ok && one.all.tied === 0);
  // two fits: the mean of their Y1s, the single fits furthest out, and their spread in the SE
  const halves = ds.map((d, i) => draftMatch(i + 1, [{ hero: 1, o: [10, 20, 30], kept: i < 510 ? 10 : 20, won: true }]));
  const lastFit = (r: Reads): Call => madeCall(idsOf(r), [1, 2, 3]);
  const two = yardstick(halves, g, builds(s058, s058, { shuffles: [firstFit, lastFit] })).shuffled!;
  // Test is matches 421 to 600: card 10 kept on 90, card 20 on 90, so the fits score 50 and 0
  near(two.all.y1, 25);
  assert.deepEqual([two.all.low, two.all.high, two.fits], [0, 50, 2]);
  near(two.all.seFits, Math.sqrt(1250) / Math.sqrt(2));
  near(two.all.y1se, Math.sqrt((two.all.seTest as number) ** 2 + (two.all.seFits as number) ** 2));
  // where card 10 is always kept, a fit that puts it first is far from 33.3: not ok
  const always = ds.map((d, i) => draftMatch(i + 1, [{ hero: 1, o: [10, 20, 30], kept: 10, won: true }]));
  const leak = yardstick(always, g, builds(s058, s058, { shuffles: [firstFit, firstFit] })).shuffled!;
  assert.deepEqual([leak.all.y1, leak.three.y1, leak.all.ok, leak.three.ok, leak.ok], [100, 100, false, false, false]);
});

test('sets of two cards and of one: random is 1 in the cards offered, and the shuffled fits are held to that rate', () => {
  const ds: DraftMatch[] = [];
  // 600 matches, 180 Test: every third offers two cards, and the kept card goes round the cards offered
  for (let m = 1; m <= 600; m++) {
    const o = m % 3 === 0 ? [10, 20] : [10, 20, 30];
    ds.push(draftMatch(m, [{ hero: 1, o, kept: o[m % o.length], won: true }]));
  }
  // one more Test match that offered a single card
  ds.push(draftMatch(601, [{ hero: 1, o: [10], kept: 10, won: true }]));
  const s058 = (r: Reads): Call => madeCall(idsOf(r), [3, 2, 1].slice(0, r.cards.length));
  const flatFit = (r: Reads): Call => madeCall(idsOf(r), [0, 0, 0].slice(0, r.cards.length));
  const y = yardstick(ds, g, builds(s058, s058, { shuffles: [flatFit, flatFit] }));
  const n = y.sets.test;
  assert.deepEqual(y.byCards, { one: 1, two: 60, three: n - 61 });
  const chance = (100 * (1 + 60 / 2 + (n - 61) / 3)) / n;
  const near = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  near(y.rows[0].y1, chance);
  assert.ok(chance > 34);
  const sh = y.shuffled!;
  near(sh.all.chance, chance);
  near(sh.all.y1, chance);
  near(sh.three.chance, 100 / 3);
  assert.deepEqual([sh.all.sets, sh.three.sets, sh.all.ok, sh.three.ok, sh.ok], [n, n - 61, true, true, true]);
});
