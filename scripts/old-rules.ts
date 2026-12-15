import { formatSigned, type BreakdownRow } from '@app/src/brawl/breakdown';
import type { BrawlInput } from '@app/src/brawl/types';
import { callOn, explained, modelPlate, unexplained, type Shown } from '../src/draft/call.ts';
import {
  fitCardsOf,
  infoFor,
  rankCall,
  scoreSet,
  TIER_INPUTS_END,
  utility,
  type FitCard,
  type Fitted,
  type ItemInfo,
  type ModelRow,
} from '../src/draft/fitted.ts';
import { freshDraw } from '../src/draft/reroll.ts';
import {
  addBonus,
  bestOf,
  callOf,
  closeCall,
  engineRows,
  enhancedBeats,
  finishPlate,
  fitShares,
  markTake,
  NO_REROLL,
  rankedOf,
  ruleCall,
  rowTexts,
  shrunkRate,
  startDraft,
  type Draft,
  type Ranked,
  type RerollCall,
} from '../src/draft/rule.ts';
import { unbackedPopularity, winTable } from '../src/draft/scoring.ts';
import { REROLL_CHANCE } from '../src/draft/reroll.ts';
import { draftGroupOf, HERO_INPUTS, heroTiersOf, termOf, type DraftGroup, type HeroTier } from '../src/draft/tiers.ts';
import { ROW_KEYS, type Call, type Extras, type Plate, type Reads, type RowKey } from '../src/draft/types.ts';

export type Rules = 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14;
export const CURRENT_RULES: Rules = 14;

const ENHANCED_WINS_MIN = 200;

function belowAverageRow(input: BrawlInput, p: Plate, ro: Ranked, parts: BreakdownRow[]): number {
  const win = winTable(input).rows.get(ro.item.id);
  if (!win) return 0;
  let k = parts.findIndex((row) => row.label === 'Win rate');
  const winCents = Math.round(win.delta * 100);
  (p.nums as Record<RowKey, number>).winLift += win.delta;
  if (winCents) {
    const row = { label: `Wins below ${input.hero.name} average`, cents: (k < 0 ? 0 : parts[k].cents) + winCents };
    if (k < 0) parts.unshift(row);
    else parts[k] = row;
    k = Math.max(0, k);
    p.score = (Math.round((p.score as number) * 100) + winCents) / 100;
  }
  parts.splice(k < 0 ? 0 : k + 1, 0, { label: `${win.matches} matches on ${input.hero.name}`, cents: NaN });
  return winCents;
}

function unbackedRow(input: BrawlInput, p: Plate, ro: Ranked): number {
  const lackCents = Math.round(unbackedPopularity(input, ro.item.id) * 100);
  if (lackCents) {
    (p.nums as Record<RowKey, number>).unbacked -= lackCents / 100;
    p.score = (Math.round((p.score as number) * 100) - lackCents) / 100;
    p.rows.push(`Popularity not backed by wins or kit ${formatSigned(-lackCents)}`);
  }
  return lackCents;
}

function rawRate(input: BrawlInput): ((p: Plate) => number | null) | null {
  const es = input.analytics.enhanced_stats;
  if (!es) return null;
  return (p) => {
    const row = (p.enhanced ? es.only : es.plain)?.find((x) => x.item_id === p.itemId);
    return row && row.matches >= ENHANCED_WINS_MIN ? row.wins / row.matches : null;
  };
}

function engineReroll(d: Draft, moved: boolean, poolBest: number): RerollCall {
  if (d.unsure) return NO_REROLL;
  const cons = d.advice?.considered?.find((c) => c.set === d.at);
  if (!cons) return { ...NO_REROLL, reroll: !!d.advice?.reroll };
  if (!moved) return { ...NO_REROLL, reroll: !!d.advice?.reroll, gain: cons.gain, hold: cons.holdValue };
  const gain = cons.expectedBest - poolBest;
  return { ...NO_REROLL, reroll: gain > 0 && gain > cons.holdValue, gain, hold: cons.holdValue };
}

function drawReroll(d: Draft, pool: Map<Plate, number>, poolBest: number, draw: Extras['draw']): RerollCall {
  const scored = d.plates.filter((p) => pool.has(p));
  if (d.unsure || (d.r.rerolls ?? 0) <= 0 || scored.length !== d.plates.length) return NO_REROLL;
  const { input, r } = d;
  const move = (id: number): number => (winTable(input).rows.get(id)?.delta ?? 0) - unbackedPopularity(input, id);
  const cards = scored.map((p) => ({ id: p.itemId as number, enhanced: p.enhanced }));
  const odds = freshDraw(input, { round: r.round, set: d.at, cards, owned: r.owned, enemies: r.enemies }, poolBest, move, draw ?? undefined);
  if (!odds) return NO_REROLL;
  const gain = odds.expected - poolBest;
  for (const p of d.plates) p.notes.unshift(`Better card on a re-roll: ${Math.round(odds.chance * 100)}%`);
  return { reroll: odds.chance > REROLL_CHANCE && gain > odds.hold, gain, hold: odds.hold, chance: odds.chance, expected: odds.expected };
}

function earlyRuleCall(rules: 5 | 6 | 7, input: BrawlInput, grades: Map<number, string>, r: Reads, extras: Extras): Call {
  const d = startDraft(input, grades, r);
  if (d.plates.every((p) => p.itemId === null)) return callOf(d.plates, 0, 0, NO_REROLL, -Infinity);
  const fit = fitShares(r, extras.model, d.plates);
  const pool = new Map<Plate, number>();
  let moved = false;
  for (const p of d.plates) {
    const ro = rankedOf(d, p);
    if (!ro) continue;
    const parts = engineRows(p, ro);
    const winCents = rules === 7 ? belowAverageRow(input, p, ro, parts) : 0;
    p.rows = rowTexts(parts);
    const lackCents = unbackedRow(input, p, ro);
    const cands = addBonus(d, p, ro);
    finishPlate(p, fit, cands);
    if (winCents || lackCents || p.bonus) moved = true;
    pool.set(p, ro.score - ro.parts.synergy - ro.parts.counter - ro.parts.upgrade + (p.bonus ?? 0) - lackCents / 100 + winCents / 100);
  }
  const rate = rules === 5 || d.unsure ? null : rules === 6 ? rawRate(input) : shrunkRate(input);
  if (rate && enhancedBeats(d.plates, pool, rate)) moved = true;
  const { best, poolBest } = bestOf(d, pool);
  const rc = rules === 7 ? drawReroll(d, pool, poolBest, extras.draw) : engineReroll(d, moved, poolBest);
  const take = markTake(d, best, rc.reroll);
  const tie = take && !d.unsure && rules === 7 ? closeCall(d.plates, take) : 0;
  return callOf(d.plates, take, tie, rc, poolBest);
}

export function ruleCallAs(rules: Rules, input: BrawlInput, grades: Map<number, string>, r: Reads, extras: Extras = {}): Call {
  return rules >= 8 ? ruleCall(input, grades, r, extras) : earlyRuleCall(rules as 5 | 6 | 7, input, grades, r, extras);
}

function explainedAs(rules: 11 | 12, s: Shown, call: Call): Call {
  const tiers = rules === 12 ? heroTiersOf(s.input, s.m) : null;
  return {
    ...call,
    plates: call.plates.map((pl, i) => {
      const t = tiers ? (tiers.get(pl.itemId as number) ?? { grade: '-', h: 0 }) : null;
      const c = s.cards[i];
      const model = t ? heroRows(s.m, s.r.hero, c, { ...t, name: s.input.hero.name }, s.u[i]) : modelRows(s.m, s.r.hero, c, s.input.hero.name, s.u[i]);
      const lines = model.map((row, k) => `${row.label}${t && k === 0 ? ':' : ''} ${formatSigned(row.cents)}`);
      const letter = t ? { grade: t.grade, general: pl.grade, heroTier: (Math.round(t.h * 100) + 0) / 100 } : {};
      return modelPlate(s, i, pl, { letter, model, lines });
    }),
  };
}
function withoutLetters(call: Call): Call {
  return { ...call, plates: call.plates.map(({ general, ...pl }) => ({ ...pl, grade: general as string })) };
}

interface Side {
  input: BrawlInput;
  grades: Map<number, string>;
  r: Reads;
  extras: Extras;
}
export function callOnAs(rules: Rules, side: Side, ruled: Call): Call {
  const { input, grades, r, extras } = side;
  if (rules >= 14) return callOn(input, grades, r, extras, ruled);
  if (rules < 11) return (rules >= 9 && extras.fitted ? callFitted(extras.fitted, r, ruled, infoFor(input)) : null) ?? ruled;
  const m = extras.fitted;
  const cards = m ? fitCardsOf(m, r, ruled, infoFor(input)) : null;
  if (!m || !cards) return rules === 11 ? withoutLetters(unexplained(ruled, input, null)) : unexplained(ruled, input, m);
  const { u, p } = scoreSet(m, r.hero, cards);
  const s = { input, m, r, cards, u, p };
  return rules === 13 ? explained(s, rankCall(ruled, u, p)) : explainedAs(rules as 11 | 12, s, rankCall(ruled, u, p));
}

export const callForAs = (rules: Rules, input: BrawlInput, grades: Map<number, string>, r: Reads, extras: Extras = {}): Call =>
  callOnAs(rules, { input, grades, r, extras }, ruleCallAs(rules, input, grades, r, extras));

export function callFitted(m: Fitted, r: Reads, ruled: Call, info: ItemInfo): Call | null {
  const cards = fitCardsOf(m, r, ruled, info);
  if (!cards) return null;
  const { u, p } = scoreSet(m, r.hero, cards);
  return rankCall(ruled, u, p);
}

type ModelGroup = 'tier' | 'enh' | 'pop' | 'win' | 'enemy' | 'items' | 'fit' | 'picks' | 'other';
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

export function heroRows(m: Fitted, hero: number, c: FitCard, t: HeroTier & { name: string }, u = utility(m, hero, c)): ModelRow[] {
  const sum: Record<DraftGroup, number> = { enh: 0, enemy: 0, items: 0, fit: 0, round: 0, other: 0 };
  const plain = c.key.replace(/:1$/, ':0');
  const at = (key: string): number => (m.heroCard[`${hero}|${key}`] ?? 0) + (m.card[key] ?? 0);
  sum.enh = at(c.key) - at(plain);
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
  const first: ModelRow = { label: `${t.name} tier ${t.grade}`, cents: Math.round(t.h * 100) + 0 };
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
