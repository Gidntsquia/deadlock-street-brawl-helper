import { BRAWL_WEIGHTS, baseScores } from '@app/src/brawl/engine';
import type { BrawlInput } from '@app/src/brawl/types';
import ITEM_VALUE_FILE from '../../data/item-value.json';
import { draftable } from './items.ts';

/** The engine's 1.0 lets pick rate outweigh win rate; 0.2 agreed best with the calls made over one played match. */
export const POPULARITY_WEIGHT = 0.2;
BRAWL_WEIGHTS.popularity = POPULARITY_WEIGHT;
/** Popularity counts in full only when wins or the kit back it, so a universal pick that wins at average does not rank high. */
export const UNBACKED_SHARE = 0.75;
let unbackedShare = UNBACKED_SHARE;
/** What the build-fit ratings of the three cards add in all: shares summing to 1, times this. The model already learns what players pick, so a larger weight counts popularity twice. */
const BUILD_FIT_WEIGHT = 0.25;
export let buildFit = BUILD_FIT_WEIGHT;
/** For the report's replays of builds with other weights; a `share` of 0 turns the unbacked rule off, and `fit` defaults to the earliest builds' weight. */
export function withPopularity<T>(w: number, fn: () => T, share = 0, fit = 0.5): T {
  const was = BRAWL_WEIGHTS.popularity;
  const wasShare = unbackedShare;
  const wasFit = buildFit;
  BRAWL_WEIGHTS.popularity = w;
  unbackedShare = share;
  buildFit = fit;
  try {
    return fn();
  } finally {
    BRAWL_WEIGHTS.popularity = was;
    unbackedShare = wasShare;
    buildFit = wasFit;
  }
}
const lackCache = new WeakMap<BrawlInput, Map<number, number>>();
/** Per item, sqrt(popularity) times the part nothing backs; the shrunk win rate means a handful of matches backs nothing. */
function popularityLack(input: BrawlInput): Map<number, number> {
  let m = lackCache.get(input);
  if (m) return m;
  m = new Map();
  for (const b of baseScores(input).values()) {
    if (!(b.pop > 0)) continue;
    const points = (b.winLift / b.pop) * 10;
    const backing = Math.max(b.kit, Math.min(1, Math.max(0, 0.5 + points / 2)));
    m.set(b.item.id, Math.sqrt(b.pop) * (1 - Math.min(1, backing)));
  }
  lackCache.set(input, m);
  return m;
}
export function unbackedPopularity(input: BrawlInput, itemId: number): number {
  return BRAWL_WEIGHTS.popularity * unbackedShare * (popularityLack(input).get(itemId) ?? 0);
}

/** Matches of prior belief behind an item's win rate on a hero, so an item rarely played there reads as it does elsewhere. */
export const WIN_PRIOR_MATCHES = 500;
/** The same for an enhanced-only row, toward the item's own shrunk rate on the hero. */
export const ENHANCED_PRIOR_MATCHES = 200;
interface WinRow {
  wins: number;
  matches: number;
  prior: number;
  rate: number;
  /** (rate - mean) x 10 under the mean, else 0: the engine scales the lift by pick share, which hides an item few take because it is poor. */
  below: number;
  /** `below` minus the engine's own win term: what the card's score moves by. 0 at or above the mean. */
  delta: number;
}
const winCache = new WeakMap<BrawlInput, { mean: number; rows: Map<number, WinRow> }>();
/** Every item's shrunk win rate on the hero and the hero's item mean (weighted by matches), from the rows the engine reads. */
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
  // the pooled enhanced rows are the only all-hero rows the data carries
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
  const bases = baseScores(input);
  const rows = new Map<number, WinRow>();
  for (const s of stats) {
    const a = all.get(s.item_id);
    const prior = mean + (a && a.matches > 0 ? a.wins / a.matches - allMean : 0);
    const rate = (s.wins + WIN_PRIOR_MATCHES * prior) / (s.matches + WIN_PRIOR_MATCHES);
    const below = rate < mean ? (rate - mean) * 10 : 0;
    rows.set(s.item_id, {
      wins: s.wins,
      matches: s.matches,
      prior,
      rate,
      below,
      delta: below ? below - BRAWL_WEIGHTS.winLift * (bases.get(s.item_id)?.winLift ?? 0) : 0,
    });
  }
  t = { mean, rows };
  winCache.set(input, t);
  return t;
}
/** What the setting's rows move an item's score by before the cards beside it count, the pair row read against `owned`. */
export function scoreMove(input: BrawlInput, itemId: number, owned: number[] = []): number {
  return movesOf(input, itemId, owned).reduce((a, m) => a + m.value, 0);
}

/** How a card's rows are weighed; the training scripts try settings, the mod ships one. */
export interface Scoring {
  win: 'below' | 'flat' | 'model';
  perPoint: number;
  k: number;
  popularity: number;
  rows: { above: number; below: number; pick: number; kit: number; unbacked: number };
  pair: number;
}
/** The plain rows as a setting: no reweighting and no pair row. */
export const UNIT_SCORING: Scoring = {
  win: 'below',
  perPoint: 0.1,
  k: WIN_PRIOR_MATCHES,
  popularity: POPULARITY_WEIGHT,
  rows: { above: 1, below: 1, pick: 1, kit: 1, unbacked: 1 },
  pair: 0,
};
/** The shipped setting (data/merge.json). */
const SHIPPED_SCORING: Scoring = {
  win: 'flat',
  perPoint: 0.3,
  k: 500,
  popularity: POPULARITY_WEIGHT,
  rows: { above: 1, below: 1, pick: 1, kit: 1, unbacked: 1 },
  pair: 0,
};
let scoring: Scoring = SHIPPED_SCORING;
export function withScoring<T>(s: Scoring, fn: () => T): T {
  const was = scoring;
  scoring = s;
  try {
    return fn();
  } finally {
    scoring = was;
  }
}
type ItemValues = Record<string, Record<string, number>>;
/** data/item-value.json: item ids, and per hero one value per id in hundredths of a win-rate point (null: no value). */
interface ItemValueFile {
  ids: number[];
  heroes: Record<string, (number | null)[]>;
}
function itemValuesFrom(f: ItemValueFile): ItemValues {
  const out: ItemValues = {};
  for (const [h, vs] of Object.entries(f.heroes)) {
    const row: Record<string, number> = {};
    vs.forEach((v, i) => {
      if (v !== null) row[String(f.ids[i])] = v / 100;
    });
    out[h] = row;
  }
  return out;
}
/** The shipped item-value table (data/item-value.json; empty when the shipped setting does not use it). */
const ITEM_VALUES: ItemValueFile = ITEM_VALUE_FILE as ItemValueFile;
const itemValues: ItemValues = itemValuesFrom(ITEM_VALUES);
/** Matches of prior belief behind the pair row's rate of holding both items: pulled toward the card's own rate. */
const PAIR_PRIOR_MATCHES = 500;
const pairCache = new WeakMap<BrawlInput, Map<number, Map<number, number>>>();
/** Per card and owned item, the shrunk win-rate lift of holding both over holding the card. */
function pairRowLifts(input: BrawlInput): Map<number, Map<number, number>> {
  let m = pairCache.get(input);
  if (m) return m;
  m = new Map();
  const rate = new Map(input.analytics.item_stats.filter((s) => s.matches > 0).map((s) => [s.item_id, s.wins / s.matches]));
  for (const p of input.analytics.permutation_stats ?? []) {
    if (p.item_ids.length !== 2 || !(p.matches > 0)) continue;
    for (const [c, o] of [
      [p.item_ids[0], p.item_ids[1]],
      [p.item_ids[1], p.item_ids[0]],
    ]) {
      const r = rate.get(c);
      if (r === undefined) continue;
      let row = m.get(c);
      if (!row) m.set(c, (row = new Map()));
      row.set(o, (p.wins + PAIR_PRIOR_MATCHES * r) / (p.matches + PAIR_PRIOR_MATCHES) - r);
    }
  }
  pairCache.set(input, m);
  return m;
}
const basesCache = new WeakMap<BrawlInput, ReturnType<typeof baseScores>>();
export const basesOf = (input: BrawlInput): ReturnType<typeof baseScores> => {
  let b = basesCache.get(input);
  if (!b) basesCache.set(input, (b = baseScores(input)));
  return b;
};
/** One row a setting changes: the engine's row it replaces (null: a row of its own), its label and what it adds to the score. */
interface Move {
  row: 'Win rate' | 'Pick rate' | 'Hero fit' | null;
  label: string;
  value: number;
}
/** A setting's win row for one item, split into the parts `rows.above` and `rows.below` scale. Null with no rows. */
function winParts(input: BrawlInput, itemId: number, s: Scoring = scoring): { above: number; below: number } | null {
  const t = winTable(input);
  const w = t.rows.get(itemId);
  const bySign = (v: number): { above: number; below: number } => (v < 0 ? { above: 0, below: v } : { above: v, below: 0 });
  if (s.win === 'model') {
    const pts = itemValues[String(input.hero.id)]?.[String(itemId)];
    return pts === undefined ? (w ? bySign(0) : null) : bySign(s.perPoint * pts);
  }
  if (!w) return null;
  if (s.win === 'flat') return bySign(s.perPoint * 100 * ((w.wins + s.k * w.prior) / (w.matches + s.k) - t.mean));
  return w.rate < t.mean
    ? { above: 0, below: (w.rate - t.mean) * 10 }
    : { above: BRAWL_WEIGHTS.winLift * (basesOf(input).get(itemId)?.winLift ?? 0), below: 0 };
}
/** A card's rows other than tier at multiplier 1, so with nothing owned it scores tier plus each row times `Scoring.rows`. */
export function rowValues(input: BrawlInput, itemId: number, s: Scoring = UNIT_SCORING): Scoring['rows'] | null {
  const b = basesOf(input).get(itemId);
  if (!b) return null;
  const w = winParts(input, itemId, s) ?? { above: 0, below: 0 };
  return {
    above: w.above,
    below: w.below,
    pick: s.popularity * Math.sqrt(b.pop),
    kit: BRAWL_WEIGHTS.kit * b.kit,
    unbacked: -s.popularity * UNBACKED_SHARE * (popularityLack(input).get(itemId) ?? 0),
  };
}
/** Each row the setting in force changes on a card, with what it adds against the engine's own row. */
export function movesOf(input: BrawlInput, itemId: number, owned: number[] = [], s: Scoring = scoring): Move[] {
  const b = basesOf(input).get(itemId);
  if (!b) return [];
  const out: Move[] = [];
  const hero = input.hero.name;
  const win = winParts(input, itemId, s);
  if (win !== null) {
    const v = win.above * s.rows.above + win.below * s.rows.below;
    const label =
      s.win === 'model' ? `Item value on ${hero}` : v < 0 ? `Wins below ${hero} average` : s.win === 'flat' ? `Wins above ${hero} average` : 'Win rate';
    out.push({ row: 'Win rate', label, value: v - BRAWL_WEIGHTS.winLift * b.winLift });
  }
  const pickE = BRAWL_WEIGHTS.popularity * Math.sqrt(b.pop);
  out.push({ row: 'Pick rate', label: 'Pick rate', value: s.popularity * s.rows.pick * Math.sqrt(b.pop) - pickE });
  out.push({ row: 'Hero fit', label: 'Hero fit', value: BRAWL_WEIGHTS.kit * b.kit * (s.rows.kit - 1) });
  const lack = s.popularity * unbackedShare * s.rows.unbacked * (popularityLack(input).get(itemId) ?? 0);
  out.push({ row: null, label: 'Popularity not backed by wins or kit', value: -lack });
  if (s.pair && owned.length) {
    const lifts = pairRowLifts(input).get(itemId);
    const sum = lifts ? owned.reduce((a, o) => a + (lifts.get(o) ?? 0), 0) : 0;
    out.push({ row: null, label: 'Win lift with your items', value: s.pair * sum * 10 });
  }
  return out;
}
