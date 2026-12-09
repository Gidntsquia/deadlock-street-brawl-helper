// Approach B (plan R3, R4): one ridge logistic regression, on the Fit days, of a player's win on a hero term plus, per
// item he held, an item effect (all heroes) and a hero-item effect. An item's value on a hero is what its two effects
// add to the hero's chance of winning, in win-rate points: 100 x (sigmoid(logit(hero rate) + item + hero-item) - hero
// rate). The card's win row is that value x 0.1. Penalty grid 1, 10, 100, 1000 on the item and hero-item effects (the
// hero term is free). Each setting is measured on Choose and the lowest mean rank is kept (plan R7). Writes
// data/approach-b.json with the chosen table; the merge ships it as data/item-value.json when it keeps B's row.
import { fileURLToPath } from 'node:url';
import { SCORING_057, type ItemValueFile, type Scoring } from '../src/draft/core.ts';
import { runApproach, type GridEntry } from './approach.ts';
import { ENH, FIT, type Rows } from './measure.ts';
import { logit, minimize, sigmoid, softplus } from './lbfgs.ts';

export const PENALTIES = [1, 10, 100, 1000];
/** B's row per win-rate point of item value (plan R4). */
export const PER_POINT = 0.1;
export const settingB: Scoring = { ...SCORING_057, win: 'model', perPoint: PER_POINT };

export interface RidgeFit {
  heroes: number[];
  /** Hero term, item effect, hero-item effect (hero index x item index), in log odds. */
  hero: Float64Array;
  item: Float64Array;
  heroItem: Float64Array;
  /** Per hero: its players' win rate and, per item, the rows holding it. */
  rate: Float64Array;
  held: Float64Array;
  iterations: number;
  converged: boolean;
}

/**
 * Fits the regression on the rows `keep` passes, for these heroes (their rows only). `warm` starts from an earlier fit
 * of the same rows (the grid runs from one penalty to the next).
 */
export function ridgeFit(rows: Rows, keep: (r: number) => boolean, heroes: number[], lambda: number, warm?: RidgeFit, log?: (s: string) => void): RidgeFit {
  const I = rows.ids.length;
  const H = heroes.length;
  const heroIx = new Map(heroes.map((h, i) => [h, i]));
  const use: number[] = [];
  for (let r = 0; r < rows.n; r++) if (keep(r) && heroIx.has(rows.hero[r])) use.push(r);
  const rh = Int32Array.from(use, (r) => heroIx.get(rows.hero[r])!);
  const wins = new Float64Array(H);
  const players = new Float64Array(H);
  const held = new Float64Array(H * I);
  use.forEach((r, k) => {
    players[rh[k]]++;
    wins[rh[k]] += rows.win[r];
    for (let p = rows.off[r]; p < rows.off[r + 1]; p++) held[rh[k] * I + (rows.pick[p] & ~ENH)]++;
  });
  const rate = wins.map((w, h) => (players[h] ? w / players[h] : 0.5));
  // parameters: hero terms, then item effects, then hero-item effects
  const D = H + I + H * I;
  const x0 = new Float64Array(D);
  if (warm) {
    x0.set(warm.hero, 0);
    x0.set(warm.item, H);
    x0.set(warm.heroItem, H + I);
  } else for (let h = 0; h < H; h++) x0[h] = logit(Math.min(0.99, Math.max(0.01, rate[h])));
  const fg = (x: Float64Array, g: Float64Array): number => {
    g.fill(0);
    let f = 0;
    for (let j = H; j < D; j++) {
      f += 0.5 * lambda * x[j] * x[j];
      g[j] = lambda * x[j];
    }
    for (let k = 0; k < use.length; k++) {
      const r = use[k];
      const h = rh[k];
      const a = rows.off[r];
      const b = rows.off[r + 1];
      let z = x[h];
      for (let p = a; p < b; p++) {
        const i = rows.pick[p] & ~ENH;
        z += x[H + i] + x[H + I + h * I + i];
      }
      const y = rows.win[r];
      f += softplus(z) - y * z;
      const e = sigmoid(z) - y;
      g[h] += e;
      for (let p = a; p < b; p++) {
        const i = rows.pick[p] & ~ENH;
        g[H + i] += e;
        g[H + I + h * I + i] += e;
      }
    }
    return f;
  };
  const m = minimize(fg, x0, { maxIter: 2000, gradTol: 1e-3, relTol: 1e-11, log });
  return {
    heroes,
    hero: m.x.slice(0, H),
    item: m.x.slice(H, H + I),
    heroItem: m.x.slice(H + I),
    rate,
    held,
    iterations: m.iterations,
    converged: m.converged,
  };
}

/** The item-value table of a fit: per hero, every item it held on Fit, in hundredths of a win-rate point. */
export function valuesOf(fit: RidgeFit, ids: number[]): ItemValueFile {
  const I = ids.length;
  const heroes: ItemValueFile['heroes'] = {};
  fit.heroes.forEach((hid, h) => {
    const p = Math.min(0.99, Math.max(0.01, fit.rate[h]));
    const base = logit(p);
    heroes[String(hid)] = ids.map((_, i) => (fit.held[h * I + i] > 0 ? Math.round(10000 * (sigmoid(base + fit.item[i] + fit.heroItem[h * I + i]) - p)) : null));
  });
  return { ids, heroes };
}

/**
 * The four settings, one fit per penalty on Fit (heroes with Fit rows), in the grid's order. The fits run from the
 * largest penalty down, each starting from the one before (the weakest penalty converges slowly from a cold start).
 */
export function gridB(rows: Rows, blocks: Int8Array, heroes: number[], log = console.log): GridEntry[] {
  const out = new Map<number, GridEntry>();
  let warm: RidgeFit | undefined;
  for (const lambda of [...PENALTIES].sort((a, b) => b - a)) {
    const t0 = Date.now();
    const fit = ridgeFit(
      rows,
      (r) => blocks[r] === FIT,
      heroes,
      lambda,
      warm,
      (s) => log(`  penalty ${lambda}:${s}`),
    );
    warm = fit;
    log(`  penalty ${lambda}: ${fit.iterations} iterations${fit.converged ? '' : ' (stopped before converging)'}, ${Math.round((Date.now() - t0) / 1000)} s`);
    out.set(lambda, { label: `penalty ${lambda}`, setting: settingB, values: valuesOf(fit, rows.ids) });
  }
  return PENALTIES.map((l) => out.get(l)!);
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  await runApproach('b', (ctx) =>
    gridB(
      ctx.rows,
      ctx.blocks,
      [...ctx.inputs.keys()].sort((a, b) => a - b),
    ),
  );
