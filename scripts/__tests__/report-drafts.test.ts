import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import type { Call, Plate, Reads } from '../../src/draft/types.ts';
import { MAX_HIGH_ELO_SCREENS, highEloScreens, screensMd, tiedNames, PLAN_DRAFTS } from '../report-drafts.ts';
import type { CallAs, Choice } from '../report-choices.ts';
import type { Yardstick } from '../train/yardstick.ts';

const y: Yardstick = {
  made: '2026-12-11 11:00 ET',
  unread: 3,
  frozen: { sets: 12038, matches: 368, y1: { value: 70.34, se: 0.42 }, either: { value: 73.94, se: 0.4 } },
  fresh: { sets: 6181, matches: 156, y1: { value: 71.43, se: 0.62 }, either: { value: 74.99, se: 0.6 } },
};
const ids: Record<string, number> = {
  'Spirit Burn': 1,
  'Greater Expansion': 2,
  'Spirit Snatch': 3,
  'Extra Spirit': 4,
  'Mystic Expansion': 5,
  'Mystic Burst': 6,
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
/** A made-up call with these scores; it takes the best. */
const callOf = (r: Reads, scores: number[]): Call => {
  const best = scores.indexOf(Math.max(...scores));
  return {
    plates: r.cards.map((c, k) => ({ slot: k + 1, name: c.name, itemId: ids[c.name], score: scores[k], enhanced: false }) as unknown as Plate),
    take: best + 1,
    reroll: false,
    call: `take ${r.cards[best].name}`,
    tie: 0,
    gain: null,
    hold: null,
    chance: null,
  };
};
// the last two cards tie for first at 2 decimals
const call: CallAs = (r) => callOf(r, [1.5, 2.304, 2.3]);
const md = (yy: Yardstick | null = y, orders = null) => screensMd(highEloScreens(yy, saved, call, orders), '2026-12-11');

test('the screens: each heading opening with one Answer, no table, the text rules kept', () => {
  const lines = md();
  const heads = lines.filter((l) => /^#{1,6} /.test(l));
  assert.equal(heads.length, 2);
  assert.match(lines[0], /^# High-elo drafts — 2026-12-11 — The mod's call on high-elo drafts$/);
  for (let i = 0; i < lines.length; i++) if (/^#/.test(lines[i])) assert.match(lines[i + 2], /^\*\*Answer:\*\* [A-Z0-9][^]*\.$/, lines[i]);
  assert.ok(!lines.some((l) => l.startsWith('|')));
  const body = lines
    .slice(1)
    .join('\n')
    .replace(/<!--[^]*?-->/g, '');
  assert.doesNotMatch(body, /!|—|→|·/);
  assert.equal(md(null).filter((l) => /^#/.test(l)).length, 1);
});

test("the first screen: the mod's frozen and fresh rates with SEs; the takes screen counts ties for first", () => {
  const text = md().join('\n');
  assert.match(text, /first on 70\.3% of the frozen Test sets and 71\.4% of the fresh ones\./);
  assert.match(text, /Frozen, 12,038 sets of 368 matches: 70\.3% \(SE 0\.4\)\./);
  assert.match(text, /With a close second card counted: 73\.9% \(SE 0\.4\) frozen and 75\.0% \(SE 0\.6\) fresh\./);
  // Greater Expansion and Spirit Burn tie at 2.30: the take of Spirit Burn counts, Mystic Expansion (second slot) too
  assert.deepEqual(tiedNames(call(reads(['Spirit Snatch', 'Greater Expansion', 'Spirit Burn']), 14) as Call), ['Greater Expansion', 'Spirit Burn']);
  assert.match(text, /Of your 2 logged takes, the mod's call puts your card first on 2\./);
});

test('the ability order screen: both shares, the heroes on the model marking by name or none', () => {
  const orders = JSON.parse(readFileSync(new URL('../../data/ability-orders.json', import.meta.url), 'utf8'));
  const lines = md(y, orders);
  assert.equal(lines.filter((l) => /^#{1,6} /.test(l)).length, 3);
  assert.ok(lines.filter((l) => /^#{1,6} /.test(l)).length <= MAX_HIGH_ELO_SCREENS);
  const text = lines.join('\n');
  const screen = text.slice(text.indexOf('## Ability order'));
  assert.match(screen, /\*\*Answer:\*\* The marks .* were the pills bought in 37\.1% of later player-rounds, against 53\.3% for the model's marks\./);
  assert.match(screen, /Heroes on the model's marking: none\./);
  assert.match(md(y, { ...orders, model: ['Kelvin', 'Shiv'] }).join('\n'), /Heroes on the model's marking: Kelvin, Shiv\./);
});
