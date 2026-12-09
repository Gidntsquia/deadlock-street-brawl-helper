import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readMatch, type DemoRow, type DraftMatch, type MetaPlayer } from '../train/drafts.ts';
import {
  POOL_UNDER,
  cardSeen,
  pairCount,
  rowsOf,
  shareFirst,
  shareOf,
  sharesOf,
  splitMatches,
  tickSlope,
  tokensOf,
  withSe,
  y12,
  type GameFacts,
  type SetRow,
} from '../train/yardstick.ts';

const FIX = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'match-149525546.json'), 'utf8')) as {
  match: number;
  win: number;
  rows: DemoRow[];
  players: { hero: number; team: number; slot: number; items: [number, number, number, number][] }[];
};
const players: MetaPlayer[] = FIX.players.map((p) => ({ acc: 0, ...p }));
const match = (rows = FIX.rows) =>
  readMatch({ m: FIX.match, t: 0, dur: 0, win: FIX.win }, players, rows, () => ({ badge: 80, games: 0, wins: 0, earlier: 20 }));
// items with ids under 1000 stand for abilities here; the fixture's abilities are the ids bought with upgrade bits 7 or 15
const abilityIds = new Set(FIX.players.flatMap((p) => p.items.filter((i) => i[3] > 3).map((i) => i[1])));
const g: GameFacts = {
  name: (id) => `item ${id}`,
  draftable: (id) => !abilityIds.has(id),
  bar: () => [...abilityIds],
  rerollsPerRound: [1, 1, 1, 1, 1],
};

test('a set as a scorer reads it: game round, choice, owned items bought before it opened, the other team as enemies', () => {
  const rows = rowsOf(match(), g).filter((r) => r.hero === 72);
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
  // round 2 choice 2 opened after the choice-1 card (bought at 293 s) and before its own kept card (297 s)
  assert.ok(rows[0].owned.includes(2463960640));
  assert.ok(!rows[0].owned.includes(2095565695));
  assert.ok(rows[1].owned.includes(2095565695));
  assert.equal(rows[0].enemies.length, 4);
  assert.ok(rows[0].enemies.every((h) => FIX.players.find((p) => p.hero === h)!.team !== FIX.players.find((p) => p.hero === 72)!.team));
  assert.ok(rows.every((r) => r.rerolls === 1));
  assert.deepEqual(
    rows[5].cards.map((c) => c.id),
    [1152158042, 951866250],
  );
});

test('rounds: a replay without round 1 is shifted one round, a round 1 of only empty sets is not shifted again', () => {
  const rounds = (d: DraftMatch): number[] =>
    rowsOf(d, g)
      .filter((r) => r.hero === 72)
      .map((r) => r.round);
  // the fixture's replay holds round 1 (first sets at 0:33 game time); hero 72 drafted in rounds 2 to 4
  assert.deepEqual(rounds(match()), [2, 2, 3, 3, 4, 4]);
  // round 1 seen with only empty sets: the replay's numbering starts at 2 and stays (match 149475237)
  const empty = match();
  for (const p of empty.players) p.sets = p.sets.filter((s) => s.r > 1);
  assert.deepEqual(rounds(empty), [2, 2, 3, 3, 4, 4]);
  // the replay starts after round 1 closed: its first round, at 4:53, is the game's round 2
  const late = match();
  for (const p of late.players) {
    p.sets = p.sets.filter((s) => s.r > 1);
    for (const s of p.sets) s.r -= 1;
  }
  assert.deepEqual(rounds(late), [2, 2, 3, 3, 4, 4]);
});

test('a re-roll used earlier in the round leaves none for the next set', () => {
  const rows = rowsOf(match(), g).filter((r) => r.hero === 87 && r.round === 3);
  assert.deepEqual(
    rows.map((r) => [r.rer, r.rerolls]),
    [
      ['yes', 1],
      ['no', 0],
      ['no', 0],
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

test('the tick rate fitted from the purchase times of kept cards is 64 a second', () => {
  const t = tickSlope([match()]);
  assert.ok(t.n >= 40);
  assert.ok(Math.abs((t.ticksPerSecond ?? 0) - 64) < 1, String(t.ticksPerSecond));
});

test('Fit holds the older 70% of matches by id, Test the newer', () => {
  const s = splitMatches([5, 1, 9, 3, 7, 2, 8, 4, 6, 10]);
  assert.deepEqual([...s.fit], [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual([...s.test], [8, 9, 10]);
});

const row = (hero: number, ids: number[], kept: number | null, m = 1, won = true): SetRow => ({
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
  cards: ids.map((id) => ({ id, enhanced: false })),
  kept,
  rer: 'no',
  s: 1,
});

test('pick share: kept over offered on the hero, all heroes pooled under 30 offers', () => {
  const rows: SetRow[] = [];
  for (let i = 0; i < POOL_UNDER; i++) rows.push(row(1, [10, 20, 30], i < 6 ? 10 : 20));
  rows.push(row(2, [10, 20, 30], 30), row(2, [10, 20, 30], 30));
  const sh = sharesOf(rows);
  assert.equal(shareOf(sh, 1, 10), 6 / 30);
  // hero 2 has 2 offers of card 30: the pooled share, 2 kept of 32
  assert.equal(shareOf(sh, 2, 30), 2 / 32);
  assert.equal(shareOf(sh, 2, 99), null);
  assert.equal(shareFirst(sh, 1, [{ id: 10 }, { id: 20 }, { id: 30 }]), 20);
  assert.equal(shareFirst(sh, 1, [{ id: 99 }]), null);
});

test('Y1 is the share agreeing, Y2 the win rate when agreeing minus the rest, in points', () => {
  const xs = [
    { m: 1, agree: 1, won: true },
    { m: 1, agree: 1, won: false },
    { m: 2, agree: 0, won: false },
    { m: 3, agree: 0, won: false },
  ];
  assert.deepEqual(y12(xs), { y1: 50, y2: 50 });
  // random: each set agrees by 1/3
  const r = y12([{ m: 1, agree: 1 / 3, won: true }]);
  assert.ok(Math.abs((r.y1 ?? 0) - 100 / 3) < 1e-9 && r.y2 === 0);
  const a = withSe(xs);
  const b = withSe(xs);
  assert.deepEqual(a, b);
  assert.ok((a.y1se ?? 0) > 0 && a.sets === 4);
});

test('the card pairs: sets offering both, and what was kept', () => {
  const rows = [row(85, [1, 2, 3], 1), row(85, [2, 1, 4], 2), row(85, [1, 2, 5], 5), row(85, [1, 2, 6], null), row(85, [1, 3, 6], 1)];
  rows[3].rer = 'yes';
  assert.deepEqual(pairCount(rows, [1, 2], ['A', 'B'], 'x'), { cards: ['A', 'B'], who: 'x', sets: 4, kept: [1, 1], other: 1, unknown: 0, rerolled: 1 });
});

test('a card seen offered against bought: sets showing it, round 1 choice 1 among them, qualifying buyers and Solomon buyers', () => {
  const rows = [row(85, [1, 2, 3], 1), row(85, [1, 4, 5], 4), row(7, [6, 1, 2], 2)];
  rows[1].round = 2;
  rows[2].choice = 3;
  const d = match();
  const [a, b] = d.players;
  a.qual = true;
  a.hero = 85;
  a.items = [[30, 1, 0, 2]];
  b.qual = false;
  b.items = [[30, 1, 0, 2]];
  for (const p of d.players.slice(2)) p.qual = false;
  assert.deepEqual(cardSeen([d], rows, 1, 'A', 85), { card: 'A', offered: 3, round1choice1: 1, bought: 1, boughtSolomon: 1 });
});
