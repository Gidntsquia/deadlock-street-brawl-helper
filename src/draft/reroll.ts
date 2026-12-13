import { ACTIVE_OVERFLOW_PENALTY, baseScores } from '@app/src/brawl/engine';
import type { BrawlInput } from '@app/src/brawl/types';
import { rerollOdds, type DrawCtx, type DrawRules, type RerollOdds } from './draw.ts';
import DRAW_RULES from '../../data/draw-rules.json';
import { scoreMove } from './scoring.ts';

// A re-roll's odds come from the game's draw (data/draw-rules.json, read from the game's files by `npm run extract`;
// see draw.ts), not from guessed chances. Its cards are scored as this set's are: base, the rules' move, the enhanced
// bonus of an enhanced slot, and the penalty for a fifth active.
const MAX_ACTIVES = 4;
/** What a draw needs to know of this hero's match: the draftable items, the hero and the enemy heroes. */
export function drawCtx(input: BrawlInput, enemies: number[], rules: DrawRules = DRAW_RULES as DrawRules, bases = baseScores(input)): DrawCtx {
  const items = [...bases.values()].map((b) => ({ id: b.item.id, tier: b.item.item_tier }));
  return { rules, items, hero: input.hero.id, enemies };
}
/** A card's worth on the re-roll scale (no synergy, counter or upgrade part), as a re-roll would deal it. */
function drawValue(
  input: BrawlInput,
  owned: number[],
  move: (id: number) => number = (id) => scoreMove(input, id, owned),
  bases = baseScores(input),
): (id: number, enhanced: boolean) => number {
  const actives = owned.filter((id) => input.items.find((i) => i.id === id)?.is_active_item).length;
  return (id, enhanced) => {
    const b = bases.get(id);
    if (!b) return -Infinity;
    return b.base + move(id) + (b.item.is_active_item && actives >= MAX_ACTIVES ? -ACTIVE_OVERFLOW_PENALTY : 0) + (enhanced ? b.enhBonus : 0);
  };
}
/**
 * The odds of re-rolling set `set` (0 to 2) of `round` with these cards against `best`, the set's best card on the
 * re-roll scale: the share of re-rolls with a better best card, the expected best card, and the hold value.
 */
export function freshDraw(
  input: BrawlInput,
  deal: { round: number; set: number; cards: { id: number; enhanced: boolean }[]; owned: number[]; enemies: number[] },
  best: number,
  move: (id: number) => number = (id) => scoreMove(input, id, deal.owned),
  rules: DrawRules = DRAW_RULES as DrawRules,
): RerollOdds | null {
  const { round, set, cards, owned, enemies } = deal;
  const bases = baseScores(input);
  const ctx = drawCtx(input, enemies, rules, bases);
  const tier = new Map(ctx.items.map((i) => [i.id, i.tier]));
  if (cards.some((c) => !tier.has(c.id))) return null;
  return rerollOdds(
    ctx,
    round,
    set,
    cards.map((c) => ({ id: c.id, tier: tier.get(c.id) as number, enhanced: c.enhanced })),
    owned,
    drawValue(input, owned, move, bases),
    best,
  );
}
/** A re-roll is called when over half of re-rolls bring a better best card and the expected gain beats keeping it. */
export const REROLL_CHANCE = 0.5;
