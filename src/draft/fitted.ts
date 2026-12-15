import type { BrawlInput } from '@app/src/brawl/types';
import { type Call, type Reads, ROW_KEYS } from './types.ts';

export interface Fitted {
  mean: number[];
  sd: number[];
  w: number[];
  card: Record<string, number>;
  heroCard: Record<string, number>;
  pair?: Record<string, number>;
}
export const CLOSE_PROB = 0.1;
const FIT_TIERS = [1, 2, 3, 4];
const FIT_ROUNDS = [1, 2, 3, 4, 5];
const FIT_REROLLS = 3;
export const FIT_INPUTS = ROW_KEYS.length + FIT_TIERS.length * FIT_ROUNDS.length + FIT_TIERS.length * FIT_REROLLS + 1;

export const PAIRED_FIT_INPUTS = FIT_INPUTS + 2;

export type ItemInfo = (id: number) => { tier: number; slot: string } | null;
export interface FitCard {
  key: string;
  x: number[];
  pairs?: string[];
}

export function cardsOf(r: Reads, ruled: Call, info: ItemInfo): FitCard[] | null {
  return readCards(r, ruled, info)?.cards ?? null;
}

function readCards(r: Reads, ruled: Call, info: ItemInfo): { cards: FitCard[]; tiers: number[] } | null {
  const out: FitCard[] = [];
  const tiers: number[] = [];
  for (const p of ruled.plates) {
    const it = p.itemId === null ? null : info(p.itemId);
    const nums = p.nums;
    if (p.itemId === null || !it || !nums) return null;
    const x = new Array<number>(FIT_INPUTS).fill(0);
    ROW_KEYS.forEach((k, i) => (x[i] = nums[k] ?? 0));
    let at = ROW_KEYS.length;
    const ti = FIT_TIERS.indexOf(it.tier);
    const ri = FIT_ROUNDS.indexOf(r.round);
    if (ti >= 0 && ri >= 0) x[at + ti * FIT_ROUNDS.length + ri] = 1;
    at += FIT_TIERS.length * FIT_ROUNDS.length;
    if (ti >= 0) x[at + ti * FIT_REROLLS + Math.min(2, Math.max(0, r.rerolls ?? 0))] = 1;
    at += FIT_TIERS.length * FIT_REROLLS;
    x[at] = r.owned.filter((id) => info(id)?.slot === it.slot).length;
    out.push({ key: `${p.itemId}:${p.enhanced ? 1 : 0}`, x });
    tiers.push(it.tier);
  }
  return out.length ? { cards: out, tiers } : null;
}

export function pairedCardsOf(r: Reads, ruled: Call, info: ItemInfo): FitCard[] | null {
  const read = readCards(r, ruled, info);
  if (!read || read.cards.length !== r.cards.length) return null;
  const { cards: base, tiers: tier } = read;
  const score = ruled.plates.map((p) => p.score);
  if (score.some((v) => v === null)) return null;
  const above = (v: number[], i: number): number => (v.length < 2 ? 0 : v[i] - Math.max(...v.filter((_, j) => j !== i)));
  return base.map((card, i) => ({
    key: card.key,
    x: [...card.x, above(tier, i), above(score as number[], i)],
    pairs: [...r.enemies.map((h) => `e${h}|${card.key}`), ...r.owned.map((id) => `o${id}|${card.key}`)],
  }));
}

export function fitCardsOf(m: Fitted, r: Reads, ruled: Call, info: ItemInfo): FitCard[] | null {
  return m.pair ? pairedCardsOf(r, ruled, info) : cardsOf(r, ruled, info);
}
export function utility(m: Fitted, hero: number, c: FitCard): number {
  let u = (m.heroCard[`${hero}|${c.key}`] ?? 0) + (m.card[c.key] ?? 0);
  if (m.pair && c.pairs) for (const k of c.pairs) u += m.pair[k] ?? 0;
  for (let j = 0; j < m.w.length; j++) if (m.sd[j] > 0) u += (m.w[j] * (c.x[j] - m.mean[j])) / m.sd[j];
  return u;
}
export function scoreSet(m: Fitted, hero: number, cards: FitCard[]): { u: number[]; p: number[] } {
  const u = cards.map((c) => utility(m, hero, c));
  const top = Math.max(...u);
  const e = u.map((v) => Math.exp(v - top));
  const z = e.reduce((a, b) => a + b, 0);
  return { u, p: e.map((v) => v / z) };
}

const CLOSE_NOTE = 'Close call with ';
export function rankCall(ruled: Call, u: number[], p: number[]): Call {
  const order = u.map((_, i) => i).sort((a, b) => u[b] - u[a] || a - b);
  const [first, second] = order;
  const take = ruled.reroll ? 0 : first + 1;
  const tie = take && second !== undefined && p[first] - p[second] <= CLOSE_PROB ? second + 1 : 0;
  return {
    ...ruled,
    plates: ruled.plates.map((pl, i) => {
      const notes = pl.notes.filter((n) => !n.startsWith(CLOSE_NOTE));
      if (tie && i === first) notes.unshift(CLOSE_NOTE + ruled.plates[second].name);
      if (tie && i === second) notes.unshift(CLOSE_NOTE + ruled.plates[first].name);
      return {
        ...pl,
        score: Math.round(u[i] * 100) / 100,
        rows: [`Kept by high-elo players: ${Math.round(p[i] * 100)}%`, `Rule score: ${(pl.score as number).toFixed(2)}, from the rows below`, ...pl.rows],
        notes,
        look: ruled.reroll ? 'other' : i === first || i + 1 === tie ? 'take' : 'other',
      };
    }),
    take,
    tie,
    call: ruled.reroll ? 're-roll' : `take ${ruled.plates[first].name}`,
  };
}

export interface ModelRow {
  label: string;
  cents: number;
}
export const TIER_INPUTS_END = ROW_KEYS.length + FIT_TIERS.length * FIT_ROUNDS.length + FIT_TIERS.length * FIT_REROLLS;
export interface PackedFit {
  ids: number[];
  w: number[];
  mean: number[];
  sd: number[];
  card: number[];
  hero: Record<string, number[]>;
  enemy?: Record<string, number[]>;
  owned?: Record<string, number[]>;
}
export const FIT_STEP = 1e4;
export const FIT_INPUT_STEP = 1e6;
export function roundFit<T extends Fitted>(m: T): T {
  const at = (step: number) => (v: number) => Math.round(v * step) / step;
  const each = (o: Record<string, number>): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const k of Object.keys(o)) out[k] = at(FIT_STEP)(o[k]);
    return out;
  };
  return {
    ...m,
    w: m.w.map(at(FIT_STEP)),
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
      .map(([key, v]) => [2 * (at.get(idOf(key)) as number) + (key.endsWith(':1') ? 1 : 0), Math.round(v * FIT_STEP)])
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
    for (const id of [...by.keys()].sort((a, b) => Number(a) - Number(b))) {
      const list = flat(by.get(id) as [string, number][]);
      if (list.length) out[id] = list;
    }
    return out;
  };
  const ints = (xs: number[], step: number): number[] => xs.map((v) => Math.round(v * step));
  return {
    ids,
    w: ints(m.w, FIT_STEP),
    mean: ints(m.mean, FIT_INPUT_STEP),
    sd: ints(m.sd, FIT_INPUT_STEP),
    card: flat(Object.entries(m.card)),
    hero: grouped(m.heroCard, ''),
    ...(m.pair ? { enemy: grouped(m.pair, 'e'), owned: grouped(m.pair, 'o') } : {}),
  };
}
export function unpackFit(p: PackedFit): Fitted {
  const read = (flat: number[], into: Record<string, number>, lead: string): void => {
    let n = 0;
    for (let i = 0; i + 1 < flat.length; i += 2) {
      n += flat[i];
      into[`${lead}${p.ids[n >> 1]}:${n & 1}`] = flat[i + 1] / FIT_STEP;
    }
  };
  const card: Record<string, number> = {};
  const heroCard: Record<string, number> = {};
  read(p.card, card, '');
  for (const h of Object.keys(p.hero)) read(p.hero[h], heroCard, `${h}|`);
  const floats = (xs: number[], step: number): number[] => xs.map((v) => v / step);
  const out: Fitted = { w: floats(p.w, FIT_STEP), mean: floats(p.mean, FIT_INPUT_STEP), sd: floats(p.sd, FIT_INPUT_STEP), card, heroCard };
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
