// Draws the yardstick's sample: 300 frozen Test sets spread over heroes and rounds in proportion to the Test sets, each
// with its reads, the kept card and the mod's call on it. No account id is written. Needs build/train (npm run drafts:read).
//   npm run yardstick:sample
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Call, Reads } from '../../src/draft/types.ts';
import { ROOT } from '../lib.ts';
import { callAs } from '../report.ts';
import { fullData } from '../slim.ts';
import { frozenOf, gameFactsOf, readDrafts, readsOf, rng, rowsOf, splitAt } from './yardstick.ts';

export const SAMPLE = join(ROOT, 'data', 'yardstick-sample.json');
const SIZE = 300;
const SEED = 14;

export interface StoredCall {
  take: number | null;
  tie: number | null;
  reroll: boolean;
  cents: (number | null)[];
}
export interface SampleSet {
  reads: Reads;
  kept: number;
  call: StoredCall | null;
}

export function storedCall(c: Call | null): StoredCall | null {
  if (!c) return null;
  return { take: c.take ?? null, tie: c.tie ?? null, reroll: !!c.reroll, cents: c.plates.map((p) => (p.score === null ? null : Math.round(p.score * 100))) };
}

/** Picks `size` rows: each hero-round cell gets its share by largest remainder, then rows within a cell are drawn by seed. */
function stratified<T>(rows: T[], cell: (r: T) => string, size: number, seed: number): T[] {
  const cells = new Map<string, T[]>();
  for (const r of rows) cells.set(cell(r), [...(cells.get(cell(r)) ?? []), r]);
  const keys = [...cells.keys()].sort();
  const exact = keys.map((k) => ((cells.get(k) as T[]).length * size) / rows.length);
  const take = exact.map(Math.floor);
  const order = keys.map((_, i) => i).sort((a, b) => exact[b] - take[b] - (exact[a] - take[a]) || a - b);
  for (let i = 0; take.reduce((a, x) => a + x, 0) < size; i++) take[order[i]]++;
  const rand = rng(seed);
  return keys.flatMap((k, i) => {
    const list = [...(cells.get(k) as T[])];
    for (let j = list.length - 1; j > 0; j--) {
      const s = Math.floor(rand() * (j + 1));
      [list[j], list[s]] = [list[s], list[j]];
    }
    return list.slice(0, take[i]);
  });
}

function main(): void {
  const g = gameFactsOf(fullData());
  const ds = frozenOf(readDrafts());
  const { test } = splitAt(ds.map((d) => d.m));
  const rows = ds
    .filter((d) => test.has(d.m))
    .flatMap((d) => rowsOf(d, g))
    .filter((r) => r.kept !== null && readsOf(r, g) !== null);
  const picked = stratified(rows, (r) => `${r.hero}|${r.round}`, SIZE, SEED);
  const sets: SampleSet[] = picked.map((r) => {
    const reads = readsOf(r, g) as Reads;
    return { reads, kept: r.kept as number, call: storedCall(callAs(reads, 14)) };
  });
  writeFileSync(SAMPLE, JSON.stringify({ seed: SEED, from: rows.length, heroes: new Set(sets.map((s) => s.reads.hero)).size, sets }, null, 0) + '\n');
  console.log(`${sets.length} sets of ${rows.length} Test sets, ${new Set(sets.map((s) => s.reads.hero)).size} heroes, written to ${SAMPLE}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
