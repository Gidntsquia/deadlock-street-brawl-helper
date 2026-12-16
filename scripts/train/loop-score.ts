import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fullData, WIN_TABLE } from '../build/bundle-data.ts';
import { ROOT, etStamp } from '../paths.ts';
import { replayCall } from '../report/replay.ts';
import { tiedTop } from './fit.ts';
import { agreed, clusterRate, hitOfSet, pairedGain, slicesText, type Rate, type RerollScore, type Scores, type SetScore } from './loop-stats.ts';
import { sampleOf } from './proof-stats.ts';
import { DRAFTS, fitOf, gameFactsOf, readDrafts, readsOf, rowsOf, type SetRow } from './sets.ts';
import { fromWorkers, runScript, servePart, workerCount } from './workers.ts';

const DIR = join(ROOT, 'build', 'loop-score');
const SAMPLE = join(DIR, 'reroll-sample.json');
const FOLDS = 5;
const REROLL_SETS = 1000;
const SAMPLE_SEED = 14;
const KEEP_SES = 2;
const RATE_BAND = [0.5, 2];
const MAX_GROWTH = 40000;
const SCORE_FILES = ['loop-score.ts', 'loop-stats.ts', 'sets.ts', 'workers.ts', 'proof-stats.ts'].map((f) => `scripts/train/${f}`);

interface Gain {
  value: number;
  se: number;
  credited: boolean;
}
interface Result extends Scores {
  commit: string;
  made: string;
  ref: string | null;
  scripts: string;
  drafts: string;
  packedBytes: number;
  seconds: { sets: number; y1: number; rerolls: number };
  dY: Gain | null;
  dR: Gain | null;
  score: number;
}
const git = (...args: string[]): string => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).trim();
function hashOf(files: string[]): string {
  const h = createHash('sha256');
  for (const f of files) h.update(f).update(readFileSync(f.startsWith('/') ? f : join(ROOT, f)));
  return h.digest('hex').slice(0, 16);
}
const draftsHash = (): string => hashOf([DRAFTS]);
const resultFile = (name: string): string => join(DIR, `${name}.json`);
const stored = (name: string): Result | null => (existsSync(resultFile(name)) ? (JSON.parse(readFileSync(resultFile(name), 'utf8')) as Result) : null);
function fitRows(): { rows: SetRow[]; full: ReturnType<typeof fullData> } {
  const full = fullData();
  const g = gameFactsOf(full);
  return { rows: fitOf(readDrafts()).flatMap((d) => rowsOf(d, g)), full };
}

const keptAt = (r: SetRow): number => r.cards.findIndex((c) => c.id === r.kept);
const scoredRows = (rows: SetRow[]): number[] => rows.flatMap((r, i) => (r.cards.length >= 2 && keptAt(r) >= 0 ? [i] : []));

function foldsOf(rows: SetRow[]): Map<number, number> {
  const ms = [...new Set(rows.map((r) => r.m))].sort((a, b) => a - b);
  return new Map(ms.map((m, rank) => [m, rank % FOLDS]));
}

function setScore(row: number, r: SetRow, full: ReturnType<typeof fullData>): SetScore | null {
  const reads = readsOf(r, gameFactsOf(full));
  const call = reads ? replayCall({ ...reads, rerolls: 0 }) : null;
  if (!call || call.plates.some((p) => p.score === null)) return null;
  const u = call.plates.map((p) => p.score as number);
  const kept = keptAt(r);
  const [first, second] = [...u].sort((a, b) => b - a);
  const top = Math.max(...u);
  const share = Math.exp(u[kept] - top) / u.reduce((a, v) => a + Math.exp(v - top), 0);
  return {
    row,
    m: r.m,
    hit: tiedTop(u).includes(kept) ? 1 : 0,
    margin: Math.round((first - second) * 100) / 100,
    round: r.round,
    hero: reads?.hero ?? 0,
    tier: full.items.find((i) => i.id === r.kept)?.item_tier ?? 0,
    enhanced: r.cards.some((c) => c.enhanced) ? 1 : 0,
    loss: Math.round(-Math.log(Math.max(share, 1e-9)) * 1e4) / 1e4,
  };
}

async function workPart(at: { part: number; of: number }): Promise<void> {
  const { rows, full } = fitRows();
  if (process.env.LOOP_JOB === 'y1') {
    const picks = scoredRows(rows);
    await servePart(at, picks.length, (i) => setScore(picks[i], rows[picks[i]], full));
  }
  const g = gameFactsOf(full);
  const picks = JSON.parse(readFileSync(SAMPLE, 'utf8')) as number[];
  await servePart(at, picks.length, (i): RerollScore => {
    const r = rows[picks[i]];
    const reads = readsOf(r, g);
    const call = reads ? replayCall(reads) : null;
    return { row: picks[i], m: r.m, round: r.round, rerolled: r.rer === 'yes' ? 1 : 0, called: call?.reroll ? 1 : 0 };
  });
}

async function workers<T>(job: string, count: number): Promise<T[]> {
  process.env.LOOP_JOB = job;
  const out = await fromWorkers<T>(fileURLToPath(import.meta.url), workerCount() || 1, count);
  return out.filter((x): x is Awaited<T> => x !== null);
}

function rerollPicks(rows: SetRow[]): number[] {
  const folds = foldsOf(rows);
  const pool = rows.flatMap((r, i) => (folds.get(r.m) === 0 && r.rerolls > 0 && r.cards.length >= 2 && (r.rer === 'yes' || r.kept !== null) ? [i] : []));
  return sampleOf(pool, REROLL_SETS, SAMPLE_SEED);
}

async function compute(): Promise<Pick<Result, 'y1' | 'rerolls' | 'packedBytes' | 'seconds'>> {
  const { rows } = fitRows();
  let t = Date.now();
  const y1 = (await workers<SetScore>('y1', scoredRows(rows).length)).sort((a, b) => a.row - b.row);
  const tY1 = (Date.now() - t) / 1000;
  t = Date.now();
  const picks = rerollPicks(rows);
  writeFileSync(SAMPLE, JSON.stringify(picks));
  const rerolls = await workers<RerollScore>('rerolls', picks.length);
  return { y1, rerolls, packedBytes: readFileSync(WIN_TABLE).length, seconds: { sets: 0, y1: tY1, rerolls: (Date.now() - t) / 1000 } };
}

function reference(commit: string, dirty: boolean): Result | null {
  const line = git('rev-list', '--max-count=400', commit).split('\n');
  for (const c of dirty ? line : line.slice(1)) {
    const r = stored(c);
    if (r) return r;
  }
  return null;
}

function gainOf(rate: Rate): Gain {
  return { value: rate.value, se: rate.se, credited: Math.abs(rate.value) >= KEEP_SES * rate.se && rate.value !== 0 };
}

async function resultOf(): Promise<Result> {
  const commit = git('rev-parse', 'HEAD');
  const dirty = git('status', '--porcelain', '--untracked-files=no') !== '';
  const have = dirty ? null : stored(commit);
  if (have) return have;
  const got = await compute();
  const ref = reference(commit, dirty);
  const dY = ref ? gainOf(pairedGain(got.y1, ref.y1, hitOfSet)) : null;
  const dR = ref ? gainOf(pairedGain(got.rerolls, ref.rerolls, agreed)) : null;
  const score = (ref?.score ?? 0) + (dY?.credited ? dY.value : 0) + (dR?.credited ? dR.value : 0);
  const result: Result = {
    commit: dirty ? `${commit} with uncommitted changes` : commit,
    made: `${etStamp(new Date())} ET`,
    ref: ref?.commit ?? null,
    scripts: hashOf(SCORE_FILES),
    drafts: draftsHash(),
    ...got,
    dY,
    dR,
    score: Math.round(score * 100) / 100,
  };
  writeFileSync(resultFile(dirty ? 'uncommitted' : commit), JSON.stringify(result));
  return result;
}

const f2 = (v: number): string => v.toFixed(2);
const signed = (v: number): string => `${v >= 0 ? '+' : ''}${f2(v)}`;
function scoreLine(name: string, rate: Rate, gain: Gain | null, seconds: number): string {
  const paired = gain
    ? `gain ${signed(gain.value)}, paired SE ${f2(gain.se)}, smallest detectable change ${f2(KEEP_SES * gain.se)}, ${gain.credited ? 'credited' : 'not credited'}`
    : `no reference to pair with, own SE ${f2(rate.se)}, smallest detectable change ${f2(KEEP_SES * rate.se)}`;
  return `${name} ${f2(rate.value)} on ${rate.sets} sets of ${rate.matches} matches; ${paired}; ${seconds.toFixed(0)} s`;
}

function calledRates(r: Result): { called: number; players: number } {
  const n = Math.max(1, r.rerolls.length);
  return { called: r.rerolls.filter((x) => x.called).length / n, players: r.rerolls.filter((x) => x.rerolled).length / n };
}

function printed(r: Result): void {
  const { called, players } = calledRates(r);
  const loss = r.y1.reduce((a, x) => a + x.loss, 0) / Math.max(1, r.y1.length);
  console.log(`loop:score ${r.commit.slice(0, 7)} (${r.made}) against ${r.ref ? r.ref.slice(0, 7) : 'no reference'}`);
  console.log(scoreLine(`Y1 on Fit`, clusterRate(r.y1.map((x) => ({ m: x.m, v: x.hit }))), r.dY, r.seconds.y1));
  console.log(scoreLine('Re-roll agreement', clusterRate(r.rerolls.map((x) => ({ m: x.m, v: agreed(x) }))), r.dR, r.seconds.rerolls));
  console.log(
    `re-roll called on ${f2(100 * called)}% of the sample, players re-rolled ${f2(100 * players)}%; log loss ${loss.toFixed(4)} a set (not scored); packed table ${r.packedBytes} bytes`,
  );
}

function chainStart(r: Result): Result {
  let at = r;
  for (let next = at.ref ? stored(at.ref) : null; next; next = at.ref ? stored(at.ref) : null) at = next;
  return at;
}

function guardFaults(r: Result): string[] {
  const start = chainStart(r);
  const { called, players } = calledRates(r);
  const out: string[] = [];
  if (hashOf(SCORE_FILES) !== start.scripts) out.push(`the score scripts differ from the start commit ${start.commit.slice(0, 7)}`);
  if (draftsHash() !== start.drafts) out.push(`the drafts file differs from the start commit ${start.commit.slice(0, 7)}`);
  if (called < RATE_BAND[0] * players || called > RATE_BAND[1] * players)
    out.push(`re-roll is called on ${f2(100 * called)}% of the sample, outside ${RATE_BAND[0]} to ${RATE_BAND[1]} times the players' ${f2(100 * players)}%`);
  if (r.packedBytes - start.packedBytes > MAX_GROWTH)
    out.push(`the packed table grew ${r.packedBytes - start.packedBytes} bytes over the start, more than ${MAX_GROWTH}`);
  return out;
}

async function main(args: string[]): Promise<void> {
  mkdirSync(DIR, { recursive: true });
  const r = await resultOf();
  printed(r);
  const at = args.indexOf('--slices');
  if (at >= 0) {
    const full = fullData();
    const names = new Map(full.heroes.map((h) => [h.id, h.name]));
    mkdirSync(args[at + 1], { recursive: true });
    writeFileSync(
      join(args[at + 1], 'slices.md'),
      slicesText(r, r.ref ? stored(r.ref) : null, (id) => names.get(id) ?? String(id)),
    );
  }
  if (args.includes('--guard')) {
    const faults = guardFaults(r);
    for (const f of faults) console.log(`guard: ${f}`);
    console.log(faults.length ? 'guard: failed, reported and not enforced' : 'guard: passed');
  }
  console.log(String(r.score));
}

runScript(import.meta.url, workPart, main);
