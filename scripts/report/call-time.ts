import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callSteps, estimates } from '../../src/draft/core/call.ts';
import { unpackFit } from '../../src/draft/core/fit-table.ts';
import { inputFor, tierData } from '../../src/draft/core/hero-input.ts';
import { gradesOf } from '../../src/draft/core/items.ts';
import { finish, type Steps } from '../../src/draft/core/slices.ts';
import type { Call, Reads } from '../../src/draft/core/types.ts';
import { unpackSe } from '../../src/draft/core/win-se.ts';
import { unpackWin } from '../../src/draft/core/win-table.ts';
import { fullData, slimData } from '../build/bundle-data.ts';
import { ROOT } from '../paths.ts';
import { readsOf } from './choices.ts';
import { parseLog } from './log.ts';

const setOf = (reads: Reads): string => JSON.stringify({ ...reads, cards: reads.cards.map((card) => [card.name, card.enhanced]) });

function loggedReads(): Reads[] {
  const logs = readdirSync(join(ROOT, 'logs'))
    .filter((f) => /^console-.*\.log$/.test(f))
    .sort();
  const out: Reads[] = [];
  for (const file of logs)
    for (const line of parseLog(readFileSync(join(ROOT, 'logs', file), 'utf8')))
      if (line.kind === 'draft' && line.value && Array.isArray(line.value.cards)) out.push(readsOf(line.value));
  return out;
}

export function gameCalls(run: (steps: Steps<Call>) => Call = finish): (reads: Reads) => Call | null {
  const data = slimData(fullData(), '');
  const tables = { win: data.win ? unpackWin(data.win) : null, se: data.se ? unpackSe(data.se) : null, fitted: data.fit ? unpackFit(data.fit) : null };
  return (reads) => {
    const input = inputFor(data, reads.hero);
    return input && run(callSteps(input, gradesOf(tierData(data), input.items), reads, { model: data.model, ...tables }));
  };
}

function main(): void {
  const callOf = gameCalls();
  const drafts = loggedReads();
  let sets = 0;
  let lastSet = '';
  let called = 0;
  const made = estimates.made;
  const startedAt = performance.now();
  for (const reads of drafts) {
    const call = callOf(reads);
    if (!call) continue;
    called++;
    const set = setOf(reads);
    if (call.deals !== null && set !== lastSet) sets++;
    if (call.deals !== null) lastSet = set;
  }
  const ms = performance.now() - startedAt;
  console.log(`drafts: ${called}`);
  console.log(`sets with a re-roll left: ${sets}`);
  console.log(`estimates made: ${estimates.made - made}`);
  console.log((ms / called).toFixed(2));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
