import { FIT_STEP, type ItemInfo, PAIRED_FIT_INPUTS, pairedCardsOf, roundFit } from '../../src/draft/core/fit-table.ts';
import type { Fitted, Reads, Ruled } from '../../src/draft/core/types.ts';
import { minimize } from './lbfgs.ts';
import { cardIndexes, HOLD_SHARE, logitLoss, MAX_ITER, spreadOf } from './fit.ts';
import { readsOf, type GameFacts, type Scorer, type SetRow } from './sets.ts';

const MIN_PAIR_SETS = 200;
export const MOD_INPUTS = PAIRED_FIT_INPUTS;
interface XCard {
  key: string;
  x: number[];
  pairs: string[];
}
export interface XSet {
  m: number;
  hero: number;
  cards: XCard[];
  kept: number;
}
export interface XModel extends Fitted {
  pair: Record<string, number>;
  l2: number;
  sets: number;
  iterations: number;
  converged: boolean;
}

function xCards(reads: Reads, c: Ruled, info: ItemInfo, min = 0, rare: boolean[] = []): XCard[] | null {
  const base = pairedCardsOf(reads, c, info);
  return base ? base.map((card, i) => ({ key: card.key, x: [...card.x, min, rare[i] ? 1 : 0], pairs: card.pairs as string[] })) : null;
}

export function xSetOf(r: SetRow, g: GameFacts, ruled: Scorer, info: ItemInfo, call?: Ruled | null): XSet | null {
  const reads = readsOf(r, g);
  const c = reads ? (call ?? ruled(reads)) : null;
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
export const trainable = (sets: XSet[]): XSet[] => sets.filter((s) => s.kept >= 0 && s.cards.length >= 2);

export function pairsOf(sets: XSet[], min = MIN_PAIR_SETS): string[] {
  const n = new Map<string, number>();
  for (const s of sets) for (const k of new Set(s.cards.flatMap((c) => c.pairs))) n.set(k, (n.get(k) ?? 0) + 1);
  return [...n]
    .filter(([, v]) => v >= min)
    .map(([k]) => k)
    .sort();
}

interface Options {
  l2: number;
  inputs: number;
  pairs: boolean;
  minPairSets?: number;
  maxIter?: number;
}
export function fitX(sets: XSet[], o: Options): XModel {
  const nx = o.inputs;
  const { mean, sd } = spreadOf(sets, nx);
  const { hc, cd } = cardIndexes(sets);
  const pairNames = o.pairs ? pairsOf(sets, o.minPairSets) : [];
  const oc = hc.size;
  const op = oc + cd.size;
  const ow = op + pairNames.length;
  const pid = new Map(pairNames.map((k, i) => [k, op + i]));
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
  const fg = (x: Float64Array, g: Float64Array): number => logitLoss(x, g, { flat, nx, ow, l2: o.l2 });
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

export function holdOut(sets: XSet[], share = HOLD_SHARE): { old: XSet[]; hold: XSet[] } {
  const ms = [...new Set(sets.map((s) => s.m))].sort((a, b) => a - b);
  const cut = ms[Math.round(ms.length * (1 - share))] ?? Infinity;
  return { old: sets.filter((s) => s.m < cut), hold: sets.filter((s) => s.m >= cut) };
}
