// npm run drafts:read: build/train/drafts.jsonl.gz and drafts-fresh.jsonl.gz rebuilt from the caches npm run drafts:fetch
// left in build/train/drafts/ and drafts-fresh/, with no network. The matches are taken in the fetch's order (order.json)
// as far as the fetch worked through it (read.json), a match without metadata items or without a demo passed over as the
// fetch did. A cache file the rebuild needs and does not find is named, and nothing is written. Account ids stay in build/.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { ROOT } from '../lib.ts';
import { earlierGames, readMatch, type DemoRow, type DraftMatch, type MetaPlayer, type OutReason } from './drafts.ts';

export const DIR = process.env.SBH_DRAFTS_DIR ?? join(ROOT, 'build', 'train', 'drafts');
export const OUT = join(ROOT, 'build', 'train', 'drafts.jsonl.gz');
/** A cap on the matches read; unset: as far as the fetch got (a cache without read.json: 500). */
export const WANT = Number(process.env.SBH_DRAFTS ?? 0);

interface WindowMatch {
  m: number;
  t: number;
  dur: number;
  win: number;
  p: [number, number, number, number][];
}
interface AccountStats {
  games: number;
  wins: number;
  heroes: Record<string, number[]>;
}
interface DemoResult {
  status: 'ok' | 'missing' | 'failed';
  rows?: DemoRow[];
}

const readGz = <T>(f: string): T => JSON.parse(gunzipSync(readFileSync(f)).toString('utf8')) as T;
/** Earlier games on a hero from the kept form: the count below the window plus the ids inside it below this match. */
export const earlierFrom = (kept: number[] | undefined, m: number): number => (kept?.length ? kept[0] + earlierGames(kept.slice(1), m) : 0);

export interface ReadResult {
  lines: DraftMatch[];
  /** Cache files (or entries of one) the rebuild needed and did not find. */
  missing: string[];
  /** Matches passed over: no metadata items, or a demo that is not ok. */
  passed: number;
}

/** The drafts file's lines from the caches in `dir`. */
export function readCaches(dir: string, draftable: (id: number) => boolean, wanted = WANT): ReadResult {
  const need = ['window.json.gz', 'herostats.json.gz', 'ranks.json', 'order.json', 'items.json.gz'].map((f) => join(dir, f));
  const missing = need.filter((f) => !existsSync(f));
  if (missing.length) return { lines: [], missing, passed: 0 };
  const win = new Map(readGz<WindowMatch[]>(need[0]).map((w) => [w.m, w]));
  const hs = readGz<Record<string, AccountStats>>(need[1]);
  const ranks = JSON.parse(readFileSync(need[2], 'utf8')) as Record<string, number>;
  const ranked = JSON.parse(readFileSync(need[3], 'utf8')) as [number, number][];
  const readFile = join(dir, 'read.json');
  const order = existsSync(readFile) ? ranked.slice(0, (JSON.parse(readFileSync(readFile, 'utf8')) as { read: number }).read) : ranked;
  const items = readGz<Record<string, MetaPlayer[]>>(need[4]);
  const want = wanted || (existsSync(readFile) ? Infinity : 500);
  const lines: DraftMatch[] = [];
  let passed = 0;
  for (const [m] of order) {
    if (lines.length + missing.length >= want) break;
    if (!(m in items)) {
      missing.push(`${need[4]} (no entry for match ${m})`);
      continue;
    }
    if (!items[m].length) {
      passed++;
      continue;
    }
    const f = join(dir, 'demo', `${m}.json.gz`);
    if (!existsSync(f)) {
      missing.push(f);
      continue;
    }
    const r = readGz<DemoResult>(f);
    if (r.status !== 'ok') {
      passed++;
      continue;
    }
    const w = win.get(m);
    if (!w) {
      missing.push(`${need[0]} (no entry for match ${m})`);
      continue;
    }
    lines.push(
      readMatch(
        { m, t: w.t, dur: w.dur, win: w.win },
        items[m],
        r.rows ?? [],
        (p) => {
          const s = hs[p.acc];
          return { badge: p.acc in ranks ? ranks[p.acc] : null, games: s?.games ?? 0, wins: s?.wins ?? 0, earlier: earlierFrom(s?.heroes[p.hero], m) };
        },
        draftable,
      ),
    );
  }
  return { lines, missing, passed };
}

export function writeDrafts(lines: DraftMatch[], file = OUT): void {
  writeFileSync(file + '.part', gzipSync(lines.map((l) => JSON.stringify(l)).join('\n') + '\n'));
  renameSync(file + '.part', file);
}

async function main(): Promise<void> {
  const { fullData } = await import('../slim.ts');
  const { gameFactsOf } = await import('./yardstick.ts');
  const draftable = gameFactsOf(fullData()).draftable;
  const windows = [
    [DIR, OUT],
    [`${DIR}-fresh`, join(ROOT, 'build', 'train', 'drafts-fresh.jsonl.gz')],
  ];
  for (const [dir, file] of windows) {
    // no fresh window fetched yet: nothing to rebuild there
    if (dir !== DIR && !existsSync(join(dir, 'read.json'))) continue;
    const t = Date.now();
    const r = readCaches(dir, draftable);
    if (r.missing.length) {
      for (const f of r.missing) console.log(`missing cache file: ${relative(ROOT, f)}`);
      console.log(`nothing written to ${relative(ROOT, file)}: ${r.missing.length} cache files missing; npm run drafts:fetch fetches them`);
      process.exit(1);
    }
    writeDrafts(r.lines, file);
    const out = new Map<OutReason | 'read', number>();
    let sets = 0;
    for (const d of r.lines)
      for (const p of d.players) {
        if (!p.qual) continue;
        out.set(p.out ?? 'read', (out.get(p.out ?? 'read') ?? 0) + 1);
        if (!p.out) sets += p.sets.length;
      }
    console.log(
      `${relative(ROOT, file)} written in ${Math.round((Date.now() - t) / 1000)} s: ${r.lines.length} matches (${r.passed} passed over without items or a demo); qualifying players ${[...out].map(([k, n]) => `${k} ${n}`).join(', ')}; ${sets} sets of the ones read`,
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
