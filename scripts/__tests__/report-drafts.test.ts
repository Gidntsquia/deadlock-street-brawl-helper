import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Call, Reads } from '../../src/draft/core.ts';
import { MAX_HIGH_ELO_SCREENS, PLAN_DRAFTS, highEloScreens, pairLine, screensMd, versus, withSe } from '../report-drafts.ts';
import type { Choice } from '../report-057.ts';
import type { Yardstick } from '../train/yardstick.ts';

const se = (y1: number, ec: number, y2: number) => ({ y1, y1se: 0.6, ec, ecse: 0.7, y2, y2se: 1.4 });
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
  rows: [
    { name: 'random', ...se(33.3, 35.4, -1.2), y1se: 0, twoCard: 355, margin: null },
    { name: '0.5.8', ...se(59.2, 61.4, 4.2), twoCard: 355, margin: 0.1 },
    { name: 'high-elo row', ...se(54.8, 56.7, 3.2), twoCard: 355, margin: 0.00963 },
  ],
  diff: { y1: -4.4, y1se: 0.8, ec: -4.7, ecse: 0.8, y2: -1.0, y2se: 1.6 },
  reroll: { sets: 5296, callYesRerolled: 631, callYesKept: 1231, callNoRerolled: 516, callNoKept: 2918 },
  medians: [
    { round: 1, sets: 1000, seconds: 4.5 },
    { round: 2, sets: 5000, seconds: 3.9 },
  ],
  solomon: 85,
  pairs: [
    { cards: ['Spirit Burn', 'Greater Expansion'], sets: 0, fit: 0, test: 0, kept: [0, 0], other: 0, unknown: 0, rerolled: 0 },
    { cards: ['Mystic Expansion', 'Extra Spirit'], sets: 0, fit: 0, test: 0, kept: [0, 0], other: 0, unknown: 0, rerolled: 0 },
  ],
  // Solomon's own Fit counts: Spirit Burn 3 of 4, Greater Expansion 1 of 5, Extra Spirit 2 of 2
  shares: { '85': { '1:0': [3, 4], '2:0': [1, 5], '4:0': [2, 2] }, '7': { '2:0': [50, 50] } },
};
const ids: Record<string, number> = {
  'Spirit Burn': 1,
  'Greater Expansion': 2,
  'Spirit Snatch': 3,
  'Extra Spirit': 4,
  'Mystic Expansion': 5,
  'Mystic Burst': 6,
};
const names = { hero: (id: number) => (id === 85 ? 'Solomon' : `hero ${id}`), itemId: (n: string) => ids[n] ?? null };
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
// both builds take the first slot here; 0.5.7 calls a re-roll on the rerolled draft
const call = (r: Reads, rules: number): Call => {
  const rer = rules === 7 && r.cards[0].name === 'Spirit Snatch' && r.cards[1].name === 'Mystic Burst';
  return {
    plates: r.cards.map((c, k) => ({ slot: k + 1, name: c.name, itemId: ids[c.name], score: 3 - k }) as any),
    take: rer ? 0 : 1,
    reroll: rer,
    call: rer ? 're-roll' : `take ${r.cards[0].name}`,
    tie: 0,
    gain: null,
    hold: null,
    chance: null,
  };
};

const md = () => screensMd(highEloScreens(y, saved, call as any, names), '2026-12-09');

test('the screens: at most 10, each heading opening with one Answer, no table, the text rules kept (R15)', () => {
  const lines = md();
  const heads = lines.filter((l) => /^#{1,6} /.test(l));
  assert.ok(heads.length <= MAX_HIGH_ELO_SCREENS, String(heads.length));
  assert.equal(heads.length, 9);
  assert.match(lines[0], /^# High-elo drafts — 2026-12-09 — /);
  assert.ok(heads.slice(1).every((h) => h.startsWith('## ')));
  for (let i = 0; i < lines.length; i++) if (/^#/.test(lines[i])) assert.match(lines[i + 2], /^\*\*Answer:\*\* [A-Z0-9][^]*\.$/, lines[i]);
  assert.ok(!lines.some((l) => l.startsWith('|')));
  // the text rules, the title line aside; plan ids only inside comments
  const body = lines
    .slice(1)
    .join('\n')
    .replace(/<!--[^]*?-->/g, '');
  assert.doesNotMatch(body, /!|—|→|·/);
  assert.doesNotMatch(body, /\b[bkcR][0-9]+\b/);
  // one level lower for REPORT.md's section
  const two = screensMd(highEloScreens(y, saved, call as any, names), '2026-12-09', 2);
  assert.match(two[0], /^## High-elo drafts/);
  assert.equal(two.filter((l) => l.startsWith('### ')).length, 8);
});

test('the screens give each row Y1, either card and Y2 with SEs and the high-elo row minus 0.5.8 (R16)', () => {
  const s = md().join('\n');
  assert.match(s, /Random has 33\.3% \(SE 0\.0\), 0\.5\.8 has 59\.2% \(SE 0\.6\) and the high-elo row has 54\.8% \(SE 0\.6\)\./);
  assert.match(s, /Random has 35\.4% \(SE 0\.7\), 0\.5\.8 has 61\.4% \(SE 0\.7\) and the high-elo row has 56\.7% \(SE 0\.7\)\./);
  assert.match(s, /has minus 1\.2 points \(SE 1\.4\)/);
  assert.match(s, /0\.5\.8 has 4\.2 points \(SE 1\.4\) and the high-elo row has 3\.2 points \(SE 1\.4\)\./);
  assert.match(s, /The high-elo row is 4\.4 points below 0\.5\.8 \(SE 0\.8\)\./);
  assert.match(s, /The high-elo row is 4\.7 points below 0\.5\.8 \(SE 0\.8\)\./);
  assert.match(s, /The high-elo row is 1\.0 point below 0\.5\.8 \(SE 1\.6\)\./);
  assert.match(s, /margin of 0\.010 names one on 355/);
});

test('the counts, then drafts 1 and 8 last with none in the sample and the user picks (R17, R18)', () => {
  const lines = md();
  const s = lines.join('\n');
  assert.match(
    s,
    /3,122 that qualified, 271 were left out: 1 with no pawn in the replay, 5 whose pawn matched under 3 purchases, 5 whose pawn paired two ways and 260 with over 5 rounds of purchases\./,
  );
  assert.match(s, /79\.8% have a known kept card and 16\.5% were rerolled\./);
  const last = lines.slice(lines.length - 1 - [...lines].reverse().findIndex((l) => l.startsWith('#'))).join('\n');
  assert.match(last, /^## Drafts 1 and 8/);
  // draft 1: Solomon's own counts put Extra Spirit (2 of 2) first; draft 8: Spirit Burn (3 of 4); no other hero enters
  assert.match(
    last,
    /In draft 1 you were Solomon, offered Extra Spirit, Mystic Expansion and Mystic Burst, and took Mystic Expansion; 0\.5\.8 called take Extra Spirit and the high-elo row put Extra Spirit first\./,
  );
  assert.match(
    last,
    /In draft 8 you were Solomon, offered Spirit Snatch, Greater Expansion and Spirit Burn, and took Spirit Burn; 0\.5\.8 called take Spirit Snatch and the high-elo row put Spirit Burn first\./,
  );
  assert.match(last, /Kept counts for Spirit Burn against Greater Expansion are none in the sample\./);
  assert.match(last, /Kept counts for Mystic Expansion against Extra Spirit are none in the sample\./);
  // the user's picks: 2 takes; 0.5.8 and 0.5.7 put his card first on neither, the high-elo row on draft 8
  assert.match(s, /Of your 2 logged takes, [^,]+ put your card first on 0, [^,]+ on 0 and the high-elo row on 1\./);
  assert.match(s, /You rerolled 1 time, and 0\.5\.7 had called a re-roll on 1 of them and 0\.5\.8 on 0\./);
});

test('wording: differences in words, negatives as minus, a pair that came up', () => {
  assert.equal(versus(4.24), '4.2 points above');
  assert.equal(versus(-1.0), '1.0 point below');
  assert.equal(versus(0.04), 'level with');
  assert.equal(withSe(-1.2, 1.3, ' points'), 'minus 1.2 points (SE 1.3)');
  assert.equal(withSe(-0.01, 1.3), '0.0% (SE 1.3)');
  assert.equal(
    pairLine({ cards: ['A', 'B'], sets: 5, fit: 3, test: 2, kept: [2, 1], other: 1, unknown: 0, rerolled: 1 }),
    'A with B came in 5 sets (3 Fit, 2 Test), and the players kept A in 2 and B in 1, with a third card in 1 and a re-roll in 1.',
  );
  assert.match(screensMd(highEloScreens(null, [], call as any, names), 'x')[0], /^# High-elo drafts — x — No drafts read yet/);
});
