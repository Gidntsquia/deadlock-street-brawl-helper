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
  source?: string;
  firm?: boolean;
  held?: boolean;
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

export function namedResults(held = false, file: NamedFile = JSON.parse(readFileSync(NAMED_CALLS, 'utf8')) as NamedFile): NamedResult[] {
  return file.calls
    .filter((n) => !!n.held === held)
    .map((n) => {
      const made = file.seeds.map((seed) => replayCall(n.reads, { seed }));
      const calls = made.map((c) => (c ? `${c.call}${n.firm && c.tie ? `, close with ${c.plates[c.tie - 1].name}` : ''}` : 'none'));
      const passed = calls.every((c) => n.accept.includes(c));
      const seen = [...new Set(calls)].map((c) => `${c} on ${calls.filter((x) => x === c).length}`).join(', ');
      const want = `${n.accept.join(' / ')}${n.firm ? ', no card marked close' : ''}`;
      const line = `${passed ? 'pass' : 'miss'}  ${n.name}: ${seen} of ${calls.length} seeds (${cardNames(n.reads)}; accepted: ${want})`;
      return { name: n.name, passed, calls, line };
    });
}
export const namedScore = (rs: NamedResult[]): string => `${rs.filter((r) => r.passed).length} of ${rs.length}`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const held = process.argv.includes('--held');
  const rs = namedResults(held);
  for (const r of rs) console.log(r.line);
  const misses = rs.filter((r) => !r.passed).length;
  console.log(`${held ? 'held-out' : 'named'} calls: ${namedScore(rs)}`);
  console.log(`misses: ${misses}`);
  process.exit(misses && !process.argv.includes('--score') ? 1 : 0);
}
