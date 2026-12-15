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

export interface Slot {
  tier: number;
  enhanced: boolean;
}

export interface Dealt extends Slot {
  id: number;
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
  const out: Pool = { ids: [], w: [], good: [], share: split ? bucket.good / (bucket.good + bucket.normal) : 0 };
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
  let wg = 0;
  let wn = 0;
  for (let i = 0; i < pool.ids.length; i++) {
    if (removed.includes(i)) continue;
    if (pool.good[i]) wg += pool.w[i];
    else wn += pool.w[i];
  }
  const share = wg > 0 && wn > 0 ? pool.share : wg > 0 ? 1 : 0;
  const g = wg > 0 ? share / wg : 0;
  const n = wn > 0 ? (1 - share) / wn : 0;
  const out = new Array<number>(pool.ids.length);
  for (let i = 0; i < pool.ids.length; i++) out[i] = removed.includes(i) ? 0 : pool.w[i] * (pool.good[i] ? g : n);
  return out;
}

class Deck {
  readonly pools = new Map<number, Pool>();
  readonly vals = new Map<number, [number[], number[]]>();
  readonly order = new Map<number, [number[], number[]]>();
  constructor(
    readonly ctx: DrawCtx,
    readonly excluded: Set<number>,
    readonly value: (id: number, enhanced: boolean) => number,
  ) {}
  pool(tier: number): Pool {
    let p = this.pools.get(tier);
    if (!p) {
      p = poolOf(this.ctx, tier, this.excluded);
      this.pools.set(tier, p);
      const v: [number[], number[]] = [p.ids.map((id) => this.value(id, false)), p.ids.map((id) => this.value(id, true))];
      this.vals.set(tier, v);
      const idx = p.ids.map((_, i) => i);
      this.order.set(tier, [[...idx].sort((a, b) => v[0][a] - v[0][b]), [...idx].sort((a, b) => v[1][a] - v[1][b])]);
    }
    return p;
  }
  score(tier: number, i: number, enhanced: boolean): number {
    this.pool(tier);
    return this.vals.get(tier)![enhanced ? 1 : 0][i];
  }
  index(tier: number, id: number): number {
    return this.pool(tier).ids.indexOf(id);
  }
}

function exactDeal(deck: Deck, slots: Slot[], gone: Map<number, number[]>, above: number): { chance: number; expected: number } | null {
  let chance = 0;
  let expected = 0;
  let any = false;
  const taken: number[] = slots.map(() => -1);
  const go = (k: number, p: number, best: number): void => {
    if (k === slots.length) {
      any = true;
      expected += p * best;
      if (best > above + 1e-9) chance += p;
      return;
    }
    const tier = slots[k].tier;
    const pool = deck.pool(tier);
    const removed = [...(gone.get(tier) ?? [])];
    for (let j = 0; j < k; j++) if (slots[j].tier === tier) removed.push(taken[j]);
    const ch = chances(pool, removed);
    const vals = deck.vals.get(tier)![slots[k].enhanced ? 1 : 0];
    for (let i = 0; i < ch.length; i++) {
      if (!(ch[i] > 0)) continue;
      taken[k] = i;
      go(k + 1, p * ch[i], Math.max(best, vals[i]));
    }
  };
  go(0, 1, -Infinity);
  return any ? { chance, expected } : null;
}

function slotsMean(deck: Deck, slots: Slot[], gone: Map<number, number[]>): number {
  const ch = slots.map((sl) => chances(deck.pool(sl.tier), gone.get(sl.tier) ?? []));
  const lists = slots.map((sl) => deck.order.get(sl.tier)![sl.enhanced ? 1 : 0]);
  const vals = slots.map((sl) => deck.vals.get(sl.tier)![sl.enhanced ? 1 : 0]);
  const at = slots.map(() => 0);
  const F = slots.map(() => 0);
  let prev = 0;
  let mean = 0;
  for (;;) {
    let v = Infinity;
    for (let j = 0; j < slots.length; j++) if (at[j] < lists[j].length) v = Math.min(v, vals[j][lists[j][at[j]]]);
    if (v === Infinity) break;
    let G = 1;
    for (let j = 0; j < slots.length; j++) {
      while (at[j] < lists[j].length && vals[j][lists[j][at[j]]] <= v) F[j] += ch[j][lists[j][at[j]++]];
      G *= F[j];
    }
    mean += v * (G - prev);
    prev = G;
  }
  return prev > 0 ? mean / prev : NaN;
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
  const ch = chances(pool, removed);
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

function dealFrom(deck: Deck, slots: Slot[], rnd: () => number): { tier: number; i: number; enhanced: boolean }[] | null {
  const out: { tier: number; i: number; enhanced: boolean }[] = [];
  for (const sl of slots) {
    const removed = out.filter((d) => d.tier === sl.tier).map((d) => d.i);
    const i = pick(deck.pool(sl.tier), removed, rnd);
    if (i < 0) return null;
    out.push({ tier: sl.tier, i, enhanced: sl.enhanced });
  }
  return out;
}

export function redraws(ctx: DrawCtx, cards: Dealt[], owned: number[], n: number, rnd: () => number): Dealt[][] {
  const deck = new Deck(ctx, new Set([...owned, ...cards.map((c) => c.id)]), () => 0);
  const slots = cards.map((c) => ({ tier: c.tier, enhanced: c.enhanced }));
  const out: Dealt[][] = [];
  for (let k = 0; k < n; k++) {
    const set = dealFrom(deck, slots, rnd);
    if (set) out.push(set.map((d) => ({ id: deck.pool(d.tier).ids[d.i], tier: d.tier, enhanced: d.enhanced })));
  }
  return out;
}

function roundRules(rules: DrawRules, round: number): DrawRound | null {
  return rules.rounds[Math.min(Math.max(1, round), rules.rounds.length) - 1] ?? null;
}

function freshSlots(r: DrawRound, set: number, rnd: () => number): Slot[] {
  const tiers = r.sets[set];
  return [0, 1, 2].map(() => ({ tier: rnd() < (r.rarePerCard[set] ?? 0) ? tiers.rare : tiers.normal, enhanced: rnd() < r.enhancedPerCard }));
}

export const HOLD_DEALS = 600;

export interface RerollOdds {
  chance: number;
  expected: number;
  hold: number;
}

export function rerollOdds(
  ctx: DrawCtx,
  round: number,
  set: number,
  cards: Dealt[],
  owned: number[],
  value: (id: number, enhanced: boolean) => number,
  best: number,
): RerollOdds | null {
  const r = roundRules(ctx.rules, round);
  if (!r || !r.sets[set] || !cards.length) return null;
  const deck = new Deck(ctx, new Set(owned), value);
  const gone = new Map<number, number[]>();
  for (const c of cards) {
    const i = deck.index(c.tier, c.id);
    if (i >= 0) gone.set(c.tier, [...(gone.get(c.tier) ?? []), i]);
  }
  const now = exactDeal(
    deck,
    cards.map((c) => ({ tier: c.tier, enhanced: c.enhanced })),
    gone,
    best,
  );
  if (!now) return null;
  let hold = 0;
  for (let j = r.sets.length - 1; j > set; j--) {
    const rnd = seeded(round * 31 + j * 7 + 1);
    let sum = 0;
    let n = 0;
    for (let m = 0; m < HOLD_DEALS; m++) {
      const slots = freshSlots(r, j, rnd);
      const later = dealFrom(deck, slots, rnd);
      if (!later) continue;
      const s = Math.max(...later.map((d) => deck.score(d.tier, d.i, d.enhanced)));
      const out = new Map<number, number[]>();
      for (const d of later) out.set(d.tier, [...(out.get(d.tier) ?? []), d.i]);
      const e = slotsMean(deck, slots, out);
      sum += Number.isNaN(e) ? hold : Math.max(e - s, hold);
      n++;
    }
    if (n) hold = sum / n;
  }
  return { chance: now.chance, expected: now.expected, hold };
}
