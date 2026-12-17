import { breakdownRows, formatSigned, type BreakdownRow } from '@app/src/brawl/breakdown';
import { adviseDraft, unknownCeiling } from '@app/src/brawl/engine';
import type { BrawlInput, DraftAdvice, DraftState, Offer } from '@app/src/brawl/types';
import { bonusAdjust } from './bonus-value.ts';
import { type AnyItem, itemByName } from './items.ts';
import { closeNote } from './plate-text.ts';
import { nextChances } from './sequence-model.ts';
import { BUILD_FIT, ENHANCED_PRIOR_MATCHES, movesOf, UNBACKED_LABEL, WIN_PRIOR_MATCHES, winTable } from './scoring.ts';
import { setAt, type Extras, type Reads, type Ruled, type RuledPlate } from './types.ts';

const CLOSE_CALL_CENTS = 10;
const WIN_ROW = 'Win rate';
const UNCOUNTED = /not counted/;
export const addCents = (score: number, cents: number): number => (Math.round(score * 100) + cents) / 100;

export type Ranked = DraftAdvice['sets'][number][number];
interface Dealt {
  input: BrawlInput;
  r: Reads;
  items: (AnyItem | null)[];
  state: DraftState;
  at: number;
  ranked: Ranked[];
}

function deal(input: BrawlInput, r: Reads, dealt?: Ranked[]): Dealt {
  const items = r.cards.map((c) => itemByName(input.items, c.name));
  const cards: Offer[] = items.flatMap((item, i) => (item ? [{ itemId: item.id, enhanced: r.cards[i].enhanced }] : []));
  const at = setAt(r.choice);
  const sets: Offer[][] = [[], [], []];
  sets[at] = cards;
  const state = { round: r.round, owned: r.owned, enemies: r.enemies, sets };
  const ranked = dealt ?? (cards.length ? adviseDraft(input, { ...state, rerollsLeft: 0 }).sets[at] : []);
  return { input, r, items, state, at, ranked };
}

const ranks = new WeakMap<Ranked[], Map<string, number>>();
const rankOf = (d: Dealt, id: number | null, enhanced: boolean): number => {
  let at = ranks.get(d.ranked);
  if (!at) {
    at = new Map();
    for (let k = d.ranked.length - 1; k >= 0; k--) {
      const x = d.ranked[k];
      at.set(`${x.item.id}:${x.enhanced}`, k);
      at.set(String(x.item.id), k);
    }
    ranks.set(d.ranked, at);
  }
  return at.get(`${id}:${enhanced}`) ?? at.get(String(id)) ?? -1;
};

const rowTexts = (parts: BreakdownRow[]): string[] =>
  parts
    .filter((row) => row.cents !== 0)
    .map((row) => (Number.isNaN(row.cents) ? row.label : `${row.label} ${formatSigned(row.cents)}${row.note ? ` (${row.note})` : ''}`));

interface Moved {
  texts: string[];
  cents: number;
  win: number;
  unbacked: number;
}
const movedRows = new WeakMap<Ranked, Moved>();
function withMoves(input: BrawlInput, ro: Ranked): Moved {
  const made = movedRows.get(ro);
  if (made) return made;
  const parts = breakdownRows(ro.parts, ro.score, ro.known, ro.enhancedBonus, ro.enhancedNote);
  const mv = movesOf(input, ro.item.id);
  const out = [...parts];
  const winCents = mv.win ? Math.round(mv.win.value * 100) : 0;
  const winLabel = mv.win && winCents ? mv.win.label : WIN_ROW;
  if (mv.win && winCents) {
    const k = out.findIndex((row) => row.label === WIN_ROW);
    const row = { label: winLabel, cents: (k < 0 ? 0 : out[k].cents) + winCents };
    if (k < 0) out.unshift(row);
    else out[k] = row;
  }
  const stat = winTable(input).rows.get(ro.item.id);
  const k = out.findIndex((row) => row.label === winLabel);
  if (stat) out.splice(k < 0 ? 0 : k + 1, 0, { label: `${stat.matches} matches on ${input.hero.name}`, cents: NaN });
  const lackCents = Math.round(mv.unbacked * 100);
  if (lackCents) out.push({ label: UNBACKED_LABEL, cents: lackCents });
  const moved = { texts: rowTexts(out), cents: winCents + lackCents, win: mv.win?.value ?? 0, unbacked: mv.unbacked };
  movedRows.set(ro, moved);
  return moved;
}

function fitShares(r: Reads, model: Extras['model'], items: (AnyItem | null)[]): number[] | null {
  if (!r.seq || !model) return null;
  const chances = nextChances(
    model,
    r.hero,
    r.seq,
    items.map((i) => i?.id ?? 0),
  );
  return chances && fitOf(chances);
}
export function fitOf(chances: number[]): number[] | null {
  const total = chances.reduce((a, x) => a + x, 0);
  return total > 0 ? chances.map((c) => (BUILD_FIT * c) / total) : null;
}
export const withFit = (score: number, fit: number | null): number => (fit === null ? score : addCents(score, Math.round(fit * 100)));

function scoredPlate(d: Dealt, base: RuledPlate, ro: Ranked, fit: number | null): RuledPlate {
  const m = withMoves(d.input, ro);
  const read = d.r.cards[base.slot - 1].bonus;
  const bonus = read?.length ? bonusAdjust(d.input, d.r, ro.item, read) : null;
  const bonusCents = bonus ? bonus.cents : 0;
  const fitCents = fit === null ? 0 : Math.round(fit * 100);
  const moved = m.cents !== 0 ? addCents(ro.score, m.cents) : ro.score;
  const score = withFit(bonus !== null ? addCents(moved, bonusCents) : moved, fit);
  const bonusRows = bonus ? bonus.rows : [];
  const rows = [
    ...m.texts,
    ...bonusRows.map((row) => (UNCOUNTED.test(row.label) ? row.label : `${row.label} ${formatSigned(row.cents)}`)),
    ...(fit === null ? [] : [`Build fit ${formatSigned(fitCents)}`]),
  ];
  return {
    ...base,
    score,
    bonus: bonus ? bonusCents / 100 : null,
    bonusCounted: bonusRows.some((row) => !UNCOUNTED.test(row.label)),
    rows,
    notes: [
      ...(rows.some((x) => /^Bonus, average/.test(x)) ? ['Hover the bonus picture to count the exact item'] : []),
      ...(bonus ? bonus.cands : []).map((c) => `With ${c.name} ${addCents(score, c.cents).toFixed(2)}`),
    ],
    nums: { ...ro.parts, winLift: ro.parts.winLift + m.win, unbacked: m.unbacked, pair: 0, bonus: bonusCents / 100, fit: fit ?? 0, beats: 0 },
  };
}

type Rated = Pick<RuledPlate, 'itemId' | 'enhanced'>;
export function shrunkRate(input: BrawlInput): ((p: Rated) => number | null) | null {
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

export function beatOf(scores: (number | null)[], rates: (number | null)[], at: number): { cents: number; over: number } {
  const mine = rates[at];
  const score = scores[at];
  let cents = 0;
  let over = -1;
  if (mine === null || score === null) return { cents, over };
  for (let o = 0; o < scores.length; o++) {
    const theirs = o === at ? null : rates[o];
    const other = scores[o];
    if (theirs === null || other === null || mine <= theirs) continue;
    const lift = Math.round((other + (mine - theirs) * 10 - score) * 100);
    if (lift <= cents) continue;
    cents = lift;
    over = o;
  }
  return { cents, over };
}

function enhancedBeats(plates: RuledPlate[], rate: (p: Rated) => number | null): RuledPlate[] {
  const scores = plates.map((p) => p.score);
  const rates = plates.map((p) => (p.score === null ? null : rate(p)));
  return plates.map((e, i) => {
    const { cents, over } = e.enhanced && e.score !== null ? beatOf(scores, rates, i) : { cents: 0, over: -1 };
    if (!cents || e.score === null) return e;
    const mine = rates[i] as number;
    const theirs = rates[over] as number;
    const text = `Enhanced beats ${plates[over].name} ${formatSigned(cents)} (${(mine * 100).toFixed(1)}% to ${(theirs * 100).toFixed(1)}% wins)`;
    return { ...e, score: addCents(e.score, cents), rows: [...e.rows, text], nums: e.nums && { ...e.nums, beats: cents / 100 } };
  });
}

function bestOf(d: Dealt, plates: RuledPlate[]): RuledPlate | null {
  let best: RuledPlate | null = null;
  let bestRank = 0;
  for (const p of plates) {
    if (p.score === null) continue;
    const rank = rankOf(d, p.itemId, p.enhanced);
    if (!best || p.score > (best.score as number) || (p.score === best.score && rank < bestRank)) {
      best = p;
      bestRank = rank;
    }
  }
  return best;
}

function closeTo(plates: RuledPlate[], top: RuledPlate): RuledPlate | null {
  const second = plates.filter((p) => p !== top && p.score !== null).sort((a, b) => (b.score as number) - (a.score as number) || a.slot - b.slot)[0];
  const gap = second ? Math.round((top.score as number) * 100) - Math.round((second.score as number) * 100) : Infinity;
  return gap > CLOSE_CALL_CENTS ? null : second;
}

export function ruleCall(input: BrawlInput, grades: Map<number, string>, r: Reads, extras: Extras = {}, dealt?: Ranked[]): Ruled {
  const d = deal(input, r, dealt);
  const fit = fitShares(r, extras.model, d.items);
  const unsure = d.items.some((i) => !i);
  const read = r.cards.map((c, i): RuledPlate => {
    const item = d.items[i];
    const base = { slot: i + 1, name: c.name, itemId: item?.id ?? null, enhanced: c.enhanced, grade: item ? (grades.get(item.id) ?? '-') : '?' };
    const blank: RuledPlate = { ...base, score: null, bonus: null, bonusCounted: false, rows: [], lead: [], notes: [], nums: null };
    const ro = item ? d.ranked[rankOf(d, item.id, c.enhanced)] : undefined;
    return ro ? scoredPlate(d, blank, ro, fit ? fit[i] : null) : blank;
  });
  const rate = unsure ? null : shrunkRate(input);
  const plates = rate ? enhancedBeats(read, rate) : read;
  const best = bestOf(d, plates);
  const sure = !unsure || (best !== null && (best.score as number) > unknownCeiling(input, d.state, d.at));
  if (!best || !sure) return { plates, take: 0, tie: 0 };
  const second = unsure ? null : closeTo(plates, best);
  if (!second) return { plates, take: best.slot, tie: 0 };
  const noted = plates.map((p) => (p === best || p === second ? { ...p, lead: [closeNote((p === best ? second : best).name)] } : p));
  return { plates: noted, take: best.slot, tie: second.slot };
}
