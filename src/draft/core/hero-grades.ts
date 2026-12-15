import { BRAWL_WEIGHTS } from '@app/src/brawl/engine';
import type { BrawlInput } from '@app/src/brawl/types';
import { TIER_INPUTS_END } from './fit-table.ts';
import { type AnyItem, draftable } from './items.ts';
import { basesOf, movesOf } from './scoring.ts';
import { type Fitted, ROW_KEYS, type RowKey } from './types.ts';

export const HERO_GRADES = ['S', 'A', 'B', 'C', 'D'] as const;
const HERO_GRADE_TENTHS = [1, 3, 7, 9];
export function heroGradeAt(r: number, n: number): string {
  let k = 0;
  while (k < HERO_GRADE_TENTHS.length && r > Math.round((HERO_GRADE_TENTHS[k] * n) / 10)) k++;
  return HERO_GRADES[k];
}
export const HERO_INPUTS = (['winLift', 'pop', 'kit', 'tier', 'unbacked'] as RowKey[]).map((k) => ROW_KEYS.indexOf(k));
function heroInputs(input: BrawlInput, item: AnyItem): number[] {
  const b = basesOf(input).get(item.id);
  const mv = movesOf(input, item.id);
  const v: Partial<Record<RowKey, number>> = {
    winLift: (b ? BRAWL_WEIGHTS.winLift * b.winLift : 0) + (mv.win?.value ?? 0),
    pop: b ? BRAWL_WEIGHTS.popularity * Math.sqrt(b.pop) : 0,
    kit: b ? BRAWL_WEIGHTS.kit * b.kit : 0,
    tier: BRAWL_WEIGHTS.tier * (item.item_tier - 1),
    unbacked: mv.unbacked,
  };
  return HERO_INPUTS.map((j) => v[ROW_KEYS[j]] ?? 0);
}
export const termOf = (m: Fitted, j: number, x: number): number => (m.sd[j] > 0 ? (m.w[j] * (x - m.mean[j])) / m.sd[j] : 0);
export interface HeroTier {
  grade: string;
  h: number;
}
const heroTierMaps = new WeakMap<BrawlInput, WeakMap<Fitted, Map<number, HeroTier>>>();
export function heroTiersOf(input: BrawlInput, m: Fitted): Map<number, HeroTier> {
  let by = heroTierMaps.get(input);
  if (!by) heroTierMaps.set(input, (by = new WeakMap()));
  const known = by.get(m);
  if (known) return known;
  const out = new Map<number, HeroTier>();
  const hero = input.hero.id;
  const ranked: { id: number; h: number }[] = [];
  for (const it of input.items) {
    if (!draftable(it) || out.has(it.id)) continue;
    const key = `${it.id}:0`;
    const x = heroInputs(input, it);
    let h = (m.heroCard[`${hero}|${key}`] ?? 0) + (m.card[key] ?? 0);
    HERO_INPUTS.forEach((j, k) => (h += termOf(m, j, x[k])));
    out.set(it.id, { grade: '-', h });
    if (key in m.card || `${it.id}:1` in m.card || `${hero}|${key}` in m.heroCard) ranked.push({ id: it.id, h });
  }
  ranked.sort((a, b) => b.h - a.h || a.id - b.id);
  ranked.forEach((row, i) => out.set(row.id, { grade: heroGradeAt(i + 1, ranked.length), h: row.h }));
  by.set(m, out);
  return out;
}
export type DraftGroup = 'enh' | 'enemy' | 'items' | 'fit' | 'round' | 'other';
export function draftGroupOf(j: number): DraftGroup {
  if (j < ROW_KEYS.length) {
    const k = ROW_KEYS[j];
    return k === 'enhanced' || k === 'beats' ? 'enh' : k === 'counter' ? 'enemy' : k === 'synergy' ? 'items' : k === 'fit' ? 'fit' : 'other';
  }
  if (j < TIER_INPUTS_END) return 'round';
  if (j === TIER_INPUTS_END) return 'items';
  return j === TIER_INPUTS_END + 1 ? 'round' : 'other';
}
