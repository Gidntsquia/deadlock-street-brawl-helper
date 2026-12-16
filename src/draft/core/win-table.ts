export const WIN_ROUNDS = 5;
const GRADES = ['S', 'A', 'B', 'C', 'D'] as const;
const GRADE_TENTHS = [1, 3, 7, 9];
const SIGNS = ['−', '~', '+', '++', '+++'] as const;
export const GOOD_SIGNS: readonly string[] = ['++', '+++'];

export interface PackedWin {
  step: number;
  tie: number;
  cuts: number[];
  items: number[];
  itemRound: number[];
  enhanced: number[];
  hero: Record<string, number[]>;
  rank?: number;
  heroVec?: Record<string, number[]>;
  itemVec?: number[];
  reach?: number[];
}
export interface WinTable {
  tie: number;
  cuts: number[];
  itemAt: Map<number, number>;
  itemRound: number[];
  enhanced: number[];
  hero: Map<number, number[]>;
  rank: number;
  heroVec: Map<number, number[]>;
  itemVec: number[];
  reach: number[];
}
export interface WinVecs {
  rank: number;
  hero: Map<number, number[]>;
  item: number[];
}
export interface WinTerms {
  hero: number[];
  itemRound: number[];
  enhanced: number[];
  vecs?: WinVecs;
}
export interface WinScore {
  total: number;
  onHero: number;
  roundsLeft: number;
  versus: number;
  weight: number;
}

export function packWin(
  items: number[],
  heroes: Map<number, WinTerms['hero']>,
  t: Omit<WinTerms, 'hero'>,
  facts: { step: number; tie: number; cuts: number[]; reach?: number[] },
): PackedWin {
  const ints = (xs: number[]): number[] => xs.map((v) => Math.round(v * facts.step) + 0);
  const byId = (from: Map<number, number[]>): Record<string, number[]> => {
    const out: Record<string, number[]> = {};
    for (const id of [...from.keys()].sort((a, b) => a - b)) out[String(id)] = ints(from.get(id) as number[]);
    return out;
  };
  const main = { ...facts, items, itemRound: ints(t.itemRound), enhanced: ints(t.enhanced), hero: byId(heroes) };
  return t.vecs ? { ...main, rank: t.vecs.rank, heroVec: byId(t.vecs.hero), itemVec: ints(t.vecs.item) } : main;
}

export function unpackWin(p: PackedWin): WinTable {
  const floats = (xs: number[]): number[] => xs.map((v) => v / p.step);
  const byHero = (from: Record<string, number[]>): Map<number, number[]> => new Map(Object.keys(from).map((h) => [Number(h), floats(from[h])]));
  return {
    tie: p.tie,
    cuts: p.cuts,
    itemAt: new Map(p.items.map((id, k) => [id, k])),
    itemRound: floats(p.itemRound),
    enhanced: floats(p.enhanced),
    hero: byHero(p.hero),
    rank: p.rank ?? 0,
    heroVec: byHero(p.heroVec ?? {}),
    itemVec: floats(p.itemVec ?? []),
    reach: p.reach ?? new Array<number>(WIN_ROUNDS).fill(1),
  };
}

const roundAt = (round: number): number => Math.min(WIN_ROUNDS, Math.max(1, round)) - 1;

function againstEnemies(t: WinTable, at: number, enemies: number[]): number {
  let sum = 0;
  for (const enemy of enemies) {
    const vec = t.heroVec.get(enemy);
    for (let k = 0; vec && k < t.rank; k++) sum -= vec[k] * t.itemVec[at * t.rank + k];
  }
  return sum;
}

export function reachShares(t: { reach: number[] }, round: number): number[] {
  const from = roundAt(round);
  return t.reach.map((n, r) => (r < from ? 0 : n / t.reach[from]));
}

export function winScore(t: WinTable, hero: number, card: { id: number; enhanced: boolean }, round: number, enemies: number[] = []): WinScore | null {
  const row = t.hero.get(hero);
  const at = t.itemAt.get(card.id);
  if (!row || at === undefined) return null;
  let weight = 0;
  let roundsLeft = 0;
  reachShares(t, round).forEach((share, r) => {
    weight += share;
    roundsLeft += share * t.itemRound[at * WIN_ROUNDS + r];
  });
  if (card.enhanced) roundsLeft += weight * t.enhanced[at];
  const onHero = weight * row[at];
  const versus = weight * againstEnemies(t, at, enemies);
  return { total: onHero + roundsLeft + versus, onHero, roundsLeft, versus, weight };
}

export function winSign(t: WinTable, total: number, weight: number): string {
  const each = total / weight;
  let k = 0;
  while (k < t.cuts.length && each >= t.cuts[k]) k++;
  return SIGNS[k];
}

const letters = new WeakMap<WinTable, Map<string, Map<number, string>>>();
export function winLetters(t: WinTable, hero: number, round: number): Map<number, string> {
  let by = letters.get(t);
  if (!by) letters.set(t, (by = new Map()));
  const key = `${hero}|${roundAt(round)}`;
  const known = by.get(key);
  if (known) return known;
  const ranked: { id: number; total: number }[] = [];
  for (const id of t.itemAt.keys()) {
    const s = winScore(t, hero, { id, enhanced: false }, round);
    if (s) ranked.push({ id, total: s.total });
  }
  ranked.sort((a, b) => b.total - a.total || a.id - b.id);
  const out = new Map<number, string>();
  ranked.forEach((row, i) => {
    let k = 0;
    while (k < GRADE_TENTHS.length && i + 1 > Math.round((GRADE_TENTHS[k] * ranked.length) / 10)) k++;
    out.set(row.id, GRADES[k]);
  });
  by.set(key, out);
  return out;
}
