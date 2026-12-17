import type { BrawlInput } from '@app/src/brawl/types';
import DRAW_RULES from '../../../data/draw-rules.json';
import { basesOf } from './scoring.ts';
import type { Steps } from './slices.ts';

export interface DrawRound {
  sets: { normal: number; rare: number; rareWeight: number | null }[];
  rareCount: Record<string, number>;
  enhancedCount: Record<string, number>;
  rarePerCard: number[];
  enhancedPerCard: number;
}

export interface DrawRules {
  players: number;
  rounds: DrawRound[];
  buckets: Record<string, { good: number; normal: number; threshold: number | null }>;
  weights: Record<string, number>;
  counters: Record<string, Record<string, number>>;
  good: Record<string, number[]>;
}

export interface DrawCtx {
  rules: DrawRules;
  items: { id: number; tier: number }[];
  hero: number;
  enemies: number[];
}

export interface Dealt {
  id: number;
  tier: number;
  enhanced: boolean;
}

function itemWeight(ctx: DrawCtx, id: number): number {
  let w = ctx.rules.weights[String(id)] ?? 1;
  for (const e of ctx.enemies) w *= ctx.rules.counters[String(e)]?.[String(id)] ?? 1;
  return w;
}

interface Pool {
  ids: number[];
  w: number[];
  good: boolean[];
  share: number;
  chances: Map<number, number[]>;
}

const goodCache = new WeakMap<DrawRules, Map<string, Set<number>>>();
function goodSet(rules: DrawRules, hero: number): Set<number> {
  let byHero = goodCache.get(rules);
  if (!byHero) goodCache.set(rules, (byHero = new Map()));
  let s = byHero.get(String(hero));
  if (!s) byHero.set(String(hero), (s = new Set(rules.good[String(hero)] ?? [])));
  return s;
}

function poolOf(ctx: DrawCtx, tier: number, excluded: Set<number>): Pool {
  const bucket = ctx.rules.buckets[String(tier)];
  const split = !!bucket && bucket.threshold !== null && bucket.good + bucket.normal > 0;
  const good = goodSet(ctx.rules, ctx.hero);
  const out: Pool = { ids: [], w: [], good: [], share: split ? bucket.good / (bucket.good + bucket.normal) : 0, chances: new Map() };
  for (const it of ctx.items) {
    if (it.tier !== tier || excluded.has(it.id)) continue;
    const w = itemWeight(ctx, it.id);
    if (!(w > 0)) continue;
    out.ids.push(it.id);
    out.w.push(w);
    out.good.push(split && good.has(it.id));
  }
  return out;
}

function chances(pool: Pool, removed: number[]): number[] {
  const gone = pool.ids.map((_, i) => removed.includes(i));
  let wg = 0;
  let wn = 0;
  for (let i = 0; i < pool.ids.length; i++) {
    if (gone[i]) continue;
    if (pool.good[i]) wg += pool.w[i];
    else wn += pool.w[i];
  }
  const share = wg > 0 && wn > 0 ? pool.share : wg > 0 ? 1 : 0;
  const g = wg > 0 ? share / wg : 0;
  const n = wn > 0 ? (1 - share) / wn : 0;
  return pool.ids.map((_, i) => (gone[i] ? 0 : pool.w[i] * (pool.good[i] ? g : n)));
}

function chancesLeft(pool: Pool, removed: number[]): number[] {
  if (removed.length > 1) return chances(pool, removed);
  const key = removed.length ? removed[0] : -1;
  let made = pool.chances.get(key);
  if (!made) pool.chances.set(key, (made = chances(pool, removed)));
  return made;
}

function pools(ctx: DrawCtx, excluded: Set<number>): (tier: number) => Pool {
  const made = new Map<number, Pool>();
  return (tier) => {
    let p = made.get(tier);
    if (!p) made.set(tier, (p = poolOf(ctx, tier, excluded)));
    return p;
  };
}

export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(pool: Pool, removed: number[], rnd: () => number): number {
  const ch = chancesLeft(pool, removed);
  let x = rnd();
  let last = -1;
  for (let i = 0; i < ch.length; i++) {
    if (!(ch[i] > 0)) continue;
    last = i;
    x -= ch[i];
    if (x < 0) return i;
  }
  return last;
}

export function* redrawSteps(ctx: DrawCtx, cards: Dealt[], owned: number[], n: number, rnd: () => number): Steps<Dealt[][]> {
  const pool = pools(ctx, new Set([...owned, ...cards.map((c) => c.id)]));
  const out: Dealt[][] = [];
  for (let k = 0; k < n; k++) {
    const set: Dealt[] = [];
    const taken: { tier: number; i: number }[] = [];
    for (const c of cards) {
      const from = pool(c.tier);
      const removed: number[] = [];
      for (const d of taken) if (d.tier === c.tier) removed.push(d.i);
      const i = pick(from, removed, rnd);
      if (i < 0) break;
      taken.push({ tier: c.tier, i });
      set.push({ id: from.ids[i], tier: c.tier, enhanced: c.enhanced });
    }
    if (set.length === cards.length) out.push(set);
    yield;
  }
  return out;
}

export function drawCtx(input: BrawlInput, enemies: number[], rules: DrawRules = DRAW_RULES as DrawRules): DrawCtx {
  const items = [...basesOf(input).values()].map((b) => ({ id: b.item.id, tier: b.item.item_tier }));
  return { rules, items, hero: input.hero.id, enemies };
}
