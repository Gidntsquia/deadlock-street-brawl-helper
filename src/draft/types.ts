import type { DrawRules } from './draw.ts';
import type { Fitted, ModelRow } from './fitted.ts';
import type { ModelFile, Token } from './model.ts';

export interface BonusRead {
  name: string;
  active: boolean;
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
  rerolls: number | null;
  owned: number[];
  ownedEnhanced?: number[];
  seq?: Token[];
}

export interface Plate {
  slot: number;
  name: string;
  itemId: number | null;
  grade: string;
  general?: string;
  heroTier?: number;
  score: number | null;
  enhanced: boolean;
  enhancedBonus: number;
  bonus: number | null;
  bonusCounted: boolean;
  fit: number;
  rows: string[];
  sign?: string;
  model?: ModelRow[];
  nums?: Record<RowKey, number>;
  notes: string[];
  box?: string[];
  look: 'take' | 'other' | 'plain';
}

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
  take: number;
  reroll: boolean;
  call: string;
  tie: number;
  gain: number | null;
  hold: number | null;
  chance: number | null;
  best?: number | null;
  expected?: number | null;
  poolBest?: number | null;
  poolExpected?: number | null;
  deals?: number;
}
export interface Extras {
  fitted?: Fitted | null;
  model?: ModelFile | null;
  draw?: DrawRules | null;
}
export const setAt = (choice: number): number => Math.min(3, Math.max(1, choice)) - 1;
