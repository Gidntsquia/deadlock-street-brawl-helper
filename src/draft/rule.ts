import { breakdownRows, formatSigned, type BreakdownRow } from '@app/src/brawl/breakdown';
import { adviseDraft, unknownCeiling } from '@app/src/brawl/engine';
import type { BrawlInput, DraftAdvice, DraftState, Offer } from '@app/src/brawl/types';
import { bonusAdjust } from './bonus.ts';
import { itemByName } from './items.ts';
import { nextChances, type ModelFile } from './model.ts';
import { freshDraw, REROLL_CHANCE } from './reroll.ts';
import { buildFit, ENHANCED_PRIOR_MATCHES, movesOf, WIN_PRIOR_MATCHES, winTable } from './scoring.ts';
import { MOVE_KEY, setAt, type Call, type Extras, type Plate, type Reads, type RowKey } from './types.ts';

/** With no re-roll called, a second card within this much of the first is marked as well (a close call). */
export const CLOSE_CALL = 0.1;

export type Ranked = DraftAdvice['sets'][number][number];
/** One set as the engine sees it: the plates, the set's place in the round, the engine's advice and its ranked cards. */
export interface Draft {
  input: BrawlInput;
  r: Reads;
  plates: Plate[];
  /** Cards that matched no item. */
  unsure: number;
  at: number;
  state: DraftState;
  advice: DraftAdvice | null;
  ranked: Ranked[];
}

/**
 * The set's plates before scoring, with the engine's advice on the matched cards. `dealt`: the engine's scores of a
 * set dealt for the re-roll box, which then gets no advice (and so no re-roll numbers) of its own.
 */
export function startDraft(input: BrawlInput, grades: Map<number, string>, r: Reads, dealt?: Ranked[]): Draft {
  const plates: Plate[] = r.cards.map((c, i) => {
    const item = itemByName(input.items, c.name);
    return {
      slot: i + 1,
      name: c.name,
      itemId: item?.id ?? null,
      grade: item ? (grades.get(item.id) ?? '-') : '?',
      score: null,
      enhanced: c.enhanced,
      enhancedBonus: 0,
      bonus: null,
      bonusCounted: false,
      fit: 0,
      rows: [],
      notes: [],
      look: 'plain',
    };
  });
  const cards: Offer[] = plates.flatMap((p) => (p.itemId === null ? [] : [{ itemId: p.itemId, enhanced: p.enhanced }]));
  const at = setAt(r.choice);
  const sets: Offer[][] = [[], [], []];
  sets[at] = cards;
  const state = { round: r.round, owned: r.owned, enemies: r.enemies, sets };
  const advice = dealt || !cards.length ? null : adviseDraft(input, { ...state, rerollsLeft: r.rerolls });
  return { input, r, plates, unsure: plates.length - cards.length, at, state, advice, ranked: dealt ?? advice?.sets[at] ?? [] };
}

/** The engine's card for a plate: the same item in the same enhanced state, else the same item. */
export const rankedOf = (d: Draft, p: Plate): Ranked | undefined =>
  d.ranked.find((x) => x.item.id === p.itemId && x.enhanced === p.enhanced) ?? d.ranked.find((x) => x.item.id === p.itemId);

/** Starts a plate at the engine's score and returns the engine's rows for it. */
export function engineRows(p: Plate, ro: Ranked): BreakdownRow[] {
  p.score = ro.score;
  p.enhancedBonus = ro.enhancedBonus;
  p.nums = { ...ro.parts, unbacked: 0, pair: 0, bonus: 0, fit: 0, beats: 0 };
  return breakdownRows(ro.parts, ro.score, ro.known, ro.enhancedBonus, ro.enhancedNote);
}

/**
 * Puts the setting's rows (`movesOf`) on a plate: each replaces the engine's row it names or is a row of its own, and
 * the matches the win rate rests on go under the win row. Returns what they add, in hundredths.
 */
function moveRows(input: BrawlInput, p: Plate, ro: Ranked, owned: number[], parts: BreakdownRow[]): number {
  const nums = p.nums as Record<RowKey, number>;
  let winLabel = 'Win rate';
  let added = 0;
  const own: BreakdownRow[] = [];
  for (const m of movesOf(input, ro.item.id, owned)) {
    const cents = Math.round(m.value * 100);
    nums[m.row ? MOVE_KEY[m.row] : m.label === 'Win lift with your items' ? 'pair' : 'unbacked'] += m.value;
    if (!cents) continue;
    added += cents;
    if (!m.row) {
      own.push({ label: m.label, cents });
      continue;
    }
    const k = parts.findIndex((row) => row.label === m.row);
    const row = { label: m.label, cents: (k < 0 ? 0 : parts[k].cents) + cents };
    if (k < 0) parts.unshift(row);
    else parts[k] = row;
    if (m.row === 'Win rate') winLabel = m.label;
  }
  if (added) p.score = (Math.round((p.score as number) * 100) + added) / 100;
  const stat = winTable(input).rows.get(ro.item.id);
  const k = parts.findIndex((row) => row.label === winLabel);
  if (stat) parts.splice(k < 0 ? 0 : k + 1, 0, { label: `${stat.matches} matches on ${input.hero.name}`, cents: NaN });
  parts.push(...own);
  return added;
}

/** The hover rows of a plate's parts: a part at nothing is left out, a part with no number (NaN) is its label alone. */
export const rowTexts = (parts: BreakdownRow[]): string[] =>
  parts
    .filter((row) => row.cents !== 0)
    .map((row) => (Number.isNaN(row.cents) ? row.label : `${row.label} ${formatSigned(row.cents)}${row.note ? ` (${row.note})` : ''}`));

/**
 * Adds a card's bonus item to its plate (the score stays the rows' sum, so the hover box still adds up to it). Returns
 * the items an unnamed bonus can be, each with what it adds over the average the score counts.
 */
export function addBonus(d: Draft, p: Plate, ro: Ranked, images: Extras['images']): { name: string; cents: number }[] {
  const bonus = d.r.cards[p.slot - 1].bonus;
  if (!bonus || !bonus.length) return [];
  const adj = bonusAdjust(d.input, d.r, ro.item, bonus, images);
  p.bonus = adj.cents / 100;
  (p.nums as Record<RowKey, number>).bonus = p.bonus;
  p.bonusCounted = adj.rows.some((row) => !/not counted/.test(row.label));
  p.score = (Math.round((p.score as number) * 100) + adj.cents) / 100;
  for (const row of adj.rows) p.rows.push(/not counted/.test(row.label) ? row.label : `${row.label} ${formatSigned(row.cents)}`);
  return adj.cands;
}

/** The build-fit model's chances for the three cards given this match's picks, as shares of BUILD_FIT_WEIGHT; null without a model or picks. */
export function fitShares(r: Reads, model: ModelFile | null | undefined, plates: Plate[]): number[] | null {
  if (!r.seq || !model) return null;
  const chances = nextChances(
    model,
    r.hero,
    r.seq,
    plates.map((p) => p.itemId ?? 0),
  );
  const total = chances ? chances.reduce((a, x) => a + x, 0) : 0;
  return chances && total > 0 ? chances.map((c) => (buildFit * c) / total) : null;
}

/** Adds the build-fit row, then the notes: how to count an averaged bonus, and the card's score for each item it can be. */
export function finishPlate(p: Plate, fit: number[] | null, cands: { name: string; cents: number }[]): void {
  if (fit) {
    p.fit = fit[p.slot - 1];
    (p.nums as Record<RowKey, number>).fit = p.fit;
    const cents = Math.round(p.fit * 100);
    p.score = (Math.round((p.score as number) * 100) + cents) / 100;
    p.rows.push(`Build fit ${formatSigned(cents)}`);
  }
  // an unread bonus counts as an average: the game names the item in its tooltip once the cursor is on the picture
  if (p.rows.some((x) => /^Bonus, average/.test(x))) p.notes.push('Hover the bonus picture to count the exact item');
  for (const c of cands) p.notes.push(`With ${c.name} ${((Math.round((p.score as number) * 100) + c.cents) / 100).toFixed(2)}`);
}

/** A card's worth on the scale of the engine's re-roll gain: no synergy, counter or upgrade part, the bonus and `cents` of moved rows in. */
const poolValue = (ro: Ranked, p: Plate, cents: number): number =>
  ro.score - ro.parts.synergy - ro.parts.counter - ro.parts.upgrade + (p.bonus ?? 0) + cents / 100;

/**
 * The enhanced card's win rate against the card beside it, both shrunk: the plain card toward its item's prior
 * (WIN_PRIOR_MATCHES), the enhanced-only row toward the item's own shrunk rate on the hero (ENHANCED_PRIOR_MATCHES),
 * so a row of 150 matches counts for what 150 matches can say. Null when the hero has no enhanced rows.
 */
export function shrunkRate(input: BrawlInput): ((p: Plate) => number | null) | null {
  const es = input.analytics.enhanced_stats;
  if (!es) return null;
  return (p) => {
    const row = (p.enhanced ? es.only : es.plain)?.find((x) => x.item_id === p.itemId);
    const item = winTable(input).rows.get(p.itemId ?? -1);
    if (!item) return null;
    if (!row) return item.rate;
    return p.enhanced
      ? (row.wins + ENHANCED_PRIOR_MATCHES * item.rate) / (row.matches + ENHANCED_PRIOR_MATCHES)
      : (row.wins + WIN_PRIOR_MATCHES * item.prior) / (row.matches + WIN_PRIOR_MATCHES);
  };
}

/**
 * An enhanced card against the cards beside it, by the hero's own rows: where the enhanced copy wins more than another
 * card as offered, it scores above that card by the gap, at the engine's scale (10 per win-rate point in ten). The tier
 * term alone had a plain card one tier up beat every enhanced card: enhanced Radiant Regeneration on Victor wins 54.6%
 * of 6217, plain Indomitable 53.8%. Returns whether any card moved.
 */
export function enhancedBeats(plates: Plate[], pool: Map<Plate, number>, rate: (p: Plate) => number | null): boolean {
  const before = new Map(plates.map((p) => [p, p.score]));
  let moved = false;
  for (const e of plates) {
    const mine = e.enhanced && e.score !== null ? rate(e) : null;
    if (mine === null) continue;
    let lift = 0;
    let over: Plate | null = null;
    let overRate = 0;
    for (const o of plates) {
      const theirs = o === e || before.get(o) === null ? null : rate(o);
      if (theirs === null || mine <= theirs) continue;
      const cents = Math.round(((before.get(o) as number) + (mine - theirs) * 10 - (before.get(e) as number)) * 100);
      if (cents > lift) {
        lift = cents;
        over = o;
        overRate = theirs;
      }
    }
    if (!over) continue;
    moved = true;
    e.score = (Math.round((e.score as number) * 100) + lift) / 100;
    if (e.nums) e.nums.beats = lift / 100;
    e.rows.push(`Enhanced beats ${over.name} ${formatSigned(lift)} (${(mine * 100).toFixed(1)}% to ${(overRate * 100).toFixed(1)}% wins)`);
    // the same on the re-roll scale, which leaves the build fit out: the other card's worth there plus the gap
    pool.set(e, Math.max(pool.get(e) ?? -Infinity, (pool.get(over) ?? -Infinity) + (mine - overRate) * 10));
  }
  return moved;
}

/** The card to take, the best by plate score with the engine's order breaking a tie, and the set's best on the re-roll scale. */
export function bestOf(d: Draft, pool: Map<Plate, number>): { best: Plate | null; poolBest: number } {
  let best: Plate | null = null;
  let bestRank = 0;
  let poolBest = -Infinity;
  for (const p of d.plates) {
    if (p.score === null || !pool.has(p)) continue;
    poolBest = Math.max(poolBest, pool.get(p) as number);
    const rank = d.ranked.indexOf(rankedOf(d, p) as Ranked);
    if (!best || p.score > (best.score as number) || (p.score === best.score && rank < bestRank)) {
      best = p;
      bestRank = rank;
    }
  }
  return { best, poolBest };
}

/** The re-roll call and its numbers; the fields are null where no re-roll was weighed. */
export interface RerollCall {
  reroll: boolean;
  gain: number | null;
  hold: number | null;
  chance: number | null;
  expected: number | null;
}
export const NO_REROLL: RerollCall = { reroll: false, gain: null, hold: null, chance: null, expected: null };

/**
 * The re-roll's odds from the game's own draw on the mod's scores (`freshDraw`): re-roll when over half of re-rolls
 * bring a better best card and the expected gain is above what the re-roll is worth kept for the round's later sets.
 */
function drawCall(d: Draft, pool: Map<Plate, number>, poolBest: number, draw: Extras['draw']): RerollCall {
  const scored = d.plates.filter((p) => pool.has(p));
  if ((d.r.rerolls ?? 0) <= 0 || scored.length !== d.plates.length) return NO_REROLL;
  const cards = scored.map((p) => ({ id: p.itemId as number, enhanced: p.enhanced }));
  const odds = freshDraw(d.input, { round: d.r.round, set: d.at, cards, owned: d.r.owned, enemies: d.r.enemies }, poolBest, undefined, draw ?? undefined);
  if (!odds) return NO_REROLL;
  const gain = odds.expected - poolBest;
  // before the other notes (after a close call): the hover box shows 15 lines and cuts the last ones
  for (const p of d.plates) p.notes.unshift(`Better card on a re-roll: ${Math.round(odds.chance * 100)}%`);
  return { reroll: odds.chance > REROLL_CHANCE && gain > odds.hold, gain, hold: odds.hold, chance: odds.chance, expected: odds.expected };
}

/** The slot to take (0 for none) and each plate's look. With an unread card, only a card above what it could be is taken. */
export function markTake(d: Draft, best: Plate | null, reroll: boolean): number {
  const takeOk = !d.unsure || (best ? (best.score as number) > unknownCeiling(d.input, d.state, d.at) : false);
  const take = !reroll && takeOk && best ? best.slot : 0;
  for (const p of d.plates) p.look = reroll ? 'other' : take ? (p.slot === take ? 'take' : 'other') : 'plain';
  return take;
}

/** A second card within CLOSE_CALL of the first is marked like it, and each names the other in its hover box. Returns its slot, 0 for none. */
export function closeCall(plates: Plate[], take: number): number {
  const top = plates[take - 1];
  const second = plates.filter((p) => p !== top && p.score !== null).sort((a, b) => (b.score as number) - (a.score as number) || a.slot - b.slot)[0];
  if (!second || Math.round((top.score as number) * 100) - Math.round((second.score as number) * 100) > Math.round(CLOSE_CALL * 100)) return 0;
  second.look = 'take';
  top.notes.unshift(`Close call with ${second.name}`);
  second.notes.unshift(`Close call with ${top.name}`);
  return second.slot;
}

const round2 = (x: number | null): number | null => (x === null ? null : Math.round(x * 100) / 100);
/** The call as the plates and the re-roll numbers give it; `best` and `expected` are the two numbers behind the gain. */
export function callOf(plates: Plate[], take: number, tie: number, rc: RerollCall, poolBest: number): Call {
  return {
    plates,
    take,
    reroll: rc.reroll,
    call: rc.reroll ? 're-roll' : take ? `take ${plates[take - 1].name}` : 'none',
    tie,
    gain: round2(rc.gain),
    hold: round2(rc.hold),
    chance: round2(rc.chance),
    best: rc.expected === null ? null : round2(poolBest),
    expected: round2(rc.expected),
  };
}

/**
 * The rule call: the engine's scores with the setting's rows, the bonus item, the build fit and the enhanced rule on
 * them, the card to take and the re-roll call. `dealt`: as in `startDraft`.
 */
export function ruleCall(input: BrawlInput, grades: Map<number, string>, r: Reads, extras: Extras = {}, dealt?: Ranked[]): Call {
  const d = startDraft(input, grades, r, dealt);
  if (d.plates.every((p) => p.itemId === null)) return callOf(d.plates, 0, 0, NO_REROLL, -Infinity);
  const fit = fitShares(r, extras.model, d.plates);
  const pool = new Map<Plate, number>();
  for (const p of d.plates) {
    const ro = rankedOf(d, p);
    if (!ro) continue;
    const parts = engineRows(p, ro);
    const moved = moveRows(input, p, ro, r.owned, parts);
    p.rows = rowTexts(parts);
    finishPlate(p, fit, addBonus(d, p, ro, extras.images));
    pool.set(p, poolValue(ro, p, moved));
  }
  const rate = d.unsure ? null : shrunkRate(input);
  if (rate) enhancedBeats(d.plates, pool, rate);
  const { best, poolBest } = bestOf(d, pool);
  // no re-roll call on a set with an unread card
  const rc = dealt || d.unsure ? NO_REROLL : drawCall(d, pool, poolBest, extras.draw);
  const take = markTake(d, best, rc.reroll);
  const tie = take && !d.unsure ? closeCall(d.plates, take) : 0;
  return callOf(d.plates, take, tie, rc, poolBest);
}
