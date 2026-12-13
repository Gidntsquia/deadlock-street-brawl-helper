import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fullData } from '../slim.ts';
import { readMatch, type DemoRow, type DraftMatch, type DraftPlayer, type DraftSet, type MetaPlayer } from '../train/drafts.ts';
import type { Reads } from '../../src/draft/types.ts';
import { FIRST_TEST, frozenOf, gameFactsOf, readsOf, rowsOf, splitAt, tokensOf } from '../train/sets.ts';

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

test('a set as the rule score reads it: round, choice, owned items bought before it opened, re-rolls left, the other team', () => {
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
  // bought before the set's first tick. Round 2 choice 2 opened after the choice-1 card (bought at 293 s); its own
  // kept card was bought at 297 s, 0.4 s after choice 3 opened (296.6 s), so it is owned only from round 3 on
  assert.ok(rows[0].owned.includes(2463960640));
  assert.ok(!rows[0].owned.includes(2095565695));
  assert.ok(!rows[1].owned.includes(2095565695));
  assert.ok(rows[2].owned.includes(2095565695));
  assert.equal(rows[0].enemies.length, 4);
  const team = (h: number) => FIX.players.find((p) => p.hero === h)?.team;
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

test('the split is by match id: below the first Test match is Fit, whatever else is added', () => {
  const s = splitAt([5, 1, 9, 8], 8);
  assert.deepEqual([...s.fit], [5, 1]);
  assert.deepEqual([...s.test], [9, 8]);
  assert.deepEqual([...splitAt([5, 1, 9, 8, 2, 3], 8).test], [9, 8]);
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

test('a match read later at or above the first Test match joins neither Fit nor the frozen Test sets', () => {
  const ds = [FIRST_TEST - 1, FIRST_TEST, FIRST_TEST + 1].map((m) => draftMatch(m, []));
  assert.deepEqual(
    frozenOf(ds, [FIRST_TEST]).map((d) => d.m),
    [FIRST_TEST - 1, FIRST_TEST],
  );
});
