import { formatSigned } from '@app/src/brawl/breakdown';
import type { BrawlInput } from '@app/src/brawl/types';
import { type FitCard, utility } from './fit-table.ts';
import { draftGroupOf, HERO_INPUTS, termOf } from './hero-grades.ts';
import type { PipPlan } from './pip-plan.ts';
import { winTable } from './scoring.ts';
import { type Call, type Fitted, type ModelRow, type Plate, ROW_KEYS } from './types.ts';

export const SIGNS = ['−', '~', '+', '++', '+++'] as const;
const SIGN_CUTS = [-1.5, 0, 1, 2.5];
export function signOf(score: number): string {
  let k = 0;
  while (k < SIGN_CUTS.length && score >= SIGN_CUTS[k]) k++;
  return SIGNS[k];
}
export function plateCells(p: Plate): { score: string; enh: string; bon: string } {
  const scored = p.score !== null;
  return {
    score: scored ? p.sign : '?',
    enh: p.enhanced && scored ? 'Enhanced' : '',
    bon: p.bonus !== null && scored ? (p.bonusCounted ? 'Bonus' : 'Bonus ?') : '',
  };
}
const LEAD_NOTE = /^(Close call with |Better card on a re-roll: )/;
export function tipLines(p: Plate): string[] {
  if (p.score === null) return ['Name not matched to an item'];
  if (p.box) return p.box;
  return [`${p.name}  ${p.sign}`, ...p.notes.filter((n) => LEAD_NOTE.test(n)), ...p.rows, ...p.notes.filter((n) => !LEAD_NOTE.test(n))];
}
const points = (cents: number): string => `${cents < 0 ? '−' : ''}${(Math.abs(cents) / 100).toFixed(2)}`;
export const REROLL_HEADING = 'Model score, as on the cards';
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
  ];
}
export const bucketLine = (row: ModelRow): string => `${row.label} ${formatSigned(row.cents)}`;
const grouped3 = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ',');
export function winLine(input: BrawlInput, itemId: number): string {
  const t = winTable(input);
  const row = t.rows.get(itemId);
  if (!row) return '';
  const d = (row.rate - t.mean) * 100;
  const tenths = Math.round(Math.abs(d) * 10);
  const gap = Math.abs(d) < 0.05 || !tenths ? 'average' : `${d > 0 ? '+' : '−'}${(tenths / 10).toFixed(1)}% against the average item`;
  return `Win rate on ${input.hero.name}: ${gap}, ${grouped3(row.matches)} ${row.matches === 1 ? 'match' : 'matches'}`;
}
export const imbueText = (bar: number, ability: string, short: boolean): string => (short || !ability ? `Imbue: ${bar}` : `Imbue: ${bar} ${ability}`);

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

export const BUCKETS = ['Base item value', 'Context', 'Extra'] as const;
const BONUS_INPUT = ROW_KEYS.indexOf('bonus');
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
