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
  offersIn,
  frozenOf,
  FIRST_TEST,
  splitAt,
  tiedFirst,
  tokensOf,
  yardstick,
  type Builds,
  type Facts,
  type GameFacts,
  type Scored,
  type SetRow,
  type Utilities,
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

test('the split is by match id: below the first Test match is Fit, whatever else is added (R1)', () => {
  const s = splitAt([5, 1, 9, 8], 8);
  assert.deepEqual([...s.fit], [5, 1]);
  assert.deepEqual([...s.test], [9, 8]);
  assert.deepEqual([...splitAt([5, 1, 9, 8, 2, 3], 8).test], [9, 8]);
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
  const plates = ids.map((id, k) => ({ slot: k + 1, name: `card ${id}`, itemId: id, score: scores[k], notes: [], rows: [] }) as unknown as Plate);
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
const facts: Facts = {
  fitSets: 7,
  fitMatches: 7,
  newest: 7,
  holdSets: 1,
  refit: { l2: 0.5 },
  logit: { l2: 4, tried: [], pairs: 0, weights: [] },
  offline: { l2: 4 },
  trees: { rounds: 10, holdY1: 50, bytes: 0 },
};
const idsOf = (r: Reads): number[] => r.cards.map((c) => Number(c.name.slice(5)));
/** 0.5.8 takes slot 1 of three cards; the utilities rank the given slot first. */
const s058 = (r: Reads): Call => madeCall(idsOf(r), [3, 2, 1].slice(0, r.cards.length));
const slot =
  (k: number): Utilities =>
  (r) =>
    r.cards.map((_, i) => (i === k ? 1 : 0));
const builds = (logit: Utilities, trees: Utilities, extra: Partial<Builds> = {}): Builds => ({
  firstTest: 301,
  s058,
  s059: (_r, c) => c,
  scorers: [
    { name: 'refit', u: slot(0) },
    { name: 'logit', u: logit },
    { name: 'trees', u: trees },
    { name: 'all inputs, offline', u: slot(0) },
  ],
  curve: [{ share: 1, fitSets: 300, newest: 300, u: logit }],
  heroName: (id) => `hero ${id}`,
  facts,
  ...extra,
});
/** Match m: hero 1 keeps card 20 except on every fifth match, where he keeps card 10. */
const made = (from: number, to: number): DraftMatch[] =>
  Array.from({ length: to - from + 1 }, (_, i) => draftMatch(from + i, [{ hero: 1, o: [10, 20, 30], kept: (from + i) % 5 ? 20 : 10, won: i % 2 === 0 }]));
const y1 = (y: ReturnType<typeof yardstick>, name: string): number | null => y.frozen.rows.find((r) => r.name === name)!.y1;

test('the rows on frozen and fresh sets, ties counted, and better on both only over 2 SE on both (R7, R8)', () => {
  const y = yardstick(made(1, 500), made(1000, 1199), g, builds(slot(1), slot(0)));
  assert.deepEqual(
    y.frozen.rows.map((r) => r.name),
    ['random', '0.5.8', '0.5.9', 'refit', 'logit', 'trees', 'all inputs, offline'],
  );
  assert.deepEqual([y.frozen.sets, y.fresh.sets, y.fresh.matches, y.fitMatches], [200, 200, 200, 300]);
  assert.deepEqual([y1(y, '0.5.9'), y1(y, 'logit')], [20, 80]);
  assert.deepEqual([y.verdict.candidate, y.verdict.better, y.verdict.words], ['logit', true, 'better on both']);
  assert.equal(y.covered.sets, 200);
  assert.equal(y.curve[0].covered, 200);
  assert.equal(y.perHero[0].d, 60);
  // a logit level with 0.5.9 is not better; trees over 2 SE above it become the candidate
  const level = yardstick(made(1, 500), made(1000, 1199), g, builds(slot(0), slot(1)));
  assert.deepEqual([level.verdict.candidate, level.verdict.trees.help, level.verdict.better], ['trees', true, true]);
  assert.equal(level.verdict.cap, null);
  // R12: trees packed over the room under the vpk cap leave the logit the candidate, though they help
  const big = yardstick(
    made(1, 500),
    made(1000, 1199),
    g,
    builds(slot(0), slot(1), { room: 100, facts: { ...facts, trees: { ...facts.trees, packed: 101 } } }),
  );
  assert.deepEqual([big.verdict.candidate, big.verdict.trees.help, big.verdict.better], ['logit', true, false]);
  assert.deepEqual(big.verdict.cap, { packed: 101, room: 100, fits: false });
  const small = yardstick(
    made(1, 500),
    made(1000, 1199),
    g,
    builds(slot(0), slot(1), { room: 100, facts: { ...facts, trees: { ...facts.trees, packed: 100 } } }),
  );
  assert.deepEqual([small.verdict.candidate, small.verdict.cap?.fits], ['trees', true]);
  // the mod's call is checked against the row that ships: the logit's when it is better on both, else 0.5.9's
  const ships = yardstick(made(1, 500), made(1000, 1199), g, builds(slot(1), slot(0), { shipped: s058, shippedNew: s058 }));
  assert.equal(ships.ship?.as, 'logit');
  const none = yardstick(made(1, 500), made(1000, 1199), g, builds(slot(0), slot(0)));
  assert.deepEqual([none.verdict.better, none.verdict.words], [false, 'not better']);
});

test('under 100 fresh matches the fresh sets are not judged (R11)', () => {
  const y = yardstick(made(1, 500), made(1000, 1098), g, builds(slot(1), slot(0)));
  assert.deepEqual([y.verdict.fresh, y.verdict.better, y.verdict.words], [null, false, 'not judged on fresh sets: 99 matches']);
});

test('offers: each card of a set with a known kept card or a re-roll, up to the match asked for', () => {
  const rows = made(1, 10).flatMap((d) => rowsOf(d, g));
  assert.equal(offersIn(rows).get('1|10:0'), 10);
  assert.equal(offersIn(rows, 4).get('1|30:0'), 4);
});

test('the shuffled fits: a tie for first counts 1 / k, within 2 SE of a random pick (R16)', () => {
  const flat: Utilities = (r) => r.cards.map(() => 0);
  const y = yardstick(made(1, 500), [], g, builds(slot(1), slot(0), { shuffles: [flat, flat], port058: s058 }));
  const sh = y.shuffled!;
  assert.ok(Math.abs((sh.three.y1 as number) - 100 / 3) < 1e-9);
  assert.ok(sh.ok);
  assert.deepEqual(y.port, { sets: 200, mismatches: 0 });
});

test('a match read later at or above the first Test match joins neither Fit nor the frozen Test sets (R1)', () => {
  const ds = [FIRST_TEST - 1, FIRST_TEST, FIRST_TEST + 1].map((m) => draftMatch(m, []));
  assert.deepEqual(
    frozenOf(ds, [FIRST_TEST]).map((d) => d.m),
    [FIRST_TEST - 1, FIRST_TEST],
  );
});
