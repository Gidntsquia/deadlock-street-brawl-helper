import { AP_PER_ROUND } from '@app/src/brawl/abilities';

export interface PipState {
  bought: boolean;
  buyable: boolean;
}
export const PILL_COST = [1, 2, 5];
export interface PipPlan {
  owed: number;
  spent: number;
  budget: number;
  marks: { ability: number; tier: number; cost: number }[];
}
const cost = (i: number): number => PILL_COST[i % 3];
function planStart(state: PipState[], round: number, ap: readonly number[]): PipPlan {
  const owed = ap.slice(0, Math.max(0, round)).reduce((a, x) => a + x, 0);
  const spent = state.reduce((a, s, i) => a + (s.bought ? cost(i) : 0), 0);
  const shown = state.reduce((a, s, i) => (s.buyable && !s.bought ? Math.max(a, cost(i)) : a), 0);
  return { owed, spent, budget: Math.max(owed - spent, shown), marks: [] };
}
export function pipPlan(
  pills: number[] | null,
  round: number,
  state: PipState[] | null,
  rate?: ((ability: number, tier: number, planned: { ability: number; tier: number }[]) => number) | null,
  ap: readonly number[] = AP_PER_ROUND,
): PipPlan {
  if (!state || state.length !== 12) return { owed: 0, spent: 0, budget: 0, marks: [] };
  const plan = planStart(state, round, ap);
  let budget = plan.budget;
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

export const AP_SUMS = AP_PER_ROUND.map((_, i) => AP_PER_ROUND.slice(0, i + 1).reduce((a, x) => a + x, 0));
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
export function orderPlan(rounds: number[], round: number, state: PipState[] | null, ap: readonly number[] = AP_PER_ROUND): PipPlan {
  if (!state || state.length !== 12 || rounds.length !== 12) return { owed: 0, spent: 0, budget: 0, marks: [] };
  const plan = planStart(state, round, ap);
  let budget = plan.budget;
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

export function pillsFor(pills: number[] | null, round: number): { ability: number; tier: number }[] {
  const out: { ability: number; tier: number }[] = [];
  if (!pills) return out;
  pills.forEach((r, k) => {
    if (r === round) out.push({ ability: Math.floor(k / 3), tier: (k % 3) + 1 });
  });
  return out;
}
