// The game's item draft draw, as data/draw-rules.json gives it (`npm run extract` reads it from the game's
// generic_data.vdata_c and heroes.vdata_c). Pure and tested; every number comes from the table, and nothing here
// names a hero or an item.
//
// How the game deals one card: the card is rare (its set's rare tier) or normal (the set's normal tier), and
// enhanced or not, each with the round's chance per card. In tiers 1 to 4 the card then comes from the Good bucket
// (the items the hero picks more often than the tier's threshold) or the Normal bucket, by the tier's shares; in
// tier 5 there is no split. Within a bucket an item's chance follows its weight (1 unless the table says otherwise,
// times the counter weight of each enemy hero that has one for it). The 3 cards of a set are distinct, and owned
// items and items of weight 0 are never dealt. A re-roll deals 3 new cards with each slot's rarity and enhanced
// state kept, leaving out the 3 cards it replaces.

export interface DrawRound {
  /** The round's three sets: tier of a normal card, tier of a rare card, the set's weight in the round's rare cards (null: even). */
  sets: { normal: number; rare: number; rareWeight: number | null }[];
  /** Weights over how many rare (enhanced) cards one team gets in the round, by count. */
  rareCount: Record<string, number>;
  enhancedCount: Record<string, number>;
  /** Chance that one card of each set is rare, and that one card is enhanced: the counts spread over the team's cards. */
  rarePerCard: number[];
  enhancedPerCard: number;
}

export interface DrawRules {
  /** Players a side: a team's rare and enhanced counts are spread over its players' cards. */
  players: number;
  rounds: DrawRound[];
  /** By tier: shares of the Good and Normal buckets, and the pick rate (percent) an item needs to be Good; null: no split. */
  buckets: Record<string, { good: number; normal: number; threshold: number | null }>;
  /** Item id -> draw weight, for the items whose weight is not 1. */
  weights: Record<string, number>;
  /** Enemy hero id -> item id -> what that hero on the other team multiplies the item's weight by. */
  counters: Record<string, Record<string, number>>;
  /** Hero id -> the items above their tier's threshold in some phase of the hero's popular items. */
  good: Record<string, number[]>;
}

/** What one draw is for: the table, the draftable items with their tiers, the hero and the enemy heroes. */
export interface DrawCtx {
  rules: DrawRules;
  items: { id: number; tier: number }[];
  hero: number;
  enemies: number[];
}

/** One slot of a set: the tier its card comes from and whether the card is enhanced. */
export interface Slot {
  tier: number;
  enhanced: boolean;
}

/** One card dealt. */
export interface Dealt extends Slot {
  id: number;
}

/** An item's draw weight for this hero against these enemies. */
export function itemWeight(ctx: DrawCtx, id: number): number {
  let w = ctx.rules.weights[String(id)] ?? 1;
  for (const e of ctx.enemies) w *= ctx.rules.counters[String(e)]?.[String(id)] ?? 1;
  return w;
}

interface Pool {
  ids: number[];
  w: number[];
  good: boolean[];
  /** The Good bucket's share when both buckets have items. */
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

/** The items one slot of `tier` can deal: not excluded, weight above 0, each marked Good or Normal. */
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

/** Each item's chance on one slot of the pool with the items at `removed` (indexes into the pool) gone. */
function chances(pool: Pool, removed: number[]): number[] {
  let wg = 0;
  let wn = 0;
  for (let i = 0; i < pool.ids.length; i++) {
    if (removed.includes(i)) continue;
    if (pool.good[i]) wg += pool.w[i];
    else wn += pool.w[i];
  }
  // a bucket with nothing left in it hands its share to the other
  const share = wg > 0 && wn > 0 ? pool.share : wg > 0 ? 1 : 0;
  const g = wg > 0 ? share / wg : 0;
  const n = wn > 0 ? (1 - share) / wn : 0;
  const out = new Array<number>(pool.ids.length);
  for (let i = 0; i < pool.ids.length; i++) out[i] = removed.includes(i) ? 0 : pool.w[i] * (pool.good[i] ? g : n);
  return out;
}

/** Pools by tier with the excluded items left out, and every card's score in them, made once per call. */
class Deck {
  readonly pools = new Map<number, Pool>();
  /** tier -> [plain scores, enhanced scores], by pool index. */
  readonly vals = new Map<number, [number[], number[]]>();
  /** tier -> [plain, enhanced] pool indexes sorted by score, low to high. */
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

/**
 * Every way a set of these slots can be dealt (cards distinct, the deck's excluded items and the pool indexes in
 * `gone` left out): the chance that the best card scores above `above`, and the expected best card.
 */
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
    // the cards dealt to the earlier slots of the same tier are gone from this slot's pool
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

/** The expected best of one card per slot, each slot dealt on its own (cards may repeat): fast, for the hold value's many deals. */
function slotsMean(deck: Deck, slots: Slot[], gone: Map<number, number[]>): number {
  const ch = slots.map((sl) => chances(deck.pool(sl.tier), gone.get(sl.tier) ?? []));
  const lists = slots.map((sl) => deck.order.get(sl.tier)![sl.enhanced ? 1 : 0]);
  const vals = slots.map((sl) => deck.vals.get(sl.tier)![sl.enhanced ? 1 : 0]);
  const at = slots.map(() => 0);
  const F = slots.map(() => 0);
  let prev = 0;
  let mean = 0;
  for (;;) {
    // the next lowest score among the slots' lists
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

/** A seeded random number source in [0, 1): the same seed gives the same numbers. */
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

/** One deal of these slots from the deck: distinct cards; null when a slot has nothing left to deal. */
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

/** One deal of these slots: distinct cards, the `excluded` items left out. Null when a slot has nothing left to deal. */
export function deal(ctx: DrawCtx, slots: Slot[], excluded: Set<number>, rnd: () => number): Dealt[] | null {
  const deck = new Deck(ctx, excluded, () => 0);
  const out = dealFrom(deck, slots, rnd);
  return out && out.map((d) => ({ id: deck.pool(d.tier).ids[d.i], tier: d.tier, enhanced: d.enhanced }));
}

/** A re-roll of these cards: each slot's tier (so its rarity) and enhanced state kept, the cards themselves and the owned items left out. */
export function redraw(ctx: DrawCtx, cards: Dealt[], owned: number[], rnd: () => number): Dealt[] | null {
  return deal(
    ctx,
    cards.map((c) => ({ tier: c.tier, enhanced: c.enhanced })),
    new Set([...owned, ...cards.map((c) => c.id)]),
    rnd,
  );
}

/**
 * `n` re-rolls of these cards from one deck (the same rules as `redraw`); a deal with an empty slot is left out.
 */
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

/** The round's entry of the table (the last one for rounds past it), or null. */
export function roundRules(rules: DrawRules, round: number): DrawRound | null {
  return rules.rounds[Math.min(Math.max(1, round), rules.rounds.length) - 1] ?? null;
}

/** The slots of a fresh set `set` (0 to 2) of the round: each card rare and enhanced by the round's chances. */
function freshSlots(r: DrawRound, set: number, rnd: () => number): Slot[] {
  const tiers = r.sets[set];
  return [0, 1, 2].map(() => ({ tier: rnd() < (r.rarePerCard[set] ?? 0) ? tiers.rare : tiers.normal, enhanced: rnd() < r.enhancedPerCard }));
}

/** A fresh set `set` (0 to 2) of the round: each card rare and enhanced by the round's chances, then dealt. */
export function freshSet(ctx: DrawCtx, round: number, set: number, owned: number[], rnd: () => number): Dealt[] | null {
  const r = roundRules(ctx.rules, round);
  if (!r || !r.sets[set]) return null;
  return deal(ctx, freshSlots(r, set, rnd), new Set(owned), rnd);
}

/** Deals per later set behind the hold value. */
export const HOLD_DEALS = 600;

export interface RerollOdds {
  /** Share of re-rolls whose best card scores above the set's best now. */
  chance: number;
  /** A re-roll's expected best card. */
  expected: number;
  /** What the re-roll is expected to gain if kept for the round's later sets (0 on the last set). */
  hold: number;
}

/**
 * The odds of re-rolling set `set` (0 to 2) of `round` whose cards are `cards`, against `best`, the set's best score
 * now. The re-roll's own deal is counted exactly (every way it can come out). The hold value plays the round's later
 * sets from the last back: a set is dealt `HOLD_DEALS` times (seeded, so the same every time), and on each deal the
 * re-roll is used when its expected best less the deal's best card beats keeping it for the sets after.
 */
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
