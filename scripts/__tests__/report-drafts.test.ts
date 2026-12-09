import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Call, Reads } from '../../src/draft/core.ts';
import { PLAN_DRAFTS, highEloMd, shareText } from '../report-drafts.ts';
import type { Choice } from '../report-057.ts';
import type { Yardstick } from '../train/yardstick.ts';

const y: Yardstick = {
  made: '2026-12-09 12:00 ET',
  matches: 500,
  fitMatches: 350,
  testMatches: 150,
  tickRate: 64,
  tickAssumed: true,
  tickFitted: { ticksPerSecond: 64.1, n: 900 },
  players: { slots: 4000, badge: 300, wr: 500, both: 100, qualifying: 700, accounts: { all: 3500, badge: 250, wr: 400, both: 90, qualifying: 600 } },
  sets: { all: 5000, keptKnown: 4000, rerolled: 500, unknown: 50, sharedClose: 300 },
  table: [
    { name: 'random', y1: 33.4, y1se: 0.2, y2: 0, y2se: 0.1, sets: 1200 },
    { name: '0.5.8', y1: 45.1, y1se: 1.2, y2: 3.2, y2se: 1.5, sets: 1200 },
    { name: 'high-elo pick share', y1: 50.3, y1se: 1.1, y2: 2.1, y2se: 1.6, sets: 1200 },
  ],
  unread: 3,
  heroes: [],
  reroll: { sets: 100, callYesRerolled: 10, callYesKept: 20, callNoRerolled: 5, callNoKept: 65 },
  medians: [{ round: 2, sets: 800, seconds: 4.2 }],
  pairs: [
    { cards: ['Spirit Burn', 'Greater Expansion'], who: 'qualifying Solomon players', sets: 0, kept: [0, 0], other: 0, unknown: 0, rerolled: 0 },
    { cards: ['Spirit Burn', 'Greater Expansion'], who: 'qualifying players, all heroes', sets: 7, kept: [4, 2], other: 1, unknown: 0, rerolled: 0 },
  ],
  cards: [{ card: 'Mystic Expansion', offered: 4, round1choice1: 4, bought: 227, boughtSolomon: 13 }],
  shares: { hero: { '85': { '1': [20, 40] } }, pooled: { '1': [30, 90], '2': [10, 90] } },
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
  { log: PLAN_DRAFTS.log, version: '0.5.8', at: '', draft: 1, reads: reads(['A', 'B', 'C']), did: 'take B' },
  { log: PLAN_DRAFTS.log, version: '0.5.8', at: '', draft: 8, reads: reads(['A', 'C', 'D']), did: 'take A' },
];
const call = (r: Reads): Call => ({
  plates: r.cards.map(
    (c, k) =>
      ({
        slot: k + 1,
        name: c.name,
        itemId: k + 1,
        grade: '',
        score: 3 - k,
        enhanced: false,
        enhancedBonus: 0,
        bonus: null,
        bonusCounted: true,
        fit: 0,
        rows: [],
        notes: [],
        look: 'plain',
      }) as any,
  ),
  take: 1,
  reroll: false,
  call: `take ${r.cards[0].name}`,
  tie: 0,
  gain: null,
  hold: null,
  chance: null,
});
const names = { hero: (id: number) => (id === 85 ? 'Solomon' : `hero ${id}`), itemId: (n: string) => ({ A: 1, B: 2, C: 3 })[n] ?? null };

test('the High-elo drafts section: marks, the three-row table with SEs, the pairs and drafts 1 and 8', () => {
  const md = highEloMd(y, saved, (r) => call(r), names).join('\n');
  assert.match(md, /\| random \| 33\.4 \| 0\.2 \| 0\.0 \| 0\.1 \| 1200 \|/);
  assert.match(md, /\| 0\.5\.8 \| 45\.1 \| 1\.2 \| 3\.2 \| 1\.5 \| 1200 \|/);
  assert.match(md, /\| high-elo pick share \| 50\.3 \| 1\.1 \| 2\.1 \| 1\.6 \| 1200 \|/);
  assert.match(md, /\| badge 70 or more, win rate under the mark \| 300 \| 250 \|/);
  assert.match(md, /Kept card known: 4000 \(80\.0%\)\. Rerolled: 500 \(10\.0%\)/);
  assert.match(md, /qualifying Solomon players \| none in the sample/);
  assert.match(md, /qualifying players, all heroes \| 7 \| Spirit Burn 4 \| Greater Expansion 2 \| 1 \|/);
  assert.match(md, /\| qualifying \(a mark and 10 earlier matches on the hero\) \| 700 \| 600 \|/);
  assert.match(md, /\| Mystic Expansion \| 4 \| 4 \| 227 \| 13 \|/);
  assert.match(md, /Draft 1: Solomon, round 1, choice 1\. The user did: take B\./);
  assert.match(md, /Draft 8: Solomon/);
  assert.match(md, /seconds \(64 ticks\/s assumed\)/);
  assert.doesNotMatch(md, /M1|M3|M5|M6|top third/);
  assert.doesNotMatch(md, /!|—|→|·/);
  // the user took B in draft 1 (first card A for both builds, pick share puts A first) and A in draft 8
  assert.match(md, /\| 0\.5\.8 \| 1 \(50\.0%\) \|/);
});

test('a pick share reads the hero at 30 offers or more, else all heroes', () => {
  assert.equal(shareText(y, 85, 1), '50% (20 of 40)');
  assert.equal(shareText(y, 85, 2), '11% (10 of 90, all heroes)');
  assert.equal(shareText(y, 85, 9), 'not offered on Fit');
  assert.equal(highEloMd(null, [], () => null, names)[0].startsWith('No data/yardstick.json'), true);
});
