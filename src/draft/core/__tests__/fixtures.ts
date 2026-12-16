import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { BrawlInput } from '@app/src/brawl/types';
import { FIT_TABLE, fullData, fullInput, WIN_TABLE } from '../../../../scripts/build/bundle-data.ts';
import { unpackFit } from '../fit-table.ts';
import { gradesOf } from '../items.ts';
import { winTable } from '../scoring.ts';
import type { Fitted, Reads } from '../types.ts';
import { unpackWin, type WinTable } from '../win-table.ts';

export const full = fullData();

export function madeUp(rates: (k: number, mean: number) => number | null, matches = 3000): { input: BrawlInput; ids: number[]; names: string[]; mean: number } {
  const real = fullInput(full, 13);
  if (!real) throw new Error('hero 13 has no input in the committed data');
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

export const table = (): Fitted => unpackFit(JSON.parse(readFileSync(FIT_TABLE, 'utf8')).table);
export const shippedWin = (): WinTable => unpackWin(JSON.parse(readFileSync(WIN_TABLE, 'utf8')).table);

export interface Side {
  input: BrawlInput;
  grades: Map<number, string>;
}
export function sideOf(hero: number): Side {
  const input = fullInput(full, hero);
  assert.ok(input, `hero ${hero}`);
  return { input, grades: gradesOf(full.tiers, input.items) };
}

const REM = [3, 19, 2, 16];
const set = (names: string[], enhanced: number, choice: number, owned: number[]): Reads => ({
  hero: 85,
  enemies: REM,
  cards: names.map((name, i) => ({ name, enhanced: i === enhanced })),
  round: 1,
  choice,
  rerolls: 1,
  owned,
  ownedEnhanced: owned.slice(0, 1),
  seq: owned,
});
export const LOGGED: Reads[] = [
  set(['Opening Rounds', "Enchanter's Emblem", 'Spirit Strike'], 1, 1, []),
  set(['Return Fire', 'Mystic Vulnerability', 'Slowing Bullets'], -1, 2, [3970837787]),
  set(['Berserker', 'Greater Expansion', 'Tankbuster'], -1, 3, [3970837787, 2081037738]),
];
