// 0.5.9, the fitted scorer: a conditional logit over the cards of one offered set, fitted on qualifying players' Fit
// replay sets with the kept card as the target. A card's utility is its strength on the hero plus its strength across
// heroes plus weighted context inputs; an enhanced copy is a card of its own. The context inputs of a card are each of
// 0.5.8's rows as a number (`Plate.nums` in src/draft/core.ts), its tier by the round, its tier by the re-rolls left,
// and how many owned items share its category. One L2 penalty on every weight, chosen among L2_GRID by Y1 on the
// newest 20% of Fit matches; the final fit then uses every Fit match. Nothing here reads a file: `fitTable` gets its
// sets from the caller, which hands it Fit matches only (npm run qualifying, below the first Test match).
import { ROW_KEYS, type Call, type Reads } from '../../src/draft/core.ts';
import { minimize } from '../lbfgs.ts';
import { readsOf, rng, type GameFacts, type Scorer, type SetRow } from './yardstick.ts';

/** The L2 penalties tried. */
export const L2_GRID = [0.1, 0.5, 2];
/** The newest share of Fit matches the penalty is chosen on. */
export const HOLD_SHARE = 0.2;
/** The most iterations a fit may take; the fits on the 30,998 Fit sets converge in under 500. */
export const MAX_ITER = 5000;
/** A second card is named when its fitted probability is within this of the first's. */
export const CLOSE_PROB = 0.1;

const TIERS = [1, 2, 3, 4];
const ROUNDS = [1, 2, 3, 4, 5];
const REROLLS = [0, 1, 2];
const ROW_LABEL: Record<(typeof ROW_KEYS)[number], string> = {
  winLift: "0.5.8's win rate row",
  pop: "0.5.8's pick rate row",
  kit: "0.5.8's hero fit row",
  counter: "0.5.8's row against the enemy team",
  synergy: "0.5.8's row with your items",
  tier: "0.5.8's item tier row",
  active: "0.5.8's active items row",
  upgrade: "0.5.8's upgrade row",
  enhanced: "0.5.8's enhanced row",
  dup: "0.5.8's duplicate row",
  unbacked: "0.5.8's unbacked popularity row",
  pair: "0.5.8's win lift with your items",
  bonus: "0.5.8's bonus row",
  fit: "0.5.8's build fit row",
  beats: "0.5.8's enhanced beats row",
};
/** The context inputs by name, in the order of a card's `x`. */
export const CONTEXT: string[] = [
  ...ROW_KEYS.map((k) => ROW_LABEL[k]),
  ...TIERS.flatMap((t) => ROUNDS.map((r) => `a tier ${t} card in round ${r}`)),
  ...TIERS.flatMap((t) => REROLLS.map((k) => `a tier ${t} card with ${k === 2 ? '2 or more re-rolls' : k === 1 ? '1 re-roll' : 'no re-roll'} left`)),
  'owned items in the card category',
];

/** What the context reads of an item: its tier and its category (weapon, vitality, spirit). */
export type ItemInfo = (id: number) => { tier: number; slot: string } | null;

/** One card of a set: its key (`<id>:1` enhanced, `<id>:0` plain) and its context inputs. */
export interface FitCard {
  key: string;
  x: number[];
}
/** One offered set: the match, the hero, its cards and the index of the kept card. */
export interface FitSet {
  m: number;
  hero: number;
  cards: FitCard[];
  kept: number;
}

/**
 * The cards of a draft as the fit reads them, from what the mod read and 0.5.8's call on it; null when a card is
 * unread or 0.5.8 could not score it.
 */
export function cardsOf(r: Reads, c058: Call, info: ItemInfo): FitCard[] | null {
  const out: FitCard[] = [];
  for (const p of c058.plates) {
    const it = p.itemId === null ? null : info(p.itemId);
    if (p.itemId === null || !it || !p.nums) return null;
    const x = new Array<number>(CONTEXT.length).fill(0);
    ROW_KEYS.forEach((k, i) => (x[i] = p.nums![k] ?? 0));
    let at = ROW_KEYS.length;
    const ti = TIERS.indexOf(it.tier);
    const ri = ROUNDS.indexOf(r.round);
    if (ti >= 0 && ri >= 0) x[at + ti * ROUNDS.length + ri] = 1;
    at += TIERS.length * ROUNDS.length;
    if (ti >= 0) x[at + ti * REROLLS.length + Math.min(2, Math.max(0, r.rerolls ?? 0))] = 1;
    at += TIERS.length * REROLLS.length;
    x[at] = r.owned.filter((id) => info(id)?.slot === it.slot).length;
    out.push({ key: `${p.itemId}:${p.enhanced ? 1 : 0}`, x });
  }
  return out.length >= 2 ? out : null;
}

/** The item facts of the game's item list. */
export function infoOf(items: { id: number; item_tier: number; item_slot_type: string }[]): ItemInfo {
  const m = new Map(items.map((i) => [i.id, { tier: i.item_tier, slot: i.item_slot_type }]));
  return (id) => m.get(id) ?? null;
}

/** A replay set with a known kept card as the fit reads it; null when the kept card is unknown or a card is unread. */
export function fitSetOf(r: SetRow, g: GameFacts, s058: Scorer, info: ItemInfo): FitSet | null {
  if (r.kept === null) return null;
  const reads = readsOf(r, g);
  const c = reads ? s058(reads) : null;
  const cards = reads && c ? cardsOf(reads, c, info) : null;
  const kept = r.cards.findIndex((x) => x.id === r.kept);
  return cards && kept >= 0 ? { m: r.m, hero: r.hero, cards, kept } : null;
}

/** A fitted table. Utility = heroCard[`<hero>|<key>`] + card[key] + sum of w[j] * (x[j] - mean[j]) / sd[j]. */
export interface Model {
  l2: number;
  /** Names of the context inputs; empty for the per-card fit. */
  context: string[];
  mean: number[];
  sd: number[];
  w: number[];
  card: Record<string, number>;
  heroCard: Record<string, number>;
  sets: number;
  iterations: number;
  converged: boolean;
}

export function utility(m: Model, hero: number, c: FitCard): number {
  let u = (m.heroCard[`${hero}|${c.key}`] ?? 0) + (m.card[c.key] ?? 0);
  for (let j = 0; j < m.w.length; j++) if (m.sd[j] > 0) u += (m.w[j] * (c.x[j] - m.mean[j])) / m.sd[j];
  return u;
}
/** The cards' utilities and fitted probabilities (a softmax over the set). */
export function scoreSet(m: Model, hero: number, cards: FitCard[]): { u: number[]; p: number[] } {
  const u = cards.map((c) => utility(m, hero, c));
  const top = Math.max(...u);
  const e = u.map((v) => Math.exp(v - top));
  const z = e.reduce((a, b) => a + b, 0);
  return { u, p: e.map((v) => v / z) };
}

/** Maximum-likelihood fit with the penalty l2 / 2 x the sum of squared weights. `context: false` is the per-card fit. */
export function fit(sets: FitSet[], l2: number, context = true, maxIter = MAX_ITER): Model {
  const nx = context ? CONTEXT.length : 0;
  const mean = new Array<number>(nx).fill(0);
  const sd = new Array<number>(nx).fill(0);
  let n = 0;
  for (const s of sets)
    for (const c of s.cards) {
      n++;
      for (let j = 0; j < nx; j++) mean[j] += c.x[j];
    }
  for (let j = 0; j < nx; j++) mean[j] /= Math.max(1, n);
  for (const s of sets) for (const c of s.cards) for (let j = 0; j < nx; j++) sd[j] += (c.x[j] - mean[j]) ** 2;
  for (let j = 0; j < nx; j++) sd[j] = Math.sqrt(sd[j] / Math.max(1, n));
  const hc = new Map<string, number>();
  const cd = new Map<string, number>();
  for (const s of sets)
    for (const c of s.cards) {
      const k = `${s.hero}|${c.key}`;
      if (!hc.has(k)) hc.set(k, hc.size);
      if (!cd.has(c.key)) cd.set(c.key, cd.size);
    }
  const oc = hc.size;
  const ow = oc + cd.size;
  // per card: its two table indexes and its standardized inputs
  const flat = sets.map((s) => ({
    kept: s.kept,
    a: s.cards.map((c) => hc.get(`${s.hero}|${c.key}`) as number),
    b: s.cards.map((c) => oc + (cd.get(c.key) as number)),
    z: s.cards.map((c) => Float64Array.from({ length: nx }, (_, j) => (sd[j] > 0 ? (c.x[j] - mean[j]) / sd[j] : 0))),
  }));
  const fg = (x: Float64Array, g: Float64Array): number => {
    let f = 0;
    for (let i = 0; i < x.length; i++) {
      f += (l2 / 2) * x[i] * x[i];
      g[i] = l2 * x[i];
    }
    const u = [0, 0, 0, 0];
    for (const s of flat) {
      const k = s.a.length;
      let top = -Infinity;
      for (let c = 0; c < k; c++) {
        let v = x[s.a[c]] + x[s.b[c]];
        const z = s.z[c];
        for (let j = 0; j < nx; j++) v += x[ow + j] * z[j];
        u[c] = v;
        if (v > top) top = v;
      }
      let sum = 0;
      for (let c = 0; c < k; c++) sum += Math.exp(u[c] - top);
      f -= u[s.kept] - top - Math.log(sum);
      for (let c = 0; c < k; c++) {
        const d = Math.exp(u[c] - top) / sum - (c === s.kept ? 1 : 0);
        g[s.a[c]] += d;
        g[s.b[c]] += d;
        const z = s.z[c];
        for (let j = 0; j < nx; j++) g[ow + j] += d * z[j];
      }
    }
    return f;
  };
  const r = minimize(fg, new Float64Array(ow + nx), { maxIter, gradTol: 1e-4, relTol: 1e-9 });
  const round = (v: number): number => Math.round(v * 1e4) / 1e4;
  return {
    l2,
    context: CONTEXT.slice(0, nx),
    mean: mean.map((v) => Math.round(v * 1e6) / 1e6),
    sd: sd.map((v) => Math.round(v * 1e6) / 1e6),
    w: Array.from(r.x.slice(ow), round),
    card: Object.fromEntries([...cd].map(([k, i]) => [k, round(r.x[oc + i])])),
    heroCard: Object.fromEntries([...hc].map(([k, i]) => [k, round(r.x[i])])),
    sets: sets.length,
    iterations: r.iterations,
    converged: r.converged,
  };
}

/** The indexes of the cards tied for first: equal to the highest utility at 2 decimals. */
export function tiedTop(u: number[]): number[] {
  const c = u.map((v) => Math.round(v * 100));
  const top = Math.max(...c);
  return c.flatMap((v, i) => (v === top ? [i] : []));
}
/** Y1 in percent: the share of sets whose kept card is among the cards tied for first at 2 decimals. */
export function y1Of(m: Model, sets: FitSet[]): number {
  let hit = 0;
  for (const s of sets) if (tiedTop(scoreSet(m, s.hero, s.cards).u).includes(s.kept)) hit++;
  return sets.length ? (100 * hit) / sets.length : 0;
}

/** The same sets with each kept card drawn again at random among the set's cards (seeded): a fit on these knows nothing. */
export function shuffled(sets: FitSet[], seed = 11): FitSet[] {
  const r = rng(seed);
  return sets.map((s) => ({ ...s, kept: Math.floor(r() * s.cards.length) }));
}

/** What npm run qualifying writes to build/train/fit-059.json. */
export interface FitTable {
  made: string;
  /** The first Test match: every set fitted comes from a match below it. */
  before: number;
  /** Fit matches with a set, the newest of them, and the sets fitted. */
  matches: number;
  newest: number;
  sets: number;
  /** Y1 on the newest 20% of Fit matches of a fit on the older 80%, per penalty tried. */
  tried: { l2: number; y1: number; perCard: number }[];
  holdSets: number;
  /** 0.5.9. */
  full: Model;
  /** The per-card fit: the same without context inputs. */
  perCard: Model;
  /** 0.5.9's fit on the same sets with the kept cards shuffled. */
  shuffled: Model;
}

/**
 * R1 to R6: the penalty by Y1 on the newest 20% of the Fit matches, then the three fits on every set. Refuses a set
 * from `before` (the first Test match) on.
 */
export function fitTable(sets: FitSet[], before: number, made: string, log: (s: string) => void = () => {}): FitTable {
  const late = sets.find((s) => s.m >= before);
  if (late) throw new Error(`match ${late.m} is not below the first Test match ${before}: the fit reads Fit matches only`);
  const ms = [...new Set(sets.map((s) => s.m))].sort((a, b) => a - b);
  const cut = ms[Math.round(ms.length * (1 - HOLD_SHARE))] ?? Infinity;
  const old = sets.filter((s) => s.m < cut);
  const hold = sets.filter((s) => s.m >= cut);
  const tried = L2_GRID.map((l2) => {
    const t = { l2, y1: y1Of(fit(old, l2, true), hold), perCard: y1Of(fit(old, l2, false), hold) };
    log(`L2 ${l2}: Y1 on the newest ${hold.length} Fit sets ${t.y1.toFixed(1)} with context, ${t.perCard.toFixed(1)} per card`);
    return t;
  });
  // the highest Y1; the larger penalty on a tie
  const best = (key: 'y1' | 'perCard'): number => tried.reduce((a, t) => (t[key] >= a[key] ? t : a)).l2;
  const full = fit(sets, best('y1'), true);
  const perCard = fit(sets, best('perCard'), false);
  const shuffledFit = fit(shuffled(sets), full.l2, true);
  for (const [name, m] of [
    ['0.5.9', full],
    ['per-card', perCard],
    ['shuffled', shuffledFit],
  ] as const) {
    log(`${name} fit: ${m.iterations} iterations, ${m.converged ? 'converged' : 'not converged'}`);
    if (!m.converged) throw new Error(`the ${name} fit stopped at ${m.iterations} iterations before it converged`);
  }
  return {
    made,
    before,
    matches: ms.length,
    newest: ms[ms.length - 1] ?? 0,
    sets: sets.length,
    tried,
    holdSets: hold.length,
    full,
    perCard,
    shuffled: shuffledFit,
  };
}

/**
 * A fitted table's call on a draft: 0.5.8's plates and re-roll call with each card's score its fitted utility, the
 * card to take the highest utility, and a second card named when its fitted probability is within CLOSE_PROB of the
 * first's and no re-roll is called. Null when a card is unread.
 */
export function callFitted(m: Model, r: Reads, c058: Call, info: ItemInfo): Call | null {
  const cards = cardsOf(r, c058, info);
  if (!cards) return null;
  const { u, p } = scoreSet(m, r.hero, cards);
  const order = u.map((_, i) => i).sort((a, b) => u[b] - u[a] || a - b);
  const [first, second] = order;
  const take = c058.reroll ? 0 : first + 1;
  const tie = take && second !== undefined && p[first] - p[second] <= CLOSE_PROB ? second + 1 : 0;
  return {
    ...c058,
    plates: c058.plates.map((pl, i) => ({
      ...pl,
      score: Math.round(u[i] * 100) / 100,
      look: c058.reroll ? 'other' : i === first || i + 1 === tie ? 'take' : 'other',
    })),
    take,
    tie,
    call: c058.reroll ? 're-roll' : `take ${c058.plates[first].name}`,
  };
}

/** The context weights, largest in size first: the utility a card gains per standard deviation of the input. */
export function topWeights(m: Model, n = 5): { name: string; w: number }[] {
  return m.context
    .map((name, j) => ({ name, w: m.sd[j] > 0 ? m.w[j] : 0 }))
    .sort((a, b) => Math.abs(b.w) - Math.abs(a.w))
    .slice(0, n);
}
