import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type FitCard, packFit, type PackedFit, roundFit, scoreSet, unpackFit } from '../../src/draft/core/fit-table.ts';
import type { Fitted } from '../../src/draft/core/types.ts';
import { FIT_TABLE, fullData } from '../build/bundle-data.ts';
import { ROOT, etStamp } from '../paths.ts';
import { infoOf, tiedTop } from './fit.ts';
import { fitX, holdOut, type XModel } from './fit-pairs.ts';
import { fitSetOf, MOD_INPUTS, type XSet } from './fit-sets.ts';
import { clusterRate } from './loop-stats.ts';
import type { DraftMatch } from './replays/read-match.ts';
import { gameFactsOf, readWindows, rowsOf } from './sets.ts';

const SHIPPED_BEFORE = join(ROOT, 'build', 'train', 'fit-before.json');
const L2 = 16;
const PAIR_SCALE = 1;
const SHIP_SES = 2;
export const TIE_GRID = [0.1, 0.2, 0.3, 0.4, 0.5];
const TIE_SES = 2;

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
  freshY1: { refit: number; shipped: number; se: number };
  shipped: 'refit' | 'earlier table';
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

export function fitRecipe(sets: XSet[]): XModel {
  return scaledPairs(fitX(sets, { l2: L2, inputs: MOD_INPUTS, pairs: true }), PAIR_SCALE);
}

function setsOf(ds: DraftMatch[], full: ReturnType<typeof fullData>): XSet[] {
  const g = gameFactsOf(full);
  const info = infoOf(full.items);
  return ds
    .flatMap((d) => rowsOf(d, g))
    .map((r) => fitSetOf(r, g, info))
    .filter((s): s is XSet => s !== null);
}

function main(): void {
  const log = (l: string): void => console.log(`${etStamp(new Date())} ET  ${l}`);
  const w = readWindows();
  if (!w.fit.length) throw new Error('no Fit matches: run npm run drafts:read first');
  if (!existsSync(SHIPPED_BEFORE)) copyFileSync(FIT_TABLE, SHIPPED_BEFORE);
  const earlier = unpackFit((JSON.parse(readFileSync(SHIPPED_BEFORE, 'utf8')) as FitFile).table);
  const full = fullData();
  const fitSets = setsOf(w.fit, full);
  const fresh = setsOf(w.fresh, full);
  log(`${fitSets.length} Fit sets of ${w.fit.length} matches, ${fresh.length} fresh Test sets, ${w.newTest.length} new matches left out`);
  const { old, hold } = holdOut(fitSets);
  const margins = marginBins(fitRecipe(old), hold);
  const tie = tieMarginOf(margins);
  log(`L2 ${L2}, pair scale ${PAIR_SCALE}, tie margin ${tie}`);
  const refit = fitRecipe(fitSets);
  if (!refit.converged) throw new Error(`the final fit stopped at ${refit.iterations} iterations before it converged`);
  const gain = clusterRate(fresh.map((s) => ({ m: s.m, v: hitOf(refit, s) - hitOf(earlier, s) })));
  const freshY1 = { refit: y1Of(refit, fresh), shipped: y1Of(earlier, fresh), se: gain.se };
  const shipped = freshY1.refit < freshY1.shipped - SHIP_SES * gain.se ? 'earlier table' : 'refit';
  const { mean, sd, w: weights, card, heroCard, pair } = shipped === 'refit' ? refit : earlier;
  const file: FitFile = {
    made: `${etStamp(new Date())} ET`,
    facts: {
      fitMatches: w.fit.length,
      fitSets: fitSets.length,
      newMatches: w.newTest.length,
      holdSets: hold.length,
      l2: L2,
      pairScale: PAIR_SCALE,
      tie,
      margins,
      freshSets: fresh.length,
      freshY1,
      shipped,
    },
    table: packFit({ mean, sd, w: weights, card, heroCard, pair }),
  };
  writeFileSync(FIT_TABLE, JSON.stringify(file) + '\n');
  log(
    `fresh Test Y1: refit ${freshY1.refit.toFixed(2)}, shipped ${freshY1.shipped.toFixed(2)}, paired SE ${gain.se.toFixed(2)}; the ${shipped} is written to ${FIT_TABLE}`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
