import { adviseDraft } from '@app/src/brawl/engine';
import type { BrawlInput, Offer } from '@app/src/brawl/types';
import { boxLines, closeNote, modelRows, ruleHover, shown } from './plate-text.ts';
import { type Dealt, drawCtx, redrawSteps, seeded } from './card-deal.ts';
import { cardValue, type CardValue, type ValueTables } from './card-value.ts';
import { fitCardsOf, fitMemo, infoFor, scoreSet } from './fit-table.ts';
import { type AnyItem, itemByName } from './items.ts';
import { ruleCall } from './rule.ts';
import { finish, type Steps } from './slices.ts';
import { setAt, type Call, type Extras, type Fitted, type Plate, type Reads, type Ruled } from './types.ts';
import { GOOD_SIGNS, WIN_ROUNDS, winLetters, winScore, winSign } from './win-table.ts';

const BEHIND_NOTE = 'Behind on win value';
// The band is twice what the win model leaves unexplained a round (0.037 logit on Tune). The seed
// factors are any two odd numbers: they keep the sets of one match from sharing their deals.
const BAND_PER_ROUND = 0.074;
const SEED_PER_ROUND = 131;
const SEED_PER_CHOICE = 17;
const REROLL_DEALS = 600;
const NO_ODDS = { gain: null, chance: null, best: null, expected: null, deals: null };

interface WinSet {
  tables: ValueTables;
  reads: Reads;
  values: CardValue[];
}
interface Odds {
  best: number;
  expected: number;
  chance: number;
  deals: number;
}
interface PickGap {
  gap: number;
  keep: number;
}
interface Held {
  utility: number[];
  near: number;
}
interface Order {
  best: number;
  first: number;
  second: number | undefined;
  close: boolean;
  behind: boolean[];
}
interface Side {
  input: BrawlInput;
  grades: Map<number, string>;
  extras: Extras;
}
interface Estimate {
  winTops: number[];
  pickMean: number | null;
}

function ruleStands(ruled: Ruled): Call {
  const { take, tie } = ruled;
  const plates = ruled.plates.map((pl): Plate => {
    const { nums, grade, ...card } = pl;
    const rows = pl.score === null ? pl.rows : [`Rule score: ${pl.score.toFixed(2)}, from the rows below`, ...pl.rows];
    const look = take ? (pl.slot === take || pl.slot === tie ? 'take' : 'other') : 'plain';
    return { ...card, grade: '?', ruleGrade: grade, onHero: null, sign: '?', rows, look, values: [], hover: ruleHover({ ...card, rows }) };
  });
  return { plates, take, tie, reroll: false, call: take ? `take ${plates[take - 1].name}` : 'none', ...NO_ODDS, gap: null, keep: null };
}

export function keepValue(keep: number[][], at: { round: number; choice: number; rerolls: number }): number {
  const set = setAt(at.choice) + 1;
  if (set >= 3 || (at.rerolls > 1 && set > 1)) return 0;
  return keep[Math.min(keep.length, Math.max(1, at.round)) - 1][set - 1];
}

function closeTo(set: WinSet, first: number, second: number | undefined): boolean {
  if (second === undefined) return false;
  const a = set.values[first];
  const b = set.values[second];
  const margin = a.se !== null && b.se !== null ? Math.hypot(a.se, b.se) : set.tables.win.tie;
  return a.total - b.total < margin;
}

function orderOf(set: WinSet, held: Held | null): Order {
  const win = set.values.map((value) => value.total);
  const byWin = win.map((_, i) => i).sort((a, b) => win[b] - win[a] || a - b);
  const best = byWin[0];
  if (!held) return { best, first: best, second: byWin[1], close: closeTo(set, best, byWin[1]), behind: win.map(() => false) };
  const band = BAND_PER_ROUND * (WIN_ROUNDS + 1 - Math.min(WIN_ROUNDS, Math.max(1, set.reads.round)));
  const behind = win.map((v) => v < win[best] - band);
  const inBand = byWin.filter((i) => !behind[i]).sort((a, b) => held.utility[b] - held.utility[a]);
  const first = inBand[0];
  const second: number | undefined = inBand[1];
  return { best, first, second, close: second !== undefined && held.utility[first] - held.utility[second] < held.near, behind };
}

function rerollOf(signs: string[], best: number, pick: PickGap | null): { keep: number | null; reroll: boolean } {
  if (!pick) return { keep: null, reroll: false };
  const noneGood = !signs.some((sign) => GOOD_SIGNS.includes(sign));
  const keep = noneGood ? Math.min(pick.keep, 0) : pick.keep;
  return { keep, reroll: pick.gap > keep && !GOOD_SIGNS.includes(signs[best]) };
}

function winCall(set: WinSet, ruled: Ruled, odds: Odds | null, pick: PickGap | null, held: Held | null): Call {
  const { tables, reads, values } = set;
  const win = values.map((value) => value.total);
  const { best, first, second, close, behind } = orderOf(set, held);
  const signs = win.map((v, i) => winSign(tables.win, v, values[i].main.weight));
  const { keep, reroll } = rerollOf(signs, best, pick);
  const closeWith = !reroll && close ? second : undefined;
  const take = reroll ? 0 : first + 1;
  const tie = closeWith === undefined ? 0 : closeWith + 1;
  const letters = winLetters(tables.win, reads.hero, reads.round);
  const topUtility = held ? Math.max(...held.utility) : 0;
  const oddsNote = odds ? [`Better card on a re-roll: ${Math.round(odds.chance * 100)}%`] : [];
  const plates = ruled.plates.map((pl, i): Plate => {
    const { nums, grade, ...card } = pl;
    const id = values[i].id;
    const rowValues = modelRows(values[i], held ? held.utility[i] - topUtility : null);
    const hover = [...boxLines(rowValues), ...(behind[i] ? [BEHIND_NOTE] : [])];
    const other = closeWith === undefined ? null : i === first ? closeWith : i === closeWith ? first : null;
    return {
      ...card,
      grade: letters.get(id) ?? '-',
      ruleGrade: grade,
      onHero: shown(winScore(tables.win, reads.hero, { id, enhanced: false }, reads.round)?.total ?? 0),
      score: shown(win[i]),
      sign: signs[i],
      rows: hover,
      lead: [...oddsNote, ...(other === null ? [] : [closeNote(ruled.plates[other].name)])],
      notes: [],
      look: !reroll && (i === first || i === closeWith) ? 'take' : 'other',
      values: rowValues,
      hover,
      bonus: values[i].used ? shown(win[i] - values[i].main.total) : null,
    };
  });
  const call = reroll ? 're-roll' : `take ${ruled.plates[first].name}`;
  const picked = { gap: pick ? shown(pick.gap) : null, keep: keep === null ? null : shown(keep) };
  return { plates, take, tie, reroll, call, ...(odds ? { ...odds, gain: shown(odds.expected - odds.best) } : NO_ODDS), ...picked };
}

function readCall(set: WinSet, ruled: Ruled, read: (CardValue | null)[]): Call {
  const known = ruled.plates.filter((_, i) => read[i]);
  const c = winCall(set, { ...ruled, plates: known }, null, null, null);
  const slot = (k: number): number => (k ? known[k - 1].slot : 0);
  const rest = ruleStands({ ...ruled, take: 0, tie: 0 }).plates;
  const plates = rest.map((pl) => c.plates[known.findIndex((k) => k.slot === pl.slot)] ?? pl);
  const take = slot(c.take);
  const tie = slot(c.tie);
  return { ...c, plates: plates.map((pl) => (pl.slot === take || pl.slot === tie ? pl : { ...pl, look: 'other' })), take, tie };
}

function heldOf(input: BrawlInput, reads: Reads, ruled: Ruled, fitted: Fitted | null | undefined): Held | null {
  const cards = fitted ? fitCardsOf(reads, ruled, infoFor(input)) : null;
  if (!fitted || !cards) return null;
  const near = fitted.keep ? keepValue(fitted.keep, { round: reads.round, choice: 1, rerolls: 0 }) : 0;
  return { utility: scoreSet(fitted, reads.hero, cards).utility, near };
}

function* dealtSets(input: BrawlInput, reads: Reads, extras: Extras): Steps<Dealt[][] | null> {
  const ctx = drawCtx(input, reads.enemies, extras.draw ?? undefined);
  const tier = new Map(ctx.items.map((i) => [i.id, i.tier]));
  const cards: Dealt[] = [];
  for (const card of reads.cards) {
    const id = itemByName(input.items, card.name)?.id;
    const cardTier = id === undefined ? undefined : tier.get(id);
    if (id === undefined || cardTier === undefined) return null;
    cards.push({ id, tier: cardTier, enhanced: card.enhanced });
  }
  const idSum = cards.reduce((a, card) => a + card.id, 0);
  const seed = (extras.seed ?? 0) + reads.round * SEED_PER_ROUND + reads.choice * SEED_PER_CHOICE + idSum;
  return yield* redrawSteps(ctx, cards, reads.owned, REROLL_DEALS, seeded(seed));
}

function* dealtWinTops(set: WinSet, input: BrawlInput, sets: Dealt[][]): Steps<number[]> {
  const byId = new Map<number, AnyItem>(input.items.map((i) => [i.id, i]));
  const totals = new Map<string, number | null>();
  const totalOf = (d: Dealt): number | null => {
    const key = `${d.id}:${d.enhanced}`;
    let total = totals.get(key);
    if (total === undefined) {
      const item = byId.get(d.id);
      total = (item && cardValue(input, set.tables, set.reads, { item, enhanced: d.enhanced })?.total) ?? null;
      totals.set(key, total);
    }
    return total;
  };
  const tops: number[] = [];
  for (const dealt of sets) {
    let top = -Infinity;
    let read = 0;
    for (const d of dealt) {
      const total = totalOf(d);
      if (total === null) continue;
      read++;
      if (total > top) top = total;
    }
    if (read === dealt.length) tops.push(top);
    yield;
  }
  return tops;
}

function oddsOf(set: WinSet, tops: number[]): Odds | null {
  if (!tops.length) return null;
  const now = Math.max(...set.values.map((value) => value.total));
  const sum = tops.reduce((a, top) => a + top, 0);
  const better = tops.filter((top) => top > now).length;
  return { best: shown(now), expected: shown(sum / tops.length), chance: shown(better / tops.length), deals: tops.length };
}

function* dealtPickMean(side: Side, fitted: Fitted, after: Reads, sets: Dealt[][]): Steps<number | null> {
  const { input, grades, extras } = side;
  const info = infoFor(input);
  const offers = new Map<string, Offer>();
  for (const dealt of sets) for (const d of dealt) offers.set(`${d.id}:${d.enhanced}`, { itemId: d.id, enhanced: d.enhanced });
  const all: Offer[][] = [[], [], []];
  all[setAt(after.choice)] = [...offers.values()];
  const state = { round: after.round, owned: after.owned, enemies: after.enemies, sets: all, rerollsLeft: 0 };
  const ranked = adviseDraft(input, state).sets[setAt(after.choice)];
  const names = new Map(input.items.map((i) => [i.id, i.name]));
  const memo = fitMemo();
  let sum = 0;
  let n = 0;
  for (const dealt of sets) {
    const dealtReads: Reads = { ...after, cards: dealt.map((d) => ({ name: names.get(d.id) ?? '', enhanced: d.enhanced })) };
    const ruled = ruleCall(input, grades, dealtReads, extras, ranked);
    const cards = ruled.plates.some((p, i) => p.itemId !== dealt[i].id) ? null : fitCardsOf(dealtReads, ruled, info, memo);
    yield;
    if (!cards) continue;
    sum += Math.max(...scoreSet(fitted, after.hero, cards, memo).utility);
    n++;
  }
  return n ? sum / n : null;
}

export function pickGap(side: Side, fitted: Fitted, reads: Reads): number | null {
  const sets = finish(dealtSets(side.input, reads, side.extras));
  const held = heldOf(side.input, reads, ruleCall(side.input, side.grades, reads, side.extras), fitted);
  const after = { ...reads, rerolls: Math.max(0, (reads.rerolls ?? 1) - 1) };
  const mean = sets && held ? finish(dealtPickMean(side, fitted, after, sets)) : null;
  return mean === null || !held ? null : mean - Math.max(...held.utility);
}

export const estimates = { made: 0 };
const last: { key: string; side: Side | null; estimate: Estimate | null } = { key: '', side: null, estimate: null };

function* estimateOf(side: Side, set: WinSet, rerolls: number): Steps<Estimate | null> {
  const { reads } = set;
  const { extras } = side;
  const cards = reads.cards.map((card) => [card.name, card.enhanced]);
  const key = JSON.stringify([{ ...reads, cards }, extras.seed]);
  const was = last.side;
  const sameTables =
    !!was &&
    was.input === side.input &&
    was.grades === side.grades &&
    was.extras.win === extras.win &&
    was.extras.fitted === extras.fitted &&
    was.extras.model === extras.model &&
    was.extras.draw === extras.draw;
  if (sameTables && last.key === key) return last.estimate;
  estimates.made++;
  yield;
  const sets = yield* dealtSets(side.input, reads, extras);
  const pickMean = sets && extras.fitted?.keep ? yield* dealtPickMean(side, extras.fitted, { ...reads, rerolls: rerolls - 1 }, sets) : null;
  const estimate = sets && { winTops: yield* dealtWinTops(set, side.input, sets), pickMean };
  last.key = key;
  last.side = { ...side, extras: { ...extras } };
  last.estimate = estimate;
  return last.estimate;
}

export function* callSteps(input: BrawlInput, grades: Map<number, string>, reads: Reads, extras: Extras = {}): Steps<Call> {
  const ruled = ruleCall(input, grades, reads, extras);
  if (!extras.win) return ruleStands(ruled);
  const tables: ValueTables = { win: extras.win, se: extras.se ?? null };
  const read = ruled.plates.map((pl, i) => {
    const item = pl.itemId === null ? null : input.items.find((it) => it.id === pl.itemId);
    return item ? cardValue(input, tables, reads, { item, enhanced: pl.enhanced }, reads.cards[i]?.bonus) : null;
  });
  const values = read.filter((v): v is CardValue => !!v);
  const set: WinSet = { tables, reads, values };
  if (values.length < read.length) return values.length < 2 ? ruleStands(ruled) : readCall(set, ruled, read);
  const rerolls = reads.rerolls ?? 0;
  const estimate = rerolls > 0 ? yield* estimateOf({ input, grades, extras }, set, rerolls) : null;
  const held = heldOf(input, reads, ruled, extras.fitted);
  const keep = extras.fitted?.keep;
  const pick =
    estimate && estimate.pickMean !== null && held && keep
      ? { gap: estimate.pickMean - Math.max(...held.utility), keep: keepValue(keep, { round: reads.round, choice: reads.choice, rerolls }) }
      : null;
  return winCall(set, ruled, estimate && oddsOf(set, estimate.winTops), pick, held);
}
export const callFor = (input: BrawlInput, grades: Map<number, string>, reads: Reads, extras: Extras = {}): Call =>
  finish(callSteps(input, grades, reads, extras));
