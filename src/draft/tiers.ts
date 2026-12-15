import { BRAWL_WEIGHTS } from '@app/src/brawl/engine';
import type { BrawlInput } from '@app/src/brawl/types';
import { type FitCard, type Fitted, type ModelRow, TIER_INPUTS_END, utility } from './fitted.ts';
import { type AnyItem, draftable } from './items.ts';
import { basesOf, movesOf } from './scoring.ts';
import { MOVE_KEY, ROW_KEYS, type RowKey } from './types.ts';

export const HERO_GRADES = ['S', 'A', 'B', 'C', 'D'] as const;
/** Tenths of a hero's ranked items at which each letter ends: S the top 10%, A the next 20%, B 40%, C 20%, D the rest. */
const HERO_GRADE_TENTHS = [1, 3, 7, 9];
/** `r` is 1 for the best of `n`. */
export function heroGradeAt(r: number, n: number): string {
  let k = 0;
  while (k < HERO_GRADE_TENTHS.length && r > Math.round((HERO_GRADE_TENTHS[k] * n) / 10)) k++;
  return HERO_GRADES[k];
}
/** The context inputs that are the same for a hero and item in every draft: win rate, pick rate, hero fit, tier, unbacked popularity. */
export const HERO_INPUTS = (['winLift', 'pop', 'kit', 'tier', 'unbacked'] as RowKey[]).map((k) => ROW_KEYS.indexOf(k));
/** Those inputs for a plain card with nothing owned, as the rule call hands them to the table. */
function heroInputs(input: BrawlInput, item: AnyItem): number[] {
  const b = basesOf(input).get(item.id);
  const v: Partial<Record<RowKey, number>> = {
    winLift: b ? BRAWL_WEIGHTS.winLift * b.winLift : 0,
    pop: b ? BRAWL_WEIGHTS.popularity * Math.sqrt(b.pop) : 0,
    kit: b ? BRAWL_WEIGHTS.kit * b.kit : 0,
    tier: BRAWL_WEIGHTS.tier * (item.item_tier - 1),
    unbacked: 0,
  };
  for (const mv of movesOf(input, item.id, [])) {
    const k = mv.row ? MOVE_KEY[mv.row] : 'unbacked';
    v[k] = (v[k] ?? 0) + mv.value;
  }
  return HERO_INPUTS.map((j) => v[ROW_KEYS[j]] ?? 0);
}
export const termOf = (m: Fitted, j: number, x: number): number => (m.sd[j] > 0 ? (m.w[j] * (x - m.mean[j])) / m.sd[j] : 0);
export interface HeroTier {
  grade: string;
  /** H: the hero and item part of the model score, the same in every draft. */
  h: number;
}
const heroTierMaps = new WeakMap<BrawlInput, WeakMap<Fitted, Map<number, HeroTier>>>();
/** Each draftable item's letter on the hero, ranked by H (ties by id); an item the table lacks gets `-`. Cached per hero and table. */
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
/** The draft row a context input belongs to; HERO_INPUTS are the tier row's. */
export function draftGroupOf(j: number): DraftGroup {
  if (j < ROW_KEYS.length) {
    const k = ROW_KEYS[j];
    return k === 'enhanced' || k === 'beats' ? 'enh' : k === 'counter' ? 'enemy' : k === 'synergy' ? 'items' : k === 'fit' ? 'fit' : 'other';
  }
  if (j < TIER_INPUTS_END) return 'round';
  if (j === TIER_INPUTS_END) return 'items';
  return j === TIER_INPUTS_END + 1 ? 'round' : 'other';
}
export const BUCKETS = ['Base item value', 'Context', 'Extra'] as const;
const BONUS_INPUT = ROW_KEYS.indexOf('bonus');
/**
 * A card's model score as three rows in hundredths that sum to it exactly. Extra's inputs count from 0, so a plain card
 * has none; Base takes the rounding gap, so the box adds up to the plate.
 */
export function bucketRows(m: Fitted, hero: number, c: FitCard, u = utility(m, hero, c)): ModelRow[] {
  const plain = c.key.replace(/:1$/, ':0');
  const at = (key: string): number => (m.heroCard[`${hero}|${key}`] ?? 0) + (m.card[key] ?? 0);
  let extra = at(c.key) - at(plain);
  let context = 0;
  if (m.pair && c.pairs) for (const k of c.pairs) context += m.pair[k] ?? 0;
  for (let j = 0; j < m.w.length; j++) {
    if (!(m.sd[j] > 0) || HERO_INPUTS.includes(j)) continue;
    const g = draftGroupOf(j);
    if (g === 'enh' || j === BONUS_INPUT) extra += (m.w[j] * c.x[j]) / m.sd[j];
    else if (g === 'enemy' || g === 'items' || g === 'fit') context += termOf(m, j, c.x[j]);
  }
  const ctx = Math.round(context * 100) + 0;
  const ext = Math.round(extra * 100) + 0;
  return [
    { label: BUCKETS[0], cents: Math.round(u * 100) - ctx - ext + 0 },
    { label: BUCKETS[1], cents: ctx },
    { label: BUCKETS[2], cents: ext },
  ];
}
