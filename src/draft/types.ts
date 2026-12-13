import type { DrawRules } from './draw.ts';
import type { Fitted, ModelRow } from './fitted.ts';
import type { ModelFile, Token } from './model.ts';

/** A bonus item pictured on a card: the game gives it with the pick, in place of an owned item the card is built from. */
export interface BonusRead {
  /** '' when the game gives a script no name (the item is a picture only). */
  name: string;
  active: boolean;
  src?: string;
}

interface CardRead {
  name: string;
  enhanced: boolean;
  bonus?: BonusRead[];
}

export interface Reads {
  hero: number;
  enemies: number[];
  cards: CardRead[];
  round: number;
  choice: number;
  /** null when the label did not read. */
  rerolls: number | null;
  owned: number[];
  ownedEnhanced?: number[];
  /** This match's picks in order (items and ability points); absent: no build fit. */
  seq?: Token[];
}

export interface Plate {
  slot: number;
  name: string;
  /** null: the name matched no item (grey `?` plate). */
  itemId: number | null;
  /** The item's letter on the hero played (`heroTiersOf`); `-` when the table lacks the item, `?` with no table or match. */
  grade: string;
  /** The all-hero letter, logged as `grades`. */
  general?: string;
  heroTier?: number;
  score: number | null;
  enhanced: boolean;
  enhancedBonus: number;
  /** Net of the owned items the card uses up; null: the card shows no bonus. */
  bonus: number | null;
  /** False when the owned item a bonus replaces has no name, so the bonus is not counted. */
  bonusCounted: boolean;
  fit: number;
  rows: string[];
  /** One of SIGNS, `?` on a scored card with no model score. */
  sign?: string;
  /** Hundredths that sum to `Math.round(score * 100)`. */
  model?: ModelRow[];
  /** The rows unrounded, in points, as the fitted table reads them. Absent on an unscored card. */
  nums?: Record<RowKey, number>;
  notes: string[];
  box?: string[];
  /** plain: nothing to take and no re-roll. */
  look: 'take' | 'other' | 'plain';
}

/** The keys of `Plate.nums`; their order is the fitted table's input order. */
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
export const MOVE_KEY: Record<string, RowKey> = { 'Win rate': 'winLift', 'Pick rate': 'pop', 'Hero fit': 'kit' };

export interface Call {
  plates: Plate[];
  /** Slot, 0 when none. */
  take: number;
  reroll: boolean;
  call: string;
  /** Slot of a second card within CLOSE_CALL of the take; 0 when none. */
  tie: number;
  /** Null with no re-roll left or an unread card. */
  gain: number | null;
  hold: number | null;
  chance: number | null;
  /** The re-roll box's numbers on the cards' scale; null with no fitted table or no deal. */
  best?: number | null;
  expected?: number | null;
  poolBest?: number | null;
  poolExpected?: number | null;
  deals?: number;
}
export interface Extras {
  fitted?: Fitted | null;
  model?: ModelFile | null;
  images?: Record<string, number[]> | null;
  /** The repo's data/draw-rules.json when absent. */
  draw?: DrawRules | null;
}
/** The round's set a choice is in, 0 to 2. */
export const setAt = (choice: number): number => Math.min(3, Math.max(1, choice)) - 1;
