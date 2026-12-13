// The fitted scorer: a conditional logit over the cards of one offered set, fitted on qualifying players' Fit
// replay sets with the kept card as the target. A card's utility is its strength on the hero plus its strength across
// heroes plus weighted context inputs; an enhanced copy is a card of its own. The context inputs of a card are each of
// the rule call's rows as a number (`Plate.nums` in src/draft/types.ts), its tier by the round, its tier by the re-rolls left,
// and how many owned items share its category. One L2 penalty on every weight, chosen among L2_GRID by Y1 on the
// newest 20% of Fit matches; the final fit then uses every Fit match. Nothing here reads a file: `fitTable` gets its
// sets from the caller, which hands it Fit matches only (npm run qualifying, below the first Test match).
import { cardsOf, FIT_INPUTS, type FitCard, type Fitted, type ItemInfo, roundFit, scoreSet } from '../../src/draft/fitted.ts';
import { ROW_KEYS } from '../../src/draft/types.ts';
import { minimize } from '../lbfgs.ts';
import { readsOf, rng, type GameFacts, type Scorer, type SetRow } from './sets.ts';

// the scorer itself is the mod's (src/draft/fitted.ts): the yardstick scores what ships
export { CLOSE_PROB, cardsOf, scoreSet, utility, type FitCard, type ItemInfo } from '../../src/draft/fitted.ts';
export { callFitted } from '../old-rules.ts';

/** The L2 penalties tried. */
export const L2_GRID = [0.1, 0.5, 2];
/** The newest share of Fit matches the penalty is chosen on. */
export const HOLD_SHARE = 0.2;
/** The most iterations a fit may take; the fits on the 30,998 Fit sets converge in under 500. */
export const MAX_ITER = 5000;
/**
 * The seeds of the fits on shuffled kept cards. One such fit is a noise scorer whose Y1 on Test moves with the shuffle
 * (32.2 to 35.8 over 8 seeds on the 30,998 Fit sets, far more than the Test sets' own SE of 0.4), so the check reads
 * the mean of several and counts their spread in its SE.
 */
export const SHUFFLE_SEEDS = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

const TIERS = [1, 2, 3, 4];
const ROUNDS = [1, 2, 3, 4, 5];
const REROLLS = [0, 1, 2];
const ROW_LABEL: Record<(typeof ROW_KEYS)[number], string> = {
  winLift: "the rule's win rate row",
  pop: "the rule's pick rate row",
  kit: "the rule's hero fit row",
  counter: "the rule's row against the enemy team",
  synergy: "the rule's row with your items",
  tier: "the rule's item tier row",
  active: "the rule's active items row",
  upgrade: "the rule's upgrade row",
  enhanced: "the rule's enhanced row",
  dup: "the rule's duplicate row",
  unbacked: "the rule's unbacked popularity row",
  pair: "the rule's win lift with your items",
  bonus: "the rule's bonus row",
  fit: "the rule's build fit row",
  beats: "the rule's enhanced beats row",
};
/** The context inputs by name, in the order of a card's `x`. */
export const CONTEXT: string[] = [
  ...ROW_KEYS.map((k) => ROW_LABEL[k]),
  ...TIERS.flatMap((t) => ROUNDS.map((r) => `a tier ${t} card in round ${r}`)),
  ...TIERS.flatMap((t) => REROLLS.map((k) => `a tier ${t} card with ${k === 2 ? '2 or more re-rolls' : k === 1 ? '1 re-roll' : 'no re-roll'} left`)),
  'owned items in the card category',
];
if (CONTEXT.length !== FIT_INPUTS) throw new Error(`${CONTEXT.length} context names for ${FIT_INPUTS} inputs`);

/** One offered set: the match, the hero, its cards and the index of the kept card. */
export interface FitSet {
  m: number;
  hero: number;
  cards: FitCard[];
  kept: number;
}

/** The item facts of the game's item list. */
export function infoOf(items: { id: number; item_tier: number; item_slot_type: string }[]): ItemInfo {
  const m = new Map(items.map((i) => [i.id, { tier: i.item_tier, slot: i.item_slot_type }]));
  return (id) => m.get(id) ?? null;
}

/**
 * A replay set with a known kept card as the fit reads it; null when the kept card is unknown, a card is unread, or the
 * set offered one card (nothing to choose, so nothing to fit).
 */
export function fitSetOf(r: SetRow, g: GameFacts, ruled: Scorer, info: ItemInfo): FitSet | null {
  if (r.kept === null) return null;
  const reads = readsOf(r, g);
  const c = reads ? ruled(reads) : null;
  const cards = reads && c ? cardsOf(reads, c, info) : null;
  const kept = r.cards.findIndex((x) => x.id === r.kept);
  return cards && cards.length >= 2 && kept >= 0 ? { m: r.m, hero: r.hero, cards, kept } : null;
}

/** A fitted table (`Fitted` in src/draft/types.ts, which scores with it) and how it was fitted. */
export interface Model extends Fitted {
  l2: number;
  /** Names of the context inputs; empty for the per-card fit. */
  context: string[];
  sets: number;
  iterations: number;
  converged: boolean;
}

interface Spread {
  hero: number;
  cards: { key: string; x: number[] }[];
}
/** The mean and spread of each of a card's first `nx` inputs over every card of the sets. */
export function spreadOf(sets: Spread[], nx: number): { mean: number[]; sd: number[] } {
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
  return { mean, sd };
}
/** An index for each hero-card and each card, in the order the sets first show them. */
export function cardIndexes(sets: Spread[]): { hc: Map<string, number>; cd: Map<string, number> } {
  const hc = new Map<string, number>();
  const cd = new Map<string, number>();
  for (const s of sets)
    for (const c of s.cards) {
      const k = `${s.hero}|${c.key}`;
      if (!hc.has(k)) hc.set(k, hc.size);
      if (!cd.has(c.key)) cd.set(c.key, cd.size);
    }
  return { hc, cd };
}

/** The sets as the loss reads them: per card, the table indexes its utility adds up and its standardized inputs. */
interface LossSets {
  flat: { kept: number; at: Int32Array[]; z: Float64Array[] }[];
  nx: number;
  /** Where the input weights start in x. */
  ow: number;
  l2: number;
}
/** The penalized negative log-likelihood of the kept cards at weights x, its gradient written into g. */
export function logitLoss(x: Float64Array, g: Float64Array, { flat, nx, ow, l2 }: LossSets): number {
  let f = 0;
  for (let i = 0; i < x.length; i++) {
    f += (l2 / 2) * x[i] * x[i];
    g[i] = l2 * x[i];
  }
  const u = [0, 0, 0, 0];
  for (const s of flat) {
    const k = s.at.length;
    let top = -Infinity;
    for (let c = 0; c < k; c++) {
      let v = 0;
      const a = s.at[c];
      for (let i = 0; i < a.length; i++) v += x[a[i]];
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
      const a = s.at[c];
      for (let i = 0; i < a.length; i++) g[a[i]] += d;
      const z = s.z[c];
      for (let j = 0; j < nx; j++) g[ow + j] += d * z[j];
    }
  }
  return f;
}

/** Maximum-likelihood fit with the penalty l2 / 2 x the sum of squared weights. `context: false` is the per-card fit. */
export function fit(sets: FitSet[], l2: number, context = true, maxIter = MAX_ITER): Model {
  const nx = context ? CONTEXT.length : 0;
  const { mean, sd } = spreadOf(sets, nx);
  const { hc, cd } = cardIndexes(sets);
  const oc = hc.size;
  const ow = oc + cd.size;
  // per card: its two table indexes and its standardized inputs
  const flat = sets.map((s) => ({
    kept: s.kept,
    at: s.cards.map((c) => Int32Array.from([hc.get(`${s.hero}|${c.key}`) as number, oc + (cd.get(c.key) as number)])),
    z: s.cards.map((c) => Float64Array.from({ length: nx }, (_, j) => (sd[j] > 0 ? (c.x[j] - mean[j]) / sd[j] : 0))),
  }));
  const fg = (x: Float64Array, g: Float64Array): number => logitLoss(x, g, { flat, nx, ow, l2 });
  const r = minimize(fg, new Float64Array(ow + nx), { maxIter, gradTol: 1e-4, relTol: 1e-9 });
  // at the steps the mod carries (FIT_STEP, FIT_INPUT_STEP), so the table scored here is the table shipped
  return roundFit({
    l2,
    context: CONTEXT.slice(0, nx),
    mean,
    sd,
    w: Array.from(r.x.slice(ow)),
    card: Object.fromEntries([...cd].map(([k, i]) => [k, r.x[oc + i]])),
    heroCard: Object.fromEntries([...hc].map(([k, i]) => [k, r.x[i]])),
    sets: sets.length,
    iterations: r.iterations,
    converged: r.converged,
  });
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
interface FitTable {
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
  /** The fit on every Fit set. */
  full: Model;
  /** The per-card fit: the same without context inputs. */
  perCard: Model;
  /** The fit on the same sets with the kept cards shuffled, once per seed of SHUFFLE_SEEDS. */
  shuffles: Model[];
}

/**
 * The penalty by Y1 on the newest 20% of the Fit matches, then the three fits on every set. Refuses a set
 * from `before` (the first Test match) on.
 */
export function fitTable(sets: FitSet[], before: number, made: string, log: (s: string) => void = () => {}, seeds = SHUFFLE_SEEDS): FitTable {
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
  const shuffles = seeds.map((seed) => fit(shuffled(sets, seed), full.l2, true));
  for (const [name, m] of [['context', full], ['per-card', perCard], ...shuffles.map((m, i) => [`shuffled (seed ${seeds[i]})`, m])] as [string, Model][]) {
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
    shuffles,
  };
}

/** The context weights, largest in size first: the utility a card gains per standard deviation of the input. */
export function topWeights(m: Model, n = 5): { name: string; w: number }[] {
  return m.context
    .map((name, j) => ({ name, w: m.sd[j] > 0 ? m.w[j] : 0 }))
    .sort((a, b) => Math.abs(b.w) - Math.abs(a.w))
    .slice(0, n);
}
