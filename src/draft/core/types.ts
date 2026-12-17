import type { DrawRules } from './card-deal.ts';
import type { ModelFile, Token } from './sequence-model.ts';
import type { WinSe } from './win-se.ts';
import type { WinTable } from './win-table.ts';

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
type RowKey = (typeof ROW_KEYS)[number];

interface Card {
  slot: number;
  name: string;
  itemId: number | null;
  enhanced: boolean;
  score: number | null;
  bonus: number | null;
  bonusCounted: boolean;
  rows: string[];
  lead: string[];
  notes: string[];
}
export interface RuledPlate extends Card {
  grade: string;
  nums: Record<RowKey, number> | null;
}
export interface Ruled {
  plates: RuledPlate[];
  take: number;
  tie: number;
}

export interface Fitted {
  mean: number[];
  sd: number[];
  weights: number[];
  card: Record<string, number>;
  heroCard: Record<string, number>;
  pair?: Record<string, number>;
  keep?: number[][];
}
export interface ModelRow {
  label: string;
  cents: number;
}

export interface Plate extends Card {
  grade: string;
  ruleGrade: string;
  onHero: number | null;
  sign: string;
  look: 'take' | 'other' | 'plain';
  values: ModelRow[];
  hover: string[];
}
export interface Call {
  plates: Plate[];
  take: number;
  tie: number;
  reroll: boolean;
  call: string;
  gain: number | null;
  chance: number | null;
  best: number | null;
  expected: number | null;
  deals: number | null;
  gap: number | null;
  keep: number | null;
}
export interface Extras {
  win?: WinTable | null;
  se?: WinSe | null;
  fitted?: Fitted | null;
  seed?: number;
  model?: ModelFile | null;
  draw?: DrawRules | null;
}
export const setAt = (choice: number): number => Math.min(3, Math.max(1, choice)) - 1;
