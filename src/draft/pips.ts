import { AP_PER_ROUND } from '@app/src/brawl/abilities';

/** What the game shows on one pill: bought, and buyable now (the `canAffordUpgrade` class). */
export interface PipState {
  bought: boolean;
  buyable: boolean;
}
/** What the three tiers of an ability cost, in ability points. */
export const PILL_COST = [1, 2, 5];
/**
 * Every pill the round's points buy, not only the next. The budget is the points handed out so far less what was bought,
 * not what the order spends by now: the order carries a point between rounds, and that point would go unmarked.
 * `rate`, when given, is asked again after each planned pill. `state` null (not read) marks nothing.
 */
export function pipsToMark(
  pills: number[] | null,
  round: number,
  state: PipState[] | null,
  rate?: ((ability: number, tier: number, planned: { ability: number; tier: number }[]) => number) | null,
  ap: readonly number[] = AP_PER_ROUND,
): { ability: number; tier: number }[] {
  return pipPlan(pills, round, state, rate, ap).marks.map((m) => ({ ability: m.ability, tier: m.tier }));
}
/** The marks with what the `SBH pips` line logs of them. */
export interface PipPlan {
  owed: number;
  spent: number;
  budget: number;
  marks: { ability: number; tier: number; cost: number }[];
}
export function pipPlan(
  pills: number[] | null,
  round: number,
  state: PipState[] | null,
  rate?: ((ability: number, tier: number, planned: { ability: number; tier: number }[]) => number) | null,
  ap: readonly number[] = AP_PER_ROUND,
): PipPlan {
  if (!state || state.length !== 12) return { owed: 0, spent: 0, budget: 0, marks: [] };
  const cost = (i: number): number => PILL_COST[i % 3];
  const owed = ap.slice(0, Math.max(0, round)).reduce((a, x) => a + x, 0);
  const spent = state.reduce((a, s, i) => a + (s.bought ? cost(i) : 0), 0);
  const shown = state.reduce((a, s, i) => (s.buyable && !s.bought ? Math.max(a, cost(i)) : a), 0);
  let budget = Math.max(owed - spent, shown);
  const plan: PipPlan = { owed, spent, budget, marks: [] };
  const all = state.map((s, i) => ({ i, s, ability: Math.floor(i / 3), tier: (i % 3) + 1, at: pills ? pills[i] || 99 : 99 }));
  const have = state.map((s) => s.bought);
  const out: { ability: number; tier: number }[] = [];
  while (budget > 0) {
    const open = all.filter((c) => !have[c.i] && (c.tier === 1 || have[c.i - 1]) && cost(c.i) <= budget);
    if (!open.length) break;
    const score = new Map(open.map((c) => [c.i, rate ? rate(c.ability, c.tier, out) : 0]));
    open.sort((a, b) => (score.get(b.i) as number) - (score.get(a.i) as number) || a.at - b.at || a.i - b.i);
    have[open[0].i] = true;
    budget -= cost(open[0].i);
    out.push({ ability: open[0].ability, tier: open[0].tier });
    plan.marks.push({ ability: open[0].ability, tier: open[0].tier, cost: cost(open[0].i) });
  }
  return plan;
}

/** The points Street Brawl has handed out by the end of each round (6, 12, 17, 22, 32). */
export const AP_SUMS = /* @__PURE__ */ (() => AP_PER_ROUND.map((_, i) => AP_PER_ROUND.slice(0, i + 1).reduce((a, x) => a + x, 0)))();
/** A full order of the 12 pills as the round each is bought in: the first whose summed points cover it. Null unless every pill is there once. */
export function roundsOfOrder(pills: number[], sums: readonly number[] = AP_SUMS): number[] | null {
  if (pills.length !== 12 || new Set(pills).size !== 12 || pills.some((i) => !(i >= 0 && i < 12))) return null;
  const out = new Array<number>(12).fill(0);
  let spent = 0;
  for (const i of pills) {
    spent += PILL_COST[i % 3];
    const r = sums.findIndex((s) => s >= spent);
    if (r < 0) return null;
    out[i] = r + 1;
  }
  return out;
}
/** The marks from a hero's high-elo order: walked by round, then cost, then slot, stopping at the first pill that does not fit. */
export function orderPlan(rounds: number[], round: number, state: PipState[] | null, ap: readonly number[] = AP_PER_ROUND): PipPlan {
  if (!state || state.length !== 12 || rounds.length !== 12) return { owed: 0, spent: 0, budget: 0, marks: [] };
  const cost = (i: number): number => PILL_COST[i % 3];
  const owed = ap.slice(0, Math.max(0, round)).reduce((a, x) => a + x, 0);
  const spent = state.reduce((a, s, i) => a + (s.bought ? cost(i) : 0), 0);
  const shown = state.reduce((a, s, i) => (s.buyable && !s.bought ? Math.max(a, cost(i)) : a), 0);
  let budget = Math.max(owed - spent, shown);
  const plan: PipPlan = { owed, spent, budget, marks: [] };
  const walk = rounds.map((r, i) => ({ r, i })).sort((a, b) => a.r - b.r || cost(a.i) - cost(b.i) || a.i - b.i);
  const have = state.map((s) => s.bought);
  for (const { i } of walk) {
    if (have[i]) continue;
    if (cost(i) > budget || (i % 3 > 0 && !have[i - 1])) break;
    have[i] = true;
    budget -= cost(i);
    plan.marks.push({ ability: Math.floor(i / 3), tier: (i % 3) + 1, cost: cost(i) });
  }
  return plan;
}

/** Pills (ability 0-3, tier 1-3) the standard order buys in `round`. */
export function pillsFor(pills: number[] | null, round: number): { ability: number; tier: number }[] {
  const out: { ability: number; tier: number }[] = [];
  if (!pills) return out;
  pills.forEach((r, k) => {
    if (r === round) out.push({ ability: Math.floor(k / 3), tier: (k % 3) + 1 });
  });
  return out;
}
