import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { movesOf, withRules, callFor, gradesOf, type Reads } from '../../src/draft/core.ts';
import { baseScores } from '@app/src/brawl/engine';
import { fullData, fullInput } from '../slim.ts';
import type { DraftMatch, DraftPlayer, DraftSet } from '../train/drafts.ts';
import { callPort } from '../train/port.ts';
import { MIN_OFFERS, analyticsOf, buildTables, coverage, offersOf, pickRate, type HeroCounts, type Tables } from '../train/qualifying.ts';
import { markWindow, metaPickOf } from '../train/qual-meta.ts';
import type { GameFacts } from '../train/yardstick.ts';

const g: GameFacts = { name: (id) => `card ${id}`, draftable: () => true, bar: () => [], rerollsPerRound: [1, 1, 1, 1, 1] };
const set = (o: number[], kept: number | null, t0: number, rer: 'yes' | 'no' = 'no', ub = [2, 2, 2]): DraftSet => ({
  r: 1,
  rr: 3,
  id: 1,
  o,
  rare: [false, false, false],
  ub,
  t0,
  t1: t0 + 64,
  s: 1,
  z: false,
  choice: 1,
  round: 1,
  credit: 1,
  kept,
  kt: 2,
  rer,
});
const player = (hero: number, team: number, won: boolean, sets: DraftSet[], qual = true): DraftPlayer => ({
  acc: hero * 100 + team,
  hero,
  team,
  won,
  badge: 80,
  games: 0,
  wins: 0,
  earlier: 20,
  marks: { badge: true, wr: false },
  high: qual,
  qual,
  pawn: 0,
  out: null,
  rounds: 1,
  items: [],
  sets,
});
const match = (m: number, players: DraftPlayer[]): DraftMatch => ({ m, t: 0, dur: 0, win: 0, tickRate: 64, tickAssumed: true, offset: 0, players });

test('the tables by hand: qualifying Fit players only, offers on known or rerolled sets, enhanced copies apart, picks per player-match (R1 to R3)', () => {
  const ds = [
    // Fit match 1: hero 1 (won) keeps 10 then enhanced 20, rerolls once; the enemy hero 2 (lost) keeps 10; a
    // non-qualifying hero 3 keeps 30 and is never counted
    match(1, [
      player(1, 0, true, [
        set([10, 20, 30], 10, 64),
        set([10, 20, 40], 20, 192, 'no', [2, 6, 2]),
        set([30, 40, 50], null, 320, 'yes'),
        set([10, 30, 50], null, 448),
      ]),
      player(2, 1, false, [set([10, 20, 30], 10, 64)]),
      player(3, 1, false, [set([10, 20, 30], 30, 64)], false),
    ]),
    // Fit match 2: hero 1 (lost) keeps 30 against hero 2
    match(2, [player(1, 0, false, [set([10, 20, 30], 30, 64)]), player(2, 1, true, [set([20, 30, 40], 20, 64)])]),
    // Test match 3: never counted
    match(3, [player(1, 0, true, [set([10, 20, 30], 10, 64)])]),
  ];
  ds[0].players[2].out = null;
  const seqs: Record<string, number[][]> = {};
  const t = buildTables(ds, g, new Set([1, 2]), seqs);
  const h1 = t.heroes['1'] as HeroCounts;
  // hero 1's offers: match 1 sets 1, 2, 3 (rerolled) and match 2's set; set 4 (kept unknown, not rerolled) does not count
  assert.deepEqual(h1.cards, {
    '10:0': [1, 3],
    '20:0': [0, 2],
    '20:1': [1, 1],
    '30:0': [1, 3],
    '40:0': [0, 2],
    '50:0': [0, 1],
  });
  // picks per player-match: match 1 (won) 10 and 20, match 2 (lost) 30
  assert.deepEqual(h1.items, { '10': [1, 1], '20': [1, 1], '30': [0, 1] });
  assert.deepEqual(h1.only, { '20': [1, 1] });
  assert.deepEqual(h1.plain, { '10': [1, 1], '30': [0, 1] });
  // per enemy hero on the other team, whether or not the enemy qualifies (hero 3 played against match 1's hero 1)
  assert.deepEqual(h1.vs, { '2': { '10': [1, 1], '20': [1, 1], '30': [0, 1] }, '3': { '10': [1, 1], '20': [1, 1] } });
  assert.deepEqual(h1.pairs, { '10:20': [1, 1] });
  assert.equal(h1.players, 2);
  assert.equal(h1.winners, 0);
  // hero 2: kept 10 (lost) and 20 (won); hero 3 never qualifies
  assert.deepEqual(t.heroes['2'].items, { '10': [0, 1], '20': [1, 1] });
  assert.equal(t.heroes['3'], undefined);
  assert.equal(t.players, 4);
  assert.deepEqual(t.fit, [1, 2]);
  assert.equal(offersOf(t, 1, { id: 20, enhanced: true }), 1);
  assert.equal(pickRate(t, 1, { id: 10, enhanced: false }), null);
});

test('with the metadata: offers from the Fit replays, every pick table and the winners from qualifying metadata below the first Test match (R1 to R3)', () => {
  const ds = [
    match(1, [player(1, 0, true, [set([10, 20, 30], 10, 64), set([10, 20, 40], 20, 192, 'no', [2, 6, 2])]), player(2, 1, false, [set([10, 20, 30], 30, 64)])]),
    match(5, [player(1, 0, true, [set([10, 20, 30], 10, 64)])]),
  ];
  const draftable = (id: number): boolean => id !== 99;
  const gm: GameFacts = { ...g, draftable };
  const meta = {
    before: 5,
    rows: [
      // match 1 again from the metadata (won): 10 plain, 20 bought plain then enhanced, 99 not draftable
      {
        m: 1,
        h: 1,
        w: 1 as const,
        e: [2, 4],
        p: [
          [30, 10, 0, 1],
          [60, 20, 0, 1],
          [61, 20, 0, 3],
          [62, 99, 0, 1],
        ] as [number, number, number, number][],
      },
      // match 3 (lost): 10 enhanced, 30 plain
      {
        m: 3,
        h: 1,
        w: 0 as const,
        e: [2],
        p: [
          [30, 10, 0, 3],
          [90, 30, 0, 1],
        ] as [number, number, number, number][],
      },
      // match 5 is the first Test match: not counted
      { m: 5, h: 1, w: 1 as const, e: [2], p: [[30, 10, 0, 1]] as [number, number, number, number][] },
    ],
  };
  const seqs: Record<string, number[][]> = {};
  const t = buildTables(ds, gm, new Set([1]), seqs, meta);
  const h1 = t.heroes['1'] as HeroCounts;
  // offers: match 1's two sets only (the replays)
  assert.deepEqual(h1.cards, { '10:0': [1, 2], '20:0': [0, 1], '20:1': [1, 1], '30:0': [0, 1], '40:0': [0, 1] });
  // picks: metadata matches 1 (won) and 3 (lost); the kept copy is enhanced when any owned copy has upgrade bits 3
  assert.deepEqual(h1.items, { '10': [1, 2], '20': [1, 1], '30': [0, 1] });
  assert.deepEqual(h1.only, { '10': [0, 1], '20': [1, 1] });
  assert.deepEqual(h1.plain, { '10': [1, 1], '30': [0, 1] });
  assert.deepEqual(h1.vs, { '2': { '10': [1, 2], '20': [1, 1], '30': [0, 1] }, '4': { '10': [1, 1], '20': [1, 1] } });
  assert.deepEqual(h1.pairs, { '10:20': [1, 1], '10:30': [0, 1] });
  assert.equal(h1.players, 2);
  // the winners' sequences come from the metadata too: one winner (match 1)
  assert.equal(h1.winners, 1);
  // hero 2 played in the replay only: it has offers and no pick counts
  assert.deepEqual(t.heroes['2'].items, {});
  assert.deepEqual(t.heroes['2'].cards, { '10:0': [0, 1], '20:0': [0, 1], '30:0': [1, 1] });
  assert.deepEqual([t.players, t.sets, t.metaPlayers, t.metaBefore], [2, 3, 2, 5]);
});

test('the metadata: who qualifies in a window match (badge or win rate, and 10 earlier games on the hero) and the join on match and hero (R1)', () => {
  // match 100, team 0 wins. Accounts: 1 badge 70 with 10 earlier games on hero 11; 2 a 55% win rate over 100 games with
  // 11 earlier on hero 12 (9 before the window, 90 and 95 inside it; 120 comes after the match); 3 badge 70 with 9 earlier;
  // 4 badge 69 and 54% over 200; 5 and 6 both on hero 15 (cannot be joined)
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
  // a win flag that disagrees with the window, a hero twice, a match outside the window
  assert.equal(metaPickOf(marked, row(11, 0)), 'mismatch');
  assert.equal(metaPickOf(marked, row(15, 1)), null);
  assert.equal(metaPickOf(marked, { ...row(11, 1), m: 101 }), null);
});

/** Tables for hero 1 with one card at the given picks and offers, and one item at the given wins and picks. */
const tables = (card: [number, number], item: [number, number]): Tables => ({
  made: '',
  fit: [],
  players: 0,
  sets: 0,
  metaPlayers: 0,
  metaBefore: null,
  heroes: {
    '1': {
      cards: { '10:0': card, '10:1': [card[1], card[1]] as [number, number] },
      items: { '10': item },
      only: { '10': item },
      plain: { '10': item },
      vs: { '2': { '10': item } },
      pairs: { '10:20': item },
      players: 0,
      winners: 0,
    },
  },
});

test('the 50 rules: a pick rate from 50 offers, a win rate and every other table from 50 picks; under that no row (R4)', () => {
  assert.equal(MIN_OFFERS, 50);
  assert.equal(pickRate(tables([20, 49], [0, 0]), 1, { id: 10, enhanced: false }), null);
  assert.equal(pickRate(tables([20, 50], [0, 0]), 1, { id: 10, enhanced: false }), 0.4);
  assert.equal(pickRate(tables([20, 50], [0, 0]), 1, { id: 10, enhanced: true }), 1);
  const under = analyticsOf(tables([0, 0], [30, 49]), 1);
  assert.deepEqual(
    [
      under.item_stats.length,
      under.permutation_stats.length,
      Object.keys(under.vs ?? {}).length,
      under.enhanced_stats?.only.length,
      under.enhanced_stats?.plain.length,
    ],
    [0, 0, 0, 0, 0],
  );
  const at = analyticsOf(tables([0, 0], [30, 50]), 1);
  assert.deepEqual(
    at.item_stats.map((r) => [r.item_id, r.wins, r.matches]),
    [[10, 30, 50]],
  );
  assert.deepEqual(at.permutation_stats, [{ item_ids: [10, 20], wins: 30, losses: 20, matches: 50 }]);
  assert.deepEqual(at.vs, { '2': [{ item_id: 10, wins: 30, matches: 50 }] });
  assert.deepEqual(at.enhanced_stats, {
    only: [{ item_id: 10, wins: 30, matches: 50 }],
    plain: [{ item_id: 10, wins: 30, matches: 50 }],
    pooled_only: [],
    pooled_plain: [],
  });
  assert.deepEqual(coverage(tables([20, 50], [30, 50])), { cards: 2, cardsRated: 2, items: 1, itemsRated: 1, pairsRated: 1, vsRated: 1, enhancedRated: 2 });
});


const full = fullData();
const reads = (hero: number, names: string[], extra: Partial<Reads> = {}): Reads => ({
  hero,
  enemies: [],
  cards: names.map((name) => ({ name, enhanced: false })),
  round: 2,
  choice: 1,
  rerolls: 1,
  owned: [],
  ...extra,
});


test("the qualifying tables read no table of players at large: the port and the table builder name no analytics file or data/model.json; only the fit step reads 0.5.8's rows", () => {
  const FIT_STEP = '// 0.5.9: the fitted scorer, from the Fit replays';
  for (const f of ['port.ts', 'qualifying.ts', 'qual-meta.ts']) {
    let text = readFileSync(join(import.meta.dirname, '..', 'train', f), 'utf8');
    if (f === 'qualifying.ts') {
      // the fit of the fitted scorer takes 0.5.8's rows as inputs, so that step alone loads 0.5.8's data
      const [tables, fitStep] = text.split(FIT_STEP);
      assert.ok(fitStep, 'the fit step is marked');
      assert.match(fitStep, /fullData/);
      text = tables;
    }
    const src = text.replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(src, /analytics\/|tier-list|model\.json'|fullData|fullInput|slimData/, f);
  }
});
