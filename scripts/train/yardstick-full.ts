import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Call, Reads } from '../../src/draft/core/types.ts';
import { ROOT, etStamp } from '../paths.ts';
import { firstCard, hitOf, type Hit } from './yardstick.ts';
import { fromWorkers, partOf, servePart, workerCount } from './workers.ts';
import { DRAFTS, FRESH, gameFactsOf, readDrafts, readsOf, rng, rowsOf, splitAt, type GameFacts, type SetRow } from './sets.ts';
import type { DraftMatch } from './replays/read-match.ts';

const YARDSTICK = join(ROOT, 'data', 'yardstick.json');
const RESAMPLES = 200;

interface Rate {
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
  unread: number;
}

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

function testRows(ds: DraftMatch[], fresh: DraftMatch[], g: GameFacts): { rows: SetRow[]; reads: (Reads | null)[] } {
  const { test } = splitAt(ds.map((d) => d.m));
  const rows = [...ds.filter((d) => test.has(d.m)), ...fresh].flatMap((d) => rowsOf(d, g)).filter((r) => r.kept !== null);
  return { rows, reads: rows.map((r) => readsOf(r, g)) };
}

async function shippedCall(): Promise<(reads: Reads) => Call | null> {
  return (await import('../report/replay.ts')).replayCall;
}

async function workPart(at: { part: number; of: number }): Promise<void> {
  const { fullData } = await import('../build/bundle-data.ts');
  const { reads } = testRows(readDrafts(), readDrafts(FRESH), gameFactsOf(fullData()));
  const call = await shippedCall();
  await servePart(at, reads.length, (i) => {
    const r = reads[i];
    return r ? firstCard(call(r)) : null;
  });
}

async function main(): Promise<void> {
  const { fullData } = await import('../build/bundle-data.ts');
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
  const firsts = n
    ? await fromWorkers<ReturnType<typeof firstCard>>(fileURLToPath(import.meta.url), n, rows.length)
    : reads.map((r) => (r ? firstCard(call(r)) : null));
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
  const at = partOf(process.argv.slice(2));
  (at ? workPart(at) : main()).catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
