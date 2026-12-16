import type { DraftSet } from './pair-pawns.ts';

export type Purchase = [number, number, number, number];

export interface ShopFacts {
  draftable: (id: number) => boolean;
  tier: (id: number) => number;
  parts: (id: number) => number[];
  shop: number[];
  setTiers: (round: number, choice: number) => [number, number] | null;
}

const CLOSE_S = 3;
const TIER_SPREAD_MAX = 1;

interface Ctx {
  sets: DraftSet[];
  items: Purchase[];
  at: (tick: number) => number;
  keptAfter: number;
  g: ShopFacts;
}

const spreadOf = (tiers: number[]): number => (tiers.length ? Math.max(...tiers) - Math.min(...tiers) : 0);
const one = (ids: number[]): number | null => {
  const u = [...new Set(ids)];
  return u.length === 1 ? u[0] : null;
};

const pairOf = (s: DraftSet, g: ShopFacts): [number, number] | null => (s.round === null ? null : g.setTiers(s.round, s.choice));

function lowSlots(s: DraftSet, g: ShopFacts): number[] {
  const pair = pairOf(s, g);
  const top = Math.max(...s.o.filter(Boolean).map(g.tier));
  return s.o.flatMap((id, k) => (id && (pair ? g.tier(id) < pair[0] : top - g.tier(id) > TIER_SPREAD_MAX) ? [k] : []));
}

function fitsOf(s: DraftSet, low: number[], g: ShopFacts): (id: number) => boolean {
  const pair = pairOf(s, g);
  const rest = s.o.filter((id, k) => id && !low.includes(k)).map(g.tier);
  const tierFits = (t: number): boolean => (pair ? t >= pair[0] && t <= pair[1] : spreadOf([...rest, t]) <= TIER_SPREAD_MAX);
  return (id) => g.draftable(id) && !s.o.includes(id) && tierFits(g.tier(id));
}

function boughtAtClose(c: Ctx, s: DraftSet): Purchase[] {
  const close = c.at(s.t1);
  const elsewhere = (t: number, id: number): boolean => c.sets.some((x) => x !== s && x.o.includes(id) && t >= c.at(x.t0) && t <= c.at(x.t1) + c.keptAfter);
  return c.items.filter(([t, id]) => Math.abs(t - close) <= CLOSE_S && !elsewhere(t, id));
}

function usedPart(c: Ctx, s: DraftSet, main: number, tier: number): boolean {
  const close = c.at(s.t1);
  const parts = c.g.parts(main);
  return c.items.some(([t, id, sold]) => t < close && sold > 0 && Math.abs(sold - close) <= CLOSE_S && c.g.tier(id) === tier && parts.includes(id));
}

function ownedAt(c: Ctx, t: number): Set<number> {
  return new Set(c.items.filter(([bought, , sold]) => bought < t && !(sold > 0 && sold <= t)).map((i) => i[1]));
}

function mainFor(c: Ctx, s: DraftSet, k: number, fits: (id: number) => boolean): { id: number; fix: 'bought' | 'part'; t: number | null } | null {
  const tier = c.g.tier(s.o[k]);
  if (s.kept === s.o[k]) {
    const buys = boughtAtClose(c, s).filter(([, id]) => fits(id) && usedPart(c, s, id, tier));
    const id = one(buys.map((b) => b[1]));
    if (id !== null) return { id, fix: 'bought', t: Math.min(...buys.map((b) => b[0])) };
  }
  if (s.credit === 0) return null;
  const owned = ownedAt(c, c.at(s.t0));
  const id = one(c.g.shop.filter((m) => fits(m) && !owned.has(m) && c.g.parts(m).some((p) => owned.has(p) && c.g.tier(p) === tier)));
  return id === null ? null : { id, fix: 'part', t: null };
}

function repairLow(c: Ctx, s: DraftSet): void {
  const low = lowSlots(s, c.g);
  const fits = fitsOf(s, low, c.g);
  for (const k of low) {
    const main = mainFor(c, s, k, fits);
    if (!main) continue;
    if (s.kept === s.o[k]) {
      s.kept = main.id;
      s.kt = main.t ?? s.kt;
    }
    s.bonus = s.o.map((_, i) => (i === k ? s.o[k] : (s.bonus?.[i] ?? 0)));
    s.o[k] = main.id;
    s.fix = main.fix;
  }
}

function fillHidden(c: Ctx, s: DraftSet): void {
  const k = s.o.indexOf(0);
  if (k < 0 || s.o.indexOf(0, k + 1) >= 0 || s.credit > 0) return;
  const fits = fitsOf(s, lowSlots(s, c.g), c.g);
  const buys = boughtAtClose(c, s).filter(([, id]) => fits(id));
  const id = one(buys.map((b) => b[1]));
  if (id === null) return;
  s.o[k] = id;
  s.kept = id;
  s.kt = Math.min(...buys.map((b) => b[0]));
  s.credit = 1;
  s.fix = 'filled';
}

export function repairSets(sets: DraftSet[], items: Purchase[], at: (tick: number) => number, keptAfter: number, g: ShopFacts): void {
  const c: Ctx = { sets, items, at, keptAfter, g };
  for (const s of sets) {
    delete s.fix;
    delete s.bonus;
    delete s.bad;
    if (s.o.every((id) => id === 0)) {
      s.bad = 'zero slot';
      continue;
    }
    fillHidden(c, s);
    repairLow(c, s);
    if (s.o.includes(0)) s.bad = 'zero slot';
    else if (lowSlots(s, g).length || spreadOf(s.o.map(g.tier)) > TIER_SPREAD_MAX) s.bad = 'tier spread';
  }
}
