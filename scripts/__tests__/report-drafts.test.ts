import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Call, Reads } from '../../src/draft/core.ts';
import { MAX_HIGH_ELO_SCREENS, PLAN_DRAFTS, heroGroups, highEloScreens, missed, screensMd, tiedNames, versus, withSe } from '../report-drafts.ts';
import { withNamedLog, type Choice } from '../report-057.ts';
import { TABLE_SWAP, solidOf, type Row, type Yardstick } from '../train/yardstick.ts';

const se = (y1: number, ec: number, y2: number) => ({ y1, y1se: 0.6, ec, ecse: 0.7, y2, y2se: 1.4 });
const rows = (b: number): Row[] => [
  { name: 'random', ...se(33.3, 35.4, -1.2), y1se: 0, twoCard: 355, tied: 0 },
  { name: '0.5.8', ...se(59.2, 61.4, 4.2), twoCard: 355, tied: 2 },
  { name: 'per-card fit', ...se(63.8, 70.1, 2.2), twoCard: 900, tied: 40 },
  { name: '0.5.9', ...se(b, b + 2, 1.1), twoCard: 400, tied: 450 },
];
const diff = { y1: 4.3, y1se: 0.5, ec: 6.1, ecse: 0.9, y2: -3.1, y2se: 1.6 };
const cdiff = { y1: 2.9, y1se: 2, ec: -9.4, ecse: 8, y2: -3.1, y2se: 20 };
const y: Yardstick = {
  made: '2026-12-09 12:00 ET',
  matches: 500,
  fitMatches: 350,
  testMatches: 150,
  firstTest: 149643942,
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
  rows: rows(63.5),
  diff,
  covered: { sets: 531, rows: rows(62.1), diff: cdiff },
  covered100: { sets: 43, rows: rows(60.5), diff: cdiff },
  solid: solidOf(diff, cdiff),
  byCards: { one: 9, two: 419, three: 5240 },
  ship: { sets: 5668, mismatches: 0 },
  shuffled: {
    fits: 10,
    three: { sets: 5240, y1: 33.6, y1se: 0.5, seTest: 0.2, seFits: 0.4, low: 31.9, high: 35.2, chance: 100 / 3, y1Ties: 34.1, tied: 120, ok: true },
    all: { sets: 5668, y1: 34.8, y1se: 0.6, seTest: 0.2, seFits: 0.5, low: 32.8, high: 36.4, chance: 34.7, y1Ties: 35.3, tied: 130, ok: true },
    ok: true,
  },
  minHeroSets: 30,
  perHero: [
    { hero: 13, name: 'Haze', sets: 40, y058: 60, y059: 45, d: -15, se: 3 },
    { hero: 7, name: 'Wraith', sets: 250, y058: 55, y059: 56, d: 1, se: 3 },
  ],
  reroll: { sets: 5296, callYesRerolled: 631, callYesKept: 1231, callNoRerolled: 516, callNoKept: 2918 },
  fit: {
    sets: 31068,
    matches: 860,
    newest: 149643900,
    before: 149643942,
    l2: 0.5,
    perCardL2: 2,
    tried: [
      { l2: 0.1, y1: 61.2, perCard: 60 },
      { l2: 0.5, y1: 62.4, perCard: 61 },
      { l2: 2, y1: 62, perCard: 61.5 },
    ],
    holdSets: 6100,
    heroCards: 9000,
    cards: 300,
    inputs: 48,
    weights: [
      { name: "0.5.8's win rate row", w: 0.412 },
      { name: 'a tier 4 card in round 1', w: -0.3 },
      { name: "0.5.8's pick rate row", w: 0.25 },
      { name: 'owned items in the card category', w: 0.2 },
      { name: "0.5.8's build fit row", w: -0.11 },
    ],
    bytes: 91234,
  },
  coverage: { cards: 8268, cards50: 319, cards100: 60 },
  port: { sets: 5668, mismatches: 0 },
  tableSwap: TABLE_SWAP,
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
  assert.match(lines[0], /^# High-elo drafts — 2026-12-09 — 0\.5\.9 against 0\.5\.8$/);
  assert.ok(heads.slice(1).every((h) => h.startsWith('## ')));
  for (let i = 0; i < lines.length; i++) if (/^#/.test(lines[i])) assert.match(lines[i + 2], /^\*\*Answer:\*\* [A-Z0-9][^]*\.$/, lines[i]);
  assert.ok(!lines.some((l) => l.startsWith('|')));
  const body = lines
    .slice(1)
    .join('\n')
    .replace(/<!--[^]*?-->/g, '');
  assert.doesNotMatch(body, /!|—|→|·/);
  assert.doesNotMatch(body, /\b[bkcR][0-9]+\b/);
  // the hero, three-check ship and table-swap rows of the last report are withdrawn
  assert.doesNotMatch(body, /three checks|below 0\.5\.8's by over 2 SE|from high-elo players only/);
  const two = screensMd(highEloScreens(y, saved, call as any, call059, names), '2026-12-09', 2);
  assert.match(two[0], /^## High-elo drafts/);
  assert.equal(two.filter((l) => l.startsWith('### ')).length, 9);
});

test('the first screen: the four rows on all Test sets and on the covered sets, both gaps with SEs, and the verdict word (R7 to R10)', () => {
  const lines = md();
  const first = lines
    .slice(
      0,
      lines.findIndex((l) => l.startsWith('## ')),
    )
    .join('\n');
  assert.match(
    first,
    /\*\*Answer:\*\* 0\.5\.9 is not solid: it put the kept card first 4\.3 points above 0\.5\.8 on all 5,668 Test sets \(SE 0\.5\) and 2\.9 points above it on the 531 covered sets \(SE 2\.0\)\./,
  );
  assert.match(
    first,
    /On all 5,668 Test sets, random has 33\.3% \(SE 0\.0\), 0\.5\.8 has 59\.2% \(SE 0\.6\), the per-card fit has 63\.8% \(SE 0\.6\) and 0\.5\.9 has 63\.5% \(SE 0\.6\)\./,
  );
  assert.match(
    first,
    /On the 531 covered sets, random has 33\.3% \(SE 0\.0\), 0\.5\.8 has 59\.2% \(SE 0\.6\), the per-card fit has 63\.8% \(SE 0\.6\) and 0\.5\.9 has 62\.1% \(SE 0\.6\)\./,
  );
  // the margin missed on each count
  assert.deepEqual(missed(y), [
    'On all Test sets 0.5.9 is 4.3 points above 0.5.8 where it needed 5.0 points above, so it missed by 0.7 points',
    'On the covered sets 0.5.9 is 2.9 points above 0.5.8 where it needed over 4.0 points above, which is 2 SE, so it missed by 1.1 points',
  ]);
  // the first screen gives each margin in a short sentence, the ship screen in full
  assert.match(first, /It missed the 5\.0 points on all Test sets by 0\.7 points\. <!-- solid -->/);
  assert.match(first, /It missed 2 SE on the covered sets by 1\.1 points\. <!-- solid -->/);
  assert.match(lines.join('\n').split('## Ship result')[1], /so it missed by 0\.7 points\. <!-- solid -->[^]*so it missed by 1\.1 points\. <!-- solid -->/);
  // solid: the word, no margin, and the ship screen builds 0.5.9
  const up = { y1: 6.2, y1se: 0.5, ec: 6.1, ecse: 0.9, y2: 1, y2se: 1.6 };
  const cup = { ...cdiff, y1: 5.1 };
  const yes: Yardstick = { ...y, diff: up, covered: { ...y.covered, diff: cup }, solid: solidOf(up, cup) };
  const s = md(yes).join('\n');
  assert.match(s, /\*\*Answer:\*\* 0\.5\.9 is solid: it put the kept card first 6\.2 points above 0\.5\.8 on all 5,668 Test sets/);
  assert.deepEqual(missed(yes), []);
  assert.doesNotMatch(s, /missed by/);
  assert.match(s, /\*\*Answer:\*\* 0\.5\.9 is solid, so it is built as version 0\.5\.9\./);
  assert.match(s, /0\.5\.9 is 6\.2 points above 0\.5\.8 on all Test sets and 5\.1 points above on the covered sets, where 2 SE is 4\.0 points\./);
  assert.match(s, /A covered set has 50 or more Fit offers for each card\./);
  assert.match(s, /The per-card fit is 0\.5\.9 without its context inputs\./);
  assert.match(s, /Version 0\.5\.9 marks the card with the highest fitted utility, shows 0\.5\.8's rows under it and keeps 0\.5\.8's re-roll calls\./);
  assert.match(s, /The mod's own call gave the 0\.5\.9 row's call on 5,668 of 5,668 Test sets\./);
  assert.match(s, /The fitted table is 91,234 bytes, inside the 149,322 left under the 1 MB cap\./);
  // one count met, the other missed
  const half: Yardstick = { ...y, diff: up, solid: solidOf(up, cdiff) };
  assert.equal(missed(half).length, 1);
  assert.match(md(half).join('\n'), /\*\*Answer:\*\* 0\.5\.9 is not solid, so the version stays 0\.5\.8\./);
  assert.match(md(half).join('\n'), /On all Test sets 0\.5\.9 is 6\.2 points above 0\.5\.8, which meets the 5\.0 points\./);
  assert.doesNotMatch(md(half).join('\n'), /Version 0\.5\.9 marks/);
});

test('what the fit is, the cause of the earlier loss, either card, the covered sets and the heroes on them', () => {
  const s = md().join('\n');
  assert.match(s, /\*\*Answer:\*\* 0\.5\.9 is now fitted on 31,068 Fit sets to predict the card a qualifying player kept, and the fit reads no Test match\./);
  assert.match(s, /The newest Fit match is 149643900, and the first Test match is 149643942\./);
  assert.match(s, /The penalty on the weights is 0\.5, the best of 0\.1 \(61\.2%\), 0\.5 \(62\.4%\) and 2 \(62\.0%\) by Y1 on the newest 6,100 Fit sets\./);
  assert.match(s, /10 fits with the kept cards shuffled averaged 33\.6% \(SE 0\.5\) on the 5,240 three-card Test sets, within 2 SE of 33\.3%\./);
  assert.match(
    s,
    /On all Test sets they averaged 34\.8% \(SE 0\.6\), within 2 SE of the 34\.7% of a random pick\. <!-- shuffled\.all: 419 sets offered two cards and 9 one; single fits 32\.8 to 36\.4 -->/,
  );
  const sh = y.shuffled!;
  assert.match(
    md({ ...y, shuffled: { ...sh, three: { ...sh.three, y1: 40, ok: false }, ok: false } }).join('\n'),
    /three-card Test sets, not within 2 SE of 33\.3%/,
  );
  // the Cause, with the probe numbers of plans/research/why-table-swap-lost.md
  assert.match(
    s,
    /\*\*Answer:\*\* The earlier 0\.5\.9 scored 50\.8% against 59\.2% for 0\.5\.8 because its extra data only went into thinner copies of 0\.5\.8's tables, and nothing in it was fitted to the kept card\./,
  );
  // R10: the Cause is two sentences under its Answer
  const cause = s
    .split('## Why the earlier 0.5.9 lost')[1]
    .split('## ')[0]
    .split('\n')
    .filter((l) => l.trim() && !l.startsWith('**Answer:**'));
  assert.equal(cause.length, 2);
  assert.match(cause[0], /^The whole gap sat in its item win table, which counted far fewer player-matches and left out every hero-item under 50 picks: /);
  assert.match(
    s,
    /0\.5\.8 with only that table swapped scored 48\.6% on a sample of 1,505 Test sets against 58\.4% for 0\.5\.8, and 50\.8% against 58\.9% on the covered sets\./,
  );
  assert.match(s, /the highest Fit pick rate alone scored 59\.9% on the covered sets/);
  assert.match(s, /\*\*Answer:\*\* With a close second card counted too, 0\.5\.9 is 6\.1 points above 0\.5\.8 on all Test sets \(SE 0\.9\)\./);
  assert.match(
    s,
    /For either card, random has 35\.4% \(SE 0\.7\), 0\.5\.8 has 61\.4% \(SE 0\.7\), the per-card fit has 70\.1% \(SE 0\.7\) and 0\.5\.9 has 65\.5% \(SE 0\.7\)\./,
  );
  assert.match(
    s,
    /random has minus 1\.2 points \(SE 1\.4\), 0\.5\.8 has 4\.2 points \(SE 1\.4\), the per-card fit has 2\.2 points \(SE 1\.4\) and 0\.5\.9 has 1\.1 points \(SE 1\.4\)\./,
  );
  assert.match(s, /Cards tied for first on 450 Test sets under 0\.5\.9 and on 2 under 0\.5\.8\./);
  assert.match(s, /\*\*Answer:\*\* On the 531 covered sets 0\.5\.9's Y1 is 62\.1% and 0\.5\.8's is 59\.2%, a gap of 2\.9 points \(SE 2\.0\)\./);
  assert.match(s, /319 of 8,268 hero-cards have 50 or more Fit offers\./);
  // the sets at 100 or more offers: one line with their count
  assert.match(
    s,
    /On the 43 sets with 100 or more offers per card, 0\.5\.8 has 59\.2% \(SE 0\.6\), the per-card fit 63\.8% \(SE 0\.6\) and 0\.5\.9 60\.5% \(SE 0\.6\)\./,
  );
  const empty = md({ ...y, covered: { ...y.covered, sets: 0 } }).join('\n');
  assert.match(empty, /No Test set had 50 or more Fit offers on every card, so there is no covered set\./);
  // per hero on the covered sets
  assert.match(s, /\*\*Answer:\*\* 0\.5\.9's Y1 is above 0\.5\.8's on 1 of the 2 heroes with 30 or more covered sets\./);
  assert.match(s, /0\.5\.9 is above 0\.5\.8 on Wraith 1\.0 \(3\.0\)\./);
  assert.match(s, /0\.5\.9 is below 0\.5\.8 on Haze 15\.0 \(3\.0\)\./);
  assert.deepEqual(
    heroGroups([
      { hero: 1, name: 'A', sets: 300, y058: 50, y059: 60, d: 10, se: 2 },
      { hero: 2, name: 'B', sets: 300, y058: 50, y059: 51, d: 1, se: 2 },
      { hero: 5, name: 'E', sets: 300, y058: 50, y059: 40, d: -10, se: 2 },
      { hero: 6, name: 'F', sets: 300, y058: 50, y059: 50, d: -0.01, se: 2 },
      { hero: 7, name: 'G', sets: 300, y058: null, y059: null, d: null, se: null },
    ]),
    ['0.5.9 is above 0.5.8 on A 10.0 (2.0) and B 1.0 (2.0).', '0.5.9 is below 0.5.8 on E 10.0 (2.0).', 'The two are level on F 0.0 (2.0).'],
  );
  assert.match(md({ ...y, perHero: [] }).join('\n'), /\*\*Answer:\*\* No hero had 30 or more covered sets\./);
});

test('the largest context weights by name, the re-rolls, your picks, and drafts 1 and 8 under both builds', () => {
  const lines = md();
  const s = lines.join('\n');
  assert.match(s, /\*\*Answer:\*\* The context input with the largest weight is 0\.5\.8's win rate row, at 0\.41 utility per standard deviation\./);
  assert.match(s, /Second is a tier 4 card in round 1, at minus 0\.30\./);
  assert.match(s, /Fifth is 0\.5\.8's build fit row, at minus 0\.11\./);
  assert.match(s, /0\.5\.8's own calls are unchanged on 5,668 of 5,668 Test sets\./);
  assert.match(s, /0\.5\.8 called a re-roll on 1,862 of 5,296 Test sets with one left, and players rerolled 33\.9% of those/);
  // the user's takes: 0.5.7 and 0.5.8 put the first slot first (his card on neither); 0.5.9's tie holds Mystic Expansion and Spirit Burn
  assert.match(s, /Of your 2 logged takes, 0\.5\.9 put your card first on 2, [^,]+ on 0 and [^,]+ on 0\./);
  assert.match(s, /You rerolled 1 time, and 0\.5\.7 had called a re-roll on 1 of them and 0\.5\.8 on 0\./);
  const last = lines.slice(lines.length - 1 - [...lines].reverse().findIndex((l) => l.startsWith('#'))).join('\n');
  assert.match(last, /^## Drafts 1 and 8/);
  assert.match(
    last,
    /\*\*Answer:\*\* In draft 1, 0\.5\.8 puts Extra Spirit first and 0\.5\.9 Mystic Expansion, and in draft 8, 0\.5\.8 puts Spirit Snatch first and 0\.5\.9 Greater Expansion\./,
  );
  assert.match(last, /In draft 1 you were Solomon and took Mystic Expansion\./);
  assert.match(last, /0\.5\.8 gives Extra Spirit 3\.00, Mystic Expansion 2\.00 and Mystic Burst 1\.00\./);
  assert.match(last, /0\.5\.9 gives them the utilities 1\.50, 2\.30 and 2\.30, so Mystic Expansion and Mystic Burst tie for first\./);
  assert.match(last, /In draft 8 you were Solomon and took Spirit Burn\./);
  // without the fitted table the drafts say so
  const none = screensMd(
    highEloScreens(y, saved, call as any, () => null, names),
    '2026-12-09',
  ).join('\n');
  assert.match(none, /0\.5\.9 could not score this draft\./);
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
