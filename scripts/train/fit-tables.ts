import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type FitCard, packFit, type PackedFit, roundFit, scoreSet, unpackFit } from '../../src/draft/core/fit-table.ts';
import type { Fitted } from '../../src/draft/core/types.ts';
import { FIT_TABLE, fullData } from '../build/bundle-data.ts';
import { ROOT, etStamp } from '../paths.ts';
import { replayRule } from '../report/replay.ts';
import { infoOf, tiedTop } from './fit.ts';
import { fitX, holdOut, MOD_INPUTS, trainable, xSetOf, type XModel, type XSet } from './fit-pairs.ts';
import type { DraftMatch } from './replays/read-match.ts';
import { gameFactsOf, readWindows, rowsOf } from './sets.ts';

const SHIPPED_BEFORE = join(ROOT, 'build', 'train', 'fit-before.json');
const L2_GRID = [2, 4, 8, 16];
const PAIR_SCALES = [0, 0.25, 0.5, 0.75, 1];
const SCALE_SLACK = 0.1;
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
  newTestMatches: number;
  withNew: boolean;
  holdSets: number;
  l2: number;
  l2Tried: { l2: number; y1: number }[];
  pairScale: number;
  scalesTried: { scale: number; y1: number }[];
  tie: number;
  margins: MarginBin[];
  freshSets: number;
  freshY1: { refit: number; shipped: number };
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
export const y1Of = (m: Fitted, sets: XSet[]): number =>
  sets.length ? (100 * sets.filter((s) => tiedTop(utilitiesOf(m, s)).includes(s.kept)).length) / sets.length : 0;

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

export function smallestNear<T extends { y1: number }>(tried: T[], slack: number): T {
  const best = Math.max(...tried.map((t) => t.y1));
  return tried.find((t) => t.y1 >= best - slack) as T;
}

function setsOf(ds: DraftMatch[], full: ReturnType<typeof fullData>): XSet[] {
  const g = gameFactsOf(full);
  const info = infoOf(full.items);
  return trainable(
    ds
      .flatMap((d) => rowsOf(d, g))
      .flatMap((r) => (r.kept === null ? [] : [xSetOf(r, g, (reads) => replayRule({ ...reads, rerolls: 0 }), info)]))
      .filter((s): s is XSet => s !== null),
  );
}

function converged(m: XModel, name: string): XModel {
  if (!m.converged) throw new Error(`the ${name} fit stopped at ${m.iterations} iterations before it converged`);
  return m;
}

function chosenOnHoldout(
  fitSets: XSet[],
  log: (l: string) => void,
): Pick<FitFacts, 'holdSets' | 'l2' | 'l2Tried' | 'pairScale' | 'scalesTried' | 'tie' | 'margins'> {
  const { old, hold } = holdOut(fitSets);
  const fits = L2_GRID.map((l2) => {
    const model = fitX(old, { l2, inputs: MOD_INPUTS, pairs: true });
    log(`L2 ${l2}: Y1 on the newest ${hold.length} Fit sets ${y1Of(model, hold).toFixed(2)}`);
    return { l2, y1: y1Of(model, hold), model };
  });
  const best = fits.reduce((a, t) => (t.y1 >= a.y1 ? t : a));
  const scalesTried = PAIR_SCALES.map((scale) => ({ scale, y1: y1Of(scaledPairs(best.model, scale), hold) }));
  const { scale } = smallestNear(scalesTried, SCALE_SLACK);
  const margins = marginBins(scaledPairs(best.model, scale), hold);
  return {
    holdSets: hold.length,
    l2: best.l2,
    l2Tried: fits.map(({ l2, y1 }) => ({ l2, y1 })),
    pairScale: scale,
    scalesTried,
    tie: tieMarginOf(margins),
    margins,
  };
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
  log(
    `${fitSets.length} Fit sets of ${w.fit.length} matches (${w.withNew ? 'with' : 'without'} the ${w.fresher.length} new matches), ${fresh.length} fresh Test sets`,
  );
  const chosen = chosenOnHoldout(fitSets, log);
  log(`L2 ${chosen.l2}, pair scale ${chosen.pairScale}, tie margin ${chosen.tie}`);
  const refit = scaledPairs(converged(fitX(fitSets, { l2: chosen.l2, inputs: MOD_INPUTS, pairs: true }), 'final'), chosen.pairScale);
  const freshY1 = { refit: y1Of(refit, fresh), shipped: y1Of(earlier, fresh) };
  const shipped = freshY1.refit < freshY1.shipped ? 'earlier table' : 'refit';
  const { mean, sd, w: weights, card, heroCard, pair } = shipped === 'refit' ? refit : scaledPairs(earlier, chosen.pairScale);
  const file: FitFile = {
    made: `${etStamp(new Date())} ET`,
    facts: {
      fitMatches: w.fit.length,
      fitSets: fitSets.length,
      newMatches: w.fresher.length,
      newTestMatches: w.newTest.length,
      withNew: w.withNew,
      ...chosen,
      freshSets: fresh.length,
      freshY1,
      shipped,
    },
    table: packFit({ mean, sd, w: weights, card, heroCard, pair }),
  };
  writeFileSync(FIT_TABLE, JSON.stringify(file) + '\n');
  log(`fresh Test Y1: refit ${freshY1.refit.toFixed(2)}, shipped ${freshY1.shipped.toFixed(2)}; the ${shipped} is written to ${FIT_TABLE}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
