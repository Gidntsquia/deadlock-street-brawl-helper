// The part of the draft script that touches no panel: one draft's reads in, the plates to draw out. The report runs
// the same function on the app's whole data files, so "same as app" compares the mod's data and reads, not this code.
import { breakdownRows, formatSigned } from '@app/src/brawl/breakdown';
import { AP_PER_ROUND } from '@app/src/brawl/abilities';
import { ACTIVE_OVERFLOW_PENALTY, BRAWL_WEIGHTS, adviseDraft, baseScores, unknownCeiling } from '@app/src/brawl/engine';
import { itemTiers } from '@app/src/brawl/tierlist';
import type { BrawlInput, Offer } from '@app/src/brawl/types';
import DRAW_RULES from '../../data/draw-rules.json';
import ITEM_VALUE_FILE from '../../data/item-value.json';
import type { ClassRow } from './data.ts';
import { redraws, rerollOdds, seeded, type DrawCtx, type DrawRules, type RerollOdds } from './draw.ts';
import { nextChances, type ModelFile, type Token } from './model.ts';

/**
 * The popularity weight of the mod's scores (the app's engine has 1.0). 0.5 after the 0.4.0 matches; 0.2 from 0.5.2,
 * after the 0.5.1 match: the user took another card than the advised one in 3 of 12 picks, each time over a more
 * picked item. Of that match's 16 calls (12 picks, 4 re-rolls he followed), 0.5 gives 13 as he played and 0.2 gives
 * 14, with a second pick within 0.01; 0.15 and below lose re-roll calls he followed.
 */
export const POPULARITY_WEIGHT = 0.2;
BRAWL_WEIGHTS.popularity = POPULARITY_WEIGHT;
/**
 * The share of an item's popularity points that has to be backed, by wins or by the hero's kit (0.5.1). Halving the
 * weight alone left Ricochet 7th of Infernus's tier-4 items: nearly everyone picks it, it wins at the hero's average
 * and the kit term rates it a poor fit, and every item below it is picked far less. So popularity now counts in full
 * only for an item that wins a point or more above the hero's average or fits the kit; with neither, a quarter counts.
 */
export const UNBACKED_SHARE = 0.75;
let unbackedShare = UNBACKED_SHARE;
/** The build-fit weight in force (BUILD_FIT_WEIGHT; 0.5 in builds before 0.5.2). */
let buildFit = 0.5;
/**
 * Runs `fn` with another popularity weight (the report's side by side, and logs of earlier builds). `share` is the
 * unbacked-popularity share: 0 for builds before 0.5.1, which had no such rule.
 */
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
/**
 * Per item, sqrt(popularity) times the part of it nothing backs, 0 to 1. Backing is the larger of the kit fit (0 to 1)
 * and the win backing: 0.5 at the hero's average win rate, 1 at one point above it, 0 at one point below (the engine's
 * shrunk rate, so a handful of matches backs nothing).
 */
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
/** Points the unbacked-popularity rule takes off an item's score, 0 or more, at the weight and share in force. */
export function unbackedPopularity(input: BrawlInput, itemId: number): number {
  return BRAWL_WEIGHTS.popularity * unbackedShare * (popularityLack(input).get(itemId) ?? 0);
}
/** What the build-fit ratings of the three cards add in all: shares summing to 1, times this (0.5 before 0.5.2: the model learns what players pick, so it pulled the same way as popularity). */
export const BUILD_FIT_WEIGHT = 0.25;
buildFit = BUILD_FIT_WEIGHT;

/**
 * Enhanced picks (and plain picks of the card it is compared with) a hero's row needs before the 0.5.6 rule in
 * `callFor` reads its win rate; the engine's own minimum for an enhanced-only row.
 */
export const ENHANCED_WINS_MIN = 200;
/**
 * The scoring rules in force, by the 0.5.x build that brought them: 5 is everything before the enhanced win-rate rule,
 * 6 adds that rule (0.5.6), 7 adds the 0.5.7 rules below, 8 weighs the rows by `Scoring` (0.5.8), 9 orders the cards by
 * the fitted table when `callFor` is handed one (0.5.9, `callFitted`; with no table it is 8), 10 is 9 handed 0.5.10's
 * table, which adds two inputs and the pair terms (the caller hands rules 9 the 0.5.9 table), 11 is 10 with another
 * display (0.5.11, `explained`): a sign on the plate for the number, and hover rows that sum to the model score; the take,
 * the close call, the re-roll call and `plate.score` are those of rules 10; 12 is 11 with the plate's letter graded on the
 * hero played (0.5.12, `heroTiersOf`) and hover rows that open with that grade's number (`heroRows`), the call again
 * rules 10's; 13 is 12 with a hover box of exactly three rows (0.5.13, `bucketRows`: `Base item value`, `Context`, `Extra`),
 * the call again rules 10's; 14 is 13 with the re-roll plate's box on the cards' scale (0.5.14, `rerollOnModel`): the best
 * card now is the suggested card's model score and the expected best is the mean over dealt re-rolls of each set's
 * highest model score, the call again rules 10's. `withRules` runs `fn` as an
 * earlier build did, to replay its log or to set two builds side by side (true: this build, false: before 0.5.6).
 */
export type Rules = 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14;
let rules: Rules = 14;
export function withRules<T>(on: boolean | Rules, fn: () => T): T {
  const was = rules;
  rules = on === true ? 14 : on === false ? 5 : on;
  try {
    return fn();
  } finally {
    rules = was;
  }
}

/**
 * 0.5.7. Matches of prior belief behind an item's win rate on a hero: the rate the score reads is
 * (wins + 500 x prior) / (matches + 500). The prior is the hero's item mean plus what the item wins over all heroes
 * above the all-hero item mean, so an item with few matches on the hero reads as it does everywhere else.
 */
export const WIN_PRIOR_MATCHES = 500;
/** The same for an enhanced-only row, toward the item's own shrunk rate on the hero. */
export const ENHANCED_PRIOR_MATCHES = 200;
/** With no re-roll called, a second card within this much of the first is marked as well (a close call). */
export const CLOSE_CALL = 0.1;

export interface WinRow {
  wins: number;
  matches: number;
  /** What the item's rate is pulled toward. */
  prior: number;
  /** The shrunk win rate, 0 to 1. */
  rate: number;
  /**
   * The win term of an item whose shrunk rate is under the hero's item mean: (rate - mean) x 10, so one win-rate
   * point is 0.1 of score whatever the item's pick share. 0 at or above the mean. The engine multiplies the lift by
   * the pick share, which is right for a good item (many picks back it) and hides a poor one: an item few players
   * take on the hero, because it is poor there, kept nearly all of its tier and enhanced points.
   */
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
  // over all heroes: the enhanced-only and plain rows pooled, the only all-hero rows the data carries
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
/**
 * What the rules in force move an item's score by before the cards beside it count: before 0.5.8 the 0.5.7 win term
 * less the unbacked popularity; from 0.5.8 every row's change in `movesOf`, with the owned items for the pair row.
 */
export function scoreMove(input: BrawlInput, itemId: number, owned: number[] = []): number {
  if (rules >= 8) return movesOf(input, itemId, owned).reduce((a, m) => a + m.value, 0);
  return (rules >= 7 ? (winTable(input).rows.get(itemId)?.delta ?? 0) : 0) - unbackedPopularity(input, itemId);
}

// ---- 0.5.8: the rows' weights as a setting -------------------------------------------------------------------
/**
 * How rules 8 weighs a card's rows (scripts/approaches.ts measures each setting on held-out matches).
 * `win`: 'below' is the 0.5.7 win row (the engine's term above the hero's item mean, (rate - mean) x 10 under it);
 * 'flat' one term on both sides, `perPoint` per win-rate point of the rate shrunk with `k` matches of prior belief
 * over the mean (approach A); 'model' `perPoint` per win-rate point of the item-value table (approach B), what the
 * item adds to the hero's chance of winning with every other item held taken into account.
 * `popularity`: weight of the square root of the pick share (the Pick rate row; the unbacked-popularity row scales
 * with it). `rows`: what each row as 0.5.7 has it is multiplied by (approach C's weights, fitted to match results; 1
 * keeps it). `pair`: weight of the pair row, per owned item the win-rate lift of holding both items over holding the
 * card (shrunk with PAIR_PRIOR_MATCHES), 10 per win-rate point in ten (approach C); 0 for none.
 */
export interface Scoring {
  win: 'below' | 'flat' | 'model';
  perPoint: number;
  k: number;
  popularity: number;
  rows: { above: number; below: number; pick: number; kit: number; unbacked: number };
  pair: number;
}
/** 0.5.7's rows as a setting: rules 8 with it scores as rules 7. */
export const UNIT_SCORING: Scoring = {
  win: 'below',
  perPoint: 0.1,
  k: WIN_PRIOR_MATCHES,
  popularity: POPULARITY_WEIGHT,
  rows: { above: 1, below: 1, pick: 1, kit: 1, unbacked: 1 },
  pair: 0,
};
/**
 * 0.5.8: the setting the merge kept (data/merge.json; a test checks the two agree). Approach A's win row: 0.3 score
 * points per win-rate point of the shrunk rate (500 matches of prior) over or under the hero's average item, with no
 * pick-share multiplier. C's row weights and pair row were left out.
 */
export const SHIPPED_SCORING: Scoring = {
  win: 'flat',
  perPoint: 0.3,
  k: 500,
  popularity: POPULARITY_WEIGHT,
  rows: { above: 1, below: 1, pick: 1, kit: 1, unbacked: 1 },
  pair: 0,
};
let scoring: Scoring = SHIPPED_SCORING;
/** Runs `fn` under rules 8 with this setting (the held-out measure, the approaches' grids). */
export function withScoring<T>(s: Scoring, fn: () => T): T {
  const was = scoring;
  scoring = s;
  try {
    return withRules(8, fn);
  } finally {
    scoring = was;
  }
}
/** The item-value table of approach B: hero id -> item id -> win-rate points. */
export type ItemValues = Record<string, Record<string, number>>;
/** data/item-value.json: item ids, and per hero one value per id in hundredths of a win-rate point (null: no value). */
export interface ItemValueFile {
  ids: number[];
  heroes: Record<string, (number | null)[]>;
}
export function itemValuesFrom(f: ItemValueFile): ItemValues {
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
/** The shipped item-value table (data/item-value.json, written by approach B; empty when the merge left B's row out). */
export const ITEM_VALUES: ItemValueFile = ITEM_VALUE_FILE as ItemValueFile;
let itemValues: ItemValues | null = itemValuesFrom(ITEM_VALUES);
/** Runs `fn` with this item-value table (the held-out measure fits its own on the training days). */
export function withItemValues<T>(t: ItemValues | null, fn: () => T): T {
  const was = itemValues;
  itemValues = t;
  try {
    return fn();
  } finally {
    itemValues = was;
  }
}
/** Matches of prior belief behind the pair row's rate of holding both items: pulled toward the card's own rate. */
export const PAIR_PRIOR_MATCHES = 500;
const pairCache = new WeakMap<BrawlInput, Map<number, Map<number, number>>>();
/**
 * Per card and owned item, the pair row's lift on the hero: (wins with both + 500 x the card's rate) / (matches with
 * both + 500) minus the card's rate, from the two-item rows the data carries (the most played pairs).
 */
export function pairRowLifts(input: BrawlInput): Map<number, Map<number, number>> {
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
const basesOf = (input: BrawlInput): ReturnType<typeof baseScores> => {
  let b = basesCache.get(input);
  if (!b) basesCache.set(input, (b = baseScores(input)));
  return b;
};
/** One row a 0.5.8 setting changes: the engine's row it replaces (null: a row of its own), its label and what it adds to the score. */
export interface Move {
  row: 'Win rate' | 'Pick rate' | 'Hero fit' | null;
  label: string;
  value: number;
}
/**
 * The win row of a setting for one item, before the multipliers, split into the part `rows.above` scales and the part
 * `rows.below` scales: 0.5.7's row by its two branches (the engine's term at or above the hero's item mean, the gap x 10
 * under it), the other rows by sign. Null with no rows for the item on the hero.
 */
export function winParts(input: BrawlInput, itemId: number, s: Scoring = scoring): { above: number; below: number } | null {
  const t = winTable(input);
  const w = t.rows.get(itemId);
  const bySign = (v: number): { above: number; below: number } => (v < 0 ? { above: 0, below: v } : { above: v, below: 0 });
  if (s.win === 'model') {
    const pts = itemValues?.[String(input.hero.id)]?.[String(itemId)];
    return pts === undefined ? (w ? bySign(0) : null) : bySign(s.perPoint * pts);
  }
  if (!w) return null;
  if (s.win === 'flat') return bySign(s.perPoint * 100 * ((w.wins + s.k * w.prior) / (w.matches + s.k) - t.mean));
  return w.rate < t.mean
    ? { above: 0, below: (w.rate - t.mean) * 10 }
    : { above: BRAWL_WEIGHTS.winLift * (basesOf(input).get(itemId)?.winLift ?? 0), below: 0 };
}
/**
 * A card's rows other than tier under a setting's win row and popularity, each at multiplier 1 (approach C fits a
 * multiplier per row): with nothing owned, a card scores tier + the sum of each row times its multiplier in
 * `Scoring.rows`. 0.5.7's setting by default. Null for an item the engine has no row for.
 */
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
/** Under rules 8, each row the setting in force changes on a card, with what it adds against the engine's own row. */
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

// ---- the re-roll, on the game's own draw ---------------------------------------------------------------------
// 0.5.8: a re-roll's odds come from the game's draw (data/draw-rules.json, read from the game's files by
// `npm run extract`; see draw.ts), not from guessed chances. Its cards are scored as this set's are: base, the rules'
// move, the enhanced bonus of an enhanced slot, and the penalty for a fifth active.
const MAX_ACTIVES = 4;
/** What a draw needs to know of this hero's match: the draftable items, the hero and the enemy heroes. */
export function drawCtx(input: BrawlInput, enemies: number[], rules: DrawRules = DRAW_RULES as DrawRules, bases = baseScores(input)): DrawCtx {
  const items = [...bases.values()].map((b) => ({ id: b.item.id, tier: b.item.item_tier }));
  return { rules, items, hero: input.hero.id, enemies };
}
/** A card's worth on the re-roll scale (no synergy, counter or upgrade part), as a re-roll would deal it. */
export function drawValue(
  input: BrawlInput,
  owned: number[],
  move: (id: number) => number = (id) => scoreMove(input, id, owned),
  bases = baseScores(input),
): (id: number, enhanced: boolean) => number {
  const actives = owned.filter((id) => input.items.find((i) => i.id === id)?.is_active_item).length;
  return (id, enhanced) => {
    const b = bases.get(id);
    if (!b) return -Infinity;
    return b.base + move(id) + (b.item.is_active_item && actives >= MAX_ACTIVES ? -ACTIVE_OVERFLOW_PENALTY : 0) + (enhanced ? b.enhBonus : 0);
  };
}
/**
 * The odds of re-rolling set `set` (0 to 2) of `round` with these cards against `best`, the set's best card on the
 * re-roll scale: the share of re-rolls with a better best card, the expected best card, and the hold value.
 */
export function freshDraw(
  input: BrawlInput,
  round: number,
  set: number,
  cards: { id: number; enhanced: boolean }[],
  owned: number[],
  enemies: number[],
  best: number,
  move: (id: number) => number = (id) => scoreMove(input, id, owned),
  rules: DrawRules = DRAW_RULES as DrawRules,
): RerollOdds | null {
  const bases = baseScores(input);
  const ctx = drawCtx(input, enemies, rules, bases);
  const tier = new Map(ctx.items.map((i) => [i.id, i.tier]));
  if (cards.some((c) => !tier.has(c.id))) return null;
  return rerollOdds(
    ctx,
    round,
    set,
    cards.map((c) => ({ id: c.id, tier: tier.get(c.id) as number, enhanced: c.enhanced })),
    owned,
    drawValue(input, owned, move, bases),
    best,
  );
}
/** A re-roll is called when over half of re-rolls bring a better best card and the expected gain beats keeping it (R17). */
export const REROLL_CHANCE = 0.5;

/** One bonus item pictured on a card (the game gives it with the pick, in place of an owned item the card is built from). */
export interface BonusRead {
  /** The bonus item's name; '' when the game gives a script none (the item is a picture only). */
  name: string;
  /** True when the picture carries the game's active-item class. */
  active: boolean;
  /** The picture's image source as the script read it; absent or '' when none read. */
  src?: string;
}

/** `file://{images}/upgrades/mods_weapon/ricochet_psd.vtex` or `.../ricochet.psd` -> `mods_weapon/ricochet`; '' when no file name. */
export function imageKey(src: string): string {
  const m = /([A-Za-z0-9_]+)\/([A-Za-z0-9_]+?)(?:_psd|_png)?(?:\.[A-Za-z0-9]+)*["')]*\s*$/.exec(String(src || '').replace(/\\/g, '/'));
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : '';
}

/** Calls that may give an Image panel's source, tried in this order; the first whose answer names a file wins. */
export const IMAGE_READS: [string, (p: any) => unknown][] = [
  ['GetImage', (p) => p.GetImage()],
  ['src', (p) => p.src],
  ['defaultsrc', (p) => p.defaultsrc],
  ['GetAttributeString src', (p) => p.GetAttributeString('src', '')],
  ['style.backgroundImage', (p) => p.style.backgroundImage],
  ['GetImageSrc', (p) => p.GetImageSrc()],
  ['image', (p) => p.image],
];
const safe = (fn: () => unknown): string => {
  try {
    const v = fn();
    return v === undefined || v === null || typeof v === 'function' ? '' : String(v);
  } catch (e) {
    return '';
  }
};
/** A bonus picture's source: the first read that names a file, and what every read gave (for the log). */
export function imageSrcOf(img: any): { src: string; via: string; tried: Record<string, string> } {
  const tried: Record<string, string> = {};
  let src = '';
  let via = '';
  if (!img) return { src, via, tried };
  for (const [name, fn] of IMAGE_READS) {
    const v = safe(() => fn(img));
    if (v) tried[name] = v.slice(0, 160);
    if (!src && imageKey(v)) {
      src = v;
      via = name;
    }
  }
  return { src, via, tried };
}
/**
 * Everything a script can read of a bonus picture, for the log when no source names an item: its reads, attributes,
 * classes and each child's type, id and classes.
 */
export function bonusProbe(img: any, attrs: string[], classes: string[]): Record<string, unknown> {
  if (!img) return { found: false };
  const kidsOf = (p: any): any[] => {
    const n = Number(safe(() => p.GetChildCount())) || 0;
    const out: any[] = [];
    for (let i = 0; i < n && i < 20; i++) {
      try {
        out.push(p.GetChild(i));
      } catch (e) {
        /* gone */
      }
    }
    return out;
  };
  const cls = (p: any): string[] => classes.filter((c) => safe(() => p.BHasClass(c)) === 'true');
  const at: Record<string, string> = {};
  for (const k of attrs) {
    const v = safe(() => img.GetAttributeString(k, ''));
    const n = safe(() => img.GetAttributeInt(k, 0));
    if (v || (n && n !== '0')) at[k] = `${v}/${n}`;
  }
  return {
    found: true,
    type: safe(() => img.paneltype),
    id: safe(() => img.id),
    reads: imageSrcOf(img).tried,
    attrs: at,
    cls: cls(img),
    size: [safe(() => img.contentwidth), safe(() => img.contentheight)],
    children: kidsOf(img).map((k) => ({ type: safe(() => k.paneltype), id: safe(() => k.id), cls: cls(k), bg: safe(() => k.style.backgroundImage) })),
  };
}

/**
 * The bonus item a picture shows: the items whose shop image is that file (`images`: image key -> item ids), cut to
 * the tier given (the used-up item's tier) when two share the picture. null when none or still more than one.
 */
export function itemByImage(images: Record<string, number[]>, items: AnyItem[], src: string, tier = 0): AnyItem | null {
  const ids = images[imageKey(src)] ?? [];
  let hits = ids.map((id) => items.find((i) => i.id === id)).filter((i): i is AnyItem => !!i && draftable(i));
  if (hits.length > 1 && tier) hits = hits.filter((i) => i.item_tier === tier);
  return hits.length === 1 ? hits[0] : null;
}

export interface CardRead {
  name: string;
  enhanced: boolean;
  /** One entry per bonus picture on the card; absent or empty: no bonus. */
  bonus?: BonusRead[];
}

/** What the mod read for one draft: the engine's inputs. */
export interface Reads {
  hero: number;
  enemies: number[];
  cards: CardRead[];
  round: number;
  choice: number;
  /** Re-rolls left as the label says; null when it did not read. */
  rerolls: number | null;
  owned: number[];
  /** Owned item ids whose grid icon shows enhanced; absent: none. */
  ownedEnhanced?: number[];
  /** This match's picks in order (items and ability points, see model.ts); absent: no build fit. */
  seq?: Token[];
}

export interface Plate {
  /** Card slot, 1 to 3. */
  slot: number;
  name: string;
  /** null: the name matched no item (grey `?` plate). */
  itemId: number | null;
  /**
   * The plate's letter. To 0.5.11 the app's all-hero tier list grade (`gradesOf`); from 0.5.12 (rules 12) the item's grade
   * on the hero played, S to D (`heroTiersOf`), `-` for an item the fitted table does not hold, `?` for an unmatched card
   * or with no fitted table.
   */
  grade: string;
  /** 0.5.12: the all-hero letter that `grade` held before (the `grades` field of the `SBH draft` line). */
  general?: string;
  /** 0.5.12: the number behind the letter, the hero and item part of the model score (the hover box's tier row). */
  heroTier?: number;
  score: number | null;
  enhanced: boolean;
  enhancedBonus: number;
  /** Points the card's bonus items add net of the owned items the card uses up; null: the card shows no bonus. */
  bonus: number | null;
  /** False when the card shows a bonus that could not be counted (the owned item it replaces has no name). */
  bonusCounted: boolean;
  /** The build-fit line's points (see BUILD_FIT_WEIGHT); 0 with no model. */
  fit: number;
  /** Tooltip lines, summing to the score. */
  rows: string[];
  /**
   * 0.5.11 (rules 11): what the plate shows for the score, one of SIGNS from the model score, `?` on a scored card with
   * no model score. Absent under earlier rules, whose plates show the number.
   */
  sign?: string;
  /** 0.5.11: the model rows of the hover box in hundredths; they sum to `Math.round(score * 100)`. */
  model?: ModelRow[];
  /**
   * The rows as numbers, in points (ROW_KEYS; 0.5.9's fitted scorer reads them): the engine's parts with each row a 0.5.8
   * setting changes at its changed value, then `unbacked`, `pair`, `bonus`, `fit` and `beats` (the enhanced rule's lift).
   * Unrounded, so they sum to the score only within the tooltip's rounding. Absent on an unscored card.
   */
  nums?: Record<RowKey, number>;
  /** Rows under the sum that are not part of it: the card's score for each item an unread bonus can be. */
  notes: string[];
  /** 0.5.13 (rules 13): the hover box's lines, these and nothing else (`Base item value`, `Context`, `Extra`). */
  box?: string[];
  /** take: plate in the card's colour and a glow; other: dimmed; plain: grey, no veil (nothing to take and no re-roll). */
  look: 'take' | 'other' | 'plain';
}

/** The keys of `Plate.nums`, in a fixed order. */
export const ROW_KEYS = [
  'winLift',
  'pop',
  'kit',
  'counter',
  'synergy',
  'tier',
  'active',
  'upgrade',
  'enhanced',
  'dup',
  'unbacked',
  'pair',
  'bonus',
  'fit',
  'beats',
] as const;
export type RowKey = (typeof ROW_KEYS)[number];
const MOVE_KEY: Record<string, RowKey> = { 'Win rate': 'winLift', 'Pick rate': 'pop', 'Hero fit': 'kit' };

export interface Call {
  plates: Plate[];
  /** Slot to take, 0 when none. */
  take: number;
  reroll: boolean;
  /** `take <name>`, `re-roll` or `none`. */
  call: string;
  /** Slot of the second card when it scores within CLOSE_CALL of the card to take (both are marked); else 0. */
  tie: number;
  /**
   * The re-roll's numbers, null with no re-roll left or an unread card: the gain (a re-roll's expected best card
   * minus this set's best) and the worth of holding the re-roll for the sets to come. From 0.5.8 a re-roll is called
   * when `chance` (the share of re-rolls whose best card beats this set's best, on the game's draw) is over half and
   * the gain is above the hold value; before, when the gain was above 0 and above the hold value.
   */
  gain: number | null;
  hold: number | null;
  chance: number | null;
  /**
   * The two numbers of the re-roll plate's box. 0.5.13 (rules 13): in the gain's own re-roll points, this set's best card
   * on the re-roll scale and a re-roll's expected best card. 0.5.14 (rules 14): on the cards' scale, the suggested card's
   * model score (its `plate.score`) and the mean over `deals` dealt re-rolls of each set's highest model score; null with
   * no fitted table, no re-roll numbers or no deal.
   */
  best?: number | null;
  expected?: number | null;
  /** 0.5.14: what `best` and `expected` held in 0.5.13, the two numbers `gain` is made of, in re-roll points. */
  poolBest?: number | null;
  poolExpected?: number | null;
  /** 0.5.14: the dealt re-rolls behind `expected`. */
  deals?: number;
}

const norm = (s: string): string =>
  String(s || '')
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

type AnyItem = BrawlInput['items'][number];
const draftable = (i: AnyItem): boolean => !i.disabled && i.item_tier >= 1 && !/^upgrade_|Disabled/.test(i.name);

const nameMaps = new WeakMap<object, Map<string, AnyItem>>();
/** Item by the exact name a card prints (case and spacing aside); the first of two items under one name. */
export function itemByName(items: AnyItem[], name: string): AnyItem | null {
  let m = nameMaps.get(items);
  if (!m) {
    m = new Map();
    for (const i of items) if (draftable(i) && !m.has(norm(i.name))) m.set(norm(i.name), i);
    nameMaps.set(items, m);
  }
  return m.get(norm(name)) ?? null;
}

const gradeMaps = new WeakMap<object, Map<number, string>>();
/** The plate's letter: the app's tier list grade of the item among its own tier. */
export function gradesOf(tiers: unknown, items: AnyItem[]): Map<number, string> {
  let m = gradeMaps.get(tiers as object);
  if (!m) {
    m = new Map(itemTiers(tiers as Parameters<typeof itemTiers>[0], items).map((r) => [r.subject.id, r.grade as string]));
    gradeMaps.set(tiers as object, m);
  }
  return m;
}

export const scoreText = (score: number | null): string => (score === null ? '?' : `Score: ${score.toFixed(2)}`);
export const enhancedText = (bonus: number): string => `Enhanced +${(Math.round(bonus * 100) / 100).toFixed(2)}`;

/** 0.5.11: the plate's signs, lowest first. The minus is U+2212, as `formatSigned` writes it. */
export const SIGNS = ['−', '~', '+', '++', '+++'] as const;
/** The model score at which each sign after the first starts. */
export const SIGN_CUTS = [-1.5, 0, 1, 2.5];
/** The sign of a model score (the plate's score, the utility at 2 decimals). */
export function signOf(score: number): string {
  let k = 0;
  while (k < SIGN_CUTS.length && score >= SIGN_CUTS[k]) k++;
  return SIGNS[k];
}
/**
 * The plate's cells after the tier letter: the score cell, the enhanced cell and the bonus cell ('' for none). Under
 * rules 11 (a plate with `sign`) no cell carries a number: the sign, `Enhanced`, `Bonus`. Before, 0.5.10's texts.
 */
export function plateCells(p: Plate): { score: string; enh: string; bon: string } {
  const scored = p.score !== null;
  if (p.sign === undefined)
    return {
      score: scoreText(p.score),
      enh: p.enhanced && scored ? enhancedText(p.enhancedBonus) : '',
      bon: p.bonus !== null && scored ? bonusText(p.bonus, p.bonusCounted) : '',
    };
  return {
    score: scored ? p.sign : '?',
    enh: p.enhanced && scored ? 'Enhanced' : '',
    bon: p.bonus !== null && scored ? (p.bonusCounted ? 'Bonus' : 'Bonus ?') : '',
  };
}
const LEAD_NOTE = /^(Close call with |Better card on a re-roll: )/;
/**
 * The hover box's lines for a plate. Rules 11: the name with its sign, the close-call and re-roll notes, the plate's rows
 * (win rate, kept chance, model score, model rows), then any other note. Before: the name with its score, rows, notes.
 */
export function tipLines(p: Plate): string[] {
  if (p.score === null) return ['Name not matched to an item'];
  if (p.box) return p.box;
  if (p.sign === undefined) return [`${p.name}  ${scoreText(p.score)}`, ...p.rows, ...p.notes];
  return [`${p.name}  ${p.sign}`, ...p.notes.filter((n) => LEAD_NOTE.test(n)), ...p.rows, ...p.notes.filter((n) => !LEAD_NOTE.test(n))];
}
/** A number at 2 decimals from its hundredths, the minus as `formatSigned` writes it (U+2212). */
const points = (cents: number): string => `${cents < 0 ? '−' : ''}${(Math.abs(cents) / 100).toFixed(2)}`;
/** The first line of the re-roll plate's box when its numbers are model scores (rules 14). */
export const REROLL_HEADING = 'Model score, as on the cards';
/**
 * The hover box of the RE-ROLL THIS SET plate, or [] when the call has no re-roll numbers. Rules 14, with a fitted table:
 * six lines, the first three numbers on the cards' scale. `Best card now` is the suggested card's model score, the total
 * of that card's own box; `Expected best after a re-roll` is the mean best model score of the dealt re-rolls; `Gain` is
 * the second less the first as the box shows them, with its sign. The last two lines are the re-roll rule's own: what
 * the re-roll is worth kept for the round's later sets, and the share of re-rolls with a better best card. Rules 14 with
 * no model numbers: the rule's gain and those two lines. Rules 13: its six lines in re-roll points.
 */
export function rerollLines(call: Call | null): string[] {
  if (!call || call.hold === null || call.chance === null) return [];
  const rule = [`Keeping it for later sets ${formatSigned(Math.round(call.hold * 100))}`, `Better card: ${Math.round(call.chance * 100)}%`];
  if (call.best == null || call.expected == null)
    return call.poolBest === undefined || call.gain === null ? [] : [`Gain ${formatSigned(Math.round(call.gain * 100))}`, ...rule];
  const b = Math.round(call.best * 100);
  const e = Math.round(call.expected * 100);
  return [
    call.poolBest === undefined ? 'Re-roll points' : REROLL_HEADING,
    `Best card now ${points(b)}`,
    `Expected best after a re-roll ${points(e)}`,
    `Gain ${formatSigned(e - b)}`,
    ...rule,
  ];
}
/** The plate's cell on a card with a bonus item: what the bonus adds net of the owned item the card uses up. */
export const bonusText = (net: number, counted = true): string => (counted ? `Bonus ${formatSigned(Math.round(net * 100))}` : 'Bonus ?');

/** Class names of every item `item` is built from, directly or through another item. */
export function componentsOf(items: AnyItem[], item: AnyItem): Set<string> {
  const out = new Set<string>();
  const stack = [...(item.component_items ?? [])];
  while (stack.length && out.size < 20) {
    const c = stack.pop()!;
    if (out.has(c)) continue;
    out.add(c);
    const it = items.find((i) => i.class_name === c);
    if (it) for (const k of it.component_items ?? []) stack.push(k);
  }
  return out;
}

/** The bonus picture cannot be read by a script (0.5.1 match), but the player sees it: with this many items or fewer it can be, the tooltip lists the card's score for each. */
export const BONUS_NAMED_MAX = 6;
interface BonusAdjust {
  /** Tooltip rows, in hundredths of a point. */
  rows: { label: string; cents: number }[];
  cents: number;
  /** An unnamed bonus with few items it can be: each one, and what it adds over the average the score counts. */
  cands: { name: string; cents: number }[];
}

/**
 * What a card's bonus is worth. Seen in the 16:06 match of 2026-12-07: a card whose item is built from an owned item
 * (Leech from Spirit Lifesteal, Boundless Spirit from Extra Spirit two steps down) uses that item up and the game gives
 * one item of the used-up item's tier in its place, pictured on the card. So the card is worth its own score, plus
 * the bonus item's score, minus the score of the item it uses up, each scored as a card against the rest of the owned
 * list. The picture has no name a script can read: an unnamed bonus counts as the average of the items it can be
 * (the used-up item's tier, not owned; active items only when the picture has the active class).
 */
function bonusAdjust(input: BrawlInput, r: Reads, at: number, item: AnyItem, bonus: BonusRead[], images?: Record<string, number[]> | null): BonusAdjust {
  const comps = componentsOf(input.items, item);
  const ownedItems = r.owned.map((id) => input.items.find((i) => i.id === id)).filter((i): i is AnyItem => !!i);
  // the highest tier first: with fewer bonus pictures than owned parts, the part nearest the card is the one used up
  const lost = ownedItems
    .filter((i) => comps.has(i.class_name))
    .sort((a, b) => b.item_tier - a.item_tier)
    .slice(0, bonus.length);
  const rows: { label: string; cents: number }[] = [];
  const cands: { name: string; cents: number }[] = [];
  if (!lost.length) {
    rows.push({ label: 'Bonus not counted, replaced item not identified', cents: 0 });
    return { rows, cents: 0, cands: [] };
  }
  const owned = r.owned.filter((id) => !lost.some((l) => l.id === id));
  // named by the picture's file where it read (never has), else by the name the game's tooltip showed for the
  // picture (0.5.3): a name counts for the used-up item of its own tier, once
  const tips = bonus.map((b) => (b.name ? itemByName(input.items, b.name) : null)).filter((i): i is AnyItem => !!i);
  const named = bonus.map((b, k) => {
    if (!lost[k]) return null;
    if (b.src && images) return itemByImage(images, input.items, b.src, lost[k].item_tier);
    const at = tips.findIndex((i) => i.item_tier === lost[k].item_tier && i.id !== item.id);
    return at < 0 ? null : tips.splice(at, 1)[0];
  });
  const free = (i: AnyItem): boolean => draftable(i) && i.id !== item.id && owned.indexOf(i.id) < 0 && !lost.some((l) => l.id === i.id);
  const pools = lost.map((l, k) => {
    if (named[k]) return [];
    const tier = input.items.filter((i) => free(i) && i.item_tier === l.item_tier);
    const active = bonus[k].active ? tier.filter((i) => i.is_active_item) : [];
    return active.length ? active : tier;
  });
  const enh = new Set(r.ownedEnhanced ?? []);
  const offers: Offer[] = [];
  lost.forEach((l) => offers.push({ itemId: l.id, enhanced: enh.has(l.id) }));
  named.forEach((n) => n && offers.push({ itemId: n.id, enhanced: false }));
  for (const pool of pools) for (const i of pool) if (!offers.some((o) => o.itemId === i.id)) offers.push({ itemId: i.id, enhanced: false });
  const sets: Offer[][] = [[], [], []];
  sets[at] = offers;
  const scored = adviseDraft(input, { round: r.round, owned, enemies: r.enemies, sets, rerollsLeft: 0 }).sets[at] ?? [];
  const scoreOf = (id: number): number => scored.find((x) => x.item.id === id)?.score ?? 0;
  lost.forEach((l, k) => {
    const n = named[k];
    if (n) rows.push({ label: `Bonus ${n.name}`, cents: Math.round(scoreOf(n.id) * 100) });
    else if (pools[k].length) {
      const mean = pools[k].reduce((a, i) => a + scoreOf(i.id), 0) / pools[k].length;
      rows.push({
        label: `Bonus, average of ${pools[k].length} tier ${l.item_tier}${bonus[k].active && pools[k].every((i) => i.is_active_item) ? ' active' : ''} items`,
        cents: Math.round(mean * 100),
      });
      if (lost.length === 1 && pools[k].length <= BONUS_NAMED_MAX)
        for (const i of [...pools[k]].sort((a, b) => scoreOf(b.id) - scoreOf(a.id)))
          cands.push({ name: i.name, cents: Math.round(scoreOf(i.id) * 100) - Math.round(mean * 100) });
    }
    rows.push({ label: `Uses up ${l.name}${enh.has(l.id) ? ' (enhanced)' : ''}`, cents: -Math.round(scoreOf(l.id) * 100) });
  });
  for (let k = lost.length; k < bonus.length; k++) rows.push({ label: 'Second bonus not counted, replaced item not identified', cents: 0 });
  return { rows, cents: rows.reduce((a, x) => a + x.cents, 0), cands };
}

/** The app's call for one draft, as BrawlView makes it: the cards go in as the set of this choice. */
/** What the mod carries besides the engine's data: the build-fit model and the item pictures (image key -> item ids). */
// ---- 0.5.9: the fitted scorer -----------------------------------------------------------------------------------

/**
 * 0.5.9. A table fitted on high-elo players' replay drafts to predict the card they kept (scripts/train/fit.ts, a
 * conditional logit over a set's cards). A card's utility is `heroCard[<hero>|<key>] + card[<key>]` plus, for each
 * context input j, `w[j] * (x[j] - mean[j]) / sd[j]`; the key is `<item id>:1` for an enhanced copy and `<item id>:0`
 * for a plain one. The context inputs are 0.5.8's rows as numbers (ROW_KEYS), the card's tier by the round, its tier by
 * the re-rolls left, and how many owned items share its category.
 */
export interface Fitted {
  mean: number[];
  sd: number[];
  w: number[];
  card: Record<string, number>;
  heroCard: Record<string, number>;
  /**
   * 0.5.10: pair terms, `e<enemy hero>|<key>` and `o<owned item id>|<key>`, added to the utility of the card `key` when
   * that hero is on the enemy team or that item is owned. A table with `pair` reads PAIRED_FIT_INPUTS inputs (`pairedCardsOf`).
   */
  pair?: Record<string, number>;
}
/** A second card is named when its fitted probability is within this of the first's. */
export const CLOSE_PROB = 0.1;
const FIT_TIERS = [1, 2, 3, 4];
const FIT_ROUNDS = [1, 2, 3, 4, 5];
/** Re-rolls left: none, 1, 2 or more. */
const FIT_REROLLS = 3;
/** The count of context inputs: the rows, tier by round, tier by re-rolls left, owned items in the category. */
export const FIT_INPUTS = ROW_KEYS.length + FIT_TIERS.length * FIT_ROUNDS.length + FIT_TIERS.length * FIT_REROLLS + 1;

/** 0.5.10 adds two inputs: the card's tier and its 0.5.8 score, each minus the best among the other offered cards. */
export const PAIRED_FIT_INPUTS = /* @__PURE__ */ (() => FIT_INPUTS + 2)();

/** What the context reads of an item: its tier and its category (weapon, vitality, spirit). */
export type ItemInfo = (id: number) => { tier: number; slot: string } | null;
/** One card of a set: its key and its context inputs. */
export interface FitCard {
  key: string;
  x: number[];
  /** 0.5.10: the names of the pair terms this card could carry in this draft. */
  pairs?: string[];
}

/**
 * The cards of a draft as the fitted table reads them, from what the mod read and 0.5.8's call on it; null when a card
 * is unread or 0.5.8 could not score it.
 */
export function cardsOf(r: Reads, ruled: Call, info: ItemInfo): FitCard[] | null {
  const out: FitCard[] = [];
  for (const p of ruled.plates) {
    const it = p.itemId === null ? null : info(p.itemId);
    if (p.itemId === null || !it || !p.nums) return null;
    const x = new Array<number>(FIT_INPUTS).fill(0);
    ROW_KEYS.forEach((k, i) => (x[i] = p.nums![k] ?? 0));
    let at = ROW_KEYS.length;
    const ti = FIT_TIERS.indexOf(it.tier);
    const ri = FIT_ROUNDS.indexOf(r.round);
    if (ti >= 0 && ri >= 0) x[at + ti * FIT_ROUNDS.length + ri] = 1;
    at += FIT_TIERS.length * FIT_ROUNDS.length;
    if (ti >= 0) x[at + ti * FIT_REROLLS + Math.min(2, Math.max(0, r.rerolls ?? 0))] = 1;
    at += FIT_TIERS.length * FIT_REROLLS;
    x[at] = r.owned.filter((id) => info(id)?.slot === it.slot).length;
    out.push({ key: `${p.itemId}:${p.enhanced ? 1 : 0}`, x });
  }
  return out.length ? out : null;
}

/**
 * 0.5.10. The cards as a table with pair terms reads them: 0.5.9's inputs, then the card's tier and its 0.5.8 score above
 * the best other card on offer (0 for a lone card), and the pair names of the enemy heroes and the owned items. Null
 * when a card is unread or unscored.
 */
export function pairedCardsOf(r: Reads, ruled: Call, info: ItemInfo): FitCard[] | null {
  const base = cardsOf(r, ruled, info);
  if (!base || base.length !== r.cards.length) return null;
  const tier = ruled.plates.map((p) => info(p.itemId as number)!.tier);
  const score = ruled.plates.map((p) => p.score);
  if (score.some((v) => v === null)) return null;
  const above = (v: number[], i: number): number => (v.length < 2 ? 0 : v[i] - Math.max(...v.filter((_, j) => j !== i)));
  return base.map((card, i) => ({
    key: card.key,
    x: [...card.x, above(tier, i), above(score as number[], i)],
    pairs: [...r.enemies.map((h) => `e${h}|${card.key}`), ...r.owned.map((id) => `o${id}|${card.key}`)],
  }));
}

export function utility(m: Fitted, hero: number, c: FitCard): number {
  let u = (m.heroCard[`${hero}|${c.key}`] ?? 0) + (m.card[c.key] ?? 0);
  if (m.pair && c.pairs) for (const k of c.pairs) u += m.pair[k] ?? 0;
  for (let j = 0; j < m.w.length; j++) if (m.sd[j] > 0) u += (m.w[j] * (c.x[j] - m.mean[j])) / m.sd[j];
  return u;
}
/** The cards' utilities and fitted probabilities (a softmax over the set). */
export function scoreSet(m: Fitted, hero: number, cards: FitCard[]): { u: number[]; p: number[] } {
  const u = cards.map((c) => utility(m, hero, c));
  const top = Math.max(...u);
  const e = u.map((v) => Math.exp(v - top));
  const z = e.reduce((a, b) => a + b, 0);
  return { u, p: e.map((v) => v / z) };
}

const CLOSE_NOTE = 'Close call with ';
/**
 * 0.5.9's call on a draft, given 0.5.8's call on it: the card with the highest fitted utility, a second card when its
 * fitted probability is within CLOSE_PROB of the first's, the plates' scores the utilities at 2 decimals. 0.5.8's rows
 * stay under two new ones (the share of high-elo players the table expects to keep the card, and 0.5.8's score), and
 * 0.5.8's re-roll call stands. Null when a card is unread or unscored: 0.5.8's call then stands whole.
 */
export function callFitted(m: Fitted, r: Reads, ruled: Call, info: ItemInfo): Call | null {
  const cards = m.pair ? pairedCardsOf(r, ruled, info) : cardsOf(r, ruled, info);
  if (!cards) return null;
  const { u, p } = scoreSet(m, r.hero, cards);
  return rankCall(ruled, u, p);
}

/** 0.5.8's call with its cards ordered by the utilities `u`, `p` their fitted probabilities (what `callFitted` returns). */
export function rankCall(ruled: Call, u: number[], p: number[]): Call {
  const order = u.map((_, i) => i).sort((a, b) => u[b] - u[a] || a - b);
  const [first, second] = order;
  const take = ruled.reroll ? 0 : first + 1;
  const tie = take && second !== undefined && p[first] - p[second] <= CLOSE_PROB ? second + 1 : 0;
  return {
    ...ruled,
    plates: ruled.plates.map((pl, i) => {
      const notes = pl.notes.filter((n) => !n.startsWith(CLOSE_NOTE));
      if (tie && i === first) notes.unshift(CLOSE_NOTE + ruled.plates[second].name);
      if (tie && i === second) notes.unshift(CLOSE_NOTE + ruled.plates[first].name);
      return {
        ...pl,
        score: Math.round(u[i] * 100) / 100,
        rows: [`Kept by high-elo players: ${Math.round(p[i] * 100)}%`, `Rule score: ${(pl.score as number).toFixed(2)}, from the rows below`, ...pl.rows],
        notes,
        look: ruled.reroll ? 'other' : i === first || i + 1 === tie ? 'take' : 'other',
      };
    }),
    take,
    tie,
    call: ruled.reroll ? 're-roll' : `take ${ruled.plates[first].name}`,
  };
}

// ---- 0.5.11: signs and model rows ---------------------------------------------------------------------------------

export interface ModelRow {
  label: string;
  /** Hundredths of the model score. */
  cents: number;
}
type ModelGroup = 'tier' | 'enh' | 'pop' | 'win' | 'enemy' | 'items' | 'fit' | 'picks' | 'other';
const TIER_INPUTS_END = ROW_KEYS.length + FIT_TIERS.length * FIT_ROUNDS.length + FIT_TIERS.length * FIT_REROLLS;
/** The row a context input belongs to (plans/PLAN.md R7, R8): the 0.5.8 rows by name, the tier inputs, owned in category, tier above. */
function groupOf(j: number): ModelGroup {
  if (j < ROW_KEYS.length) {
    const k = ROW_KEYS[j];
    return k === 'tier'
      ? 'tier'
      : k === 'enhanced' || k === 'beats'
        ? 'enh'
        : k === 'pop' || k === 'unbacked'
          ? 'pop'
          : k === 'winLift'
            ? 'win'
            : k === 'counter'
              ? 'enemy'
              : k === 'synergy'
                ? 'items'
                : k === 'kit' || k === 'fit'
                  ? 'fit'
                  : 'other';
  }
  if (j < TIER_INPUTS_END) return 'tier';
  if (j === TIER_INPUTS_END) return 'items';
  return j === TIER_INPUTS_END + 1 ? 'tier' : 'other';
}
/**
 * The model score of a card as rows that sum to it exactly, in hundredths: each row the sum of its inputs' terms
 * w x (x - mean) / sd, the enemy and owned pair terms with their rows, the card's own terms as `High-elo picks on <Hero>`,
 * every other input as `Other`. The `Enhanced` row counts from 0 (w x x / sd), so a plain card has none; its centring
 * constant is in `Other`. Rows round to cents, the gap to `Math.round(u x 100)` goes onto the largest row, rows at 0 are dropped.
 */
export function modelRows(m: Fitted, hero: number, c: FitCard, heroName: string, u = utility(m, hero, c)): ModelRow[] {
  const sum: Record<ModelGroup, number> = { tier: 0, enh: 0, pop: 0, win: 0, enemy: 0, items: 0, fit: 0, picks: 0, other: 0 };
  sum.picks = (m.heroCard[`${hero}|${c.key}`] ?? 0) + (m.card[c.key] ?? 0);
  if (m.pair && c.pairs) for (const k of c.pairs) sum[k.startsWith('e') ? 'enemy' : 'items'] += m.pair[k] ?? 0;
  for (let j = 0; j < m.w.length; j++) {
    if (!(m.sd[j] > 0)) continue;
    const g = groupOf(j);
    if (g === 'enh') {
      sum.enh += (m.w[j] * c.x[j]) / m.sd[j];
      sum.other -= (m.w[j] * m.mean[j]) / m.sd[j];
    } else sum[g] += (m.w[j] * (c.x[j] - m.mean[j])) / m.sd[j];
  }
  const rows: ModelRow[] = (
    [
      ['tier', 'Item tier'],
      ['enh', 'Enhanced'],
      ['pop', 'Popularity'],
      ['win', 'Win rate'],
      ['enemy', 'Vs enemy team'],
      ['items', 'With your items'],
      ['fit', 'Hero and build fit'],
      ['picks', `High-elo picks on ${heroName}`],
      ['other', 'Other'],
    ] as [ModelGroup, string][]
  ).map(([g, label]) => ({ label, cents: Math.round(sum[g] * 100) }));
  const gap = Math.round(u * 100) - rows.reduce((a, r) => a + r.cents, 0);
  if (gap) rows.reduce((a, r) => (Math.abs(r.cents) > Math.abs(a.cents) ? r : a)).cents += gap;
  return rows.filter((r) => r.cents !== 0);
}

// ---- 0.5.12: the item's grade on the hero played, and rows that open with it -----------------------------------------

/** The plate's letters under rules 12, best first. */
export const HERO_GRADES = ['S', 'A', 'B', 'C', 'D'] as const;
/** Tenths of a hero's ranked items at which each letter ends: S the top 10%, A the next 20%, B 40%, C 20%, D the rest. */
export const HERO_GRADE_TENTHS = [1, 3, 7, 9];
/** The letter of rank `r` (1 is the best) among `n` ranked items: S up to round(0.1 n), A to round(0.3 n), B to round(0.7 n), C to round(0.9 n), else D. */
export function heroGradeAt(r: number, n: number): string {
  let k = 0;
  while (k < HERO_GRADE_TENTHS.length && r > Math.round((HERO_GRADE_TENTHS[k] * n) / 10)) k++;
  return HERO_GRADES[k];
}
/** The context inputs that are the same for a hero and item in every draft: win rate, pick rate, hero fit, tier, unbacked popularity. */
export const HERO_INPUTS = (['winLift', 'pop', 'kit', 'tier', 'unbacked'] as RowKey[]).map((k) => ROW_KEYS.indexOf(k));
/** Those inputs for a plain card with nothing owned, as `baseCall` hands them to the table (the engine's parts plus the setting's moves). */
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
const termOf = (m: Fitted, j: number, x: number): number => (m.sd[j] > 0 ? (m.w[j] * (x - m.mean[j])) / m.sd[j] : 0);
/** An item's letter on a hero and the number behind it. */
export interface HeroTier {
  grade: string;
  /** H: the hero and item part of the model score, the same in every draft. */
  h: number;
}
const heroTierMaps = new WeakMap<BrawlInput, WeakMap<Fitted, Map<number, HeroTier>>>();
/**
 * 0.5.12. Every draftable item's grade on the hero of `input`, from the fitted table: H is the plain card's two
 * intercepts (hero with item, item alone; a missing one counts 0) plus the terms of HERO_INPUTS for a plain card with
 * nothing owned. The items the table holds are ranked by H, highest first, ties by item id, and cut by `heroGradeAt`.
 * An item the table does not hold gets `-` (its H is still given). Worked out once per hero and table.
 */
export function heroTiersOf(input: BrawlInput, m: Fitted): Map<number, HeroTier> {
  let by = heroTierMaps.get(input);
  if (!by) heroTierMaps.set(input, (by = new WeakMap()));
  let out = by.get(m);
  if (out) return out;
  out = new Map();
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
  ranked.forEach((row, i) => out!.set(row.id, { grade: heroGradeAt(i + 1, ranked.length), h: row.h }));
  by.set(m, out);
  return out;
}
type DraftGroup = 'enh' | 'enemy' | 'items' | 'fit' | 'round' | 'other';
/** The draft row a context input belongs to under rules 12 (plans/PLAN.md R7); HERO_INPUTS are the tier row's. */
function draftGroupOf(j: number): DraftGroup {
  if (j < ROW_KEYS.length) {
    const k = ROW_KEYS[j];
    return k === 'enhanced' || k === 'beats' ? 'enh' : k === 'counter' ? 'enemy' : k === 'synergy' ? 'items' : k === 'fit' ? 'fit' : 'other';
  }
  if (j < TIER_INPUTS_END) return 'round';
  if (j === TIER_INPUTS_END) return 'items';
  return j === TIER_INPUTS_END + 1 ? 'round' : 'other';
}
/**
 * Rules 12's rows of a card's model score, in hundredths, summing to it exactly. First `<Hero> tier <letter>` at the
 * item's H (`t.h`, the plain item's, so the same number in every draft; kept at 0.00 too), then only what this draft
 * adds: `Enhanced` (its two inputs counted from 0, plus the enhanced copy's intercepts minus the plain item's), `Vs enemy
 * team`, `With your items`, `Build fit`, `Round and cost` (tier by round, tier by re-rolls left, tier above the other
 * cards) and `Other` (the rest, with the centring constant of the enhanced inputs). The rounding gap goes onto the
 * largest draft row, so the tier row stays the item's own number; a draft row at 0.00 is dropped.
 */
export function heroRows(m: Fitted, hero: number, c: FitCard, heroName: string, t: HeroTier, u = utility(m, hero, c)): ModelRow[] {
  const sum: Record<DraftGroup, number> = { enh: 0, enemy: 0, items: 0, fit: 0, round: 0, other: 0 };
  const plain = c.key.replace(/:1$/, ':0');
  const at = (key: string): number => (m.heroCard[`${hero}|${key}`] ?? 0) + (m.card[key] ?? 0);
  sum.enh = at(c.key) - at(plain);
  // the hero part as this draft's inputs give it, less the item's own number: 0 unless an input moved with the draft
  let here = at(plain);
  if (m.pair && c.pairs) for (const k of c.pairs) sum[k.startsWith('e') ? 'enemy' : 'items'] += m.pair[k] ?? 0;
  for (let j = 0; j < m.w.length; j++) {
    if (!(m.sd[j] > 0)) continue;
    if (HERO_INPUTS.includes(j)) {
      here += termOf(m, j, c.x[j]);
      continue;
    }
    const g = draftGroupOf(j);
    if (g === 'enh') {
      sum.enh += (m.w[j] * c.x[j]) / m.sd[j];
      sum.other -= (m.w[j] * m.mean[j]) / m.sd[j];
    } else sum[g] += termOf(m, j, c.x[j]);
  }
  sum.other += here - t.h;
  const first: ModelRow = { label: `${heroName} tier ${t.grade}`, cents: Math.round(t.h * 100) + 0 };
  const rows: ModelRow[] = (
    [
      ['enh', 'Enhanced'],
      ['enemy', 'Vs enemy team'],
      ['items', 'With your items'],
      ['fit', 'Build fit'],
      ['round', 'Round and cost'],
      ['other', 'Other'],
    ] as [DraftGroup, string][]
  ).map(([g, label]) => ({ label, cents: Math.round(sum[g] * 100) }));
  const gap = Math.round(u * 100) - first.cents - rows.reduce((a, r) => a + r.cents, 0);
  if (gap) rows.reduce((a, r) => (Math.abs(r.cents) > Math.abs(a.cents) ? r : a)).cents += gap;
  return [first, ...rows.filter((r) => r.cents !== 0)];
}
/** The three rows of rules 13's hover box, in this order. */
export const BUCKETS = ['Base item value', 'Context', 'Extra'] as const;
const BONUS_INPUT = ROW_KEYS.indexOf('bonus');
/**
 * 0.5.13 (rules 13). A card's model score as three rows in hundredths, always all three, summing to it exactly.
 * `Context` is what the hero's build, the owned items and the enemy team add: rules 12's `Build fit`, `With your items`
 * and `Vs enemy team` (inputs fit, synergy, owned in the category, counter, and the pair terms). `Extra` is rules 12's
 * `Enhanced` (its two inputs counted from 0, plus the enhanced copy's intercepts less the plain item's) plus the bonus
 * input counted from 0. `Base item value` is everything else: the item's tier number on the hero, the round and tier
 * terms and the rest. Context and Extra round to cents and Base takes what is left of `Math.round(u x 100)`.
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
/** A row of rules 13's box: the label and the signed number, a row at nothing as `0.00`. */
export const bucketLine = (row: ModelRow): string => `${row.label} ${formatSigned(row.cents)}`;
/** 1240 as `1,240`. */
const grouped3 = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ',');
/** The hover box's win-rate line: the item's shrunk win rate on the hero against the hero's average item; '' with no matches. */
export function winLine(input: BrawlInput, itemId: number): string {
  const t = winTable(input);
  const row = t.rows.get(itemId);
  if (!row) return '';
  const d = (row.rate - t.mean) * 100;
  const tenths = Math.round(Math.abs(d) * 10);
  const gap = Math.abs(d) < 0.05 || !tenths ? 'average' : `${d > 0 ? '+' : '−'}${(tenths / 10).toFixed(1)}% against the average item`;
  return `Win rate on ${input.hero.name}: ${gap}, ${grouped3(row.matches)} ${row.matches === 1 ? 'match' : 'matches'}`;
}
/**
 * Rules 11's display of a rules-10 call (`rankCall`'s): each plate's sign, and its rows as the win-rate line, the kept
 * chance, the model score and the model rows. 0.5.8's score line and rows are gone, and so are the notes in 0.5.8 points
 * (`With <item> x.xx`). The take, tie, re-roll and scores are not touched.
 */
function explained(input: BrawlInput, m: Fitted, r: Reads, call: Call, cards: FitCard[], u: number[], p: number[]): Call {
  // 0.5.12 (rules 12): the letter is the hero's, and the rows open with its number
  const tiers = rules >= 12 ? heroTiersOf(input, m) : null;
  return {
    ...call,
    plates: call.plates.map((pl, i) => {
      const t = tiers ? (tiers.get(pl.itemId as number) ?? { grade: '-', h: 0 }) : null;
      const three = rules >= 13;
      const model = three
        ? bucketRows(m, r.hero, cards[i], u[i])
        : t
          ? heroRows(m, r.hero, cards[i], input.hero.name, t, u[i])
          : modelRows(m, r.hero, cards[i], input.hero.name, u[i]);
      const cents = Math.round(u[i] * 100);
      const win = pl.itemId === null ? '' : winLine(input, pl.itemId);
      return {
        ...pl,
        ...(t ? { grade: t.grade, general: pl.grade, heroTier: (Math.round(t.h * 100) + 0) / 100 } : {}),
        ...(three ? { box: model.map(bucketLine) } : {}),
        sign: signOf(pl.score as number),
        model,
        rows: [
          ...(win ? [win] : []),
          `Kept by high-elo players: ${Math.round(p[i] * 100)}%`,
          `Model score: ${formatSigned(cents)}, from the rows below`,
          ...model.map((row, k) => (three ? bucketLine(row) : `${row.label}${t && k === 0 ? ':' : ''} ${formatSigned(row.cents)}`)),
        ],
        notes: pl.notes.filter((n) => !n.startsWith('With ')),
      };
    }),
  };
}
/** Rules 11 with no model score (no fitted table, or a card it cannot read): 0.5.8's call, each scored plate at `?` over 0.5.8's rows. */
function unexplained(ruled: Call, input: BrawlInput, m: Fitted | null | undefined): Call {
  // 0.5.12: a matched card keeps its letter on the hero when there is a table; `?` with none (the letter comes from it)
  const tiers = rules >= 12 && m ? heroTiersOf(input, m) : null;
  const letter = (pl: Plate): Partial<Plate> => {
    if (rules < 12) return {};
    const t = pl.itemId === null ? null : (tiers?.get(pl.itemId) ?? null);
    return { grade: pl.itemId === null || !tiers ? '?' : (t?.grade ?? '-'), general: pl.grade };
  };
  return {
    ...ruled,
    plates: ruled.plates.map((pl) =>
      pl.score === null
        ? { ...pl, ...letter(pl), sign: '?' }
        : { ...pl, ...letter(pl), sign: '?', rows: [`Rule score: ${pl.score.toFixed(2)}, from the rows below`, ...pl.rows] },
    ),
  };
}

/**
 * The fitted table as the mod carries it (data/fit-059.json): `ids` the item ids; `card` a flat list of card number and
 * value; `hero` the same per hero id. A card number is 2 x (index into ids) + 1 for an enhanced copy, written as its
 * step from the one before (the lists are in rising order). Values and `w` are ten-thousandths; `mean` and `sd` are
 * millionths. The fit rounds its table to those steps before it is scored, so the packed table is the scored one.
 */
export interface PackedFit {
  ids: number[];
  w: number[];
  mean: number[];
  sd: number[];
  card: number[];
  hero: Record<string, number[]>;
  /** 0.5.10: the pair terms per enemy hero id and per owned item id, each a list as `card`. */
  enemy?: Record<string, number[]>;
  owned?: Record<string, number[]>;
}
export const FIT_STEP = 1e4;
export const FIT_INPUT_STEP = 1e6;
/** A fitted table at the steps the mod carries. */
export function roundFit<T extends Fitted>(m: T): T {
  const at = (step: number) => (v: number) => Math.round(v * step) / step;
  const each = (o: Record<string, number>): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const k of Object.keys(o)) out[k] = at(FIT_STEP)(o[k]);
    return out;
  };
  return {
    ...m,
    w: m.w.map(at(FIT_STEP)),
    mean: m.mean.map(at(FIT_INPUT_STEP)),
    sd: m.sd.map(at(FIT_INPUT_STEP)),
    card: each(m.card),
    heroCard: each(m.heroCard),
    ...(m.pair ? { pair: each(m.pair) } : {}),
  };
}
export function packFit(m: Fitted): PackedFit {
  const idOf = (key: string): number => Number(key.split(':')[0]);
  const keys = [m.heroCard, m.pair ?? {}].flatMap((o) => Object.keys(o).map((k) => k.split('|')[1]));
  const ids = [...new Set([...Object.keys(m.card), ...keys].map(idOf))].sort((a, b) => a - b);
  const at = new Map(ids.map((id, i) => [id, i]));
  const flat = (rows: [string, number][]): number[] => {
    const list = rows
      .map(([key, v]) => [2 * (at.get(idOf(key)) as number) + (key.endsWith(':1') ? 1 : 0), Math.round(v * FIT_STEP)])
      .filter(([, v]) => v !== 0)
      .sort((a, b) => a[0] - b[0]);
    const out: number[] = [];
    let was = 0;
    for (const [n, v] of list) {
      out.push(n - was, v);
      was = n;
    }
    return out;
  };
  /** The entries of `o` whose name starts with `lead`, grouped by the id before the bar. */
  const grouped = (o: Record<string, number>, lead: string): Record<string, number[]> => {
    const by = new Map<string, [string, number][]>();
    for (const k of Object.keys(o)) {
      if (!k.startsWith(lead)) continue;
      const [id, key] = k.slice(lead.length).split('|');
      by.set(id, [...(by.get(id) ?? []), [key, o[k]]]);
    }
    const out: Record<string, number[]> = {};
    for (const id of [...by.keys()].sort((a, b) => Number(a) - Number(b))) {
      const list = flat(by.get(id) as [string, number][]);
      if (list.length) out[id] = list;
    }
    return out;
  };
  const ints = (xs: number[], step: number): number[] => xs.map((v) => Math.round(v * step));
  return {
    ids,
    w: ints(m.w, FIT_STEP),
    mean: ints(m.mean, FIT_INPUT_STEP),
    sd: ints(m.sd, FIT_INPUT_STEP),
    card: flat(Object.entries(m.card)),
    hero: grouped(m.heroCard, ''),
    ...(m.pair ? { enemy: grouped(m.pair, 'e'), owned: grouped(m.pair, 'o') } : {}),
  };
}
export function unpackFit(p: PackedFit): Fitted {
  const read = (flat: number[], into: Record<string, number>, lead: string): void => {
    let n = 0;
    for (let i = 0; i + 1 < flat.length; i += 2) {
      n += flat[i];
      into[`${lead}${p.ids[n >> 1]}:${n & 1}`] = flat[i + 1] / FIT_STEP;
    }
  };
  const card: Record<string, number> = {};
  const heroCard: Record<string, number> = {};
  read(p.card, card, '');
  for (const h of Object.keys(p.hero)) read(p.hero[h], heroCard, `${h}|`);
  const floats = (xs: number[], step: number): number[] => xs.map((v) => v / step);
  const out: Fitted = { w: floats(p.w, FIT_STEP), mean: floats(p.mean, FIT_INPUT_STEP), sd: floats(p.sd, FIT_INPUT_STEP), card, heroCard };
  if (p.enemy || p.owned) {
    out.pair = {};
    for (const [lead, by] of [
      ['e', p.enemy ?? {}],
      ['o', p.owned ?? {}],
    ] as const)
      for (const id of Object.keys(by)) read(by[id], out.pair, `${lead}${id}|`);
  }
  return out;
}

const infos = new WeakMap<object, ItemInfo>();
/** The item facts the fitted table reads, from the engine's item list. */
function infoFor(input: BrawlInput): ItemInfo {
  let f = infos.get(input.items);
  if (!f) {
    const m = new Map(input.items.map((i) => [i.id, { tier: i.item_tier, slot: String(i.item_slot_type ?? '') }]));
    f = (id) => m.get(id) ?? null;
    infos.set(input.items, f);
  }
  return f;
}

type Ranked = ReturnType<typeof adviseDraft>['sets'][number];
export interface Extras {
  /** 0.5.9 and 0.5.10: the fitted table; absent or null: 0.5.8's call. */
  fitted?: Fitted | null;
  model?: ModelFile | null;
  images?: Record<string, number[]> | null;
  /** The game's draw (data/draw-rules.json, which the script carries); the copy in the repo when absent. */
  draw?: DrawRules | null;
}
export function callFor(input: BrawlInput, grades: Map<number, string>, r: Reads, extras: Extras = {}): Call {
  return callOn(input, grades, r, extras, baseCall(input, grades, r, extras));
}
/** The rule call every later rules' call starts from; the same under rules 8 and up. Scripts work it out once a set. */
export const ruleCall = (input: BrawlInput, grades: Map<number, string>, r: Reads, extras: Extras = {}): Call => baseCall(input, grades, r, extras);
/** `callFor` from the rule call on; `ruled` is read, never changed. */
export function callOn(input: BrawlInput, grades: Map<number, string>, r: Reads, extras: Extras, ruled: Call): Call {
  // 0.5.9 and 0.5.10 (rules 9 and 10): the fitted table orders the cards of 0.5.8's call
  if (rules < 11) return (rules >= 9 && extras.fitted ? callFitted(extras.fitted, r, ruled, infoFor(input)) : null) ?? ruled;
  // 0.5.11 (rules 11): the same call, shown as signs and model rows
  const m = extras.fitted;
  const cards = m ? (m.pair ? pairedCardsOf(r, ruled, infoFor(input)) : cardsOf(r, ruled, infoFor(input))) : null;
  if (!m || !cards) return rules >= 14 ? poolNamed(unexplained(ruled, input, m)) : unexplained(ruled, input, m);
  const { u, p } = scoreSet(m, r.hero, cards);
  const call = explained(input, m, r, rankCall(ruled, u, p), cards, u, p);
  return rules >= 14 ? rerollOnModel(input, grades, r, extras, m, call, u) : call;
}
/** Dealt re-rolls behind the re-roll box's expected best (rules 14). */
export const REROLL_DEALS = 600;
/** Rules 14 with no model numbers for the re-roll box: 0.5.13's pair moves to its new names. */
function poolNamed(call: Call): Call {
  return { ...call, best: null, expected: null, poolBest: call.best ?? null, poolExpected: call.expected ?? null };
}
/**
 * 0.5.14 (rules 14). The re-roll box's numbers on the cards' scale. `best` is the suggested card's plate score. For
 * `expected` the set is re-rolled REROLL_DEALS times on the game's draw (seeded, so the same every time; each slot keeps
 * its tier and enhanced state, the cards on offer and the owned items left out), every dealt set is scored as a set of
 * its own with one re-roll fewer (the rules' call, then `pairedCardsOf` and `scoreSet`: two inputs depend on the whole set),
 * and the highest model scores are averaged. The take, the tie, the re-roll call, the gain, the hold and the chance are
 * not touched.
 */
function rerollOnModel(input: BrawlInput, grades: Map<number, string>, r: Reads, extras: Extras, m: Fitted, call: Call, u: number[]): Call {
  const out = poolNamed(call);
  if (call.best == null) return out;
  const info = infoFor(input);
  const names = new Map(input.items.map((i) => [i.id, i.name]));
  const cards = call.plates.map((p) => ({ id: p.itemId as number, tier: info(p.itemId as number)!.tier, enhanced: p.enhanced }));
  const seed = r.round * 131 + r.choice * 17 + cards.reduce((a, c) => a + c.id, 0);
  const after: Reads = { ...r, rerolls: Math.max(0, (r.rerolls ?? 1) - 1) };
  const sets = redraws(drawCtx(input, r.enemies, extras.draw ?? undefined), cards, r.owned, REROLL_DEALS, seeded(seed));
  // the engine scores a card by the hero, the round, the owned items and the enemies, never by the cards beside it:
  // one pass over every card dealt serves all the sets
  const offers = new Map<string, Offer>();
  for (const set of sets) for (const d of set) offers.set(`${d.id}:${d.enhanced}`, { itemId: d.id, enhanced: d.enhanced });
  const at = Math.min(3, Math.max(1, r.choice)) - 1;
  const all: Offer[][] = [[], [], []];
  all[at] = [...offers.values()];
  const ranked = adviseDraft(input, { round: r.round, owned: r.owned, enemies: r.enemies, sets: all, rerollsLeft: 0 }).sets[at];
  let sum = 0;
  let n = 0;
  for (const set of sets) {
    const reads: Reads = { ...after, cards: set.map((d) => ({ name: names.get(d.id) ?? '', enhanced: d.enhanced })) };
    const ruled = baseCall(input, grades, reads, extras, ranked);
    if (ruled.plates.some((p, i) => p.itemId !== set[i].id)) continue;
    const dealt = m.pair ? pairedCardsOf(reads, ruled, info) : cardsOf(reads, ruled, info);
    if (!dealt) continue;
    sum += Math.max(...scoreSet(m, r.hero, dealt).u);
    n++;
  }
  if (!n) return out;
  const cents = (x: number): number => (Math.round(x * 100) + 0) / 100;
  return { ...out, best: cents(Math.max(...u)), expected: cents(sum / n), deals: n };
}
/**
 * The call by 0.5.8's rules and the ones before it. `dealt`: the engine's scores of the cards of a set dealt for the
 * re-roll box, which is then scored with no re-roll numbers of its own.
 */
function baseCall(input: BrawlInput, grades: Map<number, string>, r: Reads, extras: Extras, dealt?: Ranked): Call {
  const model = extras.model;
  const matched = r.cards.map((c) => itemByName(input.items, c.name));
  const cards: Offer[] = [];
  matched.forEach((it, i) => {
    if (it) cards.push({ itemId: it.id, enhanced: r.cards[i].enhanced });
  });
  const unsure = r.cards.length - cards.length;
  const plates: Plate[] = r.cards.map((c, i) => ({
    slot: i + 1,
    name: c.name,
    itemId: matched[i]?.id ?? null,
    grade: matched[i] ? (grades.get(matched[i]!.id) ?? '-') : '?',
    score: null,
    enhanced: c.enhanced,
    enhancedBonus: 0,
    bonus: null,
    bonusCounted: false,
    fit: 0,
    rows: [],
    notes: [],
    look: 'plain',
  }));
  if (!cards.length) return { plates, take: 0, reroll: false, call: 'none', tie: 0, gain: null, hold: null, chance: null, best: null, expected: null };
  const sets: Offer[][] = [[], [], []];
  const at = Math.min(3, Math.max(1, r.choice)) - 1;
  sets[at] = cards;
  const state = { round: r.round, owned: r.owned, enemies: r.enemies, sets };
  const advice = dealt ? null : adviseDraft(input, { ...state, rerollsLeft: r.rerolls });
  const ranked = dealt ?? advice?.sets[at] ?? [];
  let best: Plate | null = null;
  let bestRank = 0;
  /** The set's best card on the scale the engine's re-roll gain uses (no synergy, counter or upgrade part), bonus included. */
  let poolBest = -Infinity;
  let moved = false;
  const pool = new Map<Plate, number>();
  const rankOf = new Map<Plate, number>();
  const cands = new Map<Plate, { name: string; cents: number }[]>();
  // The build-fit model's chances for the three cards given this match's picks, as shares of 1, times BUILD_FIT_WEIGHT.
  const chances =
    r.seq && model
      ? nextChances(
          model,
          r.hero,
          r.seq,
          plates.map((p) => p.itemId ?? 0),
        )
      : null;
  const total = chances ? chances.reduce((a, x) => a + x, 0) : 0;
  for (const p of plates) {
    const ro = ranked.find((x) => x.item.id === p.itemId && x.enhanced === p.enhanced) ?? ranked.find((x) => x.item.id === p.itemId);
    if (!ro) continue;
    p.score = ro.score;
    p.enhancedBonus = ro.enhancedBonus;
    const parts = breakdownRows(ro.parts, ro.score, ro.known, ro.enhancedBonus, ro.enhancedNote);
    const nums: Record<RowKey, number> = { ...ro.parts, unbacked: 0, pair: 0, bonus: 0, fit: 0, beats: 0 };
    p.nums = nums;
    // 0.5.7: an item that wins under the hero's average loses the whole gap, not the gap times its pick share
    const win = rules === 7 ? winTable(input).rows.get(ro.item.id) : undefined;
    let winCents = 0;
    if (rules >= 8) {
      // 0.5.8: each row the setting changes takes the place of the engine's row, or is a row of its own
      const stat = winTable(input).rows.get(ro.item.id);
      let winLabel = 'Win rate';
      const own: { label: string; cents: number }[] = [];
      for (const m of movesOf(input, ro.item.id, r.owned)) {
        const cents = Math.round(m.value * 100);
        nums[m.row ? MOVE_KEY[m.row] : m.label === 'Win lift with your items' ? 'pair' : 'unbacked'] += m.value;
        if (!cents) continue;
        winCents += cents;
        if (!m.row) {
          own.push({ label: m.label, cents });
          continue;
        }
        const k = parts.findIndex((row) => row.label === m.row);
        const row = { label: m.label, cents: (k < 0 ? 0 : parts[k].cents) + cents };
        if (k < 0) parts.unshift(row);
        else parts[k] = row;
        if (m.row === 'Win rate') winLabel = m.label;
      }
      if (winCents) {
        moved = true;
        p.score = (Math.round(p.score * 100) + winCents) / 100;
      }
      // how much data the win rate rests on: under the win row, or first when there is none
      const k = parts.findIndex((row) => row.label === winLabel);
      if (stat) parts.splice(k < 0 ? 0 : k + 1, 0, { label: `${stat.matches} matches on ${input.hero.name}`, cents: NaN });
      parts.push(...own);
    } else if (win) {
      let k = parts.findIndex((row) => row.label === 'Win rate');
      winCents = Math.round(win.delta * 100);
      nums.winLift += win.delta;
      if (winCents) {
        moved = true;
        const cents = (k < 0 ? 0 : parts[k].cents) + winCents;
        const row = { label: `Wins below ${input.hero.name} average`, cents };
        if (k < 0) parts.unshift(row);
        else parts[k] = row;
        k = Math.max(0, k);
        p.score = (Math.round(p.score * 100) + winCents) / 100;
      }
      // how much data the win rate rests on: under the win row, or first when the win row rounds to nothing
      parts.splice(k < 0 ? 0 : k + 1, 0, { label: `${win.matches} matches on ${input.hero.name}`, cents: NaN });
    }
    p.rows = parts
      .filter((row) => row.cents !== 0)
      .map((row) => (Number.isNaN(row.cents) ? row.label : `${row.label} ${formatSigned(row.cents)}${row.note ? ` (${row.note})` : ''}`));
    // popularity that neither wins nor the kit back (see UNBACKED_SHARE); taken off the re-roll scale as well
    // (from 0.5.8 one of the moves above)
    const lackCents = rules >= 8 ? 0 : Math.round(unbackedPopularity(input, ro.item.id) * 100);
    if (lackCents) {
      nums.unbacked -= lackCents / 100;
      moved = true;
      p.score = (Math.round(p.score * 100) - lackCents) / 100;
      p.rows.push(`Popularity not backed by wins or kit ${formatSigned(-lackCents)}`);
    }
    const bonus = r.cards[p.slot - 1].bonus;
    if (bonus && bonus.length) {
      // the plate's score is the rows' sum, so the tooltip still adds up to it
      const adj = bonusAdjust(input, r, at, ro.item, bonus, extras.images);
      p.bonus = adj.cents / 100;
      nums.bonus = p.bonus;
      p.bonusCounted = adj.rows.some((row) => !/not counted/.test(row.label));
      if (adj.cents) moved = true;
      if (adj.cands.length) cands.set(p, adj.cands);
      p.score = (Math.round(p.score * 100) + adj.cents) / 100;
      for (const row of adj.rows) p.rows.push(/not counted/.test(row.label) ? row.label : `${row.label} ${formatSigned(row.cents)}`);
    }
    if (chances && total > 0) {
      p.fit = (buildFit * chances[p.slot - 1]) / total;
      nums.fit = p.fit;
      const cents = Math.round(p.fit * 100);
      p.score = (Math.round(p.score * 100) + cents) / 100;
      p.rows.push(`Build fit ${formatSigned(cents)}`);
    }
    // an unread bonus counts as an average: the game names the item in its tooltip once the cursor is on the picture
    if (p.rows.some((x) => /^Bonus, average/.test(x))) p.notes.push('Hover the bonus picture to count the exact item');
    // what the card is worth for each item the bonus can be, for the player who sees which one it is
    for (const c of cands.get(p) ?? []) p.notes.push(`With ${c.name} ${((Math.round((p.score as number) * 100) + c.cents) / 100).toFixed(2)}`);
    pool.set(p, ro.score - ro.parts.synergy - ro.parts.counter - ro.parts.upgrade + (p.bonus ?? 0) - lackCents / 100 + winCents / 100);
    rankOf.set(p, ranked.indexOf(ro));
  }
  // An enhanced card against the cards beside it, by the hero's own rows (0.5.6): matches with the enhanced copy
  // against matches with the other card as offered. Where the enhanced copy wins more, it scores above that card by
  // the gap, at the engine's scale (10 per win-rate point in ten). The tier term alone had a plain card one tier up
  // beat every enhanced card: enhanced Radiant Regeneration on Victor wins 54.6% of 6217, plain Indomitable 53.8%.
  // Over the 138 choices of the four logs to 12/08 it moves 5 calls, each to what the user did (107 to 112 as played).
  // 0.5.7: both rates are shrunk first, and the 200-match minimum is gone. The plain card's row is pulled toward its
  // item's prior (WIN_PRIOR_MATCHES), the enhanced-only row toward the item's own shrunk rate on the hero
  // (ENHANCED_PRIOR_MATCHES), so a row of 150 matches counts for what 150 matches can say.
  const es = rules >= 6 ? input.analytics.enhanced_stats : null;
  if (es && !unsure) {
    const rate = (p: Plate): number | null => {
      const row = (p.enhanced ? es.only : es.plain)?.find((x) => x.item_id === p.itemId);
      if (rules < 7) return row && row.matches >= ENHANCED_WINS_MIN ? row.wins / row.matches : null;
      const item = winTable(input).rows.get(p.itemId ?? -1);
      if (!item) return null;
      if (!row) return item.rate;
      return p.enhanced
        ? (row.wins + ENHANCED_PRIOR_MATCHES * item.rate) / (row.matches + ENHANCED_PRIOR_MATCHES)
        : (row.wins + WIN_PRIOR_MATCHES * item.prior) / (row.matches + WIN_PRIOR_MATCHES);
    };
    const before = new Map(plates.map((p) => [p, p.score]));
    for (const e of plates) {
      const mine = e.enhanced && e.score !== null ? rate(e) : null;
      if (mine === null) continue;
      let lift = 0;
      let over: Plate | null = null;
      let overRate = 0;
      for (const o of plates) {
        const theirs = o === e || before.get(o) === null ? null : rate(o);
        if (theirs === null || mine <= theirs) continue;
        const cents = Math.round(((before.get(o) as number) + (mine - theirs) * 10 - (before.get(e) as number)) * 100);
        if (cents > lift) {
          lift = cents;
          over = o;
          overRate = theirs;
        }
      }
      if (!over) continue;
      moved = true;
      e.score = (Math.round((e.score as number) * 100) + lift) / 100;
      if (e.nums) e.nums.beats = lift / 100;
      e.rows.push(`Enhanced beats ${over.name} ${formatSigned(lift)} (${(mine * 100).toFixed(1)}% to ${(overRate * 100).toFixed(1)}% wins)`);
      // the same on the re-roll scale, which leaves the build fit out: the other card's worth there plus the gap
      pool.set(e, Math.max(pool.get(e) ?? -Infinity, (pool.get(over) ?? -Infinity) + (mine - overRate) * 10));
    }
  }
  for (const p of plates) {
    if (p.score === null || !pool.has(p)) continue;
    // the card to take is the best by plate score; the engine's order breaks a tie
    poolBest = Math.max(poolBest, pool.get(p) as number);
    const rank = rankOf.get(p) as number;
    if (!best || p.score > (best.score as number) || (p.score === best.score && rank < bestRank)) {
      best = p;
      bestRank = rank;
    }
  }
  // No re-roll call on a set with an unread card. Before 0.5.7 the engine's own re-roll numbers stand, worked out
  // again from a moved best card. From 0.5.7 (rules 7) the re-roll's odds come from the game's own draw on the mod's
  // scores (freshDraw): re-roll when over half of re-rolls bring a better best card and the expected gain is above
  // what the re-roll is worth kept for the round's later sets.
  let reroll = !unsure && !!advice?.reroll;
  const cons = advice?.considered?.find((c) => c.set === at);
  let gain: number | null = !unsure && cons ? cons.gain : null;
  let hold: number | null = !unsure && cons ? cons.holdValue : null;
  let chance: number | null = null;
  let expected: number | null = null;
  if (rules >= 7) {
    reroll = false;
    gain = null;
    hold = null;
    const scored = plates.filter((p) => pool.has(p));
    if (!dealt && !unsure && (r.rerolls ?? 0) > 0 && scored.length === plates.length) {
      const odds = freshDraw(
        input,
        r.round,
        at,
        scored.map((p) => ({ id: p.itemId as number, enhanced: p.enhanced })),
        r.owned,
        r.enemies,
        poolBest,
        undefined,
        extras.draw ?? undefined,
      );
      if (odds) {
        gain = odds.expected - poolBest;
        hold = odds.hold;
        chance = odds.chance;
        expected = odds.expected;
        reroll = chance > REROLL_CHANCE && gain > hold;
        const row = `Better card on a re-roll: ${Math.round(chance * 100)}%`;
        // before the other notes (after a close call): the hover box shows 15 lines and cuts the last ones
        for (const p of plates) p.notes.unshift(row);
      }
    }
  } else if (!unsure && moved && cons) {
    gain = cons.expectedBest - poolBest;
    reroll = gain > 0 && gain > cons.holdValue;
  }
  const takeOk = !unsure || (best ? (best.score as number) > unknownCeiling(input, state, at) : false);
  const take = !reroll && takeOk && best ? best.slot : 0;
  for (const p of plates) p.look = reroll ? 'other' : take ? (p.slot === take ? 'take' : 'other') : 'plain';
  // 0.5.7: a second card within CLOSE_CALL of the first is marked like it, and each names the other in its hover box
  let tie = 0;
  if (take && !unsure && rules >= 7) {
    const top = plates[take - 1];
    const second = plates.filter((p) => p !== top && p.score !== null).sort((a, b) => (b.score as number) - (a.score as number) || a.slot - b.slot)[0];
    if (second && Math.round((top.score as number) * 100) - Math.round((second.score as number) * 100) <= Math.round(CLOSE_CALL * 100)) {
      tie = second.slot;
      second.look = 'take';
      top.notes.unshift(`Close call with ${second.name}`);
      second.notes.unshift(`Close call with ${top.name}`);
    }
  }
  const round2 = (x: number | null): number | null => (x === null ? null : Math.round(x * 100) / 100);
  return {
    plates,
    take,
    reroll,
    call: reroll ? 're-roll' : take ? `take ${plates[take - 1].name}` : 'none',
    tie,
    gain: round2(gain),
    hold: round2(hold),
    chance: round2(chance),
    // the two numbers behind the gain
    best: expected === null ? null : round2(poolBest),
    expected: round2(expected),
  };
}

// ---- owned items ----------------------------------------------------------------------------------------------

/** What the script reads off one filled slot of the owned grid. */
export interface SlotRead {
  /** Slot number in the grid, 0 to 14. */
  i: number;
  /** The table class found on #modIconContainer; '' when none of the table's classes is on it. */
  cls: string;
  /** weapon | vitality | spirit, '' when no type class is on the icon. */
  type: string;
  /** 1 to 5, 0 when the tier label did not read. */
  tier: number;
  active: boolean;
  enhanced: boolean;
  /** `$.Localize('{s:mod_name}', icon)`, '' when empty. */
  localized: string;
}

export interface SlotName extends SlotRead {
  id: number | null;
  name: string;
  /** pick: a card the player picked this match; class: one candidate; localize: the icon's own name; tooltip: a name seen in a tooltip, sell popup or quickbuy row; none. */
  route: 'class' | 'localize' | 'pick' | 'tooltip' | 'none';
  candidates: string[];
}

/** The table's items a slot can be: same class (or no class), and the same type, tier and active flag where they read. */
export function candidatesOf(table: ClassRow[], s: SlotRead): ClassRow[] {
  return table.filter((c) => c.cls === s.cls && (!s.type || c.type === s.type) && (!s.tier || c.tier === s.tier) && c.active === s.active);
}

/** Names every filled slot. `seen`: item names shown this match by a tooltip, the sell popup or a quickbuy row. */
export function nameSlots(table: ClassRow[], nameOf: (id: number) => string, slots: SlotRead[], seen: string[], picked: string[] = []): SlotName[] {
  const out: SlotName[] = slots.map((s) => {
    const cands = candidatesOf(table, s);
    const base = { ...s, candidates: cands.map((c) => nameOf(c.id)) };
    if (cands.length === 1) return { ...base, id: cands[0].id, name: nameOf(cands[0].id), route: 'class' as const };
    const loc = norm(s.localized);
    const byLoc = loc ? cands.find((c) => norm(nameOf(c.id)) === loc) : undefined;
    if (byLoc) return { ...base, id: byLoc.id, name: nameOf(byLoc.id), route: 'localize' as const };
    return { ...base, id: null, name: '', route: 'none' as const };
  });
  // Slots that share a candidate list are named together, since the list of owned ids has no order. The cards the
  // player picked are tried first (a pick is owned for sure); then the names seen in a tooltip, sell popup or quickbuy row.
  const pass = (list: string[], route: 'pick' | 'tooltip'): void => {
    const set = new Set(list.map(norm));
    const groups = new Map<string, SlotName[]>();
    for (const s of out) {
      if (s.route !== 'none' || !s.candidates.length) continue;
      const key = s.candidates.join('|');
      groups.set(key, [...(groups.get(key) ?? []), s]);
    }
    for (const group of groups.values()) {
      const cands = candidatesOf(table, group[0]);
      const taken = new Set(out.filter((s) => s.id !== null).map((s) => s.id));
      const hits = cands.filter((c) => set.has(norm(nameOf(c.id))) && !taken.has(c.id));
      if (hits.length !== group.length) continue;
      group.forEach((s, k) => {
        s.id = hits[k].id;
        s.name = nameOf(hits[k].id);
        s.route = route;
      });
    }
  };
  pass(picked, 'pick');
  pass(seen, 'tooltip');
  return out;
}

/** The line under the cards for the first slot that has no name; '' when every slot is named. */
export function unnamedLine(slots: SlotName[]): string {
  const s = slots.find((x) => x.route === 'none');
  if (!s) return '';
  const which = s.candidates.length ? `it is ${s.candidates.join(' or ')}` : 'no item fits its icon';
  return `One owned item is not identified (${which}), so advice leaves it out. Hover it in your item grid to fix this`;
}

// ---- small reads ----------------------------------------------------------------------------------------------

/** `ROUND 2` -> 2; 0 when it does not read. */
export const roundOf = (text: string): number => {
  const m = /(\d+)/.exec(String(text || ''));
  return m ? Number(m[1]) : 0;
};
/** `CHOICE 2 OF 3` -> 2; 0 when it does not read. */
export const choiceOf = (text: string): number => {
  const m = /(\d+)\s+OF\s+\d+/i.exec(String(text || ''));
  return m ? Number(m[1]) : 0;
};
/** `1 Re-Roll Remaining` -> 1; a depleted panel -> 0; null when neither reads. */
export const rerollsOf = (text: string, depleted: boolean): number | null => {
  const m = /^\s*(\d+)\b/.exec(String(text || ''));
  if (m) return Number(m[1]);
  return depleted ? 0 : null;
};

/** What the game shows on one pill: bought, and buyable now (the `canAffordUpgrade` class). */
export interface PipState {
  bought: boolean;
  buyable: boolean;
}
/** What the three tiers of an ability cost, in ability points. */
export const PILL_COST = [1, 2, 5];
/**
 * The pills to mark: everything the round's ability points buy, not only the next purchase (0.5.2 marked just the
 * pills the game showed as affordable at that moment, so a tier 2 was never marked before its tier 1 was bought).
 * The budget is the points the game has handed out by this round (`ap` per round: 6, 6, 5, 5, 10), less the cost of
 * the pills bought (in any order); when the game shows a pill as affordable now, the budget is at least that pill's
 * cost. Builds before 0.5.6 took the cost of the pills the hero's order buys by this round instead; that order
 * carries a point from round 2 to round 3, so in the 12/08 22:52 match round 2 marked 1:3 (5 points) and the sixth
 * point got its mark only after 1:3 was bought. The plan then
 * buys one pill at a time until no open pill fits: open is tier 1, or the tier above one bought or already in the
 * plan. The order is the hero's (bought pills skipped), or the model's ratings when `rate` is given (highest first;
 * it is asked again after each planned pill, with the plan so far). `state`: 12 entries, ability * 3 + tier - 1;
 * null when not read, and then nothing is marked.
 */
export function pipsToMark(
  pills: number[] | null,
  round: number,
  state: PipState[] | null,
  rate?: ((ability: number, tier: number, planned: { ability: number; tier: number }[]) => number) | null,
  ap: readonly number[] = AP_PER_ROUND,
): { ability: number; tier: number }[] {
  return pipPlan(pills, round, state, rate, ap).marks.map((m) => ({ ability: m.ability, tier: m.tier }));
}
/** The marks of `pipsToMark` with what the log says of them: the points handed out by this round, the points spent on bought pills, the budget the marks share, and each mark's cost. */
export interface PipPlan {
  owed: number;
  spent: number;
  budget: number;
  marks: { ability: number; tier: number; cost: number }[];
}
export function pipPlan(
  pills: number[] | null,
  round: number,
  state: PipState[] | null,
  rate?: ((ability: number, tier: number, planned: { ability: number; tier: number }[]) => number) | null,
  ap: readonly number[] = AP_PER_ROUND,
): PipPlan {
  if (!state || state.length !== 12) return { owed: 0, spent: 0, budget: 0, marks: [] };
  const cost = (i: number): number => PILL_COST[i % 3];
  const owed = ap.slice(0, Math.max(0, round)).reduce((a, x) => a + x, 0);
  const spent = state.reduce((a, s, i) => a + (s.bought ? cost(i) : 0), 0);
  const shown = state.reduce((a, s, i) => (s.buyable && !s.bought ? Math.max(a, cost(i)) : a), 0);
  let budget = Math.max(owed - spent, shown);
  const plan: PipPlan = { owed, spent, budget, marks: [] };
  const all = state.map((s, i) => ({ i, s, ability: Math.floor(i / 3), tier: (i % 3) + 1, at: pills ? pills[i] || 99 : 99 }));
  const have = state.map((s) => s.bought);
  const out: { ability: number; tier: number }[] = [];
  while (budget > 0) {
    const open = all.filter((c) => !have[c.i] && (c.tier === 1 || have[c.i - 1]) && cost(c.i) <= budget);
    if (!open.length) break;
    const score = new Map(open.map((c) => [c.i, rate ? rate(c.ability, c.tier, out) : 0]));
    open.sort((a, b) => (score.get(b.i) as number) - (score.get(a.i) as number) || a.at - b.at || a.i - b.i);
    have[open[0].i] = true;
    budget -= cost(open[0].i);
    out.push({ ability: open[0].ability, tier: open[0].tier });
    plan.marks.push({ ability: open[0].ability, tier: open[0].tier, cost: cost(open[0].i) });
  }
  return plan;
}

/** The points Street Brawl has handed out by the end of each round (6, 12, 17, 22, 32). */
export const AP_SUMS = /* @__PURE__ */ (() => AP_PER_ROUND.map((_, i) => AP_PER_ROUND.slice(0, i + 1).reduce((a, x) => a + x, 0)))();
/**
 * 0.5.13: a full ability order as five sets. `pills` are the 12 pills in the order bought (ability * 3 + tier - 1); a
 * pill belongs to the first round whose summed points (AP_SUMS) cover the summed cost up to and including it. The
 * answer is the round (1 to 5) per pill, the form `SlimData.orders` carries; null unless every pill is there once and
 * the points cover them.
 */
export function roundsOfOrder(pills: number[], sums: readonly number[] = AP_SUMS): number[] | null {
  if (pills.length !== 12 || new Set(pills).size !== 12 || pills.some((i) => !(i >= 0 && i < 12))) return null;
  const out = new Array<number>(12).fill(0);
  let spent = 0;
  for (const i of pills) {
    spent += PILL_COST[i % 3];
    const r = sums.findIndex((s) => s >= spent);
    if (r < 0) return null;
    out[i] = r + 1;
  }
  return out;
}
/**
 * 0.5.13: the marks from a hero's most common high-elo order (`rounds`: the round per pill, as `roundsOfOrder` gives).
 * The order is walked round by round, inside a round by cost and then by slot; pills already bought are skipped; each
 * pill is marked while the points on hand cover it (and its lower tier is bought or marked), and the walk stops at the
 * first pill that does not fit. The points on hand are `pipPlan`'s budget.
 */
export function orderPlan(rounds: number[], round: number, state: PipState[] | null, ap: readonly number[] = AP_PER_ROUND): PipPlan {
  if (!state || state.length !== 12 || rounds.length !== 12) return { owed: 0, spent: 0, budget: 0, marks: [] };
  const cost = (i: number): number => PILL_COST[i % 3];
  const owed = ap.slice(0, Math.max(0, round)).reduce((a, x) => a + x, 0);
  const spent = state.reduce((a, s, i) => a + (s.bought ? cost(i) : 0), 0);
  const shown = state.reduce((a, s, i) => (s.buyable && !s.bought ? Math.max(a, cost(i)) : a), 0);
  let budget = Math.max(owed - spent, shown);
  const plan: PipPlan = { owed, spent, budget, marks: [] };
  const walk = rounds.map((r, i) => ({ r, i })).sort((a, b) => a.r - b.r || cost(a.i) - cost(b.i) || a.i - b.i);
  const have = state.map((s) => s.bought);
  for (const { i } of walk) {
    if (have[i]) continue;
    if (cost(i) > budget || (i % 3 > 0 && !have[i - 1])) break;
    have[i] = true;
    budget -= cost(i);
    plan.marks.push({ ability: Math.floor(i / 3), tier: (i % 3) + 1, cost: cost(i) });
  }
  return plan;
}

/**
 * The bonus item a tooltip names. The bonus picture gives a script nothing, but the game's own item tooltip names
 * the bonus item while the cursor is on the picture (0.5.1 match, draft 20: "Healing Booster" shown over the Spirit
 * Rend card, and Healing Booster was the item received). `tip` is the name the tooltip shows while a card with a
 * bonus is hovered: it is the bonus when it is an item that can be drafted, none of the three cards, and not owned.
 */
export function bonusFromTip(items: AnyItem[], cards: string[], owned: number[], tip: string): string {
  const it = tip ? itemByName(items, tip) : null;
  if (!it || !draftable(it) || owned.indexOf(it.id) >= 0) return '';
  if (cards.some((c) => c && itemByName(items, c)?.id === it.id)) return '';
  return it.name;
}

/** Pills (ability 0-3, tier 1-3) the standard order buys in `round`. */
export function pillsFor(pills: number[] | null, round: number): { ability: number; tier: number }[] {
  const out: { ability: number; tier: number }[] = [];
  if (!pills) return out;
  pills.forEach((r, k) => {
    if (r === round) out.push({ ability: Math.floor(k / 3), tier: (k % 3) + 1 });
  });
  return out;
}

// ---- imbue ----------------------------------------------------------------------------------------------------

/** One ability an imbue item was put on: its place on the bar (1 to 4), matches and wins. */
export interface ImbueStat {
  bar: number;
  matches: number;
  wins: number;
}
export const IMBUE_MIN_MATCHES = 200;

/**
 * The ability to imbue: the best win rate among abilities with 200 or more matches; with none at 200, the one with
 * the most matches; 0 with no rows. `nonUlt`: the item cannot go on ability 4.
 */
export function suggestImbue(rows: ImbueStat[], nonUlt: boolean): number {
  const ok = rows.filter((r) => r.bar >= 1 && r.bar <= (nonUlt ? 3 : 4) && r.matches > 0);
  if (!ok.length) return 0;
  const enough = ok.filter((r) => r.matches >= IMBUE_MIN_MATCHES);
  const best = enough.length
    ? enough.reduce((a, b) => (b.wins / b.matches > a.wins / a.matches ? b : a))
    : ok.reduce((a, b) => (b.matches > a.matches ? b : a));
  return best.bar;
}

/** Flat `[bar, matches, wins, ...]` rows (the form the script's data carries) as objects. */
export function imbueStats(flat: number[] | undefined | null): ImbueStat[] {
  const out: ImbueStat[] = [];
  if (flat) for (let i = 0; i + 2 < flat.length; i += 3) out.push({ bar: flat[i], matches: flat[i + 1], wins: flat[i + 2] });
  return out;
}

/** The plate's last cell on an imbue card. */
export const imbueText = (bar: number, ability: string, short: boolean): string => (short || !ability ? `Imbue: ${bar}` : `Imbue: ${bar} ${ability}`);

/** Rough width in layout px of a plate holding these cells (20 px text, 8 px between cells, 10 px padding each side). */
export function plateWidth(cells: string[]): number {
  return 22 + cells.filter(Boolean).reduce((w, c) => w + c.length * 10.5 + 10, 0);
}

/** True when two plates (centre x, top y, width) would touch or overlap: closer than 8 px on the same row. */
export function platesTouch(plates: { cx: number; y: number; w: number }[], h: number): boolean {
  for (let i = 0; i < plates.length; i++)
    for (let j = i + 1; j < plates.length; j++) {
      const a = plates[i];
      const b = plates[j];
      if (!a.w || !b.w || Math.abs(a.y - b.y) >= h) continue;
      if (Math.abs(a.cx - b.cx) < (a.w + b.w) / 2 + 8) return true;
    }
  return false;
}

/**
 * The next bonus picture to read through the game's tooltip: the first card's first bonus that has no name yet and
 * tries left. `bonus` lists which of a card's two bonus pictures are up, `got` the names read so far (by position).
 */
export function bonusTarget(cards: { bonus: number[]; got: string[]; tries: number[] }[], maxTries: number): { slot: number; n: number; idx: number } | null {
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    for (let idx = 0; idx < c.bonus.length; idx++) {
      const n = c.bonus[idx];
      if (!c.got[idx] && (c.tries[n - 1] ?? 0) < maxTries) return { slot: i + 1, n, idx };
    }
  }
  return null;
}

/** What the `SBH draft` line says of a call beyond its scores: per card every hover row with its value, the card marked beside the one to take, and the two numbers of the re-roll rule. */
export function draftLog(call: Call | null):
  | {
      rows: string[][];
      signs?: string[];
      model?: Record<string, number>[];
      heroGrades?: string[];
      heroTier?: (number | null)[];
      tie?: string;
      gain?: number;
      hold?: number;
      chance?: number;
      best?: number;
      expected?: number;
      poolBest?: number;
      poolExpected?: number;
      deals?: number;
    }
  | Record<string, never> {
  if (!call) return {};
  const signed = call.plates.some((p) => p.sign !== undefined);
  const lettered = call.plates.some((p) => p.general !== undefined);
  return {
    // each plate's letter on the hero played and the tier row's number (`grades` stays the all-hero letters)
    heroGrades: lettered ? call.plates.map((p) => p.grade) : undefined,
    heroTier: lettered ? call.plates.map((p) => p.heroTier ?? null) : undefined,
    rows: call.plates.map((p) => [...p.rows, ...p.notes]),
    // what each plate shows for its score, and its model rows as numbers
    signs: signed ? call.plates.map((p) => (p.score === null ? '?' : (p.sign ?? '?'))) : undefined,
    model: signed ? call.plates.map((p) => Object.fromEntries((p.model ?? []).map((row) => [row.label, row.cents / 100]))) : undefined,
    tie: call.tie ? call.plates[call.tie - 1].name : undefined,
    gain: call.gain ?? undefined,
    hold: call.hold ?? undefined,
    chance: call.chance ?? undefined,
    // the re-roll box's best card now and expected best, then the two numbers `gain` is made of and the dealt re-rolls
    best: call.best ?? undefined,
    expected: call.expected ?? undefined,
    poolBest: call.poolBest ?? undefined,
    poolExpected: call.poolExpected ?? undefined,
    deals: call.deals,
  };
}
/** What the `SBH pips` line says of the marks: the points handed out by this round, the points spent, the budget the marks share and each mark's cost. */
export function pipsLog(plan: PipPlan): { owed: number; spent: number; budget: number; want: string[]; costs: number[] } {
  return {
    owed: plan.owed,
    spent: plan.spent,
    budget: plan.budget,
    want: plan.marks.map((m) => `${m.ability + 1}:${m.tier}`),
    costs: plan.marks.map((m) => m.cost),
  };
}
/** The names of the mod's own panels the layout did not give it. With any missing, nothing is drawn. */
export function missingPanels(panels: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(panels)) {
    if (Array.isArray(v)) v.forEach((x, i) => !x && out.push(`${k}${i + 1}`));
    else if (!v) out.push(k);
  }
  return out;
}
