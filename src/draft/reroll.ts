import { ACTIVE_OVERFLOW_PENALTY, baseScores } from '@app/src/brawl/engine';
import type { BrawlInput } from '@app/src/brawl/types';
import { rerollOdds, type DrawCtx, type DrawRules, type RerollOdds } from './draw.ts';
import DRAW_RULES from '../../data/draw-rules.json';
import { scoreMove } from './scoring.ts';

const MAX_ACTIVES = 4;
export function drawCtx(input: BrawlInput, enemies: number[], rules: DrawRules = DRAW_RULES as DrawRules, bases = baseScores(input)): DrawCtx {
  const items = [...bases.values()].map((b) => ({ id: b.item.id, tier: b.item.item_tier }));
  return { rules, items, hero: input.hero.id, enemies };
}
function drawValue(
  input: BrawlInput,
  owned: number[],
  move: (id: number) => number,
  bases: ReturnType<typeof baseScores>,
): (id: number, enhanced: boolean) => number {
  const actives = owned.filter((id) => input.items.find((i) => i.id === id)?.is_active_item).length;
  return (id, enhanced) => {
    const b = bases.get(id);
    if (!b) return -Infinity;
    return b.base + move(id) + (b.item.is_active_item && actives >= MAX_ACTIVES ? -ACTIVE_OVERFLOW_PENALTY : 0) + (enhanced ? b.enhBonus : 0);
  };
}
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
export const REROLL_CHANCE = 0.5;
