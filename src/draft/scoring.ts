import { BRAWL_WEIGHTS, baseScores } from '@app/src/brawl/engine';
import type { BrawlInput } from '@app/src/brawl/types';
import { draftable } from './items.ts';

const POPULARITY_WEIGHT = 0.2;
BRAWL_WEIGHTS.popularity = POPULARITY_WEIGHT;
const UNBACKED_SHARE = 0.75;
const WIN_PER_POINT = 0.3;
export const BUILD_FIT = 0.25;
const lackCache = new WeakMap<BrawlInput, Map<number, number>>();
function popularityLack(input: BrawlInput): Map<number, number> {
  let m = lackCache.get(input);
  if (m) return m;
  m = new Map();
  for (const b of basesOf(input).values()) {
    if (!(b.pop > 0)) continue;
    const points = (b.winLift / b.pop) * 10;
    const backing = Math.max(b.kit, Math.min(1, Math.max(0, 0.5 + points / 2)));
    m.set(b.item.id, Math.sqrt(b.pop) * (1 - Math.min(1, backing)));
  }
  lackCache.set(input, m);
  return m;
}
export function unbacked(input: BrawlInput, itemId: number): number {
  return POPULARITY_WEIGHT * UNBACKED_SHARE * (popularityLack(input).get(itemId) ?? 0);
}

export const WIN_PRIOR_MATCHES = 500;
export const ENHANCED_PRIOR_MATCHES = 200;
interface WinRow {
  wins: number;
  matches: number;
  prior: number;
  rate: number;
}
const winCache = new WeakMap<BrawlInput, { mean: number; rows: Map<number, WinRow> }>();
export function winTable(input: BrawlInput): { mean: number; rows: Map<number, WinRow> } {
  let t = winCache.get(input);
  if (t) return t;
  const ok = new Set(input.items.filter(draftable).map((i) => i.id));
  const stats = input.analytics.item_stats.filter((s) => ok.has(s.item_id) && s.matches > 0);
  const sum = (xs: { wins: number; matches: number }[]): number => {
    const m = xs.reduce((a, x) => a + x.matches, 0);
    return m ? xs.reduce((a, x) => a + x.wins, 0) / m : 0.5;
  };
  const mean = sum(stats);
  const es = input.analytics.enhanced_stats;
  const all = new Map<number, { wins: number; matches: number }>();
  for (const r of [...(es?.pooled_only ?? []), ...(es?.pooled_plain ?? [])]) {
    if (!ok.has(r.item_id)) continue;
    const a = all.get(r.item_id) ?? { wins: 0, matches: 0 };
    a.wins += r.wins;
    a.matches += r.matches;
    all.set(r.item_id, a);
  }
  const allMean = sum([...all.values()]);
  const rows = new Map<number, WinRow>();
  for (const s of stats) {
    const a = all.get(s.item_id);
    const prior = mean + (a && a.matches > 0 ? a.wins / a.matches - allMean : 0);
    const rate = (s.wins + WIN_PRIOR_MATCHES * prior) / (s.matches + WIN_PRIOR_MATCHES);
    rows.set(s.item_id, { wins: s.wins, matches: s.matches, prior, rate });
  }
  t = { mean, rows };
  winCache.set(input, t);
  return t;
}
const basesCache = new WeakMap<BrawlInput, ReturnType<typeof baseScores>>();
export const basesOf = (input: BrawlInput): ReturnType<typeof baseScores> => {
  let b = basesCache.get(input);
  if (!b) basesCache.set(input, (b = baseScores(input)));
  return b;
};
export const UNBACKED_LABEL = 'Popularity not backed by wins or kit';
export interface Moves {
  win: { label: string; value: number } | null;
  unbacked: number;
}
export function movesOf(input: BrawlInput, itemId: number): Moves {
  const b = basesOf(input).get(itemId);
  if (!b) return { win: null, unbacked: 0 };
  const t = winTable(input);
  const w = t.rows.get(itemId);
  const v = w ? WIN_PER_POINT * 100 * (w.rate - t.mean) : 0;
  const label = `Wins ${v < 0 ? 'below' : 'above'} ${input.hero.name} average`;
  return { win: w ? { label, value: v - BRAWL_WEIGHTS.winLift * b.winLift } : null, unbacked: -unbacked(input, itemId) };
}
