import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Reads } from '../../src/draft/core/types.ts';
import { ROOT } from '../paths.ts';
import { cardNames } from '../report/choices.ts';
import { replayCall } from '../report/replay.ts';

export const NAMED_CALLS = join(ROOT, 'data', 'named-calls.json');
export interface NamedCall {
  name: string;
  said: string;
  reads: Reads;
  accept: string[];
}
export interface NamedFile {
  seeds: number[];
  calls: NamedCall[];
}
export interface NamedResult {
  name: string;
  passed: boolean;
  calls: string[];
  line: string;
}

export function namedResults(file: NamedFile = JSON.parse(readFileSync(NAMED_CALLS, 'utf8')) as NamedFile): NamedResult[] {
  return file.calls.map((n) => {
    const calls = file.seeds.map((seed) => replayCall(n.reads, { seed })?.call ?? 'none');
    const hits = calls.filter((c) => n.accept.includes(c)).length;
    const passed = hits === calls.length;
    const seen = [...new Set(calls)].map((c) => `${c} on ${calls.filter((x) => x === c).length}`).join(', ');
    const line = `${passed ? 'pass' : 'miss'}  ${n.name}: ${seen} of ${calls.length} seeds (${cardNames(n.reads)}; accepted: ${n.accept.join(' / ')})`;
    return { name: n.name, passed, calls, line };
  });
}
export const namedScore = (rs: NamedResult[]): string => `${rs.filter((r) => r.passed).length} of ${rs.length}`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rs = namedResults();
  for (const r of rs) console.log(r.line);
  console.log(`named calls: ${namedScore(rs)}`);
  process.exit(rs.every((r) => r.passed) ? 0 : 1);
}
