// Replays every draft of the saved logs through the shipped call and writes what the player would see: the call, the
// plate cells, the hover lines, the re-roll box, the `SBH draft` line and, for heroes with a high-elo order, the pill
// marks. `--diff` compares against the file recorded before the refactor and exits 1 on any difference.
//   npx tsx scripts/golden.ts [--diff] [--out <file>] [--logs <n>]
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { draftLog, pipsLog, plateCells, rerollLines, tipLines } from '../src/draft/display.ts';
import { orderPlan, type PipState } from '../src/draft/pips.ts';
import type { Reads } from '../src/draft/types.ts';
import { ROOT } from './lib.ts';
import { callAs, parseLog } from './report.ts';

const GOLDEN = join(ROOT, 'build', 'golden-0514.json');

function readsOf(v: Record<string, any>): Reads {
  return {
    hero: v.hero,
    enemies: v.enemies ?? [],
    cards: v.cards,
    round: v.round,
    choice: v.choice,
    rerolls: v.rerolls ?? null,
    owned: v.owned ?? [],
    ownedEnhanced: v.ownedEnhanced ?? [],
    seq: Array.isArray(v.seq) ? v.seq : undefined,
  } as Reads;
}

const stateOf = (sig: string): PipState[] => [...sig].map((c) => ({ bought: c === 'b', buyable: c === 'a' }));

function replay(file: string, orders: Record<string, { rounds: number[] }>): unknown[] {
  const lines = parseLog(readFileSync(join(ROOT, 'logs', file), 'utf8'));
  const out: unknown[] = [];
  const heroOf = new Map<number, number>();
  for (const l of lines) {
    if (l.kind === 'draft' && l.value && Array.isArray(l.value.cards)) {
      heroOf.set(l.value.draft, l.value.hero);
      const call = callAs(readsOf(l.value), 14);
      out.push({
        draft: l.value.draft,
        call: call && JSON.parse(JSON.stringify(call)),
        cells: call?.plates.map(plateCells),
        hover: call?.plates.map(tipLines),
        reroll: rerollLines(call),
        log: call && JSON.parse(JSON.stringify(draftLog(call))),
      });
    }
    if (l.kind === 'pips' && l.value?.plan && typeof l.value.state === 'string' && l.value.state.length === 12) {
      const order = orders[String(heroOf.get(l.value.draft))]?.rounds;
      if (!order) continue;
      out.push({ pips: l.value.draft, round: l.value.round, state: l.value.state, plan: pipsLog(orderPlan(order, l.value.round, stateOf(l.value.state))) });
    }
  }
  return out;
}

function main(): void {
  const args = process.argv.slice(2);
  const at = (k: string): string | undefined => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
  const logs = readdirSync(join(ROOT, 'logs'))
    .filter((f) => /^console-.*\.log$/.test(f))
    .sort()
    .slice(0, Number(at('--logs') ?? Infinity));
  const orders = JSON.parse(readFileSync(join(ROOT, 'data', 'ability-orders.json'), 'utf8')).heroes;
  const t0 = Date.now();
  const now = Object.fromEntries(logs.map((f) => [f, replay(f, orders)]));
  const seconds = ((Date.now() - t0) / 1000).toFixed(1);
  if (!args.includes('--diff')) {
    const out = at('--out') ?? GOLDEN;
    writeFileSync(out, JSON.stringify(now));
    console.log(`${logs.length} logs, ${Object.values(now).flat().length} entries written to ${out} in ${seconds} s`);
    return;
  }
  const was = JSON.parse(readFileSync(GOLDEN, 'utf8')) as Record<string, unknown[]>;
  let differ = 0;
  for (const f of logs) {
    const a = was[f] ?? [];
    const b = now[f];
    for (let i = 0; i < Math.max(a.length, b.length); i++)
      if (!isDeepStrictEqual(a[i], b[i]) && differ++ < 5) console.log(`${f} entry ${i}:\n  was ${JSON.stringify(a[i])}\n  now ${JSON.stringify(b[i])}`);
  }
  console.log(`${logs.length} logs, ${Object.values(now).flat().length} entries, ${differ} different, ${seconds} s`);
  if (differ) process.exitCode = 1;
}

main();
