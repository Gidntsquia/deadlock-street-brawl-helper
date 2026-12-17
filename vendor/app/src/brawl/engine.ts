// Street Brawl draft engine. Pure function of (hero assets, item catalog, Street Brawl aggregate analytics,
// mode config). Everything in the draft is free and the order is fixed by round, so there is no cost-efficiency or buy-time term. It never reads per-player data.
import type { Item, ItemStat } from '../types';
import { enhancedFactor, kitProfile, statValue } from './kit';
import { rank, type Grade } from './tierlist';
import type { BrawlInput, DraftAdvice, DraftState, Offer, RankedOffer, RerollAdvice, ScoreParts } from './types';

// tier: popularity and win-lift are normalised within a tier (see baseScores), so the within-tier score spread is
// about 0.2 (worst) .. 1.4 (best) for every tier and carries no cross-tier information. A rare card is a whole tier
// above the rest of its set, and everything in the draft is free, so one tier is worth about the whole within-tier
// spread: a median tier-3 card beats the best tier-2 card, and only a tier-3 card that is useless for the hero loses
// to a top tier-2 pick.
// enhanced: the same item with better numbers, worth a good part of a tier. Both the enhanced flag and the rare
// (tier-bumped) flag belong to the card slot and survive a re-roll: a re-roll of an enhanced slot yields another
// enhanced card and a re-roll of a rare slot yields another rare-tier card (see cardDist). So a weak rare or enhanced
// card is often worth re-rolling: the slot keeps its bonus and only the item is drawn again.
// enhancedCarry: an enhanced item keeps its enhancement when it is upgraded (enhanced Grit becomes an enhanced Divine
// Barrier), so an enhanced card is also worth part of an enhanced copy of the best item it builds into. `Base.carry` is
// that item's tiers above the card times sqrt(its popularity within its tier).
// The 800-soul (tier-1) set is the only one of its kind: it is round 1's first set, its item is a big share of round-1
// strength, and a tier-1 item has the longest upgrade path ahead. So an enhanced tier-1 card gets `enhanced800` and
// `enhancedCarry800` instead: a strong one with a popular tier-4 upgrade (Extra Spirit -> Boundless Spirit) beats a
// strong rare tier-2 card, and a weak one is worth re-rolling for another enhanced 800 card.
export const BRAWL_WEIGHTS = {
  popularity: 1.0,
  winLift: 1.0,
  kit: 0.3, // 0.15 in 0.6.0 only (ITEM-AUDIT P2, undone in 0.7.0: it halved the hero-fit term)
  tier: 1.0,
  counter: 0.5,
  synergy: 0.5,
  active: 0, // 0.1 before 0.6.0 (ITEM-AUDIT P3); the 5th-active penalty below stays
  upgrade: 0.15,
  enhanced: 0.6,
  enhancedCarry: 0.15,
  enhanced800: 0.9,
  enhancedCarry800: 0.6,
  dup: 1.0,
  // legendary: a fresh draw of a rare-tier (legendary) slot weights the items graded S for the hero (top of the tier by
  // the hero's own win rate and use) this many times as likely as the rest. The user's reasoning (2026-10-14): legendary
  // items are gotten at the end of the game, some are game-breaking (Mystic Conduit, Frostbite Charm), so re-rolling a
  // weak legendary for a chance at a top one is high EV, even though the average legendary is no better than this one.
  legendaryS: 4,
};
const WIN_SHRINK_FRAC = 0.05; // K = max(200, 5 % of the tier's most-picked item)
const MIN_PAIR_MATCHES = 20;
const MIN_VS_MATCHES = 50;
export const ENHANCED_STAT_MULT = 1.25; // UNVERIFIED: the API does not publish enhanced numbers; measure from tooltips
const MAX_ACTIVES = 4; // Brawl keeps the 4-active cap (no per-slot caps); a 5th active gets a penalty, not a veto
export const ACTIVE_OVERFLOW_PENALTY = 0.5;
const REROLL_GAIN_THRESHOLD = 0; // re-roll whenever a fresh draw is expected to beat the set's best card
// Per-card rare / enhanced chance as seen on screen: 4 rare and 3 enhanced of the 27 fixture cards
// (scripts/fixtures/brawl-cards/labels.json). The config's outcome-weight tables give 0.39 and 0.26 per card if read as
// counts over the nine cards of a round, which is far above what the draft shows and made a fresh set look better
// than the best card of its tier; whatever those tables count, it is not that. Set either to null to use the config.
const RARE_PER_CARD: number | null = 4 / 27;
const ENHANCED_PER_CARD: number | null = 3 / 27;
const CARDS_PER_SET = 3;

export interface Base {
  item: Item;
  stat?: ItemStat;
  pop: number;
  winLift: number;
  kit: number;
  base: number;
  counter: number;
  /** Enhancement carry: tiers gained times sqrt(popularity) of the best item this one upgrades into, 0 if none. */
  carry: number;
  /** The upgrade `carry` was measured on. */
  carryInto?: Item;
  /** Per-hero factor in [0, 1] on the enhanced bonus (see `enhancedFactor`), and the words the tooltip shows for it. */
  enhFactor: number;
  enhNote: string;
  /** Graded S among the hero's items of the same tier. */
  topGrade: boolean;
  /** The item's grade among the hero's items of the same tier; undefined with no Street Brawl data. */
  grade?: Grade;
  /** Players take this item's enhanced copy far more often than the average item's (see `ENHANCED_SOUGHT`). */
  sought: boolean;
  /** Score an enhanced copy adds over the plain one (end of `baseScores`) and where it comes from. */
  enhBonus: number;
  enhSource: EnhancedSource;
}

export type EnhancedSource = 'measured' | 'floor' | 'default';
/** Enhanced picks a row needs before its enhanced-only win rate is used (hero row first, then the pooled row). */
export const ENHANCED_MIN_PICKS = 200;
/** An enhanced item graded S, A or B scores at least this much above the hero's best plain item of its tier. */
export const ENHANCED_FLOOR_MARGIN = 0.05;
/** Spread of the floored scores above the margin, by the item's plain score within its tier. */
export const ENHANCED_FLOOR_ORDER = 0.1;
/**
 * An item is "sought enhanced" when, pooled over all heroes, its enhanced copy makes up this many times the average
 * item's enhanced share of picks (players take the enhanced card when it is offered far more often than the plain
 * one). On the 2026-11-26 data that is 14 items, among them Cultist Sacrifice, Veil Walker, Rescue Beam, Majestic Leap
 * and Disarming Hex. Such an item gets the floor whatever its grade: its plain grade for the hero says little about
 * the enhanced copy (Disarming Hex is graded C for Infernus, and the user takes the enhanced one every time).
 */
export const ENHANCED_SOUGHT = 1.5;

/** The default (0.5.1) enhanced part: the flat bonus plus the upgrade carry, both larger for an 800-soul (tier-1)
 *  card, times the per-hero factor. No pick-share factor: 0.6.0's rule P1 is gone. */
const enhancedPart = (b: Base) =>
  b.enhFactor *
  (b.item.item_tier === 1
    ? BRAWL_WEIGHTS.enhanced800 + BRAWL_WEIGHTS.enhancedCarry800 * b.carry
    : BRAWL_WEIGHTS.enhanced + BRAWL_WEIGHTS.enhancedCarry * b.carry);

/** The kit part an enhanced copy adds in the default formula, scaled by the same per-hero factor. */
const enhancedKit = (b: Base) => BRAWL_WEIGHTS.kit * b.kit * (ENHANCED_STAT_MULT - 1) * b.enhFactor;

/** The default (0.5.1) bonus: used where no enhanced-only row has `ENHANCED_MIN_PICKS` picks. */
export const defaultEnhancedBonus = (b: Base) => enhancedPart(b) + enhancedKit(b);

/** Score an enhanced copy of the item adds over the plain one. */
const enhancedExtra = (b: Base) => b.enhBonus;

/** Items that can appear on a draft card. */
const draftable = (i: Item) => !i.disabled && i.item_tier >= 1 && !/^upgrade_|Disabled/.test(i.name);

const shrink = (wins: number, matches: number, K: number, mean: number) => (wins + K * mean) / (matches + K);

/**
 * Per-item scores independent of the draft state. Popularity and win-lift are normalised WITHIN TIER:
 * a tier-4 item is picked less often than a tier-1 item mostly because it is offered less often (tier
 * pools are fixed per round), so cross-tier usage says little about quality. Kit value is the raw
 * soul-equivalent stat value (no cost division: everything is free) relative to the tier median, clipped at
 * 2x. The per-tier bonus (BRAWL_WEIGHTS.tier) is what compares a rare (tier-bumped) card with the normal cards of
 * its set: the within-tier terms only say how good a card is among its own tier.
 */
let lastBases: { input: BrawlInput; enemies: string; bases: Map<number, Base> } | null = null;
export function baseScores(input: BrawlInput, enemies: number[] = []): Map<number, Base> {
  const key = enemies.join(',');
  if (lastBases && lastBases.input === input && lastBases.enemies === key) return lastBases.bases;
  const bases = computeBaseScores(input, enemies);
  lastBases = { input, enemies: key, bases };
  return bases;
}
function computeBaseScores(input: BrawlInput, enemies: number[]): Map<number, Base> {
  const { hero, abilities, items, analytics } = input;
  const catalog = new Map(items.filter(draftable).map((i) => [i.id, i]));
  const kit = kitProfile(hero, abilities);
  const stats = new Map(
    analytics.item_stats.filter((s) => catalog.has(s.item_id) && s.matches > 0).map((s) => [s.item_id, s]),
  );
  const tierMax: Record<number, number> = {};
  for (const s of stats.values()) {
    const t = catalog.get(s.item_id)!.item_tier;
    tierMax[t] = Math.max(tierMax[t] ?? 0, s.matches);
  }
  const totalW = [...stats.values()].reduce((a, s) => a + s.wins, 0),
    totalM = [...stats.values()].reduce((a, s) => a + s.matches, 0);
  const meanWR = totalM ? totalW / totalM : 0.5;

  // enemy-filtered populations: per enemy, the hero's mean win rate in those matches
  const vsMean = new Map<number, number>();
  for (const e of enemies) {
    const rows = analytics.vs[String(e)];
    if (!rows) continue;
    const w = rows.reduce((a, r) => a + r.wins, 0),
      m = rows.reduce((a, r) => a + r.matches, 0);
    if (m) vsMean.set(e, w / m);
  }

  // kit value: unknown (unpriced) items get the median of their tier so the term is neutral for them
  const rawKit = new Map<number, number>();
  for (const it of catalog.values()) rawKit.set(it.id, statValue(it, kit));
  const tierMedian: Record<number, number> = {};
  for (const t of [1, 2, 3, 4, 5]) {
    const xs = [...catalog.values()]
      .filter((i) => i.item_tier === t)
      .map((i) => rawKit.get(i.id)!)
      .filter((x) => x > 0)
      .sort((a, b) => a - b);
    tierMedian[t] = xs.length ? xs[Math.floor(xs.length / 2)] : 0;
  }
  const kitVal = (it: Item) => (rawKit.get(it.id)! > 0 ? rawKit.get(it.id)! : (tierMedian[it.item_tier] ?? 0));
  const kitNorm = (it: Item) => {
    const med = tierMedian[it.item_tier];
    return med ? Math.min(2, kitVal(it) / med) / 2 : 0.5;
  };

  const es = analytics.enhanced_stats;
  const rowMap = (rows: { item_id: number; wins: number; matches: number }[] | undefined) =>
    new Map((rows ?? []).map((r) => [r.item_id, r]));
  // no rows at all (the `only` call failed or came back empty): the default formula for every item
  const split =
    es && (es.only?.length || es.pooled_only?.length)
      ? {
          only: rowMap(es.only),
          plain: rowMap(es.plain),
          pooledOnly: rowMap(es.pooled_only),
          pooledPlain: rowMap(es.pooled_plain),
        }
      : null;
  let pooledEnh = 0,
    pooledAll = 0;
  if (split) {
    for (const r of split.pooledOnly.values()) pooledEnh += r.matches;
    for (const r of split.pooledPlain.values()) pooledAll += r.matches;
    pooledAll += pooledEnh;
  }
  const soughtOf = (id: number) => {
    const e = split?.pooledOnly.get(id),
      p = split?.pooledPlain.get(id);
    if (!e || !p || e.matches < ENHANCED_MIN_PICKS || !pooledEnh) return false;
    return e.matches / (e.matches + p.matches) >= ENHANCED_SOUGHT * (pooledEnh / pooledAll);
  };
  const measuredOf = new Map<number, number>();
  const out = new Map<number, Base>();
  for (const it of catalog.values()) {
    const stat = stats.get(it.id);
    const tm = tierMax[it.item_tier] ?? 0;
    const pop = stat && tm ? stat.matches / tm : 0;
    const K = Math.max(200, WIN_SHRINK_FRAC * tm);
    // win-rate lift in the score's unit (10 = one win-rate point in ten), shrunk toward the hero's mean
    const liftOf = (wins: number, matches: number) => (shrink(wins, matches, K, meanWR) - meanWR) * 10;
    const winLift = stat ? liftOf(stat.wins, stat.matches) * pop : 0;
    // measured enhanced bonus: lift of the enhanced-only win rate minus lift of the plain-only rate, from the hero's
    // own rows at ENHANCED_MIN_PICKS enhanced picks or more, else the rows pooled over all heroes. Not scaled by the
    // item's pick share: both rows are the same item on the same hero, and that scaling was 0.6.0's rule P1.
    let measured: number | undefined;
    if (stat && split)
      for (const [only, plain] of [
        [split.only, split.plain],
        [split.pooledOnly, split.pooledPlain],
      ]) {
        const e = only.get(it.id),
          p = plain.get(it.id);
        if (!e || !p || e.matches < ENHANCED_MIN_PICKS || p.matches <= 0) continue;
        measured = liftOf(e.wins, e.matches) - liftOf(p.wins, p.matches);
        break;
      }
    // counter: how much better the item does against the known enemies than against the field
    let counter = 0,
      n = 0;
    if (stat)
      for (const e of enemies) {
        const rows = analytics.vs[String(e)];
        const mean = vsMean.get(e);
        if (!rows || mean === undefined) continue;
        const r = rows.find((x) => x.item_id === it.id);
        if (!r || r.matches < MIN_VS_MATCHES) continue;
        const liftVs = shrink(r.wins, r.matches, K, mean) - mean;
        const liftAll = shrink(stat.wins, stat.matches, K, meanWR) - meanWR;
        counter += (liftVs - liftAll) * 10 * pop;
        n++;
      }
    counter = n ? counter / n : 0;
    const k = kitNorm(it);
    const base =
      BRAWL_WEIGHTS.popularity * Math.sqrt(pop) +
      BRAWL_WEIGHTS.winLift * winLift +
      BRAWL_WEIGHTS.kit * k +
      BRAWL_WEIGHTS.tier * (it.item_tier - 1) +
      (it.is_active_item ? BRAWL_WEIGHTS.active : 0);
    const ef = enhancedFactor(hero, it);
    out.set(it.id, {
      item: it,
      stat,
      pop,
      winLift,
      kit: k,
      base,
      counter,
      carry: 0,
      enhFactor: ef.factor,
      enhNote: ef.note,
      topGrade: false,
      sought: soughtOf(it.id),
      enhBonus: 0,
      enhSource: 'default',
    });
    if (measured !== undefined) measuredOf.set(it.id, measured);
  }
  // grade each tier's items for this hero as the tier list does (S is the top slice); only S matters here
  const byTierRows = new Map<number, { subject: Base; wins: number; matches: number }[]>();
  for (const b of out.values()) {
    if (!b.stat) continue;
    const xs = byTierRows.get(b.item.item_tier) ?? [];
    xs.push({ subject: b, wins: b.stat.wins, matches: b.stat.matches });
    byTierRows.set(b.item.item_tier, xs);
  }
  for (const rows of byTierRows.values())
    for (const r of rank(rows, Math.max(1, totalM))) {
      r.subject.grade = r.grade;
      if (r.grade === 'S') r.subject.topGrade = true;
    }
  // every item an item builds into, directly or through another upgrade
  const upgrades = new Map<string, Base[]>();
  for (const b of out.values())
    for (const c of b.item.component_items ?? []) {
      const xs = upgrades.get(c);
      if (xs) xs.push(b);
      else upgrades.set(c, [b]);
    }
  for (const b of out.values()) {
    const seen = new Set<string>([b.item.class_name]);
    const stack = [b.item.class_name];
    while (stack.length) {
      for (const u of upgrades.get(stack.pop()!) ?? []) {
        if (seen.has(u.item.class_name)) continue;
        seen.add(u.item.class_name);
        stack.push(u.item.class_name);
        const v = Math.max(0, u.item.item_tier - b.item.item_tier) * Math.sqrt(u.pop);
        if (v > b.carry) {
          b.carry = v;
          b.carryInto = u.item;
        }
      }
    }
  }
  // enhanced bonus (after carry, which the default formula uses): measured where a row is large enough, else the
  // default; never below 0; an item graded S, A or B, or one players seek enhanced, is lifted to ENHANCED_FLOOR_MARGIN
  // above the best plain item of its tier, so a decent enhanced card beats every plain card of the tier before the
  // draft-state terms. Any other C-graded item keeps its measured bonus only.
  const bestPlain: Record<number, number> = {};
  const worstPlain: Record<number, number> = {};
  for (const b of out.values()) {
    if (!b.stat) continue;
    const t = b.item.item_tier;
    bestPlain[t] = Math.max(bestPlain[t] ?? -Infinity, b.base);
    worstPlain[t] = Math.min(worstPlain[t] ?? Infinity, b.base);
  }
  for (const b of out.values()) {
    const m = measuredOf.get(b.item.id);
    b.enhSource = m !== undefined ? 'measured' : 'default';
    b.enhBonus = Math.max(0, m !== undefined ? m : defaultEnhancedBonus(b));
    if ((b.grade && b.grade !== 'C') || (b.stat && b.sought)) {
      const t = b.item.item_tier;
      const best = bestPlain[t] ?? b.base;
      const spread = best - (worstPlain[t] ?? best);
      // two floored cards in one set must not tie: the better plain item keeps up to ENHANCED_FLOOR_ORDER more
      const order = spread > 0 ? (ENHANCED_FLOOR_ORDER * (b.base - worstPlain[t]!)) / spread : 0;
      const floor = best + ENHANCED_FLOOR_MARGIN + order - b.base;
      if (floor > b.enhBonus) {
        b.enhBonus = floor;
        b.enhSource = 'floor';
      }
    }
  }
  return out;
}

/** Pair win-lift lookup (×10) from Street Brawl permutation stats. */
const pairLiftsOf = new WeakMap<BrawlInput, Map<string, number>>();
export function pairLifts(input: BrawlInput): Map<string, number> {
  let pair = pairLiftsOf.get(input);
  if (!pair) pairLiftsOf.set(input, (pair = computePairLifts(input)));
  return pair;
}
function computePairLifts(input: BrawlInput): Map<string, number> {
  const stats = input.analytics.item_stats;
  const totalW = stats.reduce((a, s) => a + s.wins, 0),
    totalM = stats.reduce((a, s) => a + s.matches, 0);
  const meanWR = totalM ? totalW / totalM : 0.5;
  const pair = new Map<string, number>();
  for (const p of input.analytics.permutation_stats) {
    if (p.item_ids.length !== 2 || p.matches < MIN_PAIR_MATCHES) continue;
    const lift = (p.wins / p.matches - meanWR) * 10;
    const [a, b] = p.item_ids;
    pair.set(`${a}:${b}`, lift);
    pair.set(`${b}:${a}`, lift);
  }
  return pair;
}

const synergyWith = (pair: Map<string, number>, id: number, others: number[]) => {
  let s = 0,
    n = 0;
  for (const o of others) {
    const l = pair.get(`${id}:${o}`);
    if (l !== undefined) {
      s += l;
      n++;
    }
  }
  return n ? s / n : 0;
};

/** Scores one card against the current state (owned items, enemies) without considering the other sets. */
export function scoreOffer(
  input: BrawlInput,
  bases: Map<number, Base>,
  pair: Map<string, number>,
  state: DraftState,
  offer: Offer,
): RankedOffer {
  const b = bases.get(offer.itemId);
  const item = b?.item ?? input.items.find((i) => i.id === offer.itemId);
  if (!item) throw new Error(`unknown item id ${offer.itemId}`);
  const ownedItems = state.owned.map((id) => input.items.find((i) => i.id === id)).filter((x): x is Item => !!x);
  const enhanced = !!offer.enhanced;
  const synergy = synergyWith(pair, item.id, state.owned);
  const upgradesOwned = ownedItems.some((o) => item.component_items.includes(o.class_name));
  const actives = ownedItems.filter((o) => o.is_active_item).length;
  const activePenalty = item.is_active_item && actives >= MAX_ACTIVES ? -ACTIVE_OVERFLOW_PENALTY : 0;
  const dup = state.owned.includes(item.id);
  const parts: ScoreParts = {
    pop: b ? BRAWL_WEIGHTS.popularity * Math.sqrt(b.pop) : 0,
    winLift: b ? BRAWL_WEIGHTS.winLift * b.winLift : 0,
    kit: b ? BRAWL_WEIGHTS.kit * b.kit : 0,
    tier: BRAWL_WEIGHTS.tier * (item.item_tier - 1),
    counter: b ? BRAWL_WEIGHTS.counter * b.counter : 0,
    synergy: BRAWL_WEIGHTS.synergy * synergy,
    active: (item.is_active_item ? BRAWL_WEIGHTS.active : 0) + activePenalty,
    upgrade: upgradesOwned ? BRAWL_WEIGHTS.upgrade : 0,
    enhanced: enhanced ? (b ? b.enhBonus : BRAWL_WEIGHTS.enhanced) : 0,
    dup: dup ? -BRAWL_WEIGHTS.dup : 0,
  };
  const score = Object.values(parts).reduce((a, x) => a + x, 0);
  const why: string[] = [];
  const hero = input.hero.name;
  if (!b?.stat) why.push('no Street Brawl data for this item yet');
  if (b && b.pop > 0.5)
    why.push(
      `picked in ${(b.pop * 100).toFixed(0)}% of ${hero} brawls (relative to the top tier-${item.item_tier} pick)`,
    );
  if (b && b.winLift > 0.1) why.push(`+${(b.winLift * 10).toFixed(1)}% win rate vs ${hero} average`);
  if (b && b.winLift < -0.1) why.push(`${(b.winLift * 10).toFixed(1)}% win rate vs ${hero} average`);
  if (b && b.kit > 0.7) why.push(`scales ${hero}'s kit`);
  if (b && b.counter > 0.1) why.push('wins more against this enemy team');
  if (b && b.counter < -0.1) why.push('wins less against this enemy team');
  if (synergy > 0.2) why.push('wins more alongside items you already hold');
  if (synergy < -0.2) why.push('wins less alongside items you already hold');
  if (upgradesOwned)
    why.push(
      `upgrades ${ownedItems.find((o) => item.component_items.includes(o.class_name))!.name}, which you already hold`,
    );
  if (activePenalty) why.push(`you already hold ${actives} active items`);
  if (enhanced)
    why.push(
      b?.carryInto && b.carry > 0.5
        ? `enhanced version, and it stays enhanced when upgraded into ${b.carryInto.name}`
        : 'enhanced version',
    );
  if (dup) why.push('you already hold this item');
  return {
    item,
    enhanced,
    score,
    enhancedBonus: enhanced ? parts.enhanced : 0,
    enhancedNote: !enhanced
      ? ''
      : !b
        ? 'default'
        : b.enhSource === 'default' && b.enhFactor < 0.95 && b.enhNote
          ? `default, ${b.enhNote}`
          : b.enhSource,
    parts,
    why,
    usage: b?.pop ?? 0,
    winRate: b?.stat ? b.stat.wins / b.stat.matches : null,
    known: !!b?.stat,
  };
}

/** Rare (tier-bumped) chance per card: the measured constant, else the config's outcome-count weight table. */
function rareChancePerCard(input: BrawlInput, round: number): number {
  if (RARE_PER_CARD !== null) return RARE_PER_CARD;
  const r =
    input.config.item_draft_rounds_per_game_round[
      Math.min(round, input.config.item_draft_rounds_per_game_round.length) - 1
    ];
  if (!r) return 0;
  let w = 0,
    ew = 0;
  for (const [k, v] of Object.entries(r.chance_rare.outcomes_to_weights)) {
    w += v;
    ew += Number(k) * v;
  }
  const cards = r.item_draft_rounds.length * CARDS_PER_SET;
  return w ? Math.min(1, ew / w / cards) : 0;
}

/** Enhanced chance per card: the measured constant, else the config's outcome-count weight table. */
function enhancedChancePerCard(input: BrawlInput, round: number): number {
  if (ENHANCED_PER_CARD !== null) return ENHANCED_PER_CARD;
  const r =
    input.config.item_draft_rounds_per_game_round[
      Math.min(round, input.config.item_draft_rounds_per_game_round.length) - 1
    ];
  if (!r) return 0;
  let w = 0,
    ew = 0;
  for (const [k, v] of Object.entries(r.chance_enhanced.outcomes_to_weights)) {
    w += v;
    ew += Number(k) * v;
  }
  const cards = r.item_draft_rounds.length * CARDS_PER_SET;
  return w ? Math.min(1, ew / w / cards) : 0;
}

/**
 * Chance of each item of a tier being the one drawn: even, except in the 800-soul (tier-1) set. The mode config draws
 * a card from a "normal" or a "good" bucket (`item_drafts[tier].bucket`, 40/60 for tier 1) without saying which items
 * are good; for tier 1 the normal share is spread evenly and the good share by popularity, the closest public signal
 * for that list, so a re-roll of an enhanced 800 slot is valued by how likely it is to land a good enhanced 800 card.
 */
function drawWeights(input: BrawlInput, tier: number, xs: Base[]): number[] {
  const bucket = tier === 1 ? input.config.item_drafts?.[String(tier)]?.bucket : undefined;
  const total = bucket ? bucket.normal + bucket.good : 0;
  const good = total ? bucket!.good / total : 0;
  const popSum = xs.reduce((a, b) => a + b.pop, 0);
  const w = xs.map((b) => (popSum ? (1 - good) / xs.length + (good * b.pop) / popSum : 1 / xs.length));
  return w;
}

interface Dist {
  s: number;
  w: number;
}

/**
 * Score distribution of one fresh card in a given set: every draftable item of the set's normal tier (rare tier with
 * probability pRare), weighted uniformly within the tier. Items with no Street Brawl data are in the pool too (they
 * are offered just as often; they only score their tier and kit value). `enhanced` is the slot's flag when known
 * (it survives a re-roll); null draws it with the round's enhanced chance. `rare` likewise fixes the slot's tier bump
 * (a rare slot re-rolls into another rare-tier card, a normal slot into a normal one); null draws it with the round's
 * rare chance. `actives` applies the overflow penalty.
 */
function cardDist(
  input: BrawlInput,
  bases: Map<number, Base>,
  round: number,
  setIndex: number,
  enhanced: boolean | null,
  actives = 0,
  rare: boolean | null = null,
): Dist[] | null {
  const r =
    input.config.item_draft_rounds_per_game_round[
      Math.min(round, input.config.item_draft_rounds_per_game_round.length) - 1
    ];
  const tiers = r?.item_draft_rounds[setIndex];
  if (!tiers) return null;
  const pRare = rare === null ? rareChancePerCard(input, round) : rare ? 1 : 0;
  const pEnh = enhanced === null ? enhancedChancePerCard(input, round) : enhanced ? 1 : 0;
  const out: Dist[] = [];
  for (const [tier, p] of [
    [tiers.normal_mod_tier, 1 - pRare],
    [tiers.rare_mod_tier, pRare],
  ] as const) {
    if (p <= 0) continue;
    const xs = [...bases.values()].filter((b) => b.item.item_tier === tier);
    const ws = drawWeights(input, tier, xs);
    // a rare slot's draw favours the hero's top (S) legendary items, see BRAWL_WEIGHTS.legendaryS
    if (tier === tiers.rare_mod_tier && tier !== tiers.normal_mod_tier) {
      const boosted = xs.map((b, k) => ws[k] * (b.topGrade ? BRAWL_WEIGHTS.legendaryS : 1));
      const total = boosted.reduce((a, x) => a + x, 0);
      boosted.forEach((x, k) => (ws[k] = total ? x / total : ws[k]));
    }
    for (const [k, b] of xs.entries()) {
      const pen = b.item.is_active_item && actives >= MAX_ACTIVES ? -ACTIVE_OVERFLOW_PENALTY : 0;
      const plain = b.base + pen;
      const enh = plain + enhancedExtra(b);
      if (pEnh < 1) out.push({ s: plain, w: p * ws[k] * (1 - pEnh) });
      if (pEnh > 0) out.push({ s: enh, w: p * ws[k] * pEnh });
    }
  }
  return out.length ? out : null;
}

/** Distribution of the maximum of independent draws, one per slot: P(max ≤ v) = Π_j F_j(v). */
function maxDist(slots: Dist[][]): Dist[] {
  const values = [...new Set(slots.flat().map((d) => d.s))].sort((a, b) => a - b);
  const sorted = slots.map((sl) => [...sl].sort((a, b) => a.s - b.s));
  const idx = slots.map(() => 0),
    F = slots.map(() => 0);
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

const mean = (d: Dist[]) => d.reduce((a, x) => a + x.s * x.w, 0);

/**
 * Expected best score of a fresh set of 3 cards. `enhanced` and `rare` give the slots' flags when the set is on screen
 * (a re-roll keeps both); when the set is still unseen, every slot draws them at the round's chances.
 */
function expectedBestOfSet(
  input: BrawlInput,
  bases: Map<number, Base>,
  round: number,
  setIndex: number,
  enhanced: (boolean | null)[] = [null, null, null],
  actives = 0,
  rare: (boolean | null)[] = enhanced.map(() => null),
): (RerollAdvice['pool'] & { expected: number; dist: Dist[] }) | null {
  const r =
    input.config.item_draft_rounds_per_game_round[
      Math.min(round, input.config.item_draft_rounds_per_game_round.length) - 1
    ];
  const tiers = r?.item_draft_rounds[setIndex];
  if (!tiers) return null;
  const slots = enhanced.map((e, j) => cardDist(input, bases, round, setIndex, e, actives, rare[j] ?? null));
  if (slots.some((x) => !x)) return null;
  const dist = maxDist(slots as Dist[][]);
  return {
    tier: tiers.normal_mod_tier,
    rareTier: tiers.rare_mod_tier,
    pRare: rareChancePerCard(input, round),
    expected: mean(dist),
    dist,
  };
}

/** The highest score any single card could have in set `setIndex` of this round (normal or rare tier, enhanced or not).
 *  When a card could not be read, a sure card is only worth taking over it if it beats this. */
export function unknownCeiling(input: BrawlInput, state: DraftState, setIndex: number): number {
  const bases = baseScores(input, state.enemies);
  const pair = pairLifts(input);
  const lay = roundTiers(input, state.round)[setIndex];
  const tiers = new Set<number>(lay ? [lay.normal, lay.rare] : []);
  let best = -Infinity;
  for (const i of input.items) {
    if (!draftable(i) || (tiers.size && !tiers.has(i.item_tier))) continue;
    for (const enhanced of [false, true])
      best = Math.max(best, scoreOffer(input, bases, pair, state, { itemId: i.id, enhanced }).score);
  }
  return best;
}

/** Ranks every card, chooses the jointly best pick per set, and says whether a reroll is worth it. */
export function adviseDraft(input: BrawlInput, state: DraftState): DraftAdvice {
  const bases = baseScores(input, state.enemies);
  const pair = pairLifts(input);
  const layout = roundTiers(input, state.round);
  const sets = state.sets.map((set, i) =>
    set
      .map((o) => {
        const r = scoreOffer(input, bases, pair, state, o);
        const normal = layout[i]?.normal;
        if (normal && r.item.item_tier > normal)
          r.why.unshift(`rare: a tier-${r.item.item_tier} card in a tier-${normal} set`);
        return r;
      })
      .sort((a, b) => b.score - a.score || a.item.id - b.item.id),
  );

  // joint pick: every one-per-set combination, adding pairwise synergy between the picks themselves
  let best: RankedOffer[] = [],
    bestScore = -Infinity;
  const rec = (i: number, acc: RankedOffer[]) => {
    if (i === sets.length) {
      let s = acc.reduce((a, r) => a + r.score, 0);
      for (let x = 0; x < acc.length; x++)
        for (let y = x + 1; y < acc.length; y++) {
          if (acc[x].item.id === acc[y].item.id) s -= 1; // the same item twice is a wasted pick
          s +=
            (BRAWL_WEIGHTS.synergy * (pair.get(`${acc[x].item.id}:${acc[y].item.id}`) ?? 0)) /
            Math.max(1, acc.length - 1);
        }
      if (s > bestScore) {
        bestScore = s;
        best = [...acc];
      }
      return;
    }
    if (!sets[i].length) {
      rec(i + 1, acc);
      return;
    }
    for (const r of sets[i]) rec(i + 1, [...acc, r]);
  };
  rec(0, []);

  // reroll: suggested for the set with the largest expected gain (a fresh draw's expected best minus its best card)
  // whenever that gain is positive. The on-screen slots keep their rare and enhanced flags through the re-roll, so a
  // set holding a poor rare or enhanced card is valued against a fresh draw of the same rare tier / enhanced slot,
  // which is what makes re-rolling a weak rare card worthwhile. The value of holding the re-roll for a later set is reported alongside (later sets
  // on screen have a known gain; unseen ones are valued by backward induction over the distribution of their best
  // card, V_j = E[max(gain_j, V_{j+1})]) and vetoes the re-roll when saving it is worth at least as much as re-rolling now.
  // The state-dependent terms (synergy, counter, upgrade) are stripped from the current best so it is on the pool's scale.
  let reroll: RerollAdvice | null = null;
  const considered: NonNullable<DraftAdvice['considered']> = [];
  // Never call a re-roll without a token: the count is the caption's own read (0 once used, null when unread or the
  // reader is down), and the mode's per-round allowance still has to be above 0.
  const allowed =
    input.config.item_draft_rerolls_per_round[
      Math.min(state.round, input.config.item_draft_rerolls_per_round.length) - 1
    ] ?? 0;
  const rerolls = allowed > 0 ? (state.rerollsLeft ?? 0) : 0;
  if (rerolls > 0) {
    const actives = state.owned
      .map((id) => input.items.find((i) => i.id === id))
      .filter((i) => i?.is_active_item).length;
    const n = layout.length;
    const known = sets.map((set, i) => {
      if (!set.length) return null;
      // both flags from the same (ranked) list, so a card that is rare and enhanced stays one slot
      const flags = set.map((r) => r.enhanced);
      while (flags.length < CARDS_PER_SET) flags.push(false);
      const normal = layout[i]?.normal ?? 0;
      const rares = set.map((r) => r.item.item_tier > normal);
      while (rares.length < CARDS_PER_SET) rares.push(false);
      const e = expectedBestOfSet(input, bases, state.round, i, flags, actives, rares);
      if (!e) return null;
      const currentBest = Math.max(...set.map((r) => r.score - r.parts.synergy - r.parts.counter - r.parts.upgrade));
      return {
        currentBest,
        expected: e.expected,
        gain: e.expected - currentBest,
        pool: { tier: e.tier, rareTier: e.rareTier, pRare: e.pRare },
      };
    });
    const hold: number[] = Array(n + 1).fill(0); // hold[i] = value of still having the re-roll when set i comes up
    for (let j = n - 1; j >= 0; j--) {
      const k = known[j];
      if (k) {
        hold[j] = Math.max(k.gain, hold[j + 1]);
        continue;
      }
      const e = expectedBestOfSet(input, bases, state.round, j, undefined, actives);
      hold[j] = e ? e.dist.reduce((a, d) => a + d.w * Math.max(e.expected - d.s, hold[j + 1]), 0) : hold[j + 1];
    }
    known.forEach((k, i) => {
      if (!k) return;
      considered.push({
        set: i,
        currentBest: k.currentBest,
        expectedBest: k.expected,
        gain: k.gain,
        holdValue: hold[i + 1],
      });
      if (k.gain > REROLL_GAIN_THRESHOLD && k.gain > hold[i + 1] && (!reroll || k.gain > reroll.gain))
        reroll = {
          set: i,
          currentBest: k.currentBest,
          expectedBest: k.expected,
          gain: k.gain,
          holdValue: hold[i + 1],
          pool: k.pool,
        };
    });
  }
  return { sets, picks: best, reroll, considered };
}

/** Best few items per tier, ranked by `base` (quality within that tier, ignoring the current draft/enemies). */
export function topItemsByTier(input: BrawlInput, perTier = 3): { tier: number; items: Base[] }[] {
  const bases = [...baseScores(input).values()];
  const byTier = new Map<number, Base[]>();
  for (const b of bases) {
    const t = b.item.item_tier;
    const xs = byTier.get(t);
    if (xs) xs.push(b);
    else byTier.set(t, [b]);
  }
  return [...byTier.entries()]
    .sort(([a], [b]) => a - b)
    .map(([tier, xs]) => ({ tier, items: xs.sort((a, b) => b.base - a.base).slice(0, perTier) }));
}

/** Per-round tier layout of the draft, for the UI and the CLI. */
export function roundTiers(input: BrawlInput, round: number) {
  const r =
    input.config.item_draft_rounds_per_game_round[
      Math.min(round, input.config.item_draft_rounds_per_game_round.length) - 1
    ];
  return r ? r.item_draft_rounds.map((t) => ({ normal: t.normal_mod_tier, rare: t.rare_mod_tier })) : [];
}
