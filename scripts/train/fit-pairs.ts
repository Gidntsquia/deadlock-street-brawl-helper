// Candidate scorers: the conditional logit of fit.ts with a wider L2 grid and more inputs,
// and the data the LightGBM trees (scripts/train/trees.py) read. Sets come from the caller, Fit matches only for a fit.
import { FIT_STEP, type Fitted, type ItemInfo, type PackedFit, packFit, PAIRED_FIT_INPUTS, pairedCardsOf, roundFit } from '../../src/draft/fitted.ts';
import type { Call, Reads } from '../../src/draft/types.ts';
import { minimize } from '../lbfgs.ts';
import { HOLD_SHARE, MAX_ITER, shuffled, tiedTop } from './fit.ts';
import { cardKey, readsOf, type GameFacts, type Scorer, type SetRow } from './yardstick.ts';

/** L2 penalties tried. */
export const WIDE_L2 = [0.1, 0.5, 2, 4, 8, 16];
/** Fit sets a pair term needs. */
export const MIN_PAIR_SETS = 200;
/** x = the shipped fit's inputs, then the two new inputs the mod could read, then game time and the rare flag, which it does not. */
export const MOD_INPUTS = PAIRED_FIT_INPUTS;
export const ALL_INPUTS = MOD_INPUTS + 2;
export const NEW_INPUT_NAMES = ["the card's tier above the best other card", "0.5.8's score above the best other card", 'game time in minutes', 'a rare card'];
/** The oldest shares of the Fit matches the curve's logits are fitted on. */
export const CURVE_SHARES = [0.25, 0.5, 1];

export interface XCard {
  key: string;
  x: number[];
  /** `e<enemy hero>|<card>` and `o<owned item>|<card>`. */
  pairs: string[];
}
export interface XSet {
  m: number;
  hero: number;
  cards: XCard[];
  /** The kept card's place; -1 when it is not known. */
  kept: number;
}
export interface XModel extends Fitted {
  pair: Record<string, number>;
  l2: number;
  sets: number;
  iterations: number;
  converged: boolean;
}

/**
 * The cards of a draft as the candidates read them, from what the mod read and the rule call on it; null when a card is
 * unread or unscored. `min` and `rare` are the replay's game time and rare flags, which the mod does not read.
 */
export function xCards(reads: Reads, c: Call, info: ItemInfo, min = 0, rare: boolean[] = []): XCard[] | null {
  // the mod's own reading (src/draft/fitted.ts), then the two inputs it does not read
  const base = pairedCardsOf(reads, c, info);
  return base ? base.map((card, i) => ({ key: card.key, x: [...card.x, min, rare[i] ? 1 : 0], pairs: card.pairs as string[] })) : null;
}

/** What the mod carries of the logit (data/fit-0510.json): the table packed, and where it came from. */
export interface PairedFitData {
  made: string;
  sets: number;
  matches: number;
  newest: number;
  before: number;
  l2: number;
  pairs: number;
  table: PackedFit;
}
export function pairedFitData(m: XModel, f: { made: string; matches: number; newest: number; before: number }): PairedFitData {
  if (m.w.length !== MOD_INPUTS) throw new Error(`the mod's table reads ${MOD_INPUTS} inputs, this one ${m.w.length}`);
  return { ...f, sets: m.sets, l2: m.l2, pairs: Object.keys(m.pair).length, table: packFit(m) };
}
/** A replay set as the candidates read it. */
export function xSetOf(r: SetRow, g: GameFacts, s058: Scorer, info: ItemInfo, call?: Call | null): XSet | null {
  const reads = readsOf(r, g);
  const c = reads ? (call ?? s058(reads)) : null;
  const cards =
    reads && c
      ? xCards(
          reads,
          c,
          info,
          r.min,
          r.cards.map((x) => !!x.rare),
        )
      : null;
  return cards ? { m: r.m, hero: r.hero, cards, kept: r.kept === null ? -1 : r.cards.findIndex((x) => x.id === r.kept) } : null;
}
/** The sets a fit reads: a known kept card and something to choose. */
export const trainable = (sets: XSet[]): XSet[] => sets.filter((s) => s.kept >= 0 && s.cards.length >= 2);

/** The pairs offered in MIN_PAIR_SETS or more of the sets, in name order. */
export function pairsOf(sets: XSet[], min = MIN_PAIR_SETS): string[] {
  const n = new Map<string, number>();
  for (const s of sets) for (const k of new Set(s.cards.flatMap((c) => c.pairs))) n.set(k, (n.get(k) ?? 0) + 1);
  return [...n]
    .filter(([, v]) => v >= min)
    .map(([k]) => k)
    .sort();
}

export interface Options {
  l2: number;
  /** How many of a card's x are read. */
  inputs: number;
  pairs: boolean;
  minPairSets?: number;
  maxIter?: number;
}
/** Maximum-likelihood fit with the penalty l2 / 2 x the sum of squared weights, as fit.ts's, plus the pair terms. */
export function fitX(sets: XSet[], o: Options): XModel {
  const nx = o.inputs;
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
  const pairNames = o.pairs ? pairsOf(sets, o.minPairSets) : [];
  const oc = hc.size;
  const op = oc + cd.size;
  const ow = op + pairNames.length;
  const pid = new Map(pairNames.map((k, i) => [k, op + i]));
  // per card: the table indexes its utility adds up, and its standardized inputs
  const flat = sets.map((s) => ({
    kept: s.kept,
    at: s.cards.map((c) =>
      Int32Array.from([
        hc.get(`${s.hero}|${c.key}`) as number,
        oc + (cd.get(c.key) as number),
        ...c.pairs.map((k) => pid.get(k)).filter((i): i is number => i !== undefined),
      ]),
    ),
    z: s.cards.map((c) => Float64Array.from({ length: nx }, (_, j) => (sd[j] > 0 ? (c.x[j] - mean[j]) / sd[j] : 0))),
  }));
  const fg = (x: Float64Array, g: Float64Array): number => {
    let f = 0;
    for (let i = 0; i < x.length; i++) {
      f += (o.l2 / 2) * x[i] * x[i];
      g[i] = o.l2 * x[i];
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
  };
  const r = minimize(fg, new Float64Array(ow + nx), { maxIter: o.maxIter ?? MAX_ITER, gradTol: 1e-4, relTol: 1e-9 });
  return roundFit({
    l2: o.l2,
    mean,
    sd,
    w: Array.from(r.x.slice(ow)),
    card: Object.fromEntries([...cd].map(([k, i]) => [k, r.x[oc + i]])),
    heroCard: Object.fromEntries([...hc].map(([k, i]) => [k, r.x[i]])),
    pair: Object.fromEntries(pairNames.map((k, i) => [k, Math.round(r.x[op + i] * FIT_STEP) / FIT_STEP])),
    sets: sets.length,
    iterations: r.iterations,
    converged: r.converged,
  });
}

export function utilities(m: XModel, s: XSet): number[] {
  return s.cards.map((c) => {
    let u = (m.heroCard[`${s.hero}|${c.key}`] ?? 0) + (m.card[c.key] ?? 0);
    for (const k of c.pairs) u += m.pair[k] ?? 0;
    for (let j = 0; j < m.w.length; j++) if (m.sd[j] > 0) u += (m.w[j] * (c.x[j] - m.mean[j])) / m.sd[j];
    return u;
  });
}
export function softmax(u: number[]): number[] {
  const top = Math.max(...u);
  const e = u.map((v) => Math.exp(v - top));
  const z = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / z);
}
export const y1X = (m: XModel, sets: XSet[]): number =>
  sets.length ? (100 * sets.filter((s) => tiedTop(utilities(m, s)).includes(s.kept)).length) / sets.length : 0;

/** Fit matches older than the newest 20%, and those. */
export function holdOut(sets: XSet[], share = HOLD_SHARE): { old: XSet[]; hold: XSet[] } {
  const ms = [...new Set(sets.map((s) => s.m))].sort((a, b) => a - b);
  const cut = ms[Math.round(ms.length * (1 - share))] ?? Infinity;
  return { old: sets.filter((s) => s.m < cut), hold: sets.filter((s) => s.m >= cut) };
}
export interface Chosen {
  model: XModel;
  tried: { l2: number; y1: number }[];
  holdSets: number;
}
/** The penalty with the highest Y1 on the newest 20% (the larger on a tie), then the fit on every set. */
export function chooseFit(sets: XSet[], grid: number[], o: Omit<Options, 'l2'>, name: string, log: (s: string) => void = () => {}): Chosen {
  const { old, hold } = holdOut(sets);
  const tried = grid.map((l2) => {
    const t = { l2, y1: y1X(fitX(old, { ...o, l2 }), hold) };
    log(`${name}: L2 ${l2}: Y1 on the newest ${hold.length} Fit sets ${t.y1.toFixed(2)}`);
    return t;
  });
  const model = fitX(sets, { ...o, l2: tried.reduce((a, t) => (t.y1 >= a.y1 ? t : a)).l2 });
  log(
    `${name} fit: L2 ${model.l2}, ${Object.keys(model.pair).length} pair terms, ${model.iterations} iterations, ${model.converged ? 'converged' : 'not converged'}`,
  );
  if (!model.converged) throw new Error(`the ${name} fit stopped at ${model.iterations} iterations before it converged`);
  return { model, tried, holdSets: hold.length };
}

/** The oldest `share` of the Fit matches' sets. */
export function oldest(sets: XSet[], share: number): XSet[] {
  const ms = [...new Set(sets.map((s) => s.m))].sort((a, b) => a - b);
  const last = ms[Math.round(ms.length * share) - 1] ?? -Infinity;
  return sets.filter((s) => s.m <= last);
}

export function shuffledX(sets: XSet[], seed: number): XSet[] {
  return shuffled(sets as never, seed) as unknown as XSet[];
}

/** A Test or fresh set's name in the trees' scores. */
export const setKey = (r: SetRow): string => `${r.m}|${r.p}|${r.round}|${r.choice}|${r.cards.map(cardKey).join(',')}|${r.kept}`;

/** What scripts/train/trees.py reads: per set the hero, the kept place and per card [card, pair columns, inputs]. */
export function treesInput(parts: Record<string, { key: string; s: XSet }[]>, fit: XSet[]): unknown {
  const pairs = pairsOf(fit);
  const pid = new Map(pairs.map((k, i) => [k, i]));
  const cards = [...new Set(fit.flatMap((s) => s.cards.map((c) => c.key)))].sort();
  const cid = new Map(cards.map((k, i) => [k, i]));
  return {
    inputs: MOD_INPUTS,
    pairs: pairs.length,
    parts: Object.fromEntries(
      Object.entries(parts).map(([name, list]) => [
        name,
        list.map(({ key, s }) => ({
          k: key,
          h: s.hero,
          y: s.kept,
          c: s.cards.map((c) => [cid.get(c.key) ?? -1, c.pairs.map((p) => pid.get(p)).filter((i) => i !== undefined), c.x.slice(0, MOD_INPUTS)]),
        })),
      ]),
    ),
  };
}
