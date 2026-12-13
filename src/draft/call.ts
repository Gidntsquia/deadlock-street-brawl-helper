import { formatSigned } from '@app/src/brawl/breakdown';
import { adviseDraft } from '@app/src/brawl/engine';
import type { BrawlInput, Offer } from '@app/src/brawl/types';
import { bucketLine, signOf, winLine } from './display.ts';
import { redraws, seeded } from './draw.ts';
import { fitCardsOf, infoFor, rankCall, scoreSet, type FitCard, type Fitted, type ModelRow } from './fitted.ts';
import { drawCtx } from './reroll.ts';
import { ruleCall } from './rule.ts';
import { bucketRows, heroTiersOf } from './tiers.ts';
import { setAt, type Call, type Extras, type Plate, type Reads } from './types.ts';

/** A fitted call's inputs: the draft, the table, the cards as it reads them and their utilities and kept chances. */
export interface Shown {
  input: BrawlInput;
  m: Fitted;
  r: Reads;
  cards: FitCard[];
  u: number[];
  p: number[];
}
/** What a fitted plate shows besides the parts every display shares: the letter fields, the model rows and their lines. */
interface PlateShown {
  letter: Partial<Plate>;
  model: ModelRow[];
  lines: string[];
}
/** Plate `i` of a fitted call: its sign, the win-rate line, the kept chance and the model score over the model rows. */
export function modelPlate(s: Shown, i: number, pl: Plate, shown: PlateShown): Plate {
  const cents = Math.round(s.u[i] * 100);
  const win = pl.itemId === null ? '' : winLine(s.input, pl.itemId);
  return {
    ...pl,
    ...shown.letter,
    sign: signOf(pl.score as number),
    model: shown.model,
    rows: [
      ...(win ? [win] : []),
      `Kept by high-elo players: ${Math.round(s.p[i] * 100)}%`,
      `Model score: ${formatSigned(cents)}, from the rows below`,
      ...shown.lines,
    ],
    notes: pl.notes.filter((n) => !n.startsWith('With ')),
  };
}
/** The display of a fitted call; take, tie, re-roll and scores are `rankCall`'s. */
export function explained(s: Shown, call: Call): Call {
  const tiers = heroTiersOf(s.input, s.m);
  return {
    ...call,
    plates: call.plates.map((pl, i) => {
      const t = tiers.get(pl.itemId as number) ?? { grade: '-', h: 0 };
      const model = bucketRows(s.m, s.r.hero, s.cards[i], s.u[i]);
      const box = model.map(bucketLine);
      const letter = { grade: t.grade, general: pl.grade, heroTier: (Math.round(t.h * 100) + 0) / 100, box };
      return modelPlate(s, i, pl, { letter, model, lines: box });
    }),
  };
}
/** The display with no model score (no fitted table, or a card it cannot read): the rule call, each scored plate at `?` over the rule's rows. */
export function unexplained(ruled: Call, input: BrawlInput, m: Fitted | null | undefined): Call {
  // a matched card keeps its letter on the hero when there is a table; `?` with none (the letter comes from it)
  const tiers = m ? heroTiersOf(input, m) : null;
  const letter = (pl: Plate): Partial<Plate> => {
    const t = pl.itemId === null ? null : (tiers?.get(pl.itemId) ?? null);
    return { grade: pl.itemId === null || !tiers ? '?' : (t?.grade ?? '-'), general: pl.grade };
  };
  return {
    ...ruled,
    plates: ruled.plates.map((pl) =>
      pl.score === null
        ? { ...pl, ...letter(pl), sign: '?' }
        : { ...pl, ...letter(pl), sign: '?', rows: [`Rule score: ${pl.score.toFixed(2)}, from the rows below`, ...pl.rows] },
    ),
  };
}

/** The draft's call: the rule call, its cards ordered by the fitted table when the data carries one. */
export function callFor(input: BrawlInput, grades: Map<number, string>, r: Reads, extras: Extras = {}): Call {
  return callOn(input, grades, r, extras, ruleCall(input, grades, r, extras));
}
/** `callFor` from the rule call on (scripts work the rule call out once a set); `ruled` is read, never changed. */
export function callOn(input: BrawlInput, grades: Map<number, string>, r: Reads, extras: Extras, ruled: Call): Call {
  const m = extras.fitted;
  const cards = m ? fitCardsOf(m, r, ruled, infoFor(input)) : null;
  if (!m || !cards) return poolNamed(unexplained(ruled, input, m));
  const { u, p } = scoreSet(m, r.hero, cards);
  const call = explained({ input, m, r, cards, u, p }, rankCall(ruled, u, p));
  return rerollOnModel(input, grades, r, extras, { call, u });
}
/** Dealt re-rolls behind the re-roll box's expected best. */
export const REROLL_DEALS = 600;
/** With no model numbers for the re-roll box, the rule's pair moves go under their own names. */
function poolNamed(call: Call): Call {
  return { ...call, best: null, expected: null, poolBest: call.best ?? null, poolExpected: call.expected ?? null };
}
/**
 * The re-roll box's numbers on the cards' scale. `best` is the suggested card's plate score. For
 * `expected` the set is re-rolled REROLL_DEALS times on the game's draw (seeded, so the same every time; each slot keeps
 * its tier and enhanced state, the cards on offer and the owned items left out), every dealt set is scored as a set of
 * its own with one re-roll fewer (the rules' call, then `pairedCardsOf` and `scoreSet`: two inputs depend on the whole set),
 * and the highest model scores are averaged. The take, the tie, the re-roll call, the gain, the hold and the chance are
 * not touched.
 */
function rerollOnModel(input: BrawlInput, grades: Map<number, string>, r: Reads, extras: Extras, scored: { call: Call; u: number[] }): Call {
  const { call, u } = scored;
  const m = extras.fitted as Fitted;
  const out = poolNamed(call);
  if (call.best == null) return out;
  const info = infoFor(input);
  const names = new Map(input.items.map((i) => [i.id, i.name]));
  const cards = call.plates.map((p) => ({ id: p.itemId as number, tier: info(p.itemId as number)?.tier ?? 0, enhanced: p.enhanced }));
  const seed = r.round * 131 + r.choice * 17 + cards.reduce((a, c) => a + c.id, 0);
  const after: Reads = { ...r, rerolls: Math.max(0, (r.rerolls ?? 1) - 1) };
  const sets = redraws(drawCtx(input, r.enemies, extras.draw ?? undefined), cards, r.owned, REROLL_DEALS, seeded(seed));
  // the engine scores a card by the hero, the round, the owned items and the enemies, never by the cards beside it:
  // one pass over every card dealt serves all the sets
  const offers = new Map<string, Offer>();
  for (const set of sets) for (const d of set) offers.set(`${d.id}:${d.enhanced}`, { itemId: d.id, enhanced: d.enhanced });
  const at = setAt(r.choice);
  const all: Offer[][] = [[], [], []];
  all[at] = [...offers.values()];
  const ranked = adviseDraft(input, { round: r.round, owned: r.owned, enemies: r.enemies, sets: all, rerollsLeft: 0 }).sets[at];
  let sum = 0;
  let n = 0;
  for (const set of sets) {
    const reads: Reads = { ...after, cards: set.map((d) => ({ name: names.get(d.id) ?? '', enhanced: d.enhanced })) };
    const ruled = ruleCall(input, grades, reads, extras, ranked);
    if (ruled.plates.some((p, i) => p.itemId !== set[i].id)) continue;
    const dealt = fitCardsOf(m, reads, ruled, info);
    if (!dealt) continue;
    sum += Math.max(...scoreSet(m, r.hero, dealt).u);
    n++;
  }
  if (!n) return out;
  const cents = (x: number): number => (Math.round(x * 100) + 0) / 100;
  return { ...out, best: cents(Math.max(...u)), expected: cents(sum / n), deals: n };
}
