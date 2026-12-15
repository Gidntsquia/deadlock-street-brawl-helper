import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Call, Reads } from '../../src/draft/core/types.ts';
import { ROOT } from '../paths.ts';

export const SAMPLE = join(ROOT, 'data', 'yardstick-sample.json');
const LISTED = 5;

interface StoredCall {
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
interface SampleFile {
  seed: number;
  from: number;
  heroes: number;
  sets: SampleSet[];
}

export function storedCall(c: Call | null): StoredCall | null {
  if (!c) return null;
  return { take: c.take ?? null, tie: c.tie ?? null, reroll: !!c.reroll, cents: c.plates.map((p) => (p.score === null ? null : Math.round(p.score * 100))) };
}

interface FirstCard {
  tied: number[];
  second: number | null;
}
export interface Hit {
  y1: boolean;
  either: boolean;
}

export function firstCard(c: Call | null): FirstCard | null {
  if (!c || c.call === 'none') return null;
  const scored = c.plates.filter((x) => x.score !== null).sort((a, b) => (b.score as number) - (a.score as number) || a.slot - b.slot);
  const first = c.take ? c.plates[c.take - 1] : scored[0];
  if (!first || first.itemId === null) return null;
  const second = c.tie ? (c.plates[c.tie - 1]?.itemId ?? null) : null;
  if (first.score === null) return { tied: [first.itemId], second };
  const top = Math.round(first.score * 100);
  const tied = c.plates.filter((p) => p.itemId !== null && p.score !== null && Math.round(p.score * 100) === top).map((p) => p.itemId as number);
  return { tied, second };
}

export function hitOf(f: FirstCard, kept: number): Hit {
  const y1 = f.tied.includes(kept);
  return { y1, either: y1 || f.second === kept };
}

const sameStored = (a: StoredCall | null, b: StoredCall | null): boolean => JSON.stringify(a) === JSON.stringify(b);

async function main(): Promise<void> {
  const t = Date.now();
  const { replayCall, loadCommittedOnly } = await import('../report/replay.ts');
  const file = JSON.parse(readFileSync(SAMPLE, 'utf8')) as SampleFile;
  loadCommittedOnly();
  const changed: string[] = [];
  const hits: Hit[] = [];
  const now = file.sets.map((s, i) => {
    const c = replayCall(s.reads);
    const stored = storedCall(c);
    if (!sameStored(stored, s.call)) changed.push(`set ${i}: stored ${JSON.stringify(s.call)}, now ${JSON.stringify(stored)}`);
    const f = firstCard(c);
    if (f) hits.push(hitOf(f, s.kept));
    return { ...s, call: stored };
  });
  const pct = (key: keyof Hit): string => {
    const p = hits.filter((h) => h[key]).length / hits.length;
    return `${(100 * p).toFixed(1)}% (SE ${(100 * Math.sqrt((p * (1 - p)) / hits.length)).toFixed(1)})`;
  };
  console.log(`${file.sets.length} sets, ${file.heroes} heroes, drawn from ${file.from} Test sets`);
  console.log(`Y1 ${pct('y1')}, either card ${pct('either')} on the ${hits.length} sets with a call`);
  console.log(`${changed.length} changed calls`);
  for (const line of changed.slice(0, LISTED)) console.log(`  ${line}`);
  if (process.argv.includes('--update')) {
    writeFileSync(SAMPLE, JSON.stringify({ ...file, sets: now }) + '\n');
    console.log(`${SAMPLE} rewritten with today's calls`);
  }
  console.log(`${((Date.now() - t) / 1000).toFixed(1)} s`);
  if (changed.length && !process.argv.includes('--update')) process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
