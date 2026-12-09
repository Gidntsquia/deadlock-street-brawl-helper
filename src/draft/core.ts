// The part of the draft script that touches no panel: one draft's reads in, the plates to draw out. The report runs
// the same function on the app's whole data files, so "same as app" compares the mod's data and reads, not this code.
import { breakdownRows, formatSigned } from '@app/src/brawl/breakdown';
import { AP_PER_ROUND } from '@app/src/brawl/abilities';
import { ACTIVE_OVERFLOW_PENALTY, BRAWL_WEIGHTS, adviseDraft, baseScores, roundTiers, unknownCeiling, type Base } from '@app/src/brawl/engine';
import { itemTiers } from '@app/src/brawl/tierlist';
import type { BrawlInput, Offer } from '@app/src/brawl/types';
import type { ClassRow } from './data.ts';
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
 * 6 adds that rule (0.5.6), 7 adds the 0.5.7 rules below. `withRules` runs `fn` as an earlier build did, to replay its
 * log or to set two builds side by side (true: this build, false: before 0.5.6).
 */
export type Rules = 5 | 6 | 7;
let rules: Rules = 7;
export function withRules<T>(on: boolean | Rules, fn: () => T): T {
  const was = rules;
  rules = on === true ? 7 : on === false ? 5 : on;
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
/** What the rules in force move an item's score by before the cards beside it count: the 0.5.7 win term less the unbacked popularity. */
export function scoreMove(input: BrawlInput, itemId: number): number {
  return (rules >= 7 ? (winTable(input).rows.get(itemId)?.delta ?? 0) : 0) - unbackedPopularity(input, itemId);
}

// ---- a fresh draw, on the mod's scores ------------------------------------------------------------------------
// The engine's re-roll gain is a fresh draw's expected best card minus this set's best card, both on its own scores.
// From 0.5.7 both sides are on the mod's scores (`adjust`): the same draw as the engine's `cardDist`, `maxDist` and
// hold value, with each item's score moved. With no move it gives the engine's own numbers (tested).
/** Rare and enhanced chance per card, as the engine has them (seen on screen: 4 rare and 3 enhanced of 27 cards). */
const RARE_PER_CARD = 4 / 27;
const ENHANCED_PER_CARD = 3 / 27;
const MAX_ACTIVES = 4;
interface Dist {
  s: number;
  w: number;
}
function cardDist(
  input: BrawlInput,
  bases: Base[],
  round: number,
  set: number,
  enhanced: boolean | null,
  rare: boolean | null,
  actives: number,
  move: (id: number) => number,
): Dist[] | null {
  const rounds = input.config.item_draft_rounds_per_game_round;
  const tiers = rounds[Math.min(round, rounds.length) - 1]?.item_draft_rounds[set];
  if (!tiers) return null;
  const pRare = rare === null ? RARE_PER_CARD : rare ? 1 : 0;
  const pEnh = enhanced === null ? ENHANCED_PER_CARD : enhanced ? 1 : 0;
  const out: Dist[] = [];
  for (const [tier, p] of [
    [tiers.normal_mod_tier, 1 - pRare],
    [tiers.rare_mod_tier, pRare],
  ] as const) {
    if (p <= 0) continue;
    const xs = bases.filter((b) => b.item.item_tier === tier);
    // even within a tier, except the 800-soul set: its "good" bucket is spread by popularity
    const bucket = tier === 1 ? input.config.item_drafts?.[String(tier)]?.bucket : undefined;
    const total = bucket ? bucket.normal + bucket.good : 0;
    const good = total ? bucket!.good / total : 0;
    const popSum = xs.reduce((a, b) => a + b.pop, 0);
    let ws = xs.map((b) => (popSum ? (1 - good) / xs.length + (good * b.pop) / popSum : 1 / xs.length));
    // a rare slot's draw favours the hero's top items of the rare tier
    if (tier === tiers.rare_mod_tier && tier !== tiers.normal_mod_tier) {
      const boosted = xs.map((b, k) => ws[k] * (b.topGrade ? BRAWL_WEIGHTS.legendaryS : 1));
      const all = boosted.reduce((a, x) => a + x, 0);
      if (all) ws = boosted.map((x) => x / all);
    }
    xs.forEach((b, k) => {
      const plain = b.base + move(b.item.id) + (b.item.is_active_item && actives >= MAX_ACTIVES ? -ACTIVE_OVERFLOW_PENALTY : 0);
      if (pEnh < 1) out.push({ s: plain, w: p * ws[k] * (1 - pEnh) });
      if (pEnh > 0) out.push({ s: plain + b.enhBonus, w: p * ws[k] * pEnh });
    });
  }
  return out.length ? out : null;
}
/** The best of one draw per slot: P(max <= v) is the product of the slots' P(card <= v). */
function maxDist(slots: Dist[][]): Dist[] {
  const values = [...new Set(slots.flatMap((sl) => sl.map((d) => d.s)))].sort((a, b) => a - b);
  const sorted = slots.map((sl) => [...sl].sort((a, b) => a.s - b.s));
  const idx = slots.map(() => 0);
  const F = slots.map(() => 0);
  const out: Dist[] = [];
  let prev = 0;
  for (const v of values) {
    let G = 1;
    for (let j = 0; j < sorted.length; j++) {
      while (idx[j] < sorted[j].length && sorted[j][idx[j]].s <= v) F[j] += sorted[j][idx[j]++].w;
      G *= F[j];
    }
    if (G - prev > 0) out.push({ s: v, w: G - prev });
    prev = G;
  }
  return out;
}
/**
 * A fresh draw of set `set` (0 to 2) with the slots' enhanced and rare flags kept, as a re-roll keeps them: its
 * expected best card, and what the re-roll is worth if held for the sets still to come this round.
 */
export function freshDraw(
  input: BrawlInput,
  round: number,
  set: number,
  enhanced: boolean[],
  rare: boolean[],
  owned: number[],
  move: (id: number) => number = (id) => scoreMove(input, id),
): { expected: number; hold: number } | null {
  const bases = [...baseScores(input).values()];
  const actives = owned.filter((id) => input.items.find((i) => i.id === id)?.is_active_item).length;
  const best = (j: number, e: (boolean | null)[], r: (boolean | null)[]): Dist[] | null => {
    const slots = e.map((x, k) => cardDist(input, bases, round, j, x, r[k], actives, move));
    return slots.some((x) => !x) ? null : maxDist(slots as Dist[][]);
  };
  const mean = (d: Dist[]): number => d.reduce((a, x) => a + x.s * x.w, 0);
  const now = best(set, enhanced, rare);
  if (!now) return null;
  const rounds = input.config.item_draft_rounds_per_game_round;
  const n = rounds[Math.min(round, rounds.length) - 1]?.item_draft_rounds.length ?? 0;
  let hold = 0;
  for (let j = n - 1; j > set; j--) {
    const d = best(j, [null, null, null], [null, null, null]);
    if (!d) continue;
    const e = mean(d);
    const after = hold;
    hold = d.reduce((a, x) => a + x.w * Math.max(e - x.s, after), 0);
  }
  return { expected: mean(now), hold };
}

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
  grade: string;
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
  /** Rows under the sum that are not part of it: the card's score for each item an unread bonus can be. */
  notes: string[];
  /** take: plate in the card's colour and a glow; other: dimmed; plain: grey, no veil (nothing to take and no re-roll). */
  look: 'take' | 'other' | 'plain';
}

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
   * The re-roll's numbers, null with no re-roll left or an unread card: the gain (a fresh draw's expected best card
   * minus this set's best) and the worth of holding the re-roll for the sets to come. A re-roll is called when the
   * gain is above 0 and above the hold value.
   */
  gain: number | null;
  hold: number | null;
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
export interface Extras {
  model?: ModelFile | null;
  images?: Record<string, number[]> | null;
}
export function callFor(input: BrawlInput, grades: Map<number, string>, r: Reads, extras: Extras = {}): Call {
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
  if (!cards.length) return { plates, take: 0, reroll: false, call: 'none', tie: 0, gain: null, hold: null };
  const sets: Offer[][] = [[], [], []];
  const at = Math.min(3, Math.max(1, r.choice)) - 1;
  sets[at] = cards;
  const state = { round: r.round, owned: r.owned, enemies: r.enemies, sets };
  const advice = adviseDraft(input, { ...state, rerollsLeft: r.rerolls });
  const ranked = advice.sets[at] ?? [];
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
    // 0.5.7: an item that wins under the hero's average loses the whole gap, not the gap times its pick share
    const win = rules >= 7 ? winTable(input).rows.get(ro.item.id) : undefined;
    let winCents = 0;
    if (win) {
      let k = parts.findIndex((row) => row.label === 'Win rate');
      winCents = Math.round(win.delta * 100);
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
    const lackCents = Math.round(unbackedPopularity(input, ro.item.id) * 100);
    if (lackCents) {
      moved = true;
      p.score = (Math.round(p.score * 100) - lackCents) / 100;
      p.rows.push(`Popularity not backed by wins or kit ${formatSigned(-lackCents)}`);
    }
    const bonus = r.cards[p.slot - 1].bonus;
    if (bonus && bonus.length) {
      // the plate's score is the rows' sum, so the tooltip still adds up to it
      const adj = bonusAdjust(input, r, at, ro.item, bonus, extras.images);
      p.bonus = adj.cents / 100;
      p.bonusCounted = adj.rows.some((row) => !/not counted/.test(row.label));
      if (adj.cents) moved = true;
      if (adj.cands.length) cands.set(p, adj.cands);
      p.score = (Math.round(p.score * 100) + adj.cents) / 100;
      for (const row of adj.rows) p.rows.push(/not counted/.test(row.label) ? row.label : `${row.label} ${formatSigned(row.cents)}`);
    }
    if (chances && total > 0) {
      p.fit = (buildFit * chances[p.slot - 1]) / total;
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
  // No re-roll call on a set with an unread card. A counted bonus moves the set's best card, and the engine's gain
  // from a re-roll (a fresh draw's expected best minus this set's best) is worked out again from the moved best, under
  // the engine's own rule: above 0 and above the worth of keeping the re-roll.
  let reroll = !unsure && !!advice.reroll;
  const cons = advice.considered?.find((c) => c.set === at);
  let gain: number | null = !unsure && cons ? cons.gain : null;
  let hold: number | null = !unsure && cons ? cons.holdValue : null;
  if (!unsure && cons && rules >= 7) {
    // 0.5.7: the fresh draw and the hold value are on the mod's scores too, not only this set's best card
    const normal = roundTiers(input, r.round)[at]?.normal ?? 0;
    const scored = plates.filter((p) => pool.has(p));
    const flags = (of: (p: Plate) => boolean): boolean[] => [0, 1, 2].map((k) => (scored[k] ? of(scored[k]) : false));
    const fresh = freshDraw(
      input,
      r.round,
      at,
      flags((p) => p.enhanced),
      flags((p) => (input.items.find((i) => i.id === p.itemId)?.item_tier ?? 0) > normal),
      r.owned,
    );
    if (fresh) {
      gain = fresh.expected - poolBest;
      hold = fresh.hold;
      reroll = gain > 0 && gain > hold;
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
  return { plates, take, reroll, call: reroll ? 're-roll' : take ? `take ${plates[take - 1].name}` : 'none', tie, gain: round2(gain), hold: round2(hold) };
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
export function draftLog(call: Call | null): { rows: string[][]; tie?: string; gain?: number; hold?: number } | Record<string, never> {
  if (!call) return {};
  return {
    rows: call.plates.map((p) => [...p.rows, ...p.notes]),
    tie: call.tie ? call.plates[call.tie - 1].name : undefined,
    gain: call.gain ?? undefined,
    hold: call.hold ?? undefined,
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
