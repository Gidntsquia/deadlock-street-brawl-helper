import { adviseDraft } from '@app/src/brawl/engine';
import type { BrawlInput, Offer } from '@app/src/brawl/types';
import type { Dealt } from './card-deal.ts';
import { above, type CardTerms, fitCardsOf, infoFor, termsOf, utilityIn } from './fit-table.ts';
import { addCents, beatOf, fitOf, type Ranked, ruleCall, shrunkRate, withFit } from './rule.ts';
import { nextChances } from './sequence-model.ts';
import type { Steps } from './slices.ts';
import { setAt, type Extras, type Fitted, type Reads } from './types.ts';

export interface Side {
  input: BrawlInput;
  grades: Map<number, string>;
  extras: Extras;
}
interface Known {
  terms: CardTerms;
  tier: number;
  score: number;
  chance: number | null;
  rate: number | null;
  enhanced: boolean;
}
interface Table {
  side: Side;
  fitted: Fitted;
  after: Reads;
  ranked: Ranked[];
  names: Map<number, string>;
  rated: ReturnType<typeof shrunkRate>;
  known: Map<string, Known | null>;
}

function chanceOf({ side, after }: Table, id: number): number | null {
  const { model } = side.extras;
  const chances = after.seq && model ? nextChances(model, after.hero, after.seq, [id]) : null;
  return chances ? chances[0] : null;
}

// A dealt card alone gives every number that does not depend on the two cards beside it.
function aloneOf(table: Table, dealt: Dealt): Known | null {
  const { side, fitted, after } = table;
  const reads: Reads = { ...after, cards: [{ name: table.names.get(dealt.id) ?? '', enhanced: dealt.enhanced }] };
  const ruled = ruleCall(side.input, side.grades, reads, { ...side.extras, model: null }, table.ranked);
  const plate = ruled.plates[0];
  const info = infoFor(side.input);
  const cards = plate.itemId === dealt.id ? fitCardsOf(reads, ruled, info) : null;
  const tier = info(dealt.id)?.tier;
  if (!cards || plate.score === null || tier === undefined) return null;
  return {
    terms: termsOf(fitted, after.hero, cards[0]),
    tier,
    score: plate.score,
    chance: chanceOf(table, dealt.id),
    rate: table.rated ? table.rated(plate) : null,
    enhanced: dealt.enhanced,
  };
}

function knownOf(table: Table, dealt: Dealt): Known | null {
  const key = `${dealt.id}:${dealt.enhanced}`;
  let known = table.known.get(key);
  if (known === undefined) table.known.set(key, (known = aloneOf(table, dealt)));
  return known;
}

function topUtility(table: Table, cards: Known[]): number {
  const chances: number[] = [];
  for (const card of cards) if (card.chance !== null) chances.push(card.chance);
  const fit = chances.length === cards.length ? fitOf(chances) : null;
  const fitted = cards.map((card, i) => withFit(card.score, fit && fit[i]));
  const rates = cards.map((card) => card.rate);
  const beats = cards.map((card, i) => (table.rated && card.enhanced ? beatOf(fitted, rates, i).cents : 0));
  const scores = fitted.map((score, i) => (beats[i] ? addCents(score, beats[i]) : score));
  const tiers = cards.map((card) => card.tier);
  let top = -Infinity;
  for (let i = 0; i < cards.length; i++) {
    const set = { fit: fit ? fit[i] : 0, beats: beats[i] / 100, tierAbove: above(tiers, i), scoreAbove: above(scores, i) };
    const utility = utilityIn(table.fitted, cards[i].terms, set);
    if (utility > top) top = utility;
  }
  return top;
}

export function* dealtPickMean(side: Side, fitted: Fitted, after: Reads, sets: Dealt[][]): Steps<number | null> {
  const { input } = side;
  const offers = new Map<string, Offer>();
  for (const dealt of sets) for (const d of dealt) offers.set(`${d.id}:${d.enhanced}`, { itemId: d.id, enhanced: d.enhanced });
  const all: Offer[][] = [[], [], []];
  all[setAt(after.choice)] = [...offers.values()];
  const state = { round: after.round, owned: after.owned, enemies: after.enemies, sets: all, rerollsLeft: 0 };
  const ranked = adviseDraft(input, state).sets[setAt(after.choice)];
  yield;
  const names = new Map(input.items.map((i) => [i.id, i.name]));
  const table: Table = { side, fitted, after, ranked, names, rated: shrunkRate(input), known: new Map() };
  let sum = 0;
  let n = 0;
  for (const dealt of sets) {
    const cards: Known[] = [];
    for (const d of dealt) {
      const known = knownOf(table, d);
      if (known) cards.push(known);
    }
    yield;
    if (cards.length < dealt.length) continue;
    sum += topUtility(table, cards);
    n++;
  }
  return n ? sum / n : null;
}
