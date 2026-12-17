import { type ItemInfo, PAIRED_FIT_INPUTS, fitCardsOf } from '../../src/draft/core/fit-table.ts';
import type { Reads, Ruled } from '../../src/draft/core/types.ts';
import { replayRule } from '../report/replay.ts';
import { readsOf, type GameFacts, type Scorer, type SetRow } from './sets.ts';

export const MOD_INPUTS = PAIRED_FIT_INPUTS;
interface XCard {
  key: string;
  inputs: number[];
  pairs: string[];
}
export interface XSet {
  m: number;
  hero: number;
  cards: XCard[];
  kept: number;
}

function xCards(reads: Reads, c: Ruled, info: ItemInfo, min = 0, rare: boolean[] = []): XCard[] | null {
  const base = fitCardsOf(reads, c, info);
  return base ? base.map((card, i) => ({ key: card.key, inputs: [...card.inputs, min, rare[i] ? 1 : 0], pairs: card.pairs as string[] })) : null;
}

export function xSetOf(r: SetRow, g: GameFacts, ruled: Scorer, info: ItemInfo): XSet | null {
  const reads = readsOf(r, g);
  const c = reads ? ruled(reads) : null;
  const cards =
    reads && c
      ? xCards(
          reads,
          c,
          info,
          r.min,
          r.cards.map((x) => !!x.rare),
        )
      : null;
  return cards ? { m: r.m, hero: r.hero, cards, kept: r.kept === null ? -1 : r.cards.findIndex((x) => x.id === r.kept) } : null;
}
export const trainable = (sets: XSet[]): XSet[] => sets.filter((s) => s.kept >= 0 && s.cards.length >= 2);

export function fitSetOf(r: SetRow, g: GameFacts, info: ItemInfo): XSet | null {
  if (r.kept === null) return null;
  const s = xSetOf(r, g, (reads) => replayRule({ ...reads, rerolls: 0 }), info);
  return s && trainable([s]).length ? s : null;
}
