import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type FitCard, packFit, type PackedFit, roundFit, scoreSet, unpackFit } from '../../src/draft/core/fit-table.ts';
import type { Fitted } from '../../src/draft/core/types.ts';
import { FIT_TABLE, fullData } from '../build/bundle-data.ts';
import { etStamp } from '../paths.ts';
import { replayGap } from '../report/replay.ts';
import { infoOf, MAX_ITER, tiedTop } from './fit.ts';
import { fitX, holdOut, type XModel } from './fit-pairs.ts';
import { fitSetOf, MOD_INPUTS, type XSet } from './fit-sets.ts';
import type { DraftMatch } from './replays/read-match.ts';
import { gameFactsOf, type GameFacts, readsOf, readWindows, rng, rowsOf, type SetRow } from './sets.ts';
import { fromWorkers, runScript, servePart, workerCount } from './workers.ts';

const L2 = 16;
const PAIR_SCALE = 1;
const KEEP_ROUNDS = 5;
const LAST_SET = 3;
export const TIE_GRID = [0.1, 0.2, 0.3, 0.4, 0.5];
const TIE_SES = 2;
const RESAMPLES = 200;
const RESAMPLE_SEED = 1;

interface Rate {
  value: number;
  se: number;
  sets: number;
  matches: number;
}
export function clusterRate(items: { m: number; v: number }[]): Rate {
  const by = new Map<number, { sum: number; n: number }>();
  for (const x of items) {
    const g = by.get(x.m) ?? { sum: 0, n: 0 };
    g.sum += x.v;
    g.n++;
    by.set(x.m, g);
  }
  const groups = [...by].sort((a, b) => a[0] - b[0]).map(([, g]) => g);
  const draw = rng(RESAMPLE_SEED);
  const means: number[] = [];
  for (let k = 0; k < RESAMPLES && groups.length; k++) {
    let sum = 0;
    let n = 0;
    for (let i = 0; i < groups.length; i++) {
      const g = groups[Math.floor(draw() * groups.length)];
      sum += g.sum;
      n += g.n;
    }
    means.push((100 * sum) / n);
  }
  const mean = means.reduce((a, b) => a + b, 0) / Math.max(1, means.length);
  const se = means.length > 1 ? Math.sqrt(means.reduce((a, b) => a + (b - mean) ** 2, 0) / (means.length - 1)) : 0;
  const total = items.reduce((a, x) => a + x.v, 0);
  return { value: items.length ? (100 * total) / items.length : 0, se, sets: items.length, matches: groups.length };
}

export interface MarginBin {
  under: number;
  sets: number;
  top: number;
}
export interface MarginShare {
  under: number;
  sets: number;
  share: number;
  se: number;
}
export interface FitFacts {
  fitMatches: number;
  fitSets: number;
  newMatches: number;
  holdSets: number;
  l2: number;
  pairScale: number;
  tie: number;
  margins: MarginBin[];
  freshSets: number;
  freshY1: { refit: number; se: number };
  iterations: number;
  keepSets: number[][];
}
export interface FitFile {
  made: string;
  facts: FitFacts;
  table: PackedFit;
}

export function scaledPairs<T extends Fitted>(m: T, scale: number): T {
  return roundFit({ ...m, pair: Object.fromEntries(Object.entries(m.pair ?? {}).map(([k, v]) => [k, v * scale])) });
}

const utilitiesOf = (m: Fitted, s: XSet): number[] => scoreSet(m, s.hero, s.cards as FitCard[]).u;
const hitOf = (m: Fitted, s: XSet): number => (tiedTop(utilitiesOf(m, s)).includes(s.kept) ? 1 : 0);
export const y1Of = (m: Fitted, sets: XSet[]): number => (sets.length ? (100 * sets.reduce((a, s) => a + hitOf(m, s), 0)) / sets.length : 0);

export function marginBins(m: Fitted, sets: XSet[]): MarginBin[] {
  const bins = TIE_GRID.map((under) => ({ under, sets: 0, top: 0 }));
  for (const s of sets) {
    const u = utilitiesOf(m, s);
    const [first, second] = u.map((_, i) => i).sort((a, b) => u[b] - u[a] || a - b);
    const bin = bins.find((b) => u[first] - u[second] < b.under);
    if (!bin || (s.kept !== first && s.kept !== second)) continue;
    bin.sets++;
    if (s.kept === first) bin.top++;
  }
  return bins;
}

const shareOf = (under: number, sets: number, top: number): MarginShare => {
  const p = sets ? top / sets : 0.5;
  return { under, sets, share: 100 * p, se: sets ? 100 * Math.sqrt((p * (1 - p)) / sets) : 0 };
};
export const sharesIn = (bins: MarginBin[]): MarginShare[] => bins.map((b) => shareOf(b.under, b.sets, b.top));
export function sharesUnder(bins: MarginBin[]): MarginShare[] {
  const sum = (i: number, key: 'sets' | 'top'): number => bins.slice(0, i + 1).reduce((a, x) => a + x[key], 0);
  return bins.map((b, i) => shareOf(b.under, sum(i, 'sets'), sum(i, 'top')));
}

export function tieMarginOf(bins: MarginBin[]): number {
  const even = sharesIn(bins).filter((s) => s.sets > 0 && Math.abs(s.share - 50) <= TIE_SES * s.se);
  return even.length ? Math.max(...even.map((s) => s.under)) : TIE_GRID[0];
}

export function fitRecipe(sets: XSet[], maxIter = MAX_ITER): XModel {
  return scaledPairs(fitX(sets, { l2: L2, inputs: MOD_INPUTS, pairs: true, maxIter }), PAIR_SCALE);
}

function converged(sets: XSet[], log: (l: string) => void): XModel {
  for (let cap = MAX_ITER; ; cap *= 2) {
    const m = fitRecipe(sets, cap);
    log(`fit of ${sets.length} sets: ${m.converged ? 'converged' : 'not converged'} after ${m.iterations} iterations, cap ${cap}`);
    if (m.converged) return m;
  }
}

function setsOf(ds: DraftMatch[], full: ReturnType<typeof fullData>): XSet[] {
  const g = gameFactsOf(full);
  const info = infoOf(full.items);
  return ds
    .flatMap((d) => rowsOf(d, g))
    .map((r) => fitSetOf(r, g, info))
    .filter((s): s is XSet => s !== null);
}

const keepRows = (g: GameFacts): SetRow[] =>
  readWindows()
    .fit.flatMap((d) => rowsOf(d, g))
    .filter((r) => r.rerolls > 0 && r.choice > 1);

export function keepValues(gaps: { round: number; choice: number; gap: number }[]): { keep: number[][]; sets: number[][] } {
  const keep: number[][] = [];
  const sets: number[][] = [];
  for (let round = 1; round <= KEEP_ROUNDS; round++) {
    const at = (choice: number): number[] => gaps.filter((x) => x.round === round && x.choice === choice).map((x) => x.gap);
    const mean = (xs: number[], floor: number): number => (xs.length ? xs.reduce((a, v) => a + Math.max(v, floor), 0) / xs.length : 0);
    const last = mean(at(LAST_SET), 0);
    keep.push([mean(at(LAST_SET - 1), last), last]);
    sets.push([at(LAST_SET - 1).length, at(LAST_SET).length]);
  }
  return { keep, sets };
}

async function workPart(at: { part: number; of: number }): Promise<void> {
  const g = gameFactsOf(fullData());
  const rows = keepRows(g);
  const m = unpackFit((JSON.parse(readFileSync(FIT_TABLE, 'utf8')) as FitFile).table);
  await servePart(at, rows.length, (i) => {
    const reads = readsOf(rows[i], g);
    return reads && replayGap(reads, m);
  });
}

async function main(): Promise<void> {
  const log = (l: string): void => console.log(`${etStamp(new Date())} ET  ${l}`);
  const w = readWindows();
  if (!w.fit.length) throw new Error('no Fit matches: run npm run drafts:read first');
  const full = fullData();
  const fitSets = setsOf(w.fit, full);
  const fresh = setsOf(w.fresh, full);
  log(`${fitSets.length} Fit sets of ${w.fit.length} matches, ${fresh.length} fresh Test sets, ${w.newTest.length} new matches left out`);
  const { old, hold } = holdOut(fitSets);
  const margins = marginBins(fitRecipe(old), hold);
  const tie = tieMarginOf(margins);
  log(`L2 ${L2}, pair scale ${PAIR_SCALE}, tie margin ${tie}`);
  const refit = converged(fitSets, log);
  const fit = clusterRate(fresh.map((s) => ({ m: s.m, v: hitOf(refit, s) })));
  const { mean, sd, w: weights, card, heroCard, pair } = refit;
  const facts: FitFacts = {
    fitMatches: w.fit.length,
    fitSets: fitSets.length,
    newMatches: w.newTest.length,
    holdSets: hold.length,
    l2: L2,
    pairScale: PAIR_SCALE,
    tie,
    margins,
    freshSets: fresh.length,
    freshY1: { refit: y1Of(refit, fresh), se: fit.se },
    iterations: refit.iterations,
    keepSets: [],
  };
  const write = (keep?: number[][]): void =>
    writeFileSync(
      FIT_TABLE,
      JSON.stringify({ made: `${etStamp(new Date())} ET`, facts, table: packFit({ mean, sd, w: weights, card, heroCard, pair, keep }) }) + '\n',
    );
  write();
  const rows = keepRows(gameFactsOf(full));
  const gaps = await fromWorkers<number>(fileURLToPath(import.meta.url), workerCount() || 1, rows.length);
  const kept = keepValues(rows.flatMap((r, i) => (gaps[i] === null ? [] : [{ round: r.round, choice: r.choice, gap: gaps[i] }])));
  facts.keepSets = kept.sets;
  write(kept.keep);
  log(
    `fresh Test Y1 ${facts.freshY1.refit.toFixed(2)}, SE ${fit.se.toFixed(2)}; keep values by round, on set 1 and on set 2: ${JSON.stringify(kept.keep)} from ${JSON.stringify(kept.sets)} sets`,
  );
}

runScript(import.meta.url, workPart, main);
