import { formatSigned } from '@app/src/brawl/breakdown';
import type { PipPlan } from './pip-plan.ts';
import type { Call, ModelRow, Plate } from './types.ts';
import type { CardValue } from './card-value.ts';

const BOX = ['Win value', 'On this hero', 'Rounds left'] as const;
export const shown = (x: number): number => (Math.round(x * 1000) + 0) / 1000;
const cents = (x: number): number => Math.round(shown(x) * 100) + 0;
const PICK_ROW = 'Pick value';
export function modelRows(v: CardValue, pick: number | null = null): ModelRow[] {
  const total = cents(v.total);
  const onHero = cents(v.main.onHero);
  const extra = [v.used, v.bonus].filter((p) => p !== null).map((p) => ({ label: p.label, cents: cents(p.value) }));
  return [
    { label: BOX[0], cents: total },
    { label: BOX[1], cents: onHero },
    { label: BOX[2], cents: total - onHero - extra.reduce((a, row) => a + row.cents, 0) + 0 },
    ...extra,
    ...(pick === null ? [] : [{ label: PICK_ROW, cents: cents(pick) }]),
  ];
}
export const boxLines = (rows: ModelRow[]): string[] => rows.map((row) => `${row.label} ${formatSigned(row.cents)}`);
export function plateCells(p: Plate): { score: string; enh: string } {
  const scored = p.score !== null;
  return { score: scored ? p.sign : '?', enh: p.enhanced && scored ? 'Enhanced' : '' };
}
const LEAD_NOTE = /^(Close call with |Better card on a re-roll: )/;
export function tipLines(p: Plate): string[] {
  if (p.score === null) return ['Name not matched to an item'];
  if (p.box) return p.box;
  return [`${p.name}  ${p.sign}`, ...p.notes.filter((n) => LEAD_NOTE.test(n)), ...p.rows, ...p.notes.filter((n) => !LEAD_NOTE.test(n))];
}
const points = (cents: number): string => `${cents < 0 ? '−' : ''}${(Math.abs(cents) / 100).toFixed(2)}`;
export const REROLL_HEADING = 'Win value, as on the cards';
export function rerollLines(call: Call | null): string[] {
  if (!call || call.best === null || call.expected === null || call.chance === null) return [];
  const b = Math.round(call.best * 100);
  const e = Math.round(call.expected * 100);
  return [
    REROLL_HEADING,
    `Best card now ${points(b)}`,
    `Expected best after a re-roll ${points(e)}`,
    `Gain ${formatSigned(e - b)}`,
    `Better card: ${Math.round(call.chance * 100)}%`,
    ...(call.gap === null || call.keep === null
      ? []
      : [`Strong players' pick gain ${formatSigned(Math.round(call.gap * 100) + 0)}`, `Re-roll when that is above ${points(Math.round(call.keep * 100) + 0)}`]),
  ];
}

export interface DraftLog {
  rows: string[][];
  signs: string[];
  model: Record<string, number>[];
  heroGrades: string[];
  heroTier: (number | null)[];
  tie?: string;
  gain?: number;
  chance?: number;
  best?: number;
  expected?: number;
  deals?: number;
  gap?: number;
  keep?: number;
}
export function draftLog(call: Call | null): DraftLog | Record<string, never> {
  if (!call) return {};
  return {
    heroGrades: call.plates.map((p) => p.grade),
    heroTier: call.plates.map((p) => p.heroTier),
    rows: call.plates.map((p) => [...p.rows, ...p.notes]),
    signs: call.plates.map((p) => (p.score === null ? '?' : p.sign)),
    model: call.plates.map((p) => Object.fromEntries(p.model.map((row) => [row.label, row.cents / 100]))),
    tie: call.tie ? call.plates[call.tie - 1].name : undefined,
    gain: call.gain ?? undefined,
    chance: call.chance ?? undefined,
    best: call.best ?? undefined,
    expected: call.expected ?? undefined,
    deals: call.deals ?? undefined,
    gap: call.gap ?? undefined,
    keep: call.keep ?? undefined,
  };
}
export function pipsLog(plan: PipPlan): { owed: number; spent: number; budget: number; want: string[]; costs: number[] } {
  return {
    owed: plan.owed,
    spent: plan.spent,
    budget: plan.budget,
    want: plan.marks.map((m) => `${m.ability + 1}:${m.tier}`),
    costs: plan.marks.map((m) => m.cost),
  };
}
