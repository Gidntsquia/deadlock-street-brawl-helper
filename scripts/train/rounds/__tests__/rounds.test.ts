import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fullData } from '../../../build/bundle-data.ts';
import { DUEL_VALUES, duelValue, effectiveHealth, gunDps, type DuelFile, type Gun, type Stats } from '../../duel-values.ts';
import { buildMatch, roundsOf, windowStarts, type LakeMatch, type LakePlayer, type RoundMatch } from '../build.ts';
import { axesOf, roundSetOf } from '../data.ts';
import { layoutOf, lossOf, scoreOf, type Model } from '../model.ts';
import { expectedRate, OrderBook } from '../orders.ts';
import { HELD_FROM, windowOf } from '../read.ts';
import { calibration, meanLoss, median, pairedGap, slopeOf } from '../stats.ts';

const ITEM = 500;
const OTHER = 501;
const PILL = 900;
const ENH = 3 << 16;
const facts = { draftable: (id: number): boolean => id === ITEM || id === OTHER, bar: (): number[] => [PILL, 901, 902, 903] };
const player = (team: string, account: number, more: Partial<LakePlayer> = {}): LakePlayer => ({
  team,
  hero: 1,
  account,
  left: 0,
  it: [10, 100, 200],
  ii: [ITEM, OTHER, ITEM],
  isold: [0, 0, 0],
  iu: [0, 0, ENH],
  ...more,
});
const lake = (won: string[], players?: LakePlayer[]): LakeMatch => ({
  m: 7,
  t: 1,
  mode: 'Unranked',
  won,
  secs: [],
  players: players ?? [0, 1, 2, 3, 4, 5, 6, 7].map((k) => player(k < 4 ? 'Team0' : 'Team1', 100 + k)),
});

test('buys more than 30 s apart start a new round window', () => {
  assert.deepEqual(windowStarts([10, 12, 40, 100, 131, 135]), [10, 100, 131]);
});

test('a match becomes rounds: items owned at each round start, Enhanced from the shop bits, the score before the round and the winner', () => {
  const d = buildMatch(lake(['Team0', 'Team1', 'Team0', 'Team0']), facts);
  assert.equal(typeof d, 'string');
  const three = buildMatch(lake(['Team0', 'Team1', 'Team1', 'Team1'].slice(1)), facts) as RoundMatch;
  assert.deepEqual(three.w, [1, 1, 1]);
  assert.deepEqual(three.p[0].items, [
    [ITEM, 1, 1, 9],
    [OTHER, 0, 2, 9],
  ]);
  const rounds = roundsOf(three);
  assert.deepEqual(
    rounds.map((r) => [r.r, r.score, r.won]),
    [
      [1, [0, 0], 1],
      [2, [0, 1], 1],
      [3, [0, 2], 1],
    ],
  );
  assert.deepEqual(rounds[0].teams[0][0].items, [{ id: ITEM, enhanced: true }]);
  assert.equal(rounds[1].teams[1][3].items.length, 2);
  assert.equal(rounds[0].teams[1][0].account, 104);
});

test('an ability upgrade is a pill, never an item, and the Enhanced bits on it are not an Enhanced card', () => {
  const p = player('Team0', 100, { it: [10, 11, 100, 200], ii: [ITEM, PILL, OTHER, ITEM], isold: [0, 0, 0, 0], iu: [0, ENH, 0, 0] });
  const d = buildMatch(
    lake(['Team1', 'Team1', 'Team1'], [p, ...[1, 2, 3, 4, 5, 6, 7].map((k) => player(k < 4 ? 'Team0' : 'Team1', 100 + k))]),
    facts,
  ) as RoundMatch;
  assert.deepEqual(d.p[0].pills, [0]);
  assert.deepEqual(d.p[0].items, [
    [ITEM, 0, 1, 9],
    [OTHER, 0, 2, 9],
  ]);
});

test('matches that are not a clean 4 against 4 to three wins are left out, each with its reason', () => {
  const won = ['Team1', 'Team1', 'Team1'];
  assert.equal(buildMatch({ ...lake(won), mode: 'Ranked' }, facts), 'mode');
  assert.equal(buildMatch(lake(won, lake(won).players.slice(1)), facts), 'players');
  assert.equal(buildMatch(lake(['Team1', 'Team1']), facts), 'rounds');
  assert.equal(buildMatch(lake(won, [player('Team0', 1, { left: 60 }), ...lake(won).players.slice(1)]), facts), 'left');
  assert.equal(buildMatch(lake(['Team1', 'Team0', 'Team1', 'Team1']), facts), 'windows');
});

test('the windows follow the patch, the first Test match and Dec 11 midnight ET', () => {
  assert.equal(windowOf({ m: 1, t: 0 }), null);
  assert.equal(windowOf({ m: 149643941, t: HELD_FROM - 1 }), 'fit');
  assert.equal(windowOf({ m: 149643942, t: HELD_FROM - 1 }), 'tune');
  assert.equal(windowOf({ m: 1, t: HELD_FROM }), 'held');
  assert.equal(new Date(HELD_FROM * 1000).toISOString(), '2026-12-11T05:00:00.000Z');
});

const gun: Gun = { health: 1000, damage: 10, cycle: 0.1, burst: 1, burstGap: 0, clip: 20, reload: 2 };
const none: Stats = { damagePct: 0, fireRatePct: 0, clipPct: 0, clip: 0, health: 0, baseHealthPct: 0, maxHealthPct: 0, bulletResistPct: 0 };

test('the duel value is the log of gun DPS times effective health with the item over without', () => {
  assert.equal(gunDps(gun, none), (10 * 20) / (20 / 10 + 2));
  assert.equal(effectiveHealth(gun, { ...none, bulletResistPct: 50 }), 2000);
  assert.equal(duelValue(gun, none), 0);
  assert.equal(duelValue(gun, { ...none, damagePct: 20, health: 100 }), Math.round(Math.log(1.2 * 1.1) * 1000) / 1000);
});

test('the duel values file has a row per hero and item, and an item with no stat property is 0 on every hero', () => {
  const file = JSON.parse(readFileSync(DUEL_VALUES, 'utf8')) as DuelFile;
  const full = fullData();
  const heroes = Object.keys(file.heroes);
  assert.equal(heroes.length, full.heroes.length);
  assert.ok(file.items.length > 150);
  for (const h of heroes) assert.deepEqual([file.heroes[h].plain.length, file.heroes[h].enhanced.length], [file.items.length, file.items.length]);
  const zero = file.items.filter((_, i) => heroes.every((h) => file.heroes[h].plain[i] === 0));
  assert.ok(zero.length > 20 && zero.length < file.items.length - 20, String(zero.length));
  assert.ok(!JSON.stringify(file).includes('account'));
});

function madeMatches(): RoundMatch[] {
  const ax = axesOf();
  const out: RoundMatch[] = [];
  for (let m = 0; m < 12; m++)
    out.push({
      m,
      t: 1,
      w: [m % 2, (m >> 1) % 2, 1, 0, m % 2].slice(0, 3 + (m % 3)),
      p: [0, 1, 2, 3, 4, 5, 6, 7].map((k) => ({
        a: (m * 3 + k) % 11,
        h: ax.heroes[(m + k) % 5],
        team: k < 4 ? 0 : 1,
        items: [
          [ax.items[(m + 2 * k) % 9], k % 2 ? 1 : 0, 1, 9],
          [ax.items[(m + k + 3) % 9], 0, 2, 4],
        ],
        pills: [],
      })),
    });
  return out;
}

test('the gradient of the round loss is its slope, with and without the rank terms', () => {
  const ax = axesOf();
  const accounts = new Map<number, number>();
  const set = roundSetOf(madeMatches(), ax, (a) => accounts.get(a) ?? accounts.set(a, accounts.size).size - 1);
  for (const rank of [0, 2]) {
    const m: Model = { ax, at: layoutOf(ax, accounts.size, rank), opts: { l2: 2, playerL2: 4, items: true, players: true } };
    const f = lossOf(m, set);
    const x = Float64Array.from({ length: m.at.size }, (_, i) => Math.sin(i) * 0.1);
    const g = new Float64Array(m.at.size);
    f(x, g);
    const used = Array.from(g.keys()).filter((i) => Math.abs(g[i]) > 1e-3);
    assert.ok(used.length > 30);
    for (const i of [...used.slice(0, 20), ...used.slice(-20), m.at.duel, m.at.score]) {
      const up = Float64Array.from(x);
      const down = Float64Array.from(x);
      up[i] += 1e-5;
      down[i] -= 1e-5;
      const slope = (f(up, new Float64Array(m.at.size)) - f(down, new Float64Array(m.at.size))) / 2e-5;
      assert.ok(Math.abs(slope - g[i]) < 1e-4 * Math.max(1, Math.abs(slope)), `${rank}: ${i}: ${slope} against ${g[i]}`);
    }
  }
});

test('with every weight 0 each round scores as a coin flip, and the team sums are a difference', () => {
  const ax = axesOf();
  const set = roundSetOf(madeMatches(), ax, (a) => a);
  const m: Model = { ax, at: layoutOf(ax, 11, 0), opts: { l2: 1, playerL2: 4, items: true, players: true } };
  const flat = scoreOf(m, set, new Float64Array(m.at.size));
  assert.ok(Math.abs(meanLoss(flat) - Math.log(2)) < 1e-12);
  assert.equal(
    flat.p.length,
    flat.rounds.reduce((a, n) => a + n, 0),
  );
  const x = new Float64Array(m.at.size);
  for (let i = m.at.heroRound; i < m.at.heroItem; i++) x[i] = 0.7;
  assert.ok(Math.abs(meanLoss(scoreOf(m, set, x)) - Math.log(2)) < 1e-12);
});

test('paired gap, median, calibration and slope', () => {
  const a = { loss: Float64Array.of(2, 4, 6), rounds: Float64Array.of(2, 2, 2), p: Float32Array.of(0.1, 0.9, 0.2, 0.8), y: Uint8Array.of(0, 1, 0, 1) };
  const b = { ...a, loss: Float64Array.of(1, 3, 5) };
  assert.deepEqual(pairedGap(a, b), { mean: 0.5, se: 0 });
  assert.equal(median([3, 1, 2, 10]), 2.5);
  const bins = calibration(a, 2);
  assert.deepEqual(
    bins.map((x) => [x.rounds, x.won]),
    [
      [2, 0],
      [2, 1],
    ],
  );
  assert.ok(Math.abs(slopeOf([0, 1, 2, 3].map((x) => ({ x, y: 2 * x + 1, w: 1 + x }))) - 2) < 1e-12);
});

test('an ability order is ranked by round wins above what its players win in their other matches', () => {
  const order = [0, 3, 6, 9, 1, 2, 4, 7, 10, 5, 8, 11];
  const worse = [3, 0, 6, 9, 4, 5, 1, 7, 10, 2, 8, 11];
  const match = (m: number, w: number[], pills: number[], hero = 1): RoundMatch => ({
    m,
    t: 1,
    w,
    p: [
      { a: 1, h: hero, team: 0, items: [], pills },
      ...[2, 3, 4, 5, 6, 7, 8].map((a) => ({ a, h: 99, team: (a < 5 ? 0 : 1) as 0 | 1, items: [], pills: [] })),
    ],
  });
  const ds = [
    match(1, [0, 0, 0], order),
    match(2, [0, 0, 1, 0], order),
    match(3, [1, 1, 1], worse),
    match(4, [1, 0, 1, 1], worse),
    match(5, [0, 1, 0, 1, 0], [0, 3]),
  ];
  const book = new OrderBook();
  for (const d of ds) book.count(d);
  for (const d of ds) book.add(d);
  assert.equal(book.best(1), null);
  const best = book.best(1, 2);
  assert.ok(best);
  assert.deepEqual([best.matches, best.wins, best.played, best.full], [2, 2, 7, 4]);
  assert.ok(best.rate > 0.5);
  assert.equal(book.best(1, 3), null);
  assert.equal(expectedRate({ rounds: 0, won: 0 }), 0.5);
  assert.equal(expectedRate({ rounds: 20, won: 20 }), 0.75);
});
