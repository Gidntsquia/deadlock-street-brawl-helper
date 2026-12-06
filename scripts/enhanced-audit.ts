// Enhanced audit (0.7.0, requirement 8): how often an enhanced card beats the best plain cards of its tier.
// Per hero and tier 1 to 4: the tier's 25 top items by enhanced score, each tested against the tier's top two plain
// items (round 3, nothing owned, no enemies); the test is won when the enhanced card outscores both. An item that is
// itself one of the top two plain items is skipped. Printed for three engines: v0.5.1 rules on v0.5.1's own data
// (both taken from the git tag), v0.5.1 rules on today's data, and the current rules on today's data.
// Usage: npx tsx scripts/enhanced-audit.ts [--json out.json]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Ability, Hero, Item } from '../src/types';
import type { BrawlAnalytics, BrawlConfig, BrawlInput, DraftState, Offer } from '../src/brawl/types';
import * as now from '../src/brawl/engine';

const OLD_TAG = 'v0.5.1';
const TOP = 25;

interface Engine {
  baseScores: (input: BrawlInput) => Map<number, { item: Item }>;
  pairLifts: (input: BrawlInput) => Map<string, number>;
  scoreOffer: (
    input: BrawlInput,
    bases: never,
    pair: Map<string, number>,
    state: DraftState,
    offer: Offer,
  ) => { score: number };
}

function audit(engine: Engine, dir: string) {
  const read = <T>(p: string): T => JSON.parse(readFileSync(path.join(dir, p), 'utf8'));
  const heroes = read<Hero[]>('heroes.json');
  const items = read<Item[]>('items.json');
  const abilities = read<Ability[]>('abilities.json');
  const config = read<BrawlConfig>('brawl-config.json');
  let won = 0,
    tests = 0,
    heroCount = 0;
  const perTier = [0, 0, 0, 0].map(() => ({ won: 0, tests: 0 }));
  for (const hero of heroes) {
    const file = path.join(dir, `analytics/brawl/${hero.id}.json`);
    if (!existsSync(file)) continue;
    heroCount++;
    const input: BrawlInput = {
      hero,
      abilities,
      items,
      analytics: read<BrawlAnalytics>(`analytics/brawl/${hero.id}.json`),
      config,
    };
    const bases = engine.baseScores(input);
    const pair = engine.pairLifts(input);
    const state: DraftState = { round: 3, owned: [], enemies: [], sets: [] };
    const score = (id: number, enhanced: boolean) =>
      engine.scoreOffer(input, bases as never, pair, state, { itemId: id, enhanced }).score;
    for (const tier of [1, 2, 3, 4]) {
      const pool = [...bases.values()]
        .map((b) => b.item)
        .filter((i) => i.item_tier === tier && !i.disabled && !/^upgrade_|Disabled/.test(i.name));
      const plain = pool
        .map((i) => ({ id: i.id, s: score(i.id, false) }))
        .sort((a, b) => b.s - a.s || a.id - b.id)
        .slice(0, 2);
      const enhanced = pool
        .map((i) => ({ id: i.id, s: score(i.id, true) }))
        .sort((a, b) => b.s - a.s || a.id - b.id)
        .slice(0, TOP);
      for (const e of enhanced) {
        if (plain.some((p) => p.id === e.id)) continue;
        tests++;
        perTier[tier - 1]!.tests++;
        if (plain.every((p) => e.s > p.s)) {
          won++;
          perTier[tier - 1]!.won++;
        }
      }
    }
  }
  return { heroes: heroCount, won, tests, share: tests ? won / tests : 0, perTier };
}

/** The v0.5.1 engine and data, unpacked from the tag into the gitignored cache (nothing in the work tree changes). */
function oldTree(): string {
  const dir = path.join('node_modules', '.cache', 'enhanced-audit', OLD_TAG);
  if (!existsSync(path.join(dir, 'src/brawl/engine.ts'))) {
    mkdirSync(dir, { recursive: true });
    const tar = execFileSync('git', ['archive', OLD_TAG, 'src/brawl', 'src/types.ts', 'public/data'], {
      maxBuffer: 1 << 30,
    });
    execFileSync('tar', ['-x', '-C', dir, '--exclude=__tests__'], { input: tar });
  }
  return dir;
}

const pct = (r: { won: number; tests: number; share: number }) =>
  `${(r.share * 100).toFixed(1)} % (${r.won} of ${r.tests})`;
const old = oldTree();
const oldEngine = (await import(pathToFileURL(path.resolve(old, 'src/brawl/engine.ts')).href)) as unknown as Engine;
const rows = {
  '0.5.1 rules, 0.5.1 data': audit(oldEngine, path.join(old, 'public/data')),
  '0.5.1 rules, current data': audit(oldEngine, 'public/data'),
  'current rules, current data': audit(now as unknown as Engine, 'public/data'),
};
console.log(`Enhanced card beats the tier's top two plain cards (tiers 1 to 4, ${TOP} top enhanced items per tier):`);
for (const [name, r] of Object.entries(rows)) {
  console.log(`  ${name.padEnd(28)} ${pct(r)} over ${r.heroes} heroes`);
  console.log(
    `    by tier: ${r.perTier.map((t, i) => `T${i + 1} ${t.tests ? ((100 * t.won) / t.tests).toFixed(0) : 0} %`).join(', ')}`,
  );
}
const j = process.argv.indexOf('--json');
if (j > 0) writeFileSync(process.argv[j + 1]!, JSON.stringify(rows, null, 2));
const share = rows['current rules, current data'].share;
console.log(share >= 0.85 ? 'PASS: 85 % or more now' : 'FAIL: under 85 % now');
process.exitCode = share >= 0.85 ? 0 : 1;
