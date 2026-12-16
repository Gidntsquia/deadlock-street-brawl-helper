import { reachShares, WIN_ROUNDS } from './win-table.ts';

const CHARS = '#$%&()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]^_`abcdefghijklmnopqrstuvwxyz{|}~';

export interface PackedSe {
  base: number;
  ratio: number;
  items: number[];
  hero: Record<string, string>;
  enhanced: string;
}
export interface WinSe {
  itemAt: Map<number, number>;
  hero: Map<number, number[]>;
  enhanced: number[];
}
export interface SeTerms {
  hero: number[][];
  itemRound: number[];
  enhanced: number[];
}

function spread(xs: number[]): number {
  const mean = xs.reduce((a, v) => a + v, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, v) => a + (v - mean) ** 2, 0) / (xs.length - 1));
}

export function seOfRuns(runs: SeTerms[], reach: number[]): { hero: number[][]; enhanced: number[] } {
  const items = runs[0].enhanced.length;
  const shares = Array.from({ length: WIN_ROUNDS }, (_, r) => reachShares({ reach }, r + 1));
  const weight = shares.map((row) => row.reduce((a, v) => a + v, 0));
  const hero = runs[0].hero.map((_, h) => {
    const row: number[] = [];
    for (let at = 0; at < items; at++)
      for (let r = 0; r < WIN_ROUNDS; r++)
        row.push(spread(runs.map((run) => shares[r].reduce((sum, share, k) => sum + share * (run.hero[h][at] + run.itemRound[at * WIN_ROUNDS + k]), 0))));
    return row;
  });
  const enhanced: number[] = [];
  for (let at = 0; at < items; at++) for (let r = 0; r < WIN_ROUNDS; r++) enhanced.push(spread(runs.map((run) => weight[r] * run.enhanced[at])));
  return { hero, enhanced };
}

export function packSe(items: number[], heroes: number[], se: { hero: number[][]; enhanced: number[] }, base: number, ratio: number): PackedSe {
  const text = (xs: number[]): string =>
    xs.map((v) => CHARS[Math.min(CHARS.length - 1, Math.max(0, Math.round(Math.log(Math.max(v, base) / base) / Math.log(ratio))))]).join('');
  const hero: Record<string, string> = {};
  heroes.forEach((id, h) => (hero[String(id)] = text(se.hero[h])));
  return { base, ratio, items, hero, enhanced: text(se.enhanced) };
}

export function unpackSe(p: PackedSe): WinSe {
  const level = new Map([...CHARS].map((c, k) => [c, p.base * p.ratio ** k]));
  const floats = (text: string): number[] => [...text].map((c) => level.get(c) ?? 0);
  return {
    itemAt: new Map(p.items.map((id, k) => [id, k])),
    hero: new Map(Object.keys(p.hero).map((h) => [Number(h), floats(p.hero[h])])),
    enhanced: floats(p.enhanced),
  };
}

export function winSe(t: WinSe, hero: number, card: { id: number; enhanced: boolean }, round: number): number | null {
  const row = t.hero.get(hero);
  const at = t.itemAt.get(card.id);
  if (!row || at === undefined) return null;
  const k = at * WIN_ROUNDS + Math.min(WIN_ROUNDS, Math.max(1, round)) - 1;
  return card.enhanced ? Math.hypot(row[k], t.enhanced[k]) : row[k];
}
