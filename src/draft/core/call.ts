import { adviseDraft } from '@app/src/brawl/engine';
import type { BrawlInput, Offer } from '@app/src/brawl/types';
import { boxLines, modelRows, shown } from './plate-text.ts';
import { type Dealt, drawCtx, redraws, seeded } from './card-deal.ts';
import { cardValue, type CardValue, type ValueTables } from './card-value.ts';
import { fitCardsOf, infoFor, scoreSet } from './fit-table.ts';
import { type AnyItem, itemByName } from './items.ts';
import { ruleCall } from './rule.ts';
import { setAt, type Call, type Extras, type Fitted, type Plate, type Reads, type Ruled } from './types.ts';
import { GOOD_SIGNS, WIN_ROUNDS, winLetters, winScore, winSign } from './win-table.ts';

const CLOSE_NOTE = 'Close call with ';
const BEHIND_NOTE = 'Behind on win value';
const BAND_PER_ROUND = 0.074;
const NO_ODDS = { gain: null, chance: null, best: null, expected: null, deals: null };
const REROLL_DEALS = 600;
const SEED_PER_ROUND = 131;
const SEED_PER_CHOICE = 17;
const LAST_SET = 3;
const PAIR = 2;

interface WinSet {
  t: ValueTables;
  r: Reads;
  values: CardValue[];
}
interface Odds {
  best: number;
  expected: number;
  chance: number;
  deals: number;
}
interface Pick {
  gap: number;
  keep: number;
}
interface Held {
  u: number[];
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

function ruleStands(ruled: Ruled): Call {
  const { take, tie } = ruled;
  const plates = ruled.plates.map((pl): Plate => {
    const { nums, ...card } = pl;
    return {
      ...card,
      grade: '?',
      general: pl.grade,
      heroTier: null,
      sign: '?',
      rows: pl.score === null ? pl.rows : [`Rule score: ${pl.score.toFixed(2)}, from the rows below`, ...pl.rows],
      look: take ? (pl.slot === take || pl.slot === tie ? 'take' : 'other') : 'plain',
      model: [],
      box: null,
    };
  });
  return { plates, take, tie, reroll: false, call: take ? `take ${plates[take - 1].name}` : 'none', ...NO_ODDS, gap: null, keep: null };
}

export function keepValue(keep: number[][], r: { round: number; choice: number; rerolls?: number | null }): number {
  const set = setAt(r.choice) + 1;
  if (set >= LAST_SET || ((r.rerolls ?? 0) > 1 && set > 1)) return 0;
  const row = keep[Math.min(keep.length, Math.max(1, r.round)) - 1] ?? [];
  return row[set - 1] ?? 0;
}

function closeTo(s: WinSet, first: number, second: number | undefined): boolean {
  if (second === undefined) return false;
  const a = s.values[first];
  const b = s.values[second];
  const margin = a.se !== null && b.se !== null ? Math.hypot(a.se, b.se) : s.t.win.tie;
  return a.total - b.total < margin;
}

function orderOf(s: WinSet, held: Held | null): Order {
  const w = s.values.map((x) => x.total);
  const byWin = w.map((_, i) => i).sort((a, b) => w[b] - w[a] || a - b);
  const best = byWin[0];
  if (!held) return { best, first: best, second: byWin[1], close: closeTo(s, best, byWin[1]), behind: w.map(() => false) };
  const band = BAND_PER_ROUND * (WIN_ROUNDS + 1 - Math.min(WIN_ROUNDS, Math.max(1, s.r.round)));
  const behind = w.map((v) => v < w[best] - band);
  const [first, second] = byWin.filter((i) => !behind[i]).sort((a, b) => held.u[b] - held.u[a]);
  return { best, first, second, close: second !== undefined && held.u[first] - held.u[second] < held.near, behind };
}

function winCall(s: WinSet, ruled: Ruled, odds: Odds | null, at: { pick: Pick | null; held: Held | null }): Call {
  const { pick, held } = at;
  const u = s.values.map((x) => x.total);
  const { best, first, second, close: near, behind } = orderOf(s, held);
  const signs = u.map((v, i) => winSign(s.t.win, v, s.values[i].main.weight));
  const good = GOOD_SIGNS.includes(signs[best]);
  const noneGood = !signs.some((sign) => GOOD_SIGNS.includes(sign));
  const keep = pick && (noneGood ? Math.min(pick.keep, 0) : pick.keep);
  const reroll = pick !== null && keep !== null && pick.gap > keep && !good;
  const take = reroll ? 0 : first + 1;
  const tie = take && near && second !== undefined ? second + 1 : 0;
  const letters = winLetters(s.t.win, s.r.hero, s.r.round);
  const top = held ? Math.max(...held.u) : 0;
  const plates = ruled.plates.map((pl, i): Plate => {
    const { nums, ...card } = pl;
    const id = pl.itemId as number;
    const model = modelRows(s.values[i], held ? held.u[i] - top : null);
    const box = [...boxLines(model), ...(behind[i] ? [BEHIND_NOTE] : [])];
    const close = tie && (i === first || i === second) ? [CLOSE_NOTE + ruled.plates[i === first ? (second as number) : first].name] : [];
    return {
      ...card,
      grade: letters.get(id) ?? '-',
      general: pl.grade,
      heroTier: shown(winScore(s.t.win, s.r.hero, { id, enhanced: false }, s.r.round)?.total ?? 0),
      score: shown(u[i]),
      sign: signs[i],
      rows: box,
      notes: [...(odds ? [`Better card on a re-roll: ${Math.round(odds.chance * 100)}%`] : []), ...close],
      look: !reroll && (i === first || i + 1 === tie) ? 'take' : 'other',
      model,
      box,
      bonus: s.values[i].used ? shown(u[i] - s.values[i].main.total) : null,
    };
  });
  const call = reroll ? 're-roll' : `take ${ruled.plates[first].name}`;
  const picked = { gap: pick ? shown(pick.gap) : null, keep: keep === null ? null : shown(keep) };
  return { plates, take, tie, reroll, call, ...(odds ? { ...odds, gain: shown(odds.expected - odds.best) } : NO_ODDS), ...picked };
}

function readCall(s: WinSet, ruled: Ruled, read: (CardValue | null)[]): Call {
  const known = ruled.plates.filter((_, i) => read[i]);
  const c = winCall(s, { ...ruled, plates: known }, null, { pick: null, held: null });
  const slot = (k: number): number => (k ? known[k - 1].slot : 0);
  const rest = ruleStands({ ...ruled, take: 0, tie: 0 }).plates;
  const plates = rest.map((pl) => c.plates[known.findIndex((k) => k.slot === pl.slot)] ?? pl);
  const take = slot(c.take);
  const tie = slot(c.tie);
  return { ...c, plates: plates.map((pl) => (pl.slot === take || pl.slot === tie ? pl : { ...pl, look: 'other' })), take, tie };
}

function heldOf(input: BrawlInput, r: Reads, ruled: Ruled, m: Fitted | null | undefined): Held | null {
  const cards = m ? fitCardsOf(m, r, ruled, infoFor(input)) : null;
  if (!m || !cards) return null;
  return { u: scoreSet(m, r.hero, cards).u, near: m.keep ? keepValue(m.keep, { round: r.round, choice: 1 }) : 0 };
}

export function callFor(input: BrawlInput, grades: Map<number, string>, r: Reads, extras: Extras = {}): Call {
  const ruled = ruleCall(input, grades, r, extras);
  if (!extras.win) return ruleStands(ruled);
  const t: ValueTables = { win: extras.win, se: extras.se ?? null };
  const read = ruled.plates.map((pl, i) => {
    const item = pl.itemId === null ? null : input.items.find((it) => it.id === pl.itemId);
    return item ? cardValue(input, t, r, { item, enhanced: pl.enhanced }, r.cards[i]?.bonus) : null;
  });
  const values = read.filter((v): v is CardValue => !!v);
  const s: WinSet = { t, r, values };
  if (values.length < read.length) return values.length < PAIR ? ruleStands(ruled) : readCall(s, ruled, read);
  const sets = (r.rerolls ?? 0) > 0 ? dealtSets(input, r, extras) : null;
  const side: Side = { input, grades, extras };
  const keep = extras.fitted?.keep;
  const gap = sets && extras.fitted && keep ? pickGap(side, extras.fitted, r, { ruled, sets }) : null;
  const held = heldOf(input, r, ruled, extras.fitted);
  return winCall(s, ruled, sets && winOdds(s, input, sets), { pick: gap === null || !keep ? null : { gap, keep: keepValue(keep, r) }, held });
}

export function dealtSets(input: BrawlInput, r: Reads, extras: Extras): Dealt[][] | null {
  const ctx = drawCtx(input, r.enemies, extras.draw ?? undefined);
  const tier = new Map(ctx.items.map((i) => [i.id, i.tier]));
  const held = r.cards.map((c) => itemByName(input.items, c.name)?.id ?? 0);
  if (held.some((id) => !tier.has(id))) return null;
  const cards = held.map((id, i) => ({ id, tier: tier.get(id) as number, enhanced: r.cards[i].enhanced }));
  const seed = (extras.seed ?? 0) + r.round * SEED_PER_ROUND + r.choice * SEED_PER_CHOICE + held.reduce((a, id) => a + id, 0);
  return redraws(ctx, cards, r.owned, REROLL_DEALS, seeded(seed));
}

function winOdds(s: WinSet, input: BrawlInput, sets: Dealt[][]): Odds | null {
  const byId = new Map<number, AnyItem>(input.items.map((i) => [i.id, i]));
  const now = Math.max(...s.values.map((x) => x.total));
  let sum = 0;
  let better = 0;
  let n = 0;
  for (const set of sets) {
    const dealt = set.map((d) => {
      const item = byId.get(d.id);
      return item ? cardValue(input, s.t, s.r, { item, enhanced: d.enhanced }) : null;
    });
    if (dealt.some((x) => !x)) continue;
    const top = Math.max(...dealt.map((x) => (x as CardValue).total));
    sum += top;
    if (top > now) better++;
    n++;
  }
  return n ? { best: shown(now), expected: shown(sum / n), chance: shown(better / n), deals: n } : null;
}

export function pickGap(side: Side, m: Fitted, r: Reads, at: { ruled: Ruled; sets: Dealt[][] }): number | null {
  const { input, grades, extras } = side;
  const info = infoFor(input);
  const held = fitCardsOf(m, r, at.ruled, info);
  if (!held) return null;
  const now = Math.max(...scoreSet(m, r.hero, held).u);
  const after: Reads = { ...r, rerolls: Math.max(0, (r.rerolls ?? 1) - 1) };
  const offers = new Map<string, Offer>();
  for (const set of at.sets) for (const d of set) offers.set(`${d.id}:${d.enhanced}`, { itemId: d.id, enhanced: d.enhanced });
  const all: Offer[][] = [[], [], []];
  all[setAt(r.choice)] = [...offers.values()];
  const ranked = adviseDraft(input, { round: r.round, owned: r.owned, enemies: r.enemies, sets: all, rerollsLeft: 0 }).sets[setAt(r.choice)];
  const names = new Map(input.items.map((i) => [i.id, i.name]));
  let sum = 0;
  let n = 0;
  for (const set of at.sets) {
    const reads: Reads = { ...after, cards: set.map((d) => ({ name: names.get(d.id) ?? '', enhanced: d.enhanced })) };
    const ruled = ruleCall(input, grades, reads, extras, ranked);
    const dealt = ruled.plates.some((p, i) => p.itemId !== set[i].id) ? null : fitCardsOf(m, reads, ruled, info);
    if (!dealt) continue;
    sum += Math.max(...scoreSet(m, r.hero, dealt).u);
    n++;
  }
  return n ? sum / n - now : null;
}
