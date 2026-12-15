import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fullData } from '../slim.ts';
import {
  TICKS_ASSUMED,
  boundedOrder,
  clustersOf,
  creditSets,
  earlierGames,
  hexU32,
  markRerolls,
  marksOf,
  pairPawns,
  rankMatches,
  readMatch,
  setsOf,
  tickRateOf,
  waitBeforePost,
  type DemoRow,
  type DraftSet,
  type MetaPlayer,
  type PawnSets,
  type Purchase,
} from '../train/drafts.ts';
import { gameFactsOf } from '../train/sets.ts';

function must<T>(x: T | null | undefined): T {
  assert.ok(x !== null && x !== undefined);
  return x;
}

const FIX = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'match-149525546.json'), 'utf8')) as {
  match: number;
  win: number;
  rows: DemoRow[];
  players: { hero: number; team: number; slot: number; items: Purchase[] }[];
};
const players: MetaPlayer[] = FIX.players.map((p) => ({ acc: 0, ...p }));
const facts = () => ({ badge: null, games: 0, wins: 0, earlier: 0 });
const { draftable } = gameFactsOf(fullData());
const read = (rows = FIX.rows) => readMatch({ m: FIX.match, t: 0, dur: 0, win: FIX.win }, players, rows, facts, draftable);

/**
 * The saved match read by hand from the plan's rules (a separate Python reading of the fixture, not this code): per hero,
 * the pawn and each set in tick order as [set id, choice, kept card, round]; the round where the kept card is known.
 */
const HAND: Record<number, { pawn: number; sets: [number, number, number | null, number | null][] }> = {
  65: {
    pawn: 68,
    sets: [
      [25, 3, 2095565695, 1],
      [39, 2, 1144549437, 2],
      [46, 3, null, null],
      [49, 3, 865958998, 2],
      [66, 2, 1282141666, 3],
      [70, 3, 800008313, 3],
      [96, 2, 3791587546, 4],
      [101, 3, null, null],
      [106, 3, 630839635, 4],
    ],
  },
  11: {
    pawn: 69,
    sets: [
      [47, 1, 112198670, 2],
      [52, 2, 630839635, 2],
      [54, 3, 2717651715, 2],
      [67, 2, 343572757, 3],
      [71, 3, null, null],
      [100, 2, 1804594021, 4],
      [105, 3, 3331811235, 4],
    ],
  },
  1: {
    pawn: 70,
    sets: [
      [26, 2, 2603935618, 1],
      [28, 3, 2739107182, 1],
      [55, 2, 811521119, 2],
      [56, 3, 3144988365, 2],
      [78, 2, 4075861416, 3],
      [80, 3, 3696726732, 3],
      [107, 2, null, null],
      [108, 2, 1282141666, 5],
      [109, 3, 1055679805, 5],
    ],
  },
  4: {
    pawn: 72,
    sets: [
      [40, 1, 3970837787, 2],
      [45, 2, 1932939246, 2],
      [51, 3, null, null],
      [53, 3, 3294954488, 2],
      [72, 2, 395944548, 3],
      [75, 3, 865846625, 3],
      [93, 2, 2947183272, 4],
      [99, 3, 3577481646, 4],
    ],
  },
  78: {
    pawn: 74,
    sets: [
      [27, 3, 619484391, 1],
      [42, 2, 1193964439, 2],
      [44, 3, 2519598785, 2],
      [73, 2, 1102081447, 3],
      [76, 3, null, null],
      [95, 2, 2121044373, 4],
      [104, 3, 343572757, 4],
    ],
  },
  87: {
    pawn: 77,
    sets: [
      [37, 2, 2717651715, 2],
      [50, 3, 1193964439, 2],
      [69, 2, null, null],
      [74, 2, 3696726732, 3],
      [77, 3, 3361811174, 3],
      [94, 2, null, null],
      [98, 2, 334300056, 4],
      [103, 3, 3977876567, 4],
    ],
  },
  85: {
    pawn: 78,
    sets: [
      [38, 2, 1193964439, 2],
      [48, 3, 2121044373, 2],
      [79, 1, 1235347618, 3],
      [81, 2, 1152158042, 3],
      [82, 3, 343572757, 3],
      [91, 2, 2617435668, 4],
      [102, 3, null, null],
    ],
  },
  72: {
    pawn: 79,
    sets: [
      [41, 2, 2095565695, 2],
      [43, 3, 2417568017, 2],
      [65, 2, 865846625, 3],
      [68, 3, 3812615317, 3],
      [92, 2, 1009965641, 4],
      [97, 3, 951866250, 4],
    ],
  },
};
/** The sets of the hand reading with no option bought in their window and a set of other options next at the same rr. */
const HAND_REROLLED = ['65:46', '65:101', '1:107', '4:51', '87:69', '87:94'];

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

test('the saved match: player, kept card, round and choice of every set, as read by hand', () => {
  const d = read();
  assert.equal(d.tickRate, TICKS_ASSUMED);
  // the median over paired sets with exactly one option bought of purchase time minus last tick / 64
  assert.equal(d.offset, 29.4765625);
  assert.equal(d.players.length, 8);
  for (const p of d.players) {
    const want = HAND[p.hero];
    assert.equal(p.pawn, want.pawn, `hero ${p.hero}`);
    assert.equal(p.out, null);
    const sets = [...p.sets].sort((a, b) => a.t0 - b.t0);
    assert.deepEqual(
      sets.map((s) => [s.id, s.choice, s.kept, s.kept === null ? null : s.round]),
      want.sets,
      `hero ${p.hero}`,
    );
    for (const s of sets) assert.equal(s.rer, HAND_REROLLED.includes(`${p.hero}:${s.id}`) ? 'yes' : 'no', `hero ${p.hero} set ${s.id}`);
  }
  // a set with no kept card takes the round of the next set of its replay round: hero 4's rerolled set 51 is in round 2
  const h4 = must(d.players.find((x) => x.hero === 4));
  assert.equal(must(h4.sets.find((s) => s.id === 51)).round, 2);
  // a set with an empty slot keeps its two cards; seconds on screen at 64 ticks a second
  const h72 = must(d.players.find((x) => x.hero === 72));
  assert.deepEqual(must(h72.sets.find((s) => s.id === 97)).o, [1152158042, 951866250, 0]);
  assert.equal(must(h72.sets.find((s) => s.id === 41)).s, (17097 - 16894) / 64);
});

test('a twice-offered card is kept only in the set whose window holds its purchase', () => {
  const d = read();
  // hero 4: card 395944548 offered in set 51 (round 2) and set 72 (round 3), bought at 449 s, inside set 72's window
  const h4 = must(d.players.find((x) => x.hero === 4));
  const twice = h4.sets.filter((s) => s.o.includes(395944548));
  assert.deepEqual(
    twice.map((s) => [s.id, s.kept]),
    [
      [51, null],
      [72, 395944548],
    ],
  );
  // hero 85: card 3261353684 offered in sets 38 and 48 of round 2, bought at 680 s in round 4: kept in neither
  const h85 = must(d.players.find((x) => x.hero === 85));
  assert.deepEqual(
    h85.sets.filter((s) => s.o.includes(3261353684)).map((s) => [s.id, s.kept]),
    [
      [38, 1193964439],
      [48, 2121044373],
    ],
  );
});

test('rounds are shared by all pawns: the same round number for sets dealt at the same time', () => {
  const d = read();
  for (const p of d.players) for (const s of p.sets) assert.equal(s.r, s.t0 < 5000 ? 1 : s.t0 < 20000 ? 2 : s.t0 < 30000 ? 3 : 4);
});

test('a pawn whose draft drops out for a few seconds stays in its round; rr going back up opens the next', () => {
  // match 149516107, pawn 77: round 1 seen from 0 s, gone from 44.9 to 60.0 s (rr 2 before and after), then round 2 at 166.6 s
  const row = (pawn: number, id: number, rr: number, span: [number, number], o: number[]): DemoRow => ({
    entity_index: pawn,
    id,
    rr,
    items: o,
    rare: [false, false, false],
    ub: [2, 2, 2],
    t0: Math.round(span[0] * 64),
    t1: Math.round(span[1] * 64),
  });
  const rows = [
    row(70, 0x11, 2, [0, 3.2], [0, 0, 0]),
    row(70, 0x18, 1, [3.2, 6.5], [1, 2, 3]),
    row(70, -1, 0, [10.7, 166.5], []),
    row(70, 0x1d, 3, [166.6, 178.4], [0, 0, 0]),
    row(70, 0x32, 3, [178.4, 180], [4, 5, 6]),
    row(77, 0x07, 3, [0, 41.8], [0, 0, 0]),
    row(77, 0x1a, 2, [41.9, 44.9], [7, 8, 9]),
    row(77, 0x1a, 2, [60, 70.3], [0, 0, 0]),
    row(77, 0x1b, 1, [70.3, 73.5], [10, 11, 12]),
    row(77, -1, 0, [73.5, 166.5], []),
    row(77, 0x22, 3, [166.6, 168.2], [0, 0, 0]),
    row(77, 0x25, 2, [168.2, 171.6], [13, 14, 15]),
    // a new round 12 s after the last draft row of round 2, rr up: round 3
    row(77, 0x26, 3, [183.6, 185], [16, 17, 18]),
  ];
  const r = Object.fromEntries(setsOf(rows).flatMap((p) => p.sets.map((s) => [s.o[0], s.r])));
  assert.deepEqual(r, { 1: 1, 7: 1, 10: 1, 4: 2, 13: 2, 16: 3 });
});

const set = (r: number, rr: number, id: number, o: number[], t0 = id * 640): DraftSet => ({
  r,
  rr,
  id,
  o,
  rare: [false, false, false],
  ub: [2, 2, 2],
  t0,
  t1: t0 + 320,
  s: 5,
  z: false,
  choice: 4 - rr,
  round: null,
  credit: 0,
  kept: null,
  kt: null,
  rer: 'no',
});

test('a purchase in two windows counts for the later-opened set; two options bought in one window leave it unknown', () => {
  // windows at offset 0: set 1 from 10 s to 25 s, set 2 from 12 s to 27 s; card 7 is in both and bought at 20 s
  const sets = [set(1, 3, 1, [7, 8, 9], 640), set(1, 2, 2, [7, 10, 11], 768), set(1, 1, 3, [12, 13, 14], 3200)];
  creditSets(
    sets,
    [
      [20, 7, 0, 0],
      [52, 12, 0, 0],
      [53, 13, 0, 0],
      [99, 8, 0, 0],
    ],
    0,
  );
  assert.deepEqual(
    sets.map((s) => [s.credit, s.kept, s.kt]),
    [
      [0, null, null],
      [1, 7, 20],
      [2, null, null],
    ],
  );
});

test('a made-up re-roll: no purchase credited, then other options at the same rr; a pick (rr down) is not one', () => {
  const sets = [set(1, 3, 1, [11, 12, 13]), set(1, 3, 2, [14, 15, 16]), set(1, 2, 3, [17, 18, 19]), set(2, 2, 4, [21, 22, 23]), set(2, 1, 5, [24, 25, 26])];
  sets[1].credit = 1;
  markRerolls(sets);
  assert.deepEqual(
    sets.map((s) => s.rer),
    ['yes', 'no', 'no', 'no', 'no'],
  );
  // the same options again at the same rr is no re-roll
  const same = [set(1, 2, 1, [1, 2, 3]), set(1, 2, 2, [3, 2, 1])];
  markRerolls(same);
  assert.equal(same[0].rer, 'no');
});

test('the saved match: a made-up re-roll put into the demo rows is marked, and the next set keeps its card', () => {
  // pawn 79 (hero 72), round 3, first set: a set dealt just before it at the same rr with cards he never bought
  const rows = FIX.rows.map((r) => ({ ...r }));
  const first = must(rows.find((r) => r.entity_index === 79 && hexU32(r.id) === 65));
  const t = first.t0;
  first.t0 = t + 100;
  rows.push({ ...first, id: 'ff00000000000000', items: ['01000000', '02000000', '03000000'], t0: t, t1: t + 99 });
  const p = must(read(rows).players.find((x) => x.hero === 72));
  const r3 = p.sets.filter((s) => s.r === 3).sort((a, b) => a.t0 - b.t0);
  assert.deepEqual(
    r3.map((s) => [s.id, s.rer, s.kept, s.choice, s.round]),
    [
      [255, 'yes', null, 2, 3],
      [65, 'no', 865846625, 2, 3],
      [68, 'no', 3812615317, 3, 3],
    ],
  );
});

test('pawns pair by the assignment matching the most option ids; a pawn under 3 or paired two ways is left out', () => {
  const pawn = (n: number, o: number[]): PawnSets => ({ pawn: n, sets: [set(1, 2, n, o)] });
  // pawn 1 matches player 0 on 4 ids; pawn 2 matches player 1 on 2 ids (under 3); pawn 3 holds the same ids as players 2 and 3
  const r = pairPawns(
    [pawn(1, [1, 2, 3, 4]), pawn(2, [5, 6, 0]), pawn(3, [7, 8, 9])],
    [
      [1, 2, 3, 4, 5],
      [5, 6],
      [7, 8, 9],
      [7, 8, 9],
    ],
  );
  assert.equal(r.pawnOf.get(0)?.pawn, 1);
  assert.equal(r.why.get(1), 'pawn under 3');
  assert.equal(r.why.get(2), 'pawn two ways');
  assert.equal(r.why.get(3), 'pawn two ways');
});

test('rounds: draftable purchases split at gaps over 25 s; a player with over 5 is left out', () => {
  assert.deepEqual(clustersOf([10, 30, 56, 100, 125, 151]), [
    [10, 30],
    [56, 56],
    [100, 125],
    [151, 151],
  ]);
  // hero 72 with two more lone purchases of a draftable card far from the others: 6 clusters
  const extra = must(must(FIX.players.find((p) => p.hero === 72)).items.find((i) => draftable(i[1])));
  const more = players.map((p) => (p.hero === 72 ? { ...p, items: [...p.items, [900, extra[1], 0, 0] as Purchase, [1000, extra[1], 0, 0] as Purchase] } : p));
  const d = readMatch({ m: FIX.match, t: 0, dur: 0, win: FIX.win }, more, FIX.rows, facts, draftable);
  const p = must(d.players.find((x) => x.hero === 72));
  assert.equal(p.rounds, 6);
  assert.equal(p.out, 'over 5 rounds');
});

test('a tick-rate column is used when the result has one', () => {
  assert.deepEqual(tickRateOf([{ tick_rate: 30 } as unknown as DemoRow]), { rate: 30, assumed: false });
  assert.deepEqual(tickRateOf(FIX.rows), { rate: 64, assumed: true });
  const s = read(FIX.rows.map((r) => ({ ...r, tick_rate: 32 })))
    .players.flatMap((x) => x.sets)
    .find((x) => x.id === 41 && x.t0 === 16894);
  assert.ok(s);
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
      return ms.map((m) => must(truth.get(m)));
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
