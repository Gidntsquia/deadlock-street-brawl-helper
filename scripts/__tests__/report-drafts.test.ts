import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Call, Reads } from '../../src/draft/core.ts';
import {
  MAX_HIGH_ELO_SCREENS,
  PLAN_DRAFTS,
  failedChecks,
  heroGroups,
  highEloScreens,
  passedChecks,
  screensMd,
  tiedNames,
  versus,
  withSe,
} from '../report-drafts.ts';
import { withNamedLog, type Choice } from '../report-057.ts';
import type { Row, Yardstick } from '../train/yardstick.ts';

const se = (y1: number, ec: number, y2: number) => ({ y1, y1se: 0.6, ec, ecse: 0.7, y2, y2se: 1.4 });
const rows = (b: number): Row[] => [
  { name: 'random', ...se(33.3, 35.4, -1.2), y1se: 0, twoCard: 355, tied: 0 },
  { name: '0.5.8', ...se(59.2, 61.4, 4.2), twoCard: 355, tied: 2 },
  { name: '0.5.9', ...se(b, b + 2, 1.1), twoCard: 400, tied: 450 },
];
const y: Yardstick = {
  made: '2026-12-09 12:00 ET',
  matches: 500,
  fitMatches: 350,
  testMatches: 150,
  players: {
    slots: 4000,
    badge: 960,
    wr: 1627,
    both: 878,
    qualifying: 3122,
    accounts: { all: 3500, badge: 250, wr: 400, both: 90, qualifying: 600 },
    read: 2851,
    out: { 'no pawn': 1, 'pawn under 3': 5, 'pawn two ways': 5, 'no game time': 0, 'over 5 rounds': 260 },
  },
  sets: { all: 23939, keptKnown: 19096, rerolled: 3950, fit: 13428, test: 5668 },
  unread: 0,
  rows: rows(47.5),
  diff: { y1: -11.7, y1se: 0.9, ec: -11.4, ecse: 0.9, y2: -3.1, y2se: 1.6 },
  covered: { sets: 12, rows: rows(50), diff: { y1: -9.2, y1se: 8, ec: -9.4, ecse: 8, y2: -3.1, y2se: 20 } },
  minHeroSets: 200,
  perHero: [
    { hero: 13, name: 'Haze', sets: 400, y058: 60, y059: 45, d: -15, se: 3, below: true },
    { hero: 7, name: 'Wraith', sets: 250, y058: 55, y059: 54, d: -1, se: 3, below: false },
  ],
  ship: { beats: false, y1: { d: -11.7, se: 0.9, past: -13.5, ok: false }, y2: { d: -3.1, se: 1.6, ok: false }, heroes: { named: ['Haze'], ok: false } },
  reroll: {
    '0.5.8': { sets: 5296, callYesRerolled: 631, callYesKept: 1231, callNoRerolled: 516, callNoKept: 2918 },
    '0.5.9': { sets: 5296, callYesRerolled: 100, callYesKept: 300, callNoRerolled: 1047, callNoKept: 3849 },
  },
  coverage: {
    cards: 8268,
    cardsRated: 24,
    items: 4069,
    itemsRated: 1200,
    pairsRated: 15000,
    vsRated: 30000,
    enhancedRated: 1500,
    modelHeroes: [13, 67],
    fitPlayers: 1996,
    fitSets: 16812,
    metaPlayers: 380000,
  },
  testCards: { all: 17000, rated: 160 },
  port: { sets: 5668, mismatches: 0 },
};
const ids: Record<string, number> = {
  'Spirit Burn': 1,
  'Greater Expansion': 2,
  'Spirit Snatch': 3,
  'Extra Spirit': 4,
  'Mystic Expansion': 5,
  'Mystic Burst': 6,
};
const names = {
  hero: (id: number) => (id === 85 ? 'Solomon' : id === 13 ? 'Haze' : id === 67 ? 'Paige' : `hero ${id}`),
  itemId: (n: string) => ids[n] ?? null,
};
const reads = (cards: string[]): Reads => ({
  hero: 85,
  enemies: [],
  cards: cards.map((name) => ({ name, enhanced: false })),
  round: 1,
  choice: 1,
  rerolls: 1,
  owned: [],
});
const saved: Choice[] = [
  {
    log: PLAN_DRAFTS.log,
    version: '0.5.8',
    at: '',
    draft: 1,
    reads: reads(['Extra Spirit', 'Mystic Expansion', 'Mystic Burst']),
    did: 'take Mystic Expansion',
  },
  { log: PLAN_DRAFTS.log, version: '0.5.8', at: '', draft: 8, reads: reads(['Spirit Snatch', 'Greater Expansion', 'Spirit Burn']), did: 'take Spirit Burn' },
  { log: 'console-x.log', version: '0.5.7', at: '', draft: 2, reads: reads(['Spirit Snatch', 'Mystic Burst', 'Spirit Burn']), did: 're-roll' },
];
const callOf = (r: Reads, scores: number[], rer = false): Call => {
  const best = scores.indexOf(Math.max(...scores));
  return {
    plates: r.cards.map((c, k) => ({ slot: k + 1, name: c.name, itemId: ids[c.name], score: scores[k], enhanced: false }) as any),
    take: rer ? 0 : best + 1,
    reroll: rer,
    call: rer ? 're-roll' : `take ${r.cards[best].name}`,
    tie: 0,
    gain: null,
    hold: null,
    chance: null,
  };
};
// 0.5.7 and 0.5.8 score 3, 2, 1 and take the first slot; 0.5.7 calls a re-roll on the rerolled draft
const call = (r: Reads, rules: number): Call => callOf(r, [3, 2, 1], rules === 7 && r.cards[0].name === 'Spirit Snatch' && r.cards[1].name === 'Mystic Burst');
// 0.5.9: the last two cards tie for first at 2 decimals
const call059 = (r: Reads): Call => callOf(r, [1.5, 2.304, 2.3]);

const md = (yy: Yardstick | null = y) => screensMd(highEloScreens(yy, saved, call as any, call059, names), '2026-12-09');

test('the screens: 10, each heading opening with one Answer, no table, the text rules kept', () => {
  const lines = md();
  const heads = lines.filter((l) => /^#{1,6} /.test(l));
  assert.ok(heads.length <= MAX_HIGH_ELO_SCREENS, String(heads.length));
  assert.equal(heads.length, 10);
  assert.match(lines[0], /^# High-elo drafts — 2026-12-09 — 0\.5\.9 from high-elo players only, against 0\.5\.8/);
  assert.ok(heads.slice(1).every((h) => h.startsWith('## ')));
  for (let i = 0; i < lines.length; i++) if (/^#/.test(lines[i])) assert.match(lines[i + 2], /^\*\*Answer:\*\* [A-Z0-9][^]*\.$/, lines[i]);
  assert.ok(!lines.some((l) => l.startsWith('|')));
  const body = lines
    .slice(1)
    .join('\n')
    .replace(/<!--[^]*?-->/g, '');
  assert.doesNotMatch(body, /!|—|→|·/);
  assert.doesNotMatch(body, /\b[bkcR][0-9]+\b/);
  const two = screensMd(highEloScreens(y, saved, call as any, call059, names), '2026-12-09', 2);
  assert.match(two[0], /^## High-elo drafts/);
  assert.equal(two.filter((l) => l.startsWith('### ')).length, 9);
});

test('the rows: Y1, either card and Y2 with SEs for random, 0.5.8 and 0.5.9, on the full Test and the well-covered sample', () => {
  const s = md().join('\n');
  assert.match(
    s,
    /\*\*Answer:\*\* 0\.5\.9 does not ship and the mod stays at 0\.5\.8, because 0\.5\.9 put the kept card first on 47\.5% of Test sets against 59\.2% for 0\.5\.8\./,
  );
  assert.match(s, /Random has 33\.3% \(SE 0\.0\), 0\.5\.8 has 59\.2% \(SE 0\.6\) and 0\.5\.9 has 47\.5% \(SE 0\.6\)\./);
  assert.match(s, /Random has 35\.4% \(SE 0\.7\), 0\.5\.8 has 61\.4% \(SE 0\.7\) and 0\.5\.9 has 49\.5% \(SE 0\.7\)\./);
  assert.match(s, /Random has minus 1\.2 points \(SE 1\.4\), 0\.5\.8 has 4\.2 points \(SE 1\.4\) and 0\.5\.9 has 1\.1 points \(SE 1\.4\)\./);
  assert.match(s, /0\.5\.9 is 11\.7 points below 0\.5\.8 \(SE 0\.9\)\./);
  assert.match(s, /0\.5\.9 is 3\.1 points below 0\.5\.8 \(SE 1\.6\)\./);
  assert.match(s, /Two or three cards tied for first on 450 Test sets under 0\.5\.9 and on 2 under 0\.5\.8\./);
  // the well-covered sample with its set count
  assert.match(s, /On the 12 Test sets where each card had 50 or more Fit offers, 0\.5\.9 put the kept card first on 50\.0% and 0\.5\.8 on 59\.2%\./);
  assert.match(s, /For Y1, random has 33\.3% \(SE 0\.0\), 0\.5\.8 has 59\.2% \(SE 0\.6\) and 0\.5\.9 has 50\.0% \(SE 0\.6\)\./);
  assert.match(s, /0\.5\.9 minus 0\.5\.8 is minus 9\.2 points \(SE 8\.0\) on Y1/);
  const empty = md({ ...y, covered: { ...y.covered, sets: 0 } }).join('\n');
  assert.match(empty, /No Test set had 50 or more Fit offers on every card, so the well-covered sample is empty\./);
  assert.match(empty, /Only 160 of the 17,000 cards offered on Test sets had 50 or more Fit offers on the hero\./);
});

test('the heroes below by over 2 SE, and the ship result with the failed checks and margins', () => {
  const s = md().join('\n');
  assert.match(s, /\*\*Answer:\*\* 0\.5\.9's Y1 is below 0\.5\.8's by over 2 SE on Haze, 1 of the 2 heroes with 200 or more Test sets\./);
  assert.match(s, /Each number is the points between 0\.5\.9's Y1 and 0\.5\.8's, with its SE in brackets\./);
  assert.match(s, /0\.5\.9 is below 0\.5\.8 by over 2 SE on Haze 15\.0 \(3\.0\)\./);
  assert.match(s, /It is below within 2 SE on Wraith 1\.0 \(3\.0\)\./);
  assert.doesNotMatch(s, /It is above by over 2 SE/);
  assert.deepEqual(
    heroGroups([
      { hero: 1, name: 'A', sets: 300, y058: 50, y059: 60, d: 10, se: 2, below: false },
      { hero: 2, name: 'B', sets: 300, y058: 50, y059: 51, d: 1, se: 2, below: false },
      { hero: 3, name: 'C', sets: 300, y058: 50, y059: 54, d: 4, se: 2, below: false },
      { hero: 4, name: 'D', sets: 300, y058: 50, y059: 49, d: -1, se: 2, below: false },
      { hero: 5, name: 'E', sets: 300, y058: 50, y059: 40, d: -10, se: 2, below: true },
      { hero: 6, name: 'F', sets: 300, y058: 50, y059: 50, d: -0.01, se: 2, below: false },
      { hero: 7, name: 'G', sets: 300, y058: null, y059: null, d: null, se: null, below: false },
    ]),
    [
      '0.5.9 is below 0.5.8 by over 2 SE on E 10.0 (2.0).',
      'It is below within 2 SE on D 1.0 (2.0).',
      'It is above or level within 2 SE on B 1.0 (2.0), C 4.0 (2.0) and F 0.0 (2.0).',
      'It is above by over 2 SE on A 10.0 (2.0).',
    ],
  );
  // more than four heroes below are counted in the Answer and the ship check; the lines still name each one
  const many = Array.from({ length: 6 }, (_, i) => ({ hero: 10 + i, name: `H${i}`, sets: 300, y058: 60, y059: 50, d: -10, se: 2, below: true }));
  const named = many.map((h) => h.name);
  const m6 = { ...y, perHero: many, ship: { ...y.ship, heroes: { named, ok: false } } };
  const s6 = md(m6).join('\n');
  assert.match(s6, /\*\*Answer:\*\* 0\.5\.9's Y1 is below 0\.5\.8's by over 2 SE on 6 of the 6 heroes with 200 or more Test sets\./);
  assert.match(
    s6,
    /0\.5\.9 is below 0\.5\.8 by over 2 SE on H0 10\.0 \(2\.0\), H1 10\.0 \(2\.0\), H2 10\.0 \(2\.0\), H3 10\.0 \(2\.0\), H4 10\.0 \(2\.0\) and H5 10\.0 \(2\.0\)\./,
  );
  assert.equal(failedChecks(m6)[2], '6 of the 6 heroes with 200 or more Test sets are below 0.5.8 by over 2 SE, so this check failed');
  assert.match(s, /\*\*Answer:\*\* 0\.5\.9 failed 3 of the three checks, so the version stays 0\.5\.8\./);
  assert.deepEqual(failedChecks(y), [
    'On Y1, 0.5.9 is 11.7 points below 0.5.8 where it had to be over 1.8 points above, so this check failed by 13.5 points',
    'On Y2, 0.5.9 is 3.1 points below 0.5.8 where it could not be below, so this check failed by 3.1 points',
    'Haze is below 0.5.8 by over 2 SE, so this check failed',
  ]);
  assert.match(
    s,
    /On Y1, 0\.5\.9 is 11\.7 points below 0\.5\.8 where it had to be over 1\.8 points above, so this check failed by 13\.5 points\. <!-- ship -->/,
  );
  const none = md({ ...y, perHero: [y.perHero[1]], ship: { ...y.ship, heroes: { named: [], ok: true } } }).join('\n');
  assert.match(none, /\*\*Answer:\*\* None of the 1 heroes with 200 or more Test sets has 0\.5\.9 below 0\.5\.8 by over 2 SE\./);
  assert.match(none, /No hero is below 0\.5\.8 by over 2 SE, so this check passed\./);
  const ships = { ...y, ship: { beats: true, y1: { d: 3, se: 1, past: 1, ok: true }, y2: { d: 0.5, se: 1, ok: true }, heroes: { named: [], ok: true } } };
  assert.deepEqual(failedChecks(ships), []);
  assert.deepEqual(passedChecks(ships), [
    'On Y1, 0.5.9 is 3.0 points above 0.5.8, over 2 SE of 1.0, so this check passed',
    'On Y2, 0.5.9 is 0.5 points above 0.5.8, so this check passed',
    'No hero is below 0.5.8 by over 2 SE, so this check passed',
  ]);
  assert.match(md(ships).join('\n'), /0\.5\.9 passed all three checks, so it is built as version 0\.5\.9\./);
});

test('what 0.5.9 has a rate for, the re-rolls, your picks, and drafts 1 and 8 under both builds', () => {
  const lines = md();
  const s = lines.join('\n');
  assert.match(s, /\*\*Answer:\*\* 0\.5\.9 has a pick rate for 24 of 8,268 hero-cards and a win rate for 1,200 of 4,069 hero-items\./);
  assert.match(s, /Pick rates count 16,812 Fit replay sets of 1,996 qualifying players\./);
  assert.match(
    s,
    /The other tables and the build-fit model, retrained for the 2 heroes with 50 or more qualifying winners, count 380,000 qualifying players in every match from 29 November to the first Test match\. <!-- coverage\.metaPlayers; modelHeroes: Haze and Paige -->/,
  );
  assert.match(s, /The enemy, pair and enhanced tables have 30,000, 15,000 and 1,500 rows with 50 picks\./);
  assert.match(s, /gave 0\.5\.8's exact call on 5,668 of 5,668 Test sets/);
  assert.match(s, /0\.5\.9 called a re-roll on 400 of 5,296 Test sets with one left, and players rerolled 25\.0% of those/);
  // the user's takes: 0.5.7 and 0.5.8 put the first slot first (his card on neither); 0.5.9's tie holds Mystic Expansion and Spirit Burn
  assert.match(s, /Of your 2 logged takes, [^,]+ put your card first on 0, [^,]+ on 0 and 0\.5\.9 on 2\./);
  assert.match(s, /You rerolled 1 time, and 0\.5\.7 had called a re-roll on 1 of them, 0\.5\.8 on 0 and 0\.5\.9 on 0\./);
  const last = lines.slice(lines.length - 1 - [...lines].reverse().findIndex((l) => l.startsWith('#'))).join('\n');
  assert.match(last, /^## Drafts 1 and 8/);
  assert.match(
    last,
    /\*\*Answer:\*\* In draft 1, 0\.5\.8 puts Extra Spirit first and 0\.5\.9 Mystic Expansion, and in draft 8, 0\.5\.8 puts Spirit Snatch first and 0\.5\.9 Greater Expansion\./,
  );
  assert.match(last, /In draft 1 you were Solomon and took Mystic Expansion\./);
  assert.match(last, /0\.5\.8 gives Extra Spirit 3\.00, Mystic Expansion 2\.00 and Mystic Burst 1\.00\./);
  assert.match(last, /0\.5\.9 gives them 1\.50, 2\.30 and 2\.30, so Mystic Expansion and Mystic Burst tie for first\./);
  assert.match(last, /In draft 8 you were Solomon and took Spirit Burn\./);
  assert.match(last, /0\.5\.8 gives Spirit Snatch 3\.00, Greater Expansion 2\.00 and Spirit Burn 1\.00\./);
});

test('wording and ties: differences in words, negatives as minus, the cards tied for first at 2 decimals', () => {
  assert.equal(versus(4.24), '4.2 points above');
  assert.equal(versus(-1.0), '1.0 point below');
  assert.equal(versus(0.04), 'level with');
  assert.equal(withSe(-1.2, 1.3, ' points'), 'minus 1.2 points (SE 1.3)');
  assert.equal(withSe(-0.01, 1.3), '0.0% (SE 1.3)');
  const r = reads(['Spirit Burn', 'Greater Expansion', 'Spirit Snatch']);
  assert.deepEqual(tiedNames(callOf(r, [2.304, 2.3, 2.296])), ['Spirit Burn', 'Greater Expansion', 'Spirit Snatch']);
  assert.deepEqual(tiedNames(callOf(r, [2.31, 2.3, 1])), ['Spirit Burn']);
  assert.match(md(null)[0], /^# High-elo drafts — 2026-12-09 — No drafts read yet/);
});

test("the plan's log inside a longer saved copy of the same session counts once, under the plan's name", () => {
  const at = (c: Choice, t: string, log: string): Choice => ({ ...c, at: t, log });
  const plan = [at(saved[0], '12/09 10:33:24', PLAN_DRAFTS.log), at(saved[1], '12/09 10:38:27', PLAN_DRAFTS.log)];
  // the game's console.log kept later under its own time: the plan's two choices and one from the afternoon
  const later = 'console-2026-12-09-1357.log';
  const kept = [at(saved[0], '12/09 10:33:24', later), at(saved[1], '12/09 10:38:27', later), at(saved[2], '12/09 12:39:14', later)];
  const both = withNamedLog(kept, plan);
  assert.equal(both.length, 3);
  assert.deepEqual(
    both.map((c) => [c.log, c.draft]),
    [
      [PLAN_DRAFTS.log, 1],
      [PLAN_DRAFTS.log, 8],
      [later, 2],
    ],
  );
  // nothing saved yet: the plan's choices are all added
  assert.deepEqual(withNamedLog([], plan), plan);
});
