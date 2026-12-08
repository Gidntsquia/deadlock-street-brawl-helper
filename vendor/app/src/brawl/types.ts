import type { Ability, AbilityOrderStat, Hero, Item, ItemStat, PairStat } from '../types';

/** Slim item-stats row from the enemy-filtered `item-stats?enemy_hero_ids=<id>` query. */
interface VsStat {
  item_id: number;
  wins: number;
  matches: number;
}

/** public/data/analytics/brawl/<hero>.json: one all-rank population (the API has no rank filter for Street Brawl). */
export interface BrawlAnalytics {
  hero_id: number;
  game_mode: 'street_brawl';
  item_stats: ItemStat[];
  permutation_stats: PairStat[];
  /** absent for files written before item 3 (item advice degrades gracefully; no ability-order panel) */
  ability_order_stats?: AbilityOrderStat[];
  /** enemy hero id -> this hero's item stats in matches where that enemy was on the other team */
  vs: Record<string, VsStat[]>;
  /** 0.7.0: picks and wins of enhanced-only and plain-only picks, this hero and pooled over all heroes; null or
   *  absent when the API's `enhanced_items` split was not available at fetch time */
  enhanced_stats?: { only: VsStat[]; plain: VsStat[]; pooled_only: VsStat[]; pooled_plain: VsStat[] } | null;
  /** item stats under each of the hero's top full ability orders (`order` = ability ids in upgrade order) */
}

/** public/data/brawl-config.json: the `street_brawl` block of the assets API generic data. */
export interface BrawlConfig {
  gold_per_round: number[];
  buy_time: number[];
  pre_buy_time: number[];
  item_draft_rerolls_per_round: number[];
  round_length_minutes: number[];
  score_to_win: number;
  item_draft_rounds_per_game_round: {
    chance_rare: { outcomes_to_weights: Record<string, number> };
    chance_enhanced: { outcomes_to_weights: Record<string, number> };
    item_draft_rounds: { normal_mod_tier: number; rare_mod_tier: number }[];
  }[];
  item_drafts: Record<string, { bucket: { normal: number; good: number }; name: string }>;
}

export interface BrawlInput {
  hero: Hero;
  abilities: Ability[];
  items: Item[];
  analytics: BrawlAnalytics;
  config: BrawlConfig;
}

/** One card on the draft screen. `enhanced` = the same item with better numbers. */
export interface Offer {
  itemId: number;
  enhanced?: boolean;
}

export interface DraftState {
  round: number; // 1..5
  owned: number[]; // item ids already held (not sold)
  enemies: number[]; // enemy hero ids (0..4 known)
  /** the active ability order as ability ids in upgrade order (custom or default); omitted: no Order term */
  sets: Offer[][]; // 1..3 sets of up to 3 cards
  /** Re-rolls left this round as read from the caption: 0 once used; null or omitted when the caption was not read
   *  (or the reader is down). A re-roll is called only on a read count of 1 or more. */
  rerollsLeft?: number | null;
}

export interface ScoreParts {
  pop: number;
  winLift: number;
  kit: number;
  tier: number;
  counter: number;
  synergy: number;
  active: number;
  upgrade: number;
  enhanced: number;
  dup: number;
}

export interface RankedOffer {
  item: Item;
  enhanced: boolean;
  score: number;
  /** Points enhanced adds to this card's score (score minus the same card's score not enhanced); 0 when not enhanced. */
  enhancedBonus: number;
  /** Where the enhanced bonus comes from: `measured` (enhanced-only against plain-only win rate), `floor` (lifted to
   *  just above the hero's best plain item of the tier) or `default` (the formula), plus why the default is reduced for
   *  this hero (`default, weapon stats, little use for Infernus`); '' when not enhanced. */
  enhancedNote?: string;
  parts: ScoreParts;
  why: string[];
  usage: number;
  winRate: number | null; // usage relative to the most-picked item of the same tier
  known: boolean; // false when the item has no brawl data
}

/** holdValue: what keeping the re-roll for a later set of this round is worth (0 for the last set). */
export interface RerollAdvice {
  set: number;
  currentBest: number;
  expectedBest: number;
  gain: number;
  holdValue: number;
  pool: { tier: number; pRare: number; rareTier: number };
}

export interface DraftAdvice {
  sets: RankedOffer[][]; // every card scored against `owned`, best first
  picks: RankedOffer[]; // the jointly best one-per-set choice (synergy between picks included)
  reroll: RerollAdvice | null;
  /** Per set on screen: the numbers the re-roll call was made from (`--explain` in the CLI), call or not. */
  considered?: { set: number; currentBest: number; expectedBest: number; gain: number; holdValue: number }[];
}

/** public/data/brawl-icons.json: item id -> base64 RGB bytes of the icon at size x size (see scripts/build-icon-index.mjs). */
export interface IconIndex {
  size: number;
  background: string;
  icons: Record<string, string>;
  extras?: [number, string][]; // extra in-game reference icons: [item id, base64]
  twins?: Record<string, number[]>;
  heroes?: Record<string, string>;
} // twins: items whose icon file is identical; heroes: card-art portraits
