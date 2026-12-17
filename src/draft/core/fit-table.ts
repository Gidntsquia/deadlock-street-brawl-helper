import type { BrawlInput } from '@app/src/brawl/types';
import { type Fitted, type Reads, ROW_KEYS, type Ruled } from './types.ts';

const FIT_TIERS = [1, 2, 3, 4];
const FIT_ROUNDS = [1, 2, 3, 4, 5];
const FIT_REROLLS = 3;
export const FIT_INPUTS = ROW_KEYS.length + FIT_TIERS.length * FIT_ROUNDS.length + FIT_TIERS.length * FIT_REROLLS + 1;

const CHOICES = [2, 3];
const ABOVE_THE_OTHERS = ['tier', 'rule score'];
const ENHANCED_OWNED = ['times the tier', 'on an enhanced card'];
export const PAIRED_FIT_INPUTS = FIT_INPUTS + ABOVE_THE_OTHERS.length + CHOICES.length + ENHANCED_OWNED.length;

export type ItemInfo = (id: number) => { tier: number; slot: string } | null;
export interface FitCard {
  key: string;
  inputs: number[];
  pairs?: string[];
}

function baseInputs(r: Reads, nums: Record<string, number>, item: { tier: number; slot: string }, info: ItemInfo): number[] {
  const inputs = new Array<number>(FIT_INPUTS).fill(0);
  ROW_KEYS.forEach((k, i) => (inputs[i] = nums[k] ?? 0));
  const tier = FIT_TIERS.indexOf(item.tier);
  const round = FIT_ROUNDS.indexOf(r.round);
  const byRound = ROW_KEYS.length;
  const byRerolls = byRound + FIT_TIERS.length * FIT_ROUNDS.length;
  const ownedInSlot = byRerolls + FIT_TIERS.length * FIT_REROLLS;
  if (tier >= 0 && round >= 0) inputs[byRound + tier * FIT_ROUNDS.length + round] = 1;
  if (tier >= 0) inputs[byRerolls + tier * FIT_REROLLS + Math.min(2, Math.max(0, r.rerolls ?? 0))] = 1;
  inputs[ownedInSlot] = r.owned.filter((id) => info(id)?.slot === item.slot).length;
  return inputs;
}

const pairsOf = (r: Reads, key: string): string[] => [...r.enemies.map((h) => `e${h}|${key}`), ...r.owned.map((id) => `o${id}|${key}`)];
export function above(values: number[], i: number): number {
  if (values.length < 2) return 0;
  let top = -Infinity;
  for (let j = 0; j < values.length; j++) if (j !== i && values[j] > top) top = values[j];
  return values[i] - top;
}

export function fitCardsOf(r: Reads, ruled: Ruled, info: ItemInfo): FitCard[] | null {
  if (ruled.plates.length !== r.cards.length) return null;
  const read: { key: string; base: number[]; tier: number; score: number; enhanced: boolean }[] = [];
  for (const p of ruled.plates) {
    const item = p.itemId === null ? null : info(p.itemId);
    if (p.itemId === null || !item || !p.nums || p.score === null) return null;
    read.push({ key: `${p.itemId}:${p.enhanced ? 1 : 0}`, base: baseInputs(r, p.nums, item, info), tier: item.tier, score: p.score, enhanced: p.enhanced });
  }
  const tiers = read.map((card) => card.tier);
  const scores = read.map((card) => card.score);
  const enhancedOwned = r.ownedEnhanced?.length ?? 0;
  return read.map((card, i) => ({
    key: card.key,
    inputs: [
      ...card.base,
      above(tiers, i),
      above(scores, i),
      ...CHOICES.map((c) => (r.choice === c ? card.tier : 0)),
      enhancedOwned * card.tier,
      card.enhanced ? enhancedOwned : 0,
    ],
    pairs: pairsOf(r, card.key),
  }));
}

function leadOf(m: Fitted, hero: number, c: FitCard): number {
  let u = (m.heroCard[`${hero}|${c.key}`] ?? 0) + (m.card[c.key] ?? 0);
  if (m.pair && c.pairs) for (const k of c.pairs) u += m.pair[k] ?? 0;
  return u;
}
const term = (m: Fitted, j: number, value: number): number => (m.sd[j] > 0 ? (m.weights[j] * (value - m.mean[j])) / m.sd[j] : 0);
export function utility(m: Fitted, hero: number, c: FitCard): number {
  let u = leadOf(m, hero, c);
  for (let j = 0; j < m.weights.length; j++) u += term(m, j, c.inputs[j]);
  return u;
}

const SET_INPUTS = [ROW_KEYS.indexOf('fit'), ROW_KEYS.indexOf('beats'), FIT_INPUTS, FIT_INPUTS + 1];
export interface SetInputs {
  fit: number;
  beats: number;
  tierAbove: number;
  scoreAbove: number;
}
export interface CardTerms {
  lead: number;
  terms: number[];
}
export const termsOf = (m: Fitted, hero: number, alone: FitCard): CardTerms => ({
  lead: leadOf(m, hero, alone),
  terms: m.weights.map((_, j) => term(m, j, alone.inputs[j])),
});
export function utilityIn(m: Fitted, card: CardTerms, set: SetInputs): number {
  const { terms } = card;
  const values = [set.fit, set.beats, set.tierAbove, set.scoreAbove];
  let u = card.lead;
  let from = 0;
  for (let k = 0; k < SET_INPUTS.length; k++) {
    const at = Math.min(SET_INPUTS[k], terms.length);
    for (let j = from; j < at; j++) u += terms[j];
    if (at < terms.length) u += term(m, at, values[k]);
    from = at + 1;
  }
  for (let j = from; j < terms.length; j++) u += terms[j];
  return u;
}
export function scoreSet(m: Fitted, hero: number, cards: FitCard[]): { utility: number[]; share: number[] } {
  const utilities = cards.map((c) => utility(m, hero, c));
  const top = Math.max(...utilities);
  const odds = utilities.map((v) => Math.exp(v - top));
  const sum = odds.reduce((a, b) => a + b, 0);
  return { utility: utilities, share: odds.map((v) => v / sum) };
}

export interface PackedFit {
  ids: number[];
  w: number[];
  mean: number[];
  sd: number[];
  card: number[];
  hero: Record<string, number[]>;
  enemy?: Record<string, number[]>;
  owned?: Record<string, number[]>;
  keep?: number[][];
}
const FIT_STEP = 1e4;
const KEEP_SETS = 2;
export const FIT_TERM_STEP = 100;
const FIT_INPUT_STEP = 1e6;
export function roundFit<T extends Fitted>(m: T): T {
  const at = (step: number) => (v: number) => Math.round(v * step) / step;
  const each = (o: Record<string, number>): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const k of Object.keys(o)) out[k] = at(FIT_TERM_STEP)(o[k]);
    return out;
  };
  return {
    ...m,
    weights: m.weights.map(at(FIT_STEP)),
    mean: m.mean.map(at(FIT_INPUT_STEP)),
    sd: m.sd.map(at(FIT_INPUT_STEP)),
    card: each(m.card),
    heroCard: each(m.heroCard),
    ...(m.pair ? { pair: each(m.pair) } : {}),
  };
}
export function packFit(m: Fitted): PackedFit {
  const idOf = (key: string): number => Number(key.split(':')[0]);
  const keys = [m.heroCard, m.pair ?? {}].flatMap((o) => Object.keys(o).map((k) => k.split('|')[1]));
  const ids = [...new Set([...Object.keys(m.card), ...keys].map(idOf))].sort((a, b) => a - b);
  const at = new Map(ids.map((id, i) => [id, i]));
  const flat = (rows: [string, number][]): number[] => {
    const list = rows
      .map(([key, v]) => [2 * (at.get(idOf(key)) ?? ids.length) + (key.endsWith(':1') ? 1 : 0), Math.round(v * FIT_TERM_STEP)])
      .filter(([, v]) => v !== 0)
      .sort((a, b) => a[0] - b[0]);
    const out: number[] = [];
    let was = 0;
    for (const [n, v] of list) {
      out.push(n - was, v);
      was = n;
    }
    return out;
  };
  const grouped = (o: Record<string, number>, lead: string): Record<string, number[]> => {
    const by = new Map<string, [string, number][]>();
    for (const k of Object.keys(o)) {
      if (!k.startsWith(lead)) continue;
      const [id, key] = k.slice(lead.length).split('|');
      by.set(id, [...(by.get(id) ?? []), [key, o[k]]]);
    }
    const out: Record<string, number[]> = {};
    for (const [id, rows] of [...by.entries()].sort((a, b) => Number(a[0]) - Number(b[0]))) {
      const list = flat(rows);
      if (list.length) out[id] = list;
    }
    return out;
  };
  const ints = (xs: number[], step: number): number[] => xs.map((v) => Math.round(v * step));
  return {
    ids,
    w: ints(m.weights, FIT_STEP),
    mean: ints(m.mean, FIT_INPUT_STEP),
    sd: ints(m.sd, FIT_INPUT_STEP),
    card: flat(Object.entries(m.card)),
    hero: grouped(m.heroCard, ''),
    ...(m.pair ? { enemy: grouped(m.pair, 'e'), owned: grouped(m.pair, 'o') } : {}),
    ...(m.keep ? { keep: m.keep.map((row) => ints(row, FIT_STEP)) } : {}),
  };
}
export function unpackFit(p: PackedFit): Fitted {
  const read = (flat: number[], into: Record<string, number>, lead: string): void => {
    let n = 0;
    for (let i = 0; i + 1 < flat.length; i += 2) {
      n += flat[i];
      into[`${lead}${p.ids[n >> 1]}:${n & 1}`] = flat[i + 1] / FIT_TERM_STEP;
    }
  };
  const card: Record<string, number> = {};
  const heroCard: Record<string, number> = {};
  read(p.card, card, '');
  for (const h of Object.keys(p.hero)) read(p.hero[h], heroCard, `${h}|`);
  const floats = (xs: number[], step: number): number[] => xs.map((v) => v / step);
  const out: Fitted = { weights: floats(p.w, FIT_STEP), mean: floats(p.mean, FIT_INPUT_STEP), sd: floats(p.sd, FIT_INPUT_STEP), card, heroCard };
  if (p.keep) {
    if (!p.keep.length || p.keep.some((row) => row.length < KEEP_SETS || row.some((v) => !Number.isFinite(v))))
      throw new Error('the pick table has a keep row without a value for each of sets 1 and 2');
    out.keep = p.keep.map((row) => floats(row, FIT_STEP));
  }
  if (p.enemy || p.owned) {
    out.pair = {};
    for (const [lead, by] of [
      ['e', p.enemy ?? {}],
      ['o', p.owned ?? {}],
    ] as const)
      for (const id of Object.keys(by)) read(by[id], out.pair, `${lead}${id}|`);
  }
  return out;
}

const infos = new WeakMap<object, ItemInfo>();
export function infoFor(input: BrawlInput): ItemInfo {
  let f = infos.get(input.items);
  if (!f) {
    const m = new Map(input.items.map((i) => [i.id, { tier: i.item_tier, slot: String(i.item_slot_type ?? '') }]));
    f = (id) => m.get(id) ?? null;
    infos.set(input.items, f);
  }
  return f;
}
