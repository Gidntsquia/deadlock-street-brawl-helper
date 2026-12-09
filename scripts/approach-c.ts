// Approach C (plan R5, R6): the weights of the 0.5.7 rows other than tier (win above the hero's mean, win below it,
// pick rate, hero fit, unbacked popularity) and of a pair row are the coefficients of one logistic regression, on the
// Fit days, of a player's win on a hero term plus each row summed over his picks. The pair row of a pick is, per item
// he held before it, the win-rate lift of holding both items over holding the card alone, shrunk with 500 matches
// (PAIR_PRIOR_MATCHES), 10 to the point in ten as the win row has it.
//
// The rows read win rates, and win rates on the same matches as the regression would credit a row with the matches'
// own luck, so the Fit matches are split in two by match: each half's rows come from the other half's rates, and the
// one regression reads both halves. A coefficient b on a row is b / 4 of a win per unit near even odds, which is 2.5 x b
// in the score's unit (0.1 per win-rate point): that is the row's multiplier. The plan gives C no grid, so the grid is
// this one fitted setting (plan R7 keeps it). Writes data/approach-c.json.
import { fileURLToPath } from 'node:url';
import type { BrawlInput } from '@app/src/brawl/types';
import { SCORING_057, pairRowLifts, rowValues, type Scoring } from '../src/draft/core.ts';
import { runApproach, type Ctx, type GridEntry } from './approach.ts';
import { minimize, sigmoid, softplus } from './lbfgs.ts';
import { ENH, FIT, fitInputs, type Rows } from './measure.ts';

export const ROWS = ['above', 'below', 'pick', 'kit', 'unbacked', 'pair'] as const;
export type Row = (typeof ROWS)[number];
const F = ROWS.length;
/** Score units per unit of log odds: a quarter of a win per unit near even odds, at 10 score units per win. */
export const PER_LOGIT = 2.5;

/** Per item index (and per card x owned item for the pair row): the rows of a hero's input, at multiplier 1. */
export interface RowTable {
  rows: Float64Array;
  /** I x I: 10 x the pair lift of card c with owned item o at c * I + o. */
  pair: Float32Array;
}
export function rowTable(input: BrawlInput, ids: number[], s: Scoring = SCORING_057): RowTable {
  const I = ids.length;
  const ix = new Map(ids.map((id, i) => [id, i]));
  const rows = new Float64Array(I * (F - 1));
  ids.forEach((id, i) => {
    const r = rowValues(input, id, s);
    if (!r) return;
    rows.set([r.above, r.below, r.pick, r.kit, r.unbacked], i * (F - 1));
  });
  const pair = new Float32Array(I * I);
  for (const [c, row] of pairRowLifts(input)) {
    const ci = ix.get(c);
    if (ci === undefined) continue;
    for (const [o, v] of row) {
      const oi = ix.get(o);
      if (oi !== undefined) pair[ci * I + oi] = 10 * v;
    }
  }
  return { rows, pair };
}

/** Adds player row r's six sums (over his picks, the pair row over the items held before each pick) into out[at..]. */
export function sumRows(rows: Rows, r: number, t: RowTable, out: Float64Array, at: number): void {
  const I = rows.ids.length;
  const a = rows.off[r];
  const b = rows.off[r + 1];
  for (let k = a; k < b; k++) {
    const i = rows.pick[k] & ~ENH;
    for (let f = 0; f < F - 1; f++) out[at + f] += t.rows[i * (F - 1) + f];
    for (let o = a; o < k; o++) out[at + F - 1] += t.pair[i * I + (rows.pick[o] & ~ENH)];
  }
}

/** The logistic fit: per row a hero index, a win and F sums. Returns the F coefficients (hero terms are free). */
export function fitWeights(X: Float64Array, y: Uint8Array, hero: Int32Array, H: number, lambda = 0): { beta: number[]; converged: boolean } {
  const n = y.length;
  const fg = (x: Float64Array, g: Float64Array): number => {
    g.fill(0);
    let f = 0;
    for (let j = 0; j < F; j++) {
      f += 0.5 * lambda * x[H + j] ** 2;
      g[H + j] = lambda * x[H + j];
    }
    for (let r = 0; r < n; r++) {
      let z = x[hero[r]];
      for (let j = 0; j < F; j++) z += x[H + j] * X[r * F + j];
      f += softplus(z) - y[r] * z;
      const e = sigmoid(z) - y[r];
      g[hero[r]] += e;
      for (let j = 0; j < F; j++) g[H + j] += e * X[r * F + j];
    }
    return f;
  };
  const m = minimize(fg, new Float64Array(H + F), { maxIter: 500, gradTol: 1e-4, relTol: 1e-13 });
  return { beta: Array.from(m.x.subarray(H)), converged: m.converged };
}

/** C's setting from the coefficients: the base setting's (0.5.7's) win row and popularity with each row's multiplier and the pair weight. */
export function settingC(beta: number[], base: Scoring = SCORING_057): Scoring {
  const w = (r: Row): number => Math.round(PER_LOGIT * beta[ROWS.indexOf(r)] * 1e4) / 1e4;
  return { ...base, rows: { above: w('above'), below: w('below'), pick: w('pick'), kit: w('kit'), unbacked: w('unbacked') }, pair: w('pair') };
}

/** The Fit rows' sums under a base setting's rows (0.5.7's), each half of the matches read through the other half's rates, and the fit. */
export function gridC(ctx: Ctx, log = console.log, base: Scoring = SCORING_057): GridEntry[] {
  const { rows, blocks, full } = ctx;
  const heroes = [...ctx.inputs.keys()].sort((a, b) => a - b);
  const heroIx = new Map(heroes.map((h, i) => [h, i]));
  const use: number[] = [];
  for (let r = 0; r < rows.n; r++) if (blocks[r] === FIT && heroIx.has(rows.hero[r])) use.push(r);
  const n = use.length;
  const X = new Float64Array(n * F);
  const y = Uint8Array.from(use, (r) => rows.win[r]);
  const hero = Int32Array.from(use, (r) => heroIx.get(rows.hero[r])!);
  for (const half of [0, 1]) {
    const inputs = fitInputs(rows, full, (r) => blocks[r] === FIT && rows.match[r] % 2 !== half);
    const tables = new Map<number, RowTable>();
    for (const [h, input] of inputs) tables.set(h, rowTable(input, rows.ids, base));
    use.forEach((r, k) => {
      if (rows.match[r] % 2 !== half) return;
      const t = tables.get(rows.hero[r]);
      if (t) sumRows(rows, r, t, X, k * F);
    });
    log(`  half ${half + 1}: rows from the other half's rates`);
  }
  const t0 = Date.now();
  const { beta, converged } = fitWeights(X, y, hero, heroes.length);
  log(
    `  ${n} players, coefficients ${ROWS.map((r, j) => `${r} ${beta[j].toFixed(4)}`).join(', ')}${converged ? '' : ' (stopped before converging)'}, ${Math.round((Date.now() - t0) / 1000)} s`,
  );
  return [{ label: 'rows fitted on Fit, halves by match', setting: settingC(beta, base) }];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await runApproach('c', (ctx) => gridC(ctx));
