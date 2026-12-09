import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  TICKS_ASSUMED,
  boundedOrder,
  earlierGames,
  hexU32,
  markSets,
  marksOf,
  rankMatches,
  readMatch,
  setsOf,
  tickRateOf,
  waitBeforePost,
  type DemoRow,
  type DraftSet,
  type MetaPlayer,
} from '../train/drafts.ts';

const FIX = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'match-149525546.json'), 'utf8')) as {
  match: number;
  win: number;
  rows: DemoRow[];
  players: { hero: number; team: number; slot: number; items: [number, number, number, number][] }[];
};
const players: MetaPlayer[] = FIX.players.map((p) => ({ acc: 0, ...p }));
const facts = () => ({ badge: null, games: 0, wins: 0, earlier: 0 });

test('demo hex strings read as uint32 little-endian', () => {
  assert.equal(hexU32('4f91272900000000'), 690458959);
  assert.equal(hexU32('ffffffff00000000'), 0xffffffff);
  assert.equal(hexU32('0600000000000000'), 6);
  assert.equal(hexU32(123), 123);
});

test('the marks: badge 70, or 55% over 100 games; 10 earlier games on the hero below the match id', () => {
  assert.deepEqual(marksOf(70, 0, 0), { badge: true, wr: false });
  assert.deepEqual(marksOf(69, 100, 55), { badge: false, wr: true });
  assert.deepEqual(marksOf(null, 99, 99), { badge: false, wr: false });
  assert.deepEqual(marksOf(0, 200, 109), { badge: false, wr: false });
  assert.equal(earlierGames([5, 9, 10, 11, 20], 11), 3);
});

test('a saved demo result and metadata: the kept card of every set of one player, each bought as its set closed', () => {
  const d = readMatch({ m: FIX.match, t: 0, dur: 0, win: FIX.win }, players, FIX.rows, facts);
  assert.equal(d.tickRate, TICKS_ASSUMED);
  assert.equal(d.tickAssumed, true);
  // every pawn matched to a different player
  assert.equal(new Set(d.players.map((p) => p.pawn)).size, 8);
  const p = d.players.find((x) => x.hero === 72)!;
  assert.equal(p.pawn, 79);
  assert.deepEqual(
    p.sets.map((s) => [s.r, s.rr, s.kept]),
    [
      [2, 2, 2095565695],
      [2, 1, 2417568017],
      [3, 2, 865846625],
      [3, 1, 3812615317],
      [4, 2, 1009965641],
      [4, 1, 951866250],
    ],
  );
  assert.ok(p.sets.every((s) => s.rer === 'no'));
  // the kept card was bought as its set closed: game time = last tick / 64 + the same offset in every round
  const offsets = p.sets.map((s) => p.items.find((i) => i[1] === s.kept)![0] - s.t1 / 64);
  assert.ok(Math.max(...offsets) - Math.min(...offsets) < 6, offsets.join());
  // a set with an empty slot keeps its two cards
  assert.deepEqual(p.sets[5].o, [1152158042, 951866250, 0]);
  // seconds on screen at 64 ticks a second
  assert.equal(p.sets[0].s, (17097 - 16894) / 64);
});

test('rounds are shared by all pawns: the same round number for sets dealt at the same time', () => {
  const d = readMatch({ m: FIX.match, t: 0, dur: 0, win: FIX.win }, players, FIX.rows, facts);
  for (const p of d.players) for (const s of p.sets) assert.equal(s.r, s.t0 < 5000 ? 1 : s.t0 < 20000 ? 2 : s.t0 < 30000 ? 3 : 4);
});

test('a pawn whose draft drops out for a few seconds stays in its round; rr going back up opens the next', () => {
  // match 149516107, pawn 77: round 1 seen from 0 s, gone from 44.9 to 60.0 s (rr 2 before and after), then round 2 at 166.6 s
  const row = (pawn: number, id: number, rr: number, a: number, b: number, o: number[]): DemoRow => ({
    entity_index: pawn,
    id,
    rr,
    items: o,
    rare: [false, false, false],
    ub: [2, 2, 2],
    t0: Math.round(a * 64),
    t1: Math.round(b * 64),
  });
  const rows = [
    row(70, 0x11, 2, 0, 3.2, [0, 0, 0]),
    row(70, 0x18, 1, 3.2, 6.5, [1, 2, 3]),
    row(70, -1, 0, 10.7, 166.5, []),
    row(70, 0x1d, 3, 166.6, 178.4, [0, 0, 0]),
    row(70, 0x32, 3, 178.4, 180, [4, 5, 6]),
    row(77, 0x07, 3, 0, 41.8, [0, 0, 0]),
    row(77, 0x1a, 2, 41.9, 44.9, [7, 8, 9]),
    row(77, 0x1a, 2, 60, 70.3, [0, 0, 0]),
    row(77, 0x1b, 1, 70.3, 73.5, [10, 11, 12]),
    row(77, -1, 0, 73.5, 166.5, []),
    row(77, 0x22, 3, 166.6, 168.2, [0, 0, 0]),
    row(77, 0x25, 2, 168.2, 171.6, [13, 14, 15]),
    // a new round 12 s after the last draft row of round 2, rr up: round 3
    row(77, 0x26, 3, 183.6, 185, [16, 17, 18]),
  ];
  const r = Object.fromEntries(setsOf(rows).flatMap((p) => p.sets.map((s) => [s.o[0], s.r])));
  assert.deepEqual(r, { 1: 1, 7: 1, 10: 1, 4: 2, 13: 2, 16: 3 });
});

const set = (r: number, rr: number, id: number, o: number[]): DraftSet => ({
  r,
  rr,
  id,
  o,
  rare: [false, false, false],
  ub: [2, 2, 2],
  t0: id * 100,
  t1: id * 100 + 99,
  s: 0,
  z: false,
  kept: null,
  rer: 'no',
});

test('a made-up re-roll: a new id at the same rr with no option held is rerolled; a pick (rr down) is not', () => {
  const sets = [set(1, 3, 1, [11, 12, 13]), set(1, 3, 2, [14, 15, 16]), set(1, 2, 3, [17, 18, 19]), set(2, 3, 4, [21, 22, 23])];
  markSets(sets, new Set([15, 18, 22]));
  assert.deepEqual(
    sets.map((s) => [s.kept, s.rer]),
    [
      [null, 'yes'],
      [15, 'no'],
      [18, 'no'],
      [22, 'no'],
    ],
  );
  // a set whose card the player holds is not rerolled even when the next set has the same rr
  const held = [set(1, 2, 1, [11, 12, 13]), set(1, 2, 2, [14, 15, 16])];
  markSets(held, new Set([12, 15]));
  assert.deepEqual(
    held.map((s) => s.rer),
    ['no', 'no'],
  );
  // none or two options held: kept unknown
  const two = [set(1, 1, 1, [11, 12, 13])];
  markSets(two, new Set([11, 12]));
  assert.equal(two[0].kept, null);
});

test('a round with more than two rerolled sets marks all its sets unknown', () => {
  const sets = [
    set(1, 3, 1, [1, 2, 3]),
    set(1, 3, 2, [4, 5, 6]),
    set(1, 3, 3, [7, 8, 9]),
    set(1, 3, 4, [10, 11, 12]),
    set(1, 2, 5, [13, 14, 15]),
    set(2, 3, 6, [16, 17, 18]),
  ];
  markSets(sets, new Set([10, 13, 16]));
  assert.deepEqual(
    sets.map((s) => s.rer),
    ['unknown', 'unknown', 'unknown', 'unknown', 'unknown', 'no'],
  );
});

test('the saved match: a made-up re-roll put into the demo rows is marked', () => {
  // pawn 79 (hero 72) round 3, first set: a set dealt before it at the same rr with cards he does not hold
  const rows = FIX.rows.map((r) => ({ ...r }));
  const first = rows.find((r) => r.entity_index === 79 && hexU32(r.id) === 65)!;
  const t = first.t0;
  first.t0 = t + 100;
  rows.push({ ...first, id: 'ff00000000000000', items: ['01000000', '02000000', '03000000'], t0: t, t1: t + 99 });
  const d = readMatch({ m: FIX.match, t: 0, dur: 0, win: FIX.win }, players, rows, facts);
  const p = d.players.find((x) => x.hero === 72)!;
  const r3 = p.sets.filter((s) => s.r === 3);
  assert.deepEqual(
    r3.map((s) => [s.id, s.rer, s.kept]),
    [
      [255, 'yes', null],
      [65, 'no', 865846625],
      [68, 'no', 3812615317],
    ],
  );
});

test('a tick-rate column is used when the result has one', () => {
  assert.deepEqual(tickRateOf([{ tick_rate: 30 } as unknown as DemoRow]), { rate: 30, assumed: false });
  assert.deepEqual(tickRateOf(FIX.rows), { rate: 64, assumed: true });
  const d = readMatch(
    { m: FIX.match, t: 0, dur: 0, win: FIX.win },
    players,
    FIX.rows.map((r) => ({ ...r, tick_rate: 32 })),
    facts,
  );
  const s = d.players.find((x) => x.hero === 72)!.sets[0];
  assert.equal(s.s, (17097 - 16894) / 32);
});

test('matches by qualifying players, the higher id on a tie; badges read only where they can change the first n', async () => {
  assert.deepEqual(
    rankMatches([
      { m: 1, q: 2 },
      { m: 3, q: 4 },
      { m: 2, q: 4 },
    ]).map((x) => x.m),
    [3, 2, 1],
  );
  let seed = 7;
  const rnd = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const truth = new Map<number, number>();
  const bounds = Array.from({ length: 5000 }, (_, m) => {
    const hi = Math.floor(rnd() * 9);
    const lo = Math.floor(rnd() * (hi + 1) * 0.5);
    const q = lo + Math.floor(rnd() * (hi - lo + 1));
    truth.set(m, q);
    return { m, lo, hi };
  });
  let read = 0;
  const got = await boundedOrder(
    bounds,
    300,
    async (ms) => {
      read += ms.length;
      return ms.map((m) => truth.get(m)!);
    },
    200,
  );
  const want = rankMatches([...truth].map(([m, q]) => ({ m, q }))).slice(0, 300);
  assert.deepEqual(got.list, want);
  assert.ok(read < 5000, `read ${read}`);
});

test('at most 200 demo queries an hour, 18.5 s apart', () => {
  const now = 10_000_000;
  assert.equal(waitBeforePost([], now), 0);
  assert.equal(waitBeforePost([now - 1000], now), 17500);
  const full = Array.from({ length: 200 }, (_, i) => now - 3599_000 + i * 10);
  assert.equal(waitBeforePost(full, now), 1000);
});
