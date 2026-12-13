import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import type { Call, Reads } from '../../src/draft/core.ts';
import { MAX_HIGH_ELO_SCREENS, heroGroups, highEloScreens, screensMd, tiedNames, versus, withSe, PLAN_DRAFTS } from '../report-drafts.ts';
import type { Choice } from '../report-choices.ts';
import type { Sample, Yardstick } from '../train/yardstick.ts';

const NAMES = ['random', '0.5.8', '0.5.9', 'refit', 'logit', 'trees', 'all inputs, offline'];
const w = (y1: number) => ({ y1, y1se: 0.4, ec: y1 + 2, ecse: 0.4, y2: 1.2, y2se: 1.1 });
const sample = (sets: number): Sample => ({
  sets,
  matches: sets / 20,
  rows: NAMES.map((name, i) => ({ name, ...w(34 + i * 6), tied: 0 })),
  gaps: NAMES.slice(3).map((name, i) => ({ name, ...w(i + 1) })),
});
const y: Yardstick = {
  made: '2026-12-11 11:00 ET',
  firstTest: 149643942,
  matches: 1826,
  fitMatches: 1500,
  unread: 3,
  frozen: sample(12038),
  fresh: sample(4000),
  covered: sample(900),
  verdict: {
    candidate: 'logit',
    trees: { d: 0.2, se: 0.3, help: false },
    cap: null,
    frozen: { d: 2, se: 0.3, ok: true },
    fresh: { d: 1.5, se: 0.5, ok: true },
    better: true,
    words: 'better on both',
  },
  curve: [0.25, 0.5, 1].map((share) => ({ share, fitSets: 60000 * share, y1: 69 + share, y1se: 0.4, covered: 900 })),
  shuffled: {
    fits: 10,
    all: { sets: 12038, y1: 34.8, y1se: 0.6, low: 33, high: 36, chance: 34.7, ok: true },
    three: { sets: 11000, y1: 33.4, y1se: 0.5, low: 32, high: 35, chance: 100 / 3, ok: true },
    ok: true,
  },
  minHeroSets: 30,
  perHero: [
    { hero: 13, name: 'Haze', sets: 40, y059: 60, yNew: 45, d: -15, se: 3 },
    { hero: 7, name: 'Wraith', sets: 250, y059: 55, yNew: 56, d: 1, se: 3 },
  ],
  facts: {
    fitSets: 60000,
    fitMatches: 1500,
    newest: 149643940,
    holdSets: 12000,
    refit: { l2: 0.5 },
    logit: { l2: 4, tried: [{ l2: 4, y1: 70 }], pairs: 2000, weights: [{ name: "0.5.8's win rate row", w: 0.4 }] },
    offline: { l2: 4 },
    trees: { rounds: 200, holdY1: 69, bytes: 50000 },
  },
  port: { sets: 12038, mismatches: 0 },
  ship: { sets: 12038, mismatches: 0 },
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

// 0.5.11: the cards at each sign, the row sums and the enhanced rows
const shown: Yardstick = {
  ...y,
  display: {
    frozen: { cards: 1000, counts: { '−': 125, '~': 250, '+': 300, '++': 225, '+++': 100 } },
    fresh: { cards: 500, counts: { '−': 50, '~': 150, '+': 150, '++': 100, '+++': 50 } },
    rows: { cards: 1500, mismatches: 0 },
    enhanced: { cards: 120, min: 0.41, over1: 110, plainWithRow: 0 },
  },
};
const md = (yy: Yardstick | null = shown) => screensMd(highEloScreens(yy, saved, call as any, call059, names, call059), '2026-12-11');

test('the screens: 10, each heading opening with one Answer, no table, the text rules kept (R16)', () => {
  const lines = md();
  const heads = lines.filter((l) => /^#{1,6} /.test(l));
  assert.equal(heads.length, 10);
  assert.ok(heads.length <= MAX_HIGH_ELO_SCREENS);
  assert.match(lines[0], /^# High-elo drafts — 2026-12-11 — 0\.5\.10 against 0\.5\.9$/);
  for (let i = 0; i < lines.length; i++) if (/^#/.test(lines[i])) assert.match(lines[i + 2], /^\*\*Answer:\*\* [A-Z0-9][^]*\.$/, lines[i]);
  assert.ok(!lines.some((l) => l.startsWith('|')));
  const body = lines
    .slice(1)
    .join('\n')
    .replace(/<!--[^]*?-->/g, '');
  assert.doesNotMatch(body, /!|—|→|·/);
});

test('the first screen: frozen and fresh rows, the verdict words, covered sets; the trees and curve screens (R13 to R15)', () => {
  const text = md().join('\n');
  const first = text.slice(0, text.indexOf('\n## '));
  assert.match(first, /better on both/);
  assert.match(first, /Frozen, 12,038 sets: random 34\.0 \(0\.4\), 0\.5\.8 40\.0/);
  assert.match(first, /Fresh, 4,000 sets/);
  assert.match(first, /900 frozen sets covered/);
  assert.match(text, /The trees do not help/);
  assert.match(text, /The oldest 25% of Fit matches/);
  const unjudged = md({ ...y, verdict: { ...y.verdict, fresh: null, better: false, words: 'not judged on fresh sets: 40 matches' } }).join('\n');
  assert.match(unjudged, /not judged on fresh sets: 40 matches/);
  assert.match(unjudged, /the version stays 0\.5\.9/);
  assert.equal(md(null).filter((l) => /^#/.test(l)).length, 1);
});

test('words for differences, ties and hero groups', () => {
  assert.equal(versus(-1), '1.0 point below');
  assert.equal(withSe(-3.1, 1.6), 'minus 3.1% (SE 1.6)');
  assert.deepEqual(tiedNames(call059(reads(['Spirit Snatch', 'Greater Expansion', 'Spirit Burn']))), ['Greater Expansion', 'Spirit Burn']);
  assert.deepEqual(heroGroups(y.perHero, 'The new logit'), [
    'The new logit is above 0.5.9 on Wraith 1.0 (3.0).',
    'The new logit is below 0.5.9 on Haze 15.0 (3.0).',
  ]);
});

test('the signs screen (0.5.11 R12): the share of Test cards at each of the five signs, the row sums, the enhanced rows; none without the tally', () => {
  const text = md().join('\n');
  const at = text.indexOf('## Signs on the plate');
  assert.ok(at > 0);
  const screen = text.slice(at);
  assert.match(screen, /\*\*Answer:\*\* 0\.5\.11 shows a sign in place of the number, a minus on 12\.5% of the frozen Test cards, with 0\.5\.10's picks\./);
  assert.match(screen, /Minus, under minus 1\.5: 12\.5% frozen and 10\.0% fresh\./);
  assert.match(screen, /Tilde, minus 1\.5 to under 0\.0: 25\.0% frozen and 30\.0% fresh\./);
  assert.match(screen, /One plus, 0\.0 to under 1\.0: 30\.0% .* 30\.0%/);
  assert.match(screen, /Two plus, 1\.0 to under 2\.5: 22\.5% .* 20\.0%/);
  assert.match(screen, /Three plus, 2\.5 or more: 10\.0% .* 10\.0%/);
  assert.match(screen, /sum to the model score to the cent on 1,500 of 1,500 Test cards/);
  assert.match(screen, /Of 120 enhanced Test cards, 110 have an Enhanced row above 1\.00 \(lowest 0\.41\), and 0 plain cards have one\./);
  const without = md(y);
  assert.ok(!without.join('\n').includes('Signs on the plate'));
  assert.equal(without.filter((l) => /^#/.test(l)).length, 9);
  assert.match(text, /Of your \d+ logged takes, the new logit puts your card first on/);
});

test('the ability order screen (0.5.13 R16): both shares, the heroes on the model marking by name or none, still 10 screens', () => {
  const orders = JSON.parse(readFileSync(new URL('../../data/ability-orders.json', import.meta.url), 'utf8'));
  const lines = screensMd(highEloScreens(shown, saved, call as any, call059, names, call059, orders), '2026-12-12');
  assert.equal(lines.filter((l) => /^#{1,6} /.test(l)).length, 10);
  const text = lines.join('\n');
  const screen = text.slice(text.indexOf('## Ability order'));
  assert.ok(!text.includes('Signs on the plate'));
  assert.match(screen, /\*\*Answer:\*\* 0\.5\.13's marks .* were the pills bought in 37\.1% of later player-rounds, against 53\.3% for the model's marks\./);
  assert.match(screen, /Heroes on the model's marking: none\./);
  assert.match(text, /The three hover rows sum to the model score on 1,500 of 1,500 Test cards\./);
  const some = { ...orders, model: ['Kelvin', 'Shiv'] };
  assert.match(
    screensMd(highEloScreens(shown, saved, call as any, call059, names, call059, some), '2026-12-12').join('\n'),
    /Heroes on the model's marking: Kelvin, Shiv\./,
  );
});
