// The full yardstick, for major releases: the mod's call on every Test set of the high-elo drafts, the frozen old-window
// sets and the fresh window's. Y1 is the share of sets whose kept card is among the cards tied for the call's first card
// at 2 decimals; either card also counts the close call's second card. Each has a match-cluster bootstrap SE. Writes
// data/yardstick.json, which the report prints; it holds no account id.
import { fork } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Call, Reads } from '../../src/draft/types.ts';
import { ROOT, etStamp } from '../lib.ts';
import { firstCard, hitOf, type Hit } from './yardstick-quick.ts';
import { DRAFTS, FRESH, gameFactsOf, readDrafts, readsOf, rng, rowsOf, splitAt, type GameFacts, type SetRow } from './sets.ts';
import type { DraftMatch } from './drafts.ts';

export const YARDSTICK = join(ROOT, 'data', 'yardstick.json');
const RESAMPLES = 200;

export interface Rate {
  value: number;
  se: number;
}
export interface Scored {
  sets: number;
  matches: number;
  y1: Rate;
  either: Rate;
}
export interface Yardstick {
  made: string;
  frozen: Scored;
  fresh: Scored;
  /** Test sets with a known kept card on which the mod makes no call (an unread card or no data for the hero). */
  unread: number;
}

/** Y1 and either-card rate in percent, with SEs from resampling whole matches, so sets of one match move together. */
export function scored(hits: (Hit & { m: number })[], resamples = RESAMPLES): Scored {
  const byMatch = new Map<number, Hit[]>();
  for (const h of hits) byMatch.set(h.m, [...(byMatch.get(h.m) ?? []), h]);
  const matches = [...byMatch.keys()].sort((a, b) => a - b);
  const rate = (hs: Hit[], key: keyof Hit): number => (100 * hs.filter((h) => h[key]).length) / hs.length;
  const draw = rng(1);
  const draws: { y1: number; either: number }[] = [];
  for (let k = 0; k < resamples && matches.length; k++) {
    const hs = matches.flatMap(() => byMatch.get(matches[Math.floor(draw() * matches.length)]) ?? []);
    draws.push({ y1: rate(hs, 'y1'), either: rate(hs, 'either') });
  }
  const sd = (xs: number[]): number => {
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    return Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1));
  };
  const of = (key: 'y1' | 'either'): Rate => ({ value: hits.length ? rate(hits, key) : 0, se: draws.length > 1 ? sd(draws.map((d) => d[key])) : 0 });
  return { sets: hits.length, matches: matches.length, y1: of('y1'), either: of('either') };
}

/** The Test sets with a known kept card, in a fixed order: the old window's from the first Test match on, then the fresh window's. */
function testRows(ds: DraftMatch[], fresh: DraftMatch[], g: GameFacts): { rows: SetRow[]; reads: (Reads | null)[] } {
  const { test } = splitAt(ds.map((d) => d.m));
  const rows = [...ds.filter((d) => test.has(d.m)), ...fresh].flatMap((d) => rowsOf(d, g)).filter((r) => r.kept !== null);
  return { rows, reads: rows.map((r) => readsOf(r, g)) };
}

async function shippedCall(): Promise<(reads: Reads) => Call | null> {
  const { callAs } = await import('../report.ts');
  return (reads) => callAs(reads, 14);
}

/** Other processes for the mod's calls, about 115 ms a set: SBH_WORKERS, else the cores less one, at most 3; 0 for none. */
function workerCount(): number {
  const n = Number(process.env.SBH_WORKERS ?? Math.min(3, availableParallelism() - 1));
  return Number.isInteger(n) && n > 0 ? n : 0;
}
const PART = '--part';

async function workPart(part: number, of: number): Promise<void> {
  const { fullData } = await import('../slim.ts');
  const { reads } = testRows(readDrafts(), readDrafts(FRESH), gameFactsOf(fullData()));
  const call = await shippedCall();
  const send = (msg: unknown): Promise<void> =>
    new Promise((done) => {
      if (process.send) process.send(msg, () => done());
    });
  for (let i = part; i < reads.length; i += of) {
    const r = reads[i];
    await send({ i, first: r ? firstCard(call(r)) : null });
  }
  await send({ done: true });
  process.exit(0);
}

/** Each Test set's call, reduced to its first cards, from `n` processes of this script. */
function callsFromWorkers(n: number, count: number): Promise<(ReturnType<typeof firstCard> | null)[]> {
  const out: (ReturnType<typeof firstCard> | null)[] = new Array(count).fill(null);
  return new Promise((resolve, reject) => {
    let left = n;
    for (let part = 0; part < n; part++) {
      const child = fork(fileURLToPath(import.meta.url), [PART, String(part), String(n)]);
      let done = false;
      child.on('message', (msg: { i: number; first: ReturnType<typeof firstCard> } | { done: true }) => {
        if ('done' in msg) done = true;
        else out[msg.i] = msg.first;
      });
      child.on('error', reject);
      child.on('exit', (code) => {
        if (code !== 0 || !done) reject(new Error(`yardstick process ${part} of ${n} stopped with exit ${code} before its last set`));
        else if (!--left) resolve(out);
      });
    }
  });
}

async function main(): Promise<void> {
  const { fullData } = await import('../slim.ts');
  const g = gameFactsOf(fullData());
  const ds = readDrafts();
  const fresh = readDrafts(FRESH);
  if (!ds.length) {
    console.log(`no drafts at ${DRAFTS}: run npm run drafts:read first`);
    process.exit(1);
  }
  const t = Date.now();
  const { rows, reads } = testRows(ds, fresh, g);
  const n = workerCount();
  const call = await shippedCall();
  const firsts = n ? await callsFromWorkers(n, rows.length) : reads.map((r) => (r ? firstCard(call(r)) : null));
  const freshIds = new Set(fresh.map((d) => d.m));
  const frozenHits: (Hit & { m: number })[] = [];
  const freshHits: (Hit & { m: number })[] = [];
  let unread = 0;
  rows.forEach((r, i) => {
    const f = firsts[i];
    if (!f) unread++;
    else (freshIds.has(r.m) ? freshHits : frozenHits).push({ m: r.m, ...hitOf(f, r.kept as number) });
  });
  const y: Yardstick = { made: etStamp(new Date()), frozen: scored(frozenHits), fresh: scored(freshHits), unread };
  writeFileSync(YARDSTICK, JSON.stringify(y, null, 1) + '\n');
  const f = (r: Rate): string => `${r.value.toFixed(2)} (SE ${r.se.toFixed(2)})`;
  for (const [name, s] of [
    ['frozen', y.frozen],
    ['fresh', y.fresh],
  ] as const)
    console.log(`${name}: ${s.sets} sets of ${s.matches} matches, Y1 ${f(s.y1)}, either card ${f(s.either)}`);
  console.log(`${unread} sets with no call; ${YARDSTICK} written in ${Math.round((Date.now() - t) / 1000)} s`);
}

export function readYardstick(file = YARDSTICK): Yardstick | null {
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Yardstick) : null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  (process.argv[2] === PART ? workPart(Number(process.argv[3]), Number(process.argv[4])) : main()).catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
