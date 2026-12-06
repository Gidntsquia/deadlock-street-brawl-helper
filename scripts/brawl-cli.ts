// Street Brawl draft advisor CLI.
//   npm run brawl -- --hero 1 --round 2 --owned "Extra Charge,Mystic Burst" --enemies "Lash,Seven" \
//       --set "Boundless Spirit,Titanic Magazine,Shrink Ray" --set "Improved Spirit+,Bullet Resilience,Restorative Locket"
//   Items by name (case-insensitive) or id; a trailing "+" marks an enhanced card. Up to three --set arguments.
//   --rerolls 0|1|unread     re-rolls left as read from the caption (default 1); no re-roll is called on 0 or unread
//   npm run brawl -- --hero 1 --pool           top items per tier for the hero (sanity check of the base scores)
import { readFileSync } from 'node:fs';
import { adviseDraft, baseScores, roundTiers, type BrawlInput, type Offer } from '../src/brawl';
import type { Ability, Hero, Item } from '../src/types';
import type { BrawlAnalytics, BrawlConfig } from '../src/brawl/types';

const read = <T>(p: string): T => JSON.parse(readFileSync(`public/data/${p}`, 'utf8'));
const args = process.argv.slice(2);
const opt = (k: string) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const opts = (k: string) => args.flatMap((a, i) => (a === `--${k}` ? [args[i + 1]] : []));
const asJson = args.includes('--json');

const items = read<Item[]>('items.json'),
  heroes = read<Hero[]>('heroes.json'),
  abilities = read<Ability[]>('abilities.json'),
  config = read<BrawlConfig>('brawl-config.json');
const heroByName = (s: string) =>
  heroes.find((h) => h.id === Number(s) || h.name.toLowerCase() === s.trim().toLowerCase());
const itemByName = (s: string) =>
  items.find((i) => i.id === Number(s) || i.name.toLowerCase() === s.trim().toLowerCase());
const loadInput = (heroId: number): BrawlInput => {
  const hero = heroes.find((h) => h.id === heroId);
  if (!hero) throw new Error(`hero ${heroId} not in snapshot`);
  return { hero, abilities, items, analytics: read<BrawlAnalytics>(`analytics/brawl/${heroId}.json`), config };
};
const parseOffer = (s: string): Offer => {
  const enhanced = /\+$/.test(s.trim());
  const it = itemByName(s.trim().replace(/\+$/, ''));
  if (!it) throw new Error(`unknown item "${s}"`);
  return { itemId: it.id, enhanced };
};
const list = (s?: string) =>
  s
    ? s
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
    : [];

const hero = heroByName(opt('hero') ?? '1');
if (!hero) throw new Error(`unknown hero ${opt('hero')}`);
const input = loadInput(hero.id);

if (args.includes('--pool')) {
  const enemies = list(opt('enemies'))
    .map((e) => heroByName(e)?.id)
    .filter((x): x is number => !!x);
  const bases = baseScores(input, enemies);
  for (const t of [1, 2, 3, 4, 5]) {
    const xs = [...bases.values()].filter((b) => b.item.item_tier === t && b.stat).sort((a, b) => b.base - a.base);
    console.log(`\n## ${hero.name} tier ${t} (${xs.length} items with brawl data)`);
    for (const b of xs.slice(0, 12))
      console.log(
        `  ${b.item.name.padEnd(24)} ${b.item.item_slot_type.padEnd(8)} sc${b.base.toFixed(2)} use${(b.pop * 100).toFixed(0).padStart(3)} wr${((b.stat!.wins / b.stat!.matches) * 100).toFixed(1)} lift${b.winLift.toFixed(2)} kit${b.kit.toFixed(2)}${enemies.length ? ` vs${b.counter.toFixed(2)}` : ''} n=${b.stat!.matches}`,
      );
  }
  process.exit(0);
}

const round = Number(opt('round') ?? 1);
const owned = list(opt('owned')).map((s) => {
  const it = itemByName(s);
  if (!it) throw new Error(`unknown item "${s}"`);
  return it.id as number;
});
const enemies = list(opt('enemies')).map((e) => {
  const h = heroByName(e);
  if (!h) throw new Error(`unknown hero "${e}"`);
  return h.id as number;
});
const sets = opts('set').map((s) => list(s).map(parseOffer));
if (!sets.length) throw new Error('give at least one --set "A,B,C" (or --pool)');
// --rerolls N: re-rolls left this round as the caption would read (default 1; 0 = used, "unread" = caption not read)
const rr = opt('rerolls');
const rerollsLeft = rr === undefined ? 1 : rr === 'unread' ? null : Number(rr);
const advice = adviseDraft(input, { round, owned, enemies, sets, rerollsLeft });
if (asJson) {
  console.log(
    JSON.stringify({
      picks: advice.picks.map((p) => p.item.id),
      reroll: advice.reroll?.set ?? null,
      sets: advice.sets.map((s) => s.map((r) => [r.item.id, +r.score.toFixed(3)])),
    }),
  );
  process.exit(0);
}
const tiers = roundTiers(input, round);
console.log(
  `# ${hero.name}, round ${round} (${config.gold_per_round[round - 1]} souls)${enemies.length ? `, vs ${enemies.map((e) => heroes.find((h) => h.id === e)?.name).join(', ')}` : ''}${owned.length ? `, holding ${owned.map((id) => items.find((i) => i.id === id)?.name).join(', ')}` : ''}`,
);
advice.sets.forEach((set, i) => {
  console.log(`\n## set ${i + 1}${tiers[i] ? ` (tier ${tiers[i].normal}, rare -> ${tiers[i].rare})` : ''}`);
  for (const r of set) {
    const pick = advice.picks.some((p) => p === r);
    const parts = Object.entries(r.parts)
      .filter(([, v]) => Math.abs(v) >= 0.005)
      .map(([k, v]) => `${k}${v >= 0 ? '+' : ''}${v.toFixed(2)}`)
      .join(' ');
    console.log(
      `  ${pick ? '>>' : '  '} ${(r.item.name + (r.enhanced ? '+' : '')).padEnd(26)} T${r.item.item_tier} ${r.item.item_slot_type.padEnd(8)} sc${r.score.toFixed(2)}  ${parts}`,
    );
    if (r.why.length) console.log(`       ${r.why.join('; ')}`);
  }
});
console.log(`\npick: ${advice.picks.map((p) => p.item.name + (p.enhanced ? '+' : '')).join(' / ')}`);
if (advice.reroll)
  console.log(
    `reroll set ${advice.reroll.set + 1}: its best card scores ${advice.reroll.currentBest.toFixed(2)}, a fresh set is expected to offer ${advice.reroll.expectedBest.toFixed(2)} (rare and enhanced slots keep their bonus through the re-roll; an unseen card is tier ${advice.reroll.pool.rareTier} with ${(advice.reroll.pool.pRare * 100).toFixed(0)}% chance)${advice.reroll.holdValue ? `; holding the re-roll for a later set is worth ${advice.reroll.holdValue.toFixed(2)}` : ''}`,
  );
else console.log('reroll: keep all three sets');
if (args.includes('--explain'))
  for (const c of advice.considered ?? [])
    console.log(
      `explain set ${c.set + 1}: current best ${c.currentBest.toFixed(2)} (state terms stripped), fresh-set expected best ${c.expectedBest.toFixed(2)}, gain ${c.gain.toFixed(2)}, hold value ${c.holdValue.toFixed(2)} -> ${advice.reroll?.set === c.set ? 'RE-ROLL' : 'TAKE ' + (advice.picks[0]?.item.name ?? '')}${c.gain <= 0 ? ' (gain not above 0)' : c.gain <= c.holdValue ? ' (gain not above hold value)' : ''}`,
    );
for (const r of advice.sets.flat())
  if (r.enhanced)
    console.log(
      `enhanced ${r.item.name}: Enhanced row +${r.enhancedBonus.toFixed(2)}${r.enhancedNote ? ` (${r.enhancedNote})` : ''}`,
    );
