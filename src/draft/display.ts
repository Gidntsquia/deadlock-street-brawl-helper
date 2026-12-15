import { formatSigned } from '@app/src/brawl/breakdown';
import type { BrawlInput } from '@app/src/brawl/types';
import type { ModelRow } from './fitted.ts';
import type { PipPlan } from './pips.ts';
import { winTable } from './scoring.ts';
import type { Call, Plate } from './types.ts';

const scoreText = (score: number | null): string => (score === null ? '?' : `Score: ${score.toFixed(2)}`);
const enhancedText = (bonus: number): string => `Enhanced +${(Math.round(bonus * 100) / 100).toFixed(2)}`;

/** The plate's signs, lowest first. The minus is U+2212, as `formatSigned` writes it. */
export const SIGNS = ['−', '~', '+', '++', '+++'] as const;
const SIGN_CUTS = [-1.5, 0, 1, 2.5];
export function signOf(score: number): string {
  let k = 0;
  while (k < SIGN_CUTS.length && score >= SIGN_CUTS[k]) k++;
  return SIGNS[k];
}
/** The plate's cells after the letter; a plate with a sign shows no number. */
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
/** The hover box's lines for a plate: the close-call and re-roll notes go above the rows, other notes below. */
export function tipLines(p: Plate): string[] {
  if (p.score === null) return ['Name not matched to an item'];
  if (p.box) return p.box;
  if (p.sign === undefined) return [`${p.name}  ${scoreText(p.score)}`, ...p.rows, ...p.notes];
  return [`${p.name}  ${p.sign}`, ...p.notes.filter((n) => LEAD_NOTE.test(n)), ...p.rows, ...p.notes.filter((n) => !LEAD_NOTE.test(n))];
}
/** The minus as `formatSigned` writes it, U+2212. */
export const points = (cents: number): string => `${cents < 0 ? '−' : ''}${(Math.abs(cents) / 100).toFixed(2)}`;
export const REROLL_HEADING = 'Model score, as on the cards';
/**
 * The re-roll plate's box. `Gain` is worked out from the two numbers as shown, so the box adds up; with no fitted table
 * only the rule's gain, hold and chance lines.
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
export const bonusText = (net: number, counted = true): string => (counted ? `Bonus ${formatSigned(Math.round(net * 100))}` : 'Bonus ?');

/** A row of the box: the label and the signed number, a row at nothing as `0.00`. */
export const bucketLine = (row: ModelRow): string => `${row.label} ${formatSigned(row.cents)}`;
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
export const imbueText = (bar: number, ability: string, short: boolean): string => (short || !ability ? `Imbue: ${bar}` : `Imbue: ${bar} ${ability}`);

/** Rough width in layout px of a plate holding these cells (measured on screen: 22 px of padding, about 10.5 px a character, 10 px a cell). */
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
    heroGrades: lettered ? call.plates.map((p) => p.grade) : undefined,
    heroTier: lettered ? call.plates.map((p) => p.heroTier ?? null) : undefined,
    rows: call.plates.map((p) => [...p.rows, ...p.notes]),
    signs: signed ? call.plates.map((p) => (p.score === null ? '?' : (p.sign ?? '?'))) : undefined,
    model: signed ? call.plates.map((p) => Object.fromEntries((p.model ?? []).map((row) => [row.label, row.cents / 100]))) : undefined,
    tie: call.tie ? call.plates[call.tie - 1].name : undefined,
    gain: call.gain ?? undefined,
    hold: call.hold ?? undefined,
    chance: call.chance ?? undefined,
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
