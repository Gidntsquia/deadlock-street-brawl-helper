import { FIT_TERM_STEP, roundFit } from '../../src/draft/core/fit-table.ts';
import type { Fitted } from '../../src/draft/core/types.ts';
import { minimize } from './lbfgs.ts';
import { cardIndexes, HOLD_SHARE, logitLoss, MAX_ITER, spreadOf } from './fit.ts';
import type { XSet } from './fit-sets.ts';

const MIN_PAIR_SETS = 200;
export interface XModel extends Fitted {
  pair: Record<string, number>;
  l2: number;
  sets: number;
  iterations: number;
  converged: boolean;
}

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
    z: s.cards.map((c) => Float64Array.from({ length: nx }, (_, j) => (sd[j] > 0 ? (c.inputs[j] - mean[j]) / sd[j] : 0))),
  }));
  const fg = (x: Float64Array, g: Float64Array): number => logitLoss(x, g, { flat, nx, ow, l2: o.l2 });
  const r = minimize(fg, new Float64Array(ow + nx), { maxIter: o.maxIter ?? MAX_ITER, gradTol: 1e-4, relTol: 1e-9 });
  return roundFit({
    l2: o.l2,
    mean,
    sd,
    weights: Array.from(r.x.slice(ow)),
    card: Object.fromEntries([...cd].map(([k, i]) => [k, r.x[oc + i]])),
    heroCard: Object.fromEntries([...hc].map(([k, i]) => [k, r.x[i]])),
    pair: Object.fromEntries(pairNames.map((k, i) => [k, Math.round(r.x[op + i] * FIT_TERM_STEP) / FIT_TERM_STEP])),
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
