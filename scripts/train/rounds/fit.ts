import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { packWin, reachShares, WIN_ROUNDS, winScore, unpackWin, type PackedWin, type WinTerms, type WinVecs } from '../../../src/draft/core/win-table.ts';
import { packSe, seOfRuns, type SeTerms } from '../../../src/draft/core/win-se.ts';
import { WIN_SE, WIN_TABLE } from '../../build/bundle-data.ts';
import { ROOT } from '../../paths.ts';
import { minimize } from '../lbfgs.ts';
import { DRAFTS, FRESH, rng } from '../sets.ts';
import { fromWorkers, runScript, servePart, workerCount } from '../workers.ts';
import { axesOf, readWindows, ROUNDS, type Axes, type RoundSet, type Windows } from './data.ts';
import { layoutOf, lossOf, scaleOf, scoreOf, type FitOpts, type Layout, type Model } from './model.ts';
import { ROUNDS_DIR } from './read.ts';
import { meanLoss, median, pairedGap, quantile, type Gap } from './stats.ts';

export const STATE = join(ROUNDS_DIR, 'fit-state.json');
const NEW_DRAFTS = join(ROOT, 'build', 'train', 'drafts-new.jsonl.gz');
const L2_GRID = [1, 4, 16, 64];
const PLAYER_L2_GRID = [4, 16, 64, 256];
const RANK = 8;
const KEEP_SE = 2;
const BOOTSTRAPS = 24;
const MAX_ITER = 300;
const BOOT_ITER = 60;
const BOOT_LONG = 240;
const LONG_BOOTSTRAPS = 6;
const BOOT_DIR = join(ROUNDS_DIR, 'boot');
const BOOT_STEP = 1e5;
const LONG_MOVE = 0.1;
const SE_LEVELS = 90;
const REL_TOL = 1e-7;
const VEC_START = 0.01;
const BYTES_CAP = 40000;
const STEPS = [1000, 500, 250, 100];
const SIGN_QUANTILES = [0.1, 0.3, 0.7, 0.9];

export interface WinFacts {
  fitMatches: number;
  tuneMatches: number;
  heldMatches: number;
  leftOut: number;
  l2: number;
  playerL2: number;
  tuneLoss: { l2: number; loss: number }[];
  playerTuneLoss: { l2: number; loss: number }[];
  duelWeight: number;
  rank: { size: number; tuneGain: number; se: number; kept: boolean };
  bootstraps: number;
  tie: number;
  reach: number[];
  se: { iterations: number; median60: number; median240: number; longSeeds: number };
}
export interface FitState {
  l2: number;
  playerL2: number;
  rank: number;
  accounts: number;
  tune: { l2: number; loss: number }[];
  playerTune: { l2: number; loss: number }[];
  gain: Gap;
}
export const vectorOf = (state: FitState): string => (state.rank ? 'ranked' : 'full');
export const binOf = (name: string): string => join(ROUNDS_DIR, `${name}.bin`);
export function readVector(name: string): Float64Array {
  const b = readFileSync(binOf(name));
  return new Float64Array(b.buffer, b.byteOffset, b.byteLength / 8).slice();
}
const writeVector = (name: string, x: Float64Array): void => writeFileSync(binOf(name), Buffer.from(x.buffer, x.byteOffset, x.byteLength));

export function draftMatchIds(): Set<number> {
  const out = new Set<number>();
  for (const file of [DRAFTS, FRESH, NEW_DRAFTS]) {
    if (!existsSync(file)) continue;
    for (const line of gunzipSync(readFileSync(file)).toString('utf8').split('\n')) if (line) out.add((JSON.parse(line) as { m: number }).m);
  }
  return out;
}

export const optsOf = (state: { l2: number; playerL2: number }, items = true): FitOpts => ({ l2: state.l2, playerL2: state.playerL2, items, players: true });
export function fitOn(m: Model, d: RoundSet, x0: Float64Array, maxIter = MAX_ITER): Float64Array {
  const scale = scaleOf(m, d);
  const loss = lossOf(m, d);
  const x = new Float64Array(m.at.size);
  const gx = new Float64Array(m.at.size);
  const scaled = (u: Float64Array, g: Float64Array): number => {
    for (let i = 0; i < x.length; i++) x[i] = u[i] * scale[i];
    const f = loss(x, gx);
    for (let i = 0; i < x.length; i++) g[i] = gx[i] * scale[i];
    return f;
  };
  const done = minimize(
    scaled,
    x0.map((v, i) => v / scale[i]),
    { maxIter, relTol: REL_TOL, log: m.opts.weights ? undefined : (line) => console.log(line) },
  );
  console.log(
    `  L2 ${m.opts.l2}${m.opts.items ? '' : ', heroes only'}${m.at.rank ? `, rank ${m.at.rank}` : ''}: ${done.iterations} iterations, loss ${done.f.toFixed(1)}`,
  );
  return done.x.map((v, i) => v * scale[i]);
}

function vecsOf(ax: Axes, at: Layout, x: Float64Array): WinVecs {
  const hero = new Map(ax.heroes.map((id, h) => [id, Array.from(x.subarray(at.heroVec + h * at.rank, at.heroVec + (h + 1) * at.rank))]));
  return { rank: at.rank, hero, item: Array.from(x.subarray(at.itemVec, at.itemVec + at.items * at.rank)) };
}

export function termsOf(ax: Axes, at: Layout, x: Float64Array): { heroes: Map<number, number[]>; rest: Omit<WinTerms, 'hero'> } {
  const beta = x[at.duel];
  const heroes = new Map<number, number[]>();
  ax.heroes.forEach((id, h) => {
    const row: number[] = [];
    for (let i = 0; i < at.items; i++) row.push(x[at.heroItem + h * at.items + i] + beta * ax.duel[h * at.items + i]);
    heroes.set(id, row);
  });
  const itemRound = Array.from(x.subarray(at.itemRound, at.itemRound + at.items * ROUNDS));
  const enhanced = ax.items.map((_, i) => x[at.enhanced + i] + beta * ax.duelEnhanced[i]);
  return { heroes, rest: at.rank ? { itemRound, enhanced, vecs: vecsOf(ax, at, x) } : { itemRound, enhanced } };
}

function cardScores(ax: Axes, at: Layout, x: Float64Array, reach: number[]): number[] {
  const t = termsOf(ax, at, x);
  const table = unpackWin(packWin(ax.items, t.heroes, t.rest, { step: 1e6, tie: 0, cuts: [], reach }));
  const out: number[] = [];
  for (const hero of ax.heroes)
    for (const id of ax.items) for (let round = 1; round <= WIN_ROUNDS; round++) out.push(winScore(table, hero, { id, enhanced: false }, round)?.total ?? 0);
  return out;
}

interface BootRun {
  short: SeTerms;
  long: SeTerms | null;
}
const bootFile = (i: number): string => join(BOOT_DIR, `${i}.json`);

function poisson(next: () => number): number {
  const stop = Math.exp(-1);
  let k = 0;
  for (let p = next(); p > stop; p *= next()) k++;
  return Math.min(255, k);
}

async function loaded(): Promise<{ ax: Axes; w: Windows }> {
  const ax = axesOf();
  return { ax, w: await readWindows(ax, draftMatchIds()) };
}

async function work(part: { part: number; of: number }): Promise<void> {
  const { ax, w } = await loaded();
  const state = JSON.parse(readFileSync(STATE, 'utf8')) as FitState;
  const at = layoutOf(ax, w.accounts, state.rank);
  const start = readVector(vectorOf(state));
  mkdirSync(BOOT_DIR, { recursive: true });
  const flat = (x: Float64Array): SeTerms => {
    const t = termsOf(ax, at, x);
    const cut = (xs: number[]): number[] => xs.map((v) => Math.round(v * BOOT_STEP) / BOOT_STEP);
    return { hero: [...t.heroes.values()].map(cut), itemRound: cut(t.rest.itemRound), enhanced: cut(t.rest.enhanced) };
  };
  await servePart(part, BOOTSTRAPS, (i) => {
    if (existsSync(bootFile(i))) return i;
    const next = rng(i + 1);
    const weights = Uint8Array.from({ length: w.sets.fit.matches }, () => poisson(next));
    const m: Model = { ax, at, opts: { ...optsOf(state), weights } };
    const short = fitOn(m, w.sets.fit, start, BOOT_ITER);
    const long = i < LONG_BOOTSTRAPS ? fitOn(m, w.sets.fit, short, BOOT_LONG - BOOT_ITER) : null;
    const run: BootRun = { short: flat(short), long: long && flat(long) };
    writeFileSync(bootFile(i), JSON.stringify(run));
    return i;
  });
}

function reachOf(fit: RoundSet): number[] {
  const reach = new Array<number>(WIN_ROUNDS).fill(0);
  for (let m = 0; m < fit.matches; m++) for (let r = 0; r < Math.min(WIN_ROUNDS, fit.rounds[m]); r++) reach[r]++;
  return reach;
}

function cutsOf(scores: number[], reach: number[]): number[] {
  const weight = reach.map((_, from) => reachShares({ reach }, from + 1).reduce((a, v) => a + v, 0));
  const each = scores.map((s, k) => s / weight[k % WIN_ROUNDS]).sort((a, b) => a - b);
  return SIGN_QUANTILES.map((q) => Math.round(quantile(each, q) * 1e4) / 1e4);
}

interface Spread {
  se: { hero: number[][]; enhanced: number[] };
  facts: WinFacts['se'];
  runs: number;
}
function spreadOf(reach: number[]): Spread {
  const runs = Array.from({ length: BOOTSTRAPS }, (_, i) => JSON.parse(readFileSync(bootFile(i), 'utf8')) as BootRun);
  const both = runs.filter((r) => r.long !== null);
  const short = seOfRuns(
    runs.map((r) => r.short),
    reach,
  );
  const long = seOfRuns(
    both.map((r) => r.long as SeTerms),
    reach,
  );
  const mid = (se: { hero: number[][] }): number => median(se.hero.flat());
  const median60 = mid(
    seOfRuns(
      both.map((r) => r.short),
      reach,
    ),
  );
  const median240 = mid(long);
  const moved = Math.abs(median240 / median60 - 1) > LONG_MOVE;
  console.log(
    `bootstrap spread on ${both.length} seeds: median ${median60.toFixed(5)} at ${BOOT_ITER} iterations, ${median240.toFixed(5)} at ${BOOT_LONG}; ${moved ? `more than ${LONG_MOVE * 100}% apart, the ${BOOT_LONG}-iteration spreads of ${both.length} seeds ship` : `within ${LONG_MOVE * 100}%, the ${BOOT_ITER}-iteration spreads of ${runs.length} seeds ship`}`,
  );
  return {
    se: moved ? long : short,
    facts: { iterations: moved ? BOOT_LONG : BOOT_ITER, median60, median240, longSeeds: both.length },
    runs: moved ? both.length : runs.length,
  };
}

function writeSe(ax: Axes, spread: Spread, made: string): void {
  const all = [...spread.se.hero.flat(), ...spread.se.enhanced].filter((v) => v > 0);
  const base = Math.min(...all);
  const ratio = (Math.max(...all) / base) ** (1 / (SE_LEVELS - 1));
  const text = JSON.stringify({ made, facts: { ...spread.facts, bootstraps: spread.runs }, table: packSe(ax.items, ax.heroes, spread.se, base, ratio) }) + '\n';
  writeFileSync(WIN_SE, text);
  console.log(`standard errors: ${Buffer.byteLength(text)} bytes in ${WIN_SE}, from ${base.toFixed(5)} in steps of ${((ratio - 1) * 100).toFixed(1)}%`);
}

function packed(
  terms: ReturnType<typeof termsOf>,
  items: number[],
  facts: { tie: number; cuts: number[]; reach: number[] },
  file: { made: string; facts: object },
): { table: PackedWin; text: string } {
  for (const step of STEPS) {
    const table = packWin(items, terms.heroes, terms.rest, { step, ...facts });
    const text = JSON.stringify({ ...file, table }) + '\n';
    if (Buffer.byteLength(text) <= BYTES_CAP) return { table, text };
  }
  throw new Error(`the win table does not pack under ${BYTES_CAP} bytes`);
}

function stamp(): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', dateStyle: 'short', timeStyle: 'short', hour12: false }).format(new Date());
  return `${p.replace(',', '')} ET`;
}

interface Tried {
  l2: number;
  loss: number;
}
interface Tuned {
  l2: number;
  playerL2: number;
  x: Float64Array;
  tune: Tried[];
  playerTune: Tried[];
}
interface Grid {
  values: number[];
  start: Float64Array;
  opts: (v: number) => { l2: number; playerL2: number };
  name: string;
}
function tuneOver(ax: Axes, w: Windows, grid: Grid): { best: number; x: Float64Array; tried: Tried[] } {
  const at = layoutOf(ax, w.accounts, 0);
  let x = grid.start;
  let best: { l2: number; x: Float64Array; loss: number } | null = null;
  const tried: Tried[] = [];
  for (const l2 of [...grid.values].reverse()) {
    const m: Model = { ax, at, opts: optsOf(grid.opts(l2)) };
    x = fitOn(m, w.sets.fit, x);
    const loss = meanLoss(scoreOf(m, w.sets.tune, x));
    console.log(`  ${grid.name} ${l2}: Tune log-loss ${loss.toFixed(5)}`);
    tried.push({ l2, loss });
    if (!best || loss < best.loss) best = { l2, x, loss };
  }
  if (!best) throw new Error(`no ${grid.name} to try`);
  return { best: best.l2, x: best.x, tried: tried.reverse() };
}
function tuneL2(ax: Axes, w: Windows): Tuned {
  const top = Math.max(...L2_GRID);
  const start = new Float64Array(layoutOf(ax, w.accounts, 0).size);
  const players = tuneOver(ax, w, { values: PLAYER_L2_GRID, start, opts: (playerL2) => ({ l2: top, playerL2 }), name: 'player L2' });
  const items = tuneOver(ax, w, { values: L2_GRID, start: players.x, opts: (l2) => ({ l2, playerL2: players.best }), name: 'L2' });
  return { l2: items.best, playerL2: players.best, x: items.x, tune: items.tried, playerTune: players.tried };
}

function tryRank(ax: Axes, w: Windows, base: Tuned): { gain: Gap; kept: boolean; x: Float64Array; at: Layout } {
  const plain = layoutOf(ax, w.accounts, 0);
  const at = layoutOf(ax, w.accounts, RANK);
  const x0 = new Float64Array(at.size);
  x0.set(base.x);
  const next = rng(RANK);
  for (let i = at.heroVec; i < at.size; i++) x0[i] = (next() - 0.5) * VEC_START;
  const m: Model = { ax, at, opts: optsOf(base) };
  const x = fitOn(m, w.sets.fit, x0);
  const gain = pairedGap(scoreOf({ ax, at: plain, opts: optsOf(base) }, w.sets.tune, base.x), scoreOf(m, w.sets.tune, x));
  const kept = gain.mean > KEEP_SE * gain.se;
  console.log(
    `  rank ${RANK} of hero against enemy item: Tune log-loss lower by ${gain.mean.toFixed(6)} (paired SE ${gain.se.toFixed(6)}), ${kept ? 'kept' : 'not kept'}`,
  );
  return { gain, kept, x, at };
}

function fitAll(ax: Axes, w: Windows): FitState {
  const base = tuneL2(ax, w);
  const at = layoutOf(ax, w.accounts, 0);
  const heroOnly = fitOn({ ax, at, opts: optsOf(base, false) }, w.sets.fit, new Float64Array(at.size));
  const ranked = tryRank(ax, w, base);
  writeVector('full', base.x);
  writeVector('hero-only', heroOnly);
  writeVector('ranked', ranked.x);
  const state: FitState = {
    l2: base.l2,
    playerL2: base.playerL2,
    rank: ranked.kept ? RANK : 0,
    accounts: w.accounts,
    tune: base.tune,
    playerTune: base.playerTune,
    gain: ranked.gain,
  };
  writeFileSync(STATE, JSON.stringify(state));
  return state;
}

async function main(): Promise<void> {
  mkdirSync(ROUNDS_DIR, { recursive: true });
  const { ax, w } = await loaded();
  const { fit, tune, held } = w.sets;
  console.log(
    `rounds: Fit ${fit.matches} matches, Tune ${tune.matches}, Held-out ${held.matches} (not read here); ${w.leftOut} replay-draft matches left out of Fit; ${w.accounts} players`,
  );
  const state = process.argv.includes('--bootstrap-only') ? (JSON.parse(readFileSync(STATE, 'utf8')) as FitState) : fitAll(ax, w);
  const at = layoutOf(ax, w.accounts, state.rank);
  const x = readVector(vectorOf(state));
  await fromWorkers<number>(fileURLToPath(import.meta.url), workerCount() || 1, BOOTSTRAPS);
  const reach = reachOf(fit);
  const spread = spreadOf(reach);
  const tie = Math.round(median(spread.se.hero.flat()) * 1e4) / 1e4;
  const facts: WinFacts = {
    fitMatches: fit.matches,
    tuneMatches: tune.matches,
    heldMatches: held.matches,
    leftOut: w.leftOut,
    l2: state.l2,
    playerL2: state.playerL2,
    tuneLoss: state.tune,
    playerTuneLoss: state.playerTune,
    duelWeight: Math.round(x[at.duel] * 1e4) / 1e4,
    rank: { size: RANK, tuneGain: state.gain.mean, se: state.gain.se, kept: state.rank > 0 },
    bootstraps: spread.runs,
    tie,
    reach,
    se: spread.facts,
  };
  const { table, text } = packed(termsOf(ax, at, x), ax.items, { tie, cuts: cutsOf(cardScores(ax, at, x, reach), reach), reach }, { made: stamp(), facts });
  writeSe(ax, spread, stamp());
  writeFileSync(WIN_TABLE, text);
  console.log(
    `win table: L2 ${state.l2}, player L2 ${state.playerL2}, duel weight ${facts.duelWeight}, ${state.rank ? `rank ${state.rank} terms in` : 'no rank terms'}, tie margin ${tie} from ${spread.runs} bootstrap fits, step 1/${table.step}, ${Buffer.byteLength(text)} bytes in ${WIN_TABLE}`,
  );
}
runScript(import.meta.url, work, main);
