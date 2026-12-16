import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { ROOT } from '../../paths.ts';
import { earlierGames, readMatch, type DemoRow, type DraftMatch, type MetaPlayer, type ShopFacts } from './read-match.ts';

export const DIR = process.env.SBH_DRAFTS_DIR ?? join(ROOT, 'build', 'train', 'drafts');
const OUT = join(ROOT, 'build', 'train', 'drafts.jsonl.gz');
const WANT = Number(process.env.SBH_DRAFTS ?? 0);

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
export const earlierFrom = (kept: number[] | undefined, m: number): number => (kept?.length ? kept[0] + earlierGames(kept.slice(1), m) : 0);

interface ReadResult {
  lines: DraftMatch[];
  missing: string[];
  passed: number;
}

export function readCaches(dir: string, g: ShopFacts, wanted = WANT): ReadResult {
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
        g,
      ),
    );
  }
  return { lines, missing, passed };
}

export function writeDrafts(lines: DraftMatch[], file = OUT): void {
  writeFileSync(file + '.part', gzipSync(lines.map((l) => JSON.stringify(l)).join('\n') + '\n'));
  renameSync(file + '.part', file);
}

function countsOf(lines: DraftMatch[]): { out: Map<string, number>; marks: Map<string, number>; sets: number } {
  const out = new Map<string, number>();
  const marks = new Map<string, number>();
  let sets = 0;
  const add = (m: Map<string, number>, k: string): void => void m.set(k, (m.get(k) ?? 0) + 1);
  for (const p of lines.flatMap((d) => d.players).filter((x) => x.qual)) {
    add(out, p.out ?? 'read');
    if (p.out) continue;
    sets += p.sets.length;
    for (const k of p.sets.flatMap((s) => [s.fix, s.bad])) if (k) add(marks, k);
  }
  return { out, marks, sets };
}

async function main(): Promise<void> {
  const { fullData } = await import('../../build/bundle-data.ts');
  const { gameFactsOf } = await import('../sets.ts');
  const g = gameFactsOf(fullData());
  const windows = [
    [DIR, OUT],
    [`${DIR}-fresh`, join(ROOT, 'build', 'train', 'drafts-fresh.jsonl.gz')],
    [`${DIR}-new`, join(ROOT, 'build', 'train', 'drafts-new.jsonl.gz')],
  ];
  for (const [dir, file] of windows) {
    if (dir !== DIR && !existsSync(join(dir, 'read.json'))) continue;
    const t = Date.now();
    const r = readCaches(dir, g);
    if (r.missing.length) {
      for (const f of r.missing) console.log(`missing cache file: ${relative(ROOT, f)}`);
      console.log(`nothing written to ${relative(ROOT, file)}: ${r.missing.length} cache files missing; npm run drafts:fetch fetches them`);
      process.exit(1);
    }
    writeDrafts(r.lines, file);
    const { out, marks, sets } = countsOf(r.lines);
    console.log(
      `${relative(ROOT, file)} written in ${Math.round((Date.now() - t) / 1000)} s: ${r.lines.length} matches (${r.passed} passed over without items or a demo); qualifying players ${[...out].map(([k, n]) => `${k} ${n}`).join(', ')}; ${sets} sets of the ones read; repaired or dropped: ${[...marks].map(([k, n]) => `${k} ${n}`).join(', ')}`,
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
