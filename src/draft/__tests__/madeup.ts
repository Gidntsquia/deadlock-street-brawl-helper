// A hero the data does not have, for the tests that check no rule names a hero or item: a real hero's kit under
// another name and id (9999, Madeup), with the win rates of three tier-4 items set by the test.
import assert from 'node:assert/strict';
import type { BrawlInput } from '@app/src/brawl/types';
import { fullData, fullInput } from '../../../scripts/slim.ts';
import { winTable } from '../scoring.ts';
import type { Reads } from '../types.ts';

export const full = fullData();

/** `rates(k, mean)`: the win rate of the k-th of the three items over 3000 matches, or null to keep the real row. */
export function madeUp(rates: (k: number, mean: number) => number | null, matches = 3000): { input: BrawlInput; ids: number[]; names: string[]; mean: number } {
  const real = fullInput(full, 13)!;
  const mean = winTable(real).mean;
  const tier4 = real.items
    .filter((i) => i.item_tier === 4 && !i.disabled && !i.is_active_item && real.analytics.item_stats.some((s) => s.item_id === i.id && s.matches > 0))
    .slice(0, 3);
  assert.equal(tier4.length, 3);
  const ids = tier4.map((i) => i.id);
  const input = {
    ...real,
    hero: { ...real.hero, id: 9999, name: 'Madeup' },
    analytics: {
      ...real.analytics,
      enhanced_stats: undefined,
      item_stats: real.analytics.item_stats.map((s) => {
        const k = ids.indexOf(s.item_id);
        const r = k < 0 ? null : rates(k, mean);
        return r === null ? s : { ...s, matches, wins: Math.round(matches * r) };
      }),
    },
  } as BrawlInput;
  return { input, ids, names: tier4.map((i) => i.name), mean };
}

/** The three cards as a round-5 draft on the made-up hero, nothing owned. */
export const draftOf = (names: string[], rerolls: number | null = 0): Reads => ({
  hero: 9999,
  enemies: [],
  cards: names.map((name) => ({ name, enhanced: false })),
  round: 5,
  choice: 1,
  rerolls,
  owned: [],
  ownedEnhanced: [],
  seq: [],
});
