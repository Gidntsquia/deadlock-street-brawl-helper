import { formatSigned } from '@app/src/brawl/breakdown';
import { adviseDraft } from '@app/src/brawl/engine';
import type { BrawlInput, Offer } from '@app/src/brawl/types';
import { bucketLine, bucketRows, signOf, winLine } from './plate-text.ts';
import { drawCtx, redraws, seeded } from './card-deal.ts';
import { fitCardsOf, infoFor, scoreSet, type FitCard } from './fit-table.ts';
import { itemByName } from './items.ts';
import { ruleCall } from './rule.ts';
import { heroTiersOf } from './hero-grades.ts';
import { setAt, type Call, type Extras, type Fitted, type Plate, type Reads, type Ruled } from './types.ts';

export const TIE_MARGIN = 0.3;
const REROLL_MARGINS = [0.25, 0.05];
export const rerollMargin = (left: number): number => REROLL_MARGINS[left > 1 ? 1 : 0];
const CLOSE_NOTE = 'Close call with ';
const NO_ODDS = { gain: null, chance: null, best: null, expected: null, deals: null };

interface FitSet {
  input: BrawlInput;
  m: Fitted;
  r: Reads;
  cards: FitCard[];
  u: number[];
  p: number[];
}

function unfitted(ruled: Ruled, input: BrawlInput, m: Fitted | null): Call {
  const tiers = m ? heroTiersOf(input, m) : null;
  const { take, tie } = ruled;
  const plates = ruled.plates.map((pl): Plate => {
    const { nums, ...card } = pl;
    return {
      ...card,
      grade: pl.itemId === null || !tiers ? '?' : (tiers.get(pl.itemId)?.grade ?? '-'),
      general: pl.grade,
      heroTier: null,
      sign: '?',
      rows: pl.score === null ? pl.rows : [`Rule score: ${pl.score.toFixed(2)}, from the rows below`, ...pl.rows],
      look: take ? (pl.slot === take || pl.slot === tie ? 'take' : 'other') : 'plain',
      model: [],
      box: null,
    };
  });
  return { plates, take, tie, reroll: false, call: take ? `take ${plates[take - 1].name}` : 'none', ...NO_ODDS };
}

function fittedCall(s: FitSet, ruled: Ruled, odds: Odds | null): Call {
  const reroll = odds !== null && odds.expected > odds.best + rerollMargin(s.r.rerolls ?? 0);
  const [first, second] = s.u.map((_, i) => i).sort((a, b) => s.u[b] - s.u[a] || a - b);
  const take = reroll ? 0 : first + 1;
  const tie = take && second !== undefined && s.u[first] - s.u[second] < TIE_MARGIN ? second + 1 : 0;
  const tiers = heroTiersOf(s.input, s.m);
  const plates = ruled.plates.map((pl, i): Plate => {
    const { nums, ...card } = pl;
    const t = tiers.get(pl.itemId as number) ?? { grade: '-', h: 0 };
    const model = bucketRows(s.m, s.r.hero, s.cards[i], s.u[i]);
    const box = model.map(bucketLine);
    const score = Math.round(s.u[i] * 100) / 100;
    const win = pl.itemId === null ? '' : winLine(s.input, pl.itemId);
    const close = tie && (i === first || i === second) ? [CLOSE_NOTE + ruled.plates[i === first ? second : first].name] : [];
    return {
      ...card,
      grade: t.grade,
      general: pl.grade,
      heroTier: (Math.round(t.h * 100) + 0) / 100,
      score,
      sign: signOf(score),
      rows: [
        ...(win ? [win] : []),
        `Kept by high-elo players: ${Math.round(s.p[i] * 100)}%`,
        `Model score: ${formatSigned(Math.round(s.u[i] * 100))}, from the rows below`,
        ...box,
      ],
      notes: [
        ...(odds ? [`Better card on a re-roll: ${Math.round(odds.chance * 100)}%`] : []),
        ...close,
        ...pl.notes.filter((n) => !n.startsWith(CLOSE_NOTE) && !n.startsWith('With ')),
      ],
      look: !reroll && (i === first || i + 1 === tie) ? 'take' : 'other',
      model,
      box,
    };
  });
  const call = reroll ? 're-roll' : `take ${ruled.plates[first].name}`;
  return { plates, take, tie, reroll, call, ...(odds ? { ...odds, gain: cents(odds.expected - odds.best) } : NO_ODDS) };
}

export function callFor(input: BrawlInput, grades: Map<number, string>, r: Reads, extras: Extras = {}): Call {
  const ruled = ruleCall(input, grades, r, extras);
  const m = extras.fitted ?? null;
  const cards = m ? fitCardsOf(m, r, ruled, infoFor(input)) : null;
  if (!m || !cards) return unfitted(ruled, input, m);
  const s: FitSet = { input, m, r, cards, ...scoreSet(m, r.hero, cards) };
  return fittedCall(s, ruled, (r.rerolls ?? 0) > 0 ? redealt(s, grades, extras) : null);
}
const REROLL_DEALS = 600;
const SEED_PER_ROUND = 131;
const SEED_PER_CHOICE = 17;
const cents = (x: number): number => (Math.round(x * 100) + 0) / 100;
interface Odds {
  best: number;
  expected: number;
  chance: number;
  deals: number;
}
function redealt(s: FitSet, grades: Map<number, string>, extras: Extras): Odds | null {
  const { input, m, r } = s;
  const info = infoFor(input);
  const ctx = drawCtx(input, r.enemies, extras.draw ?? undefined);
  const tier = new Map(ctx.items.map((i) => [i.id, i.tier]));
  const held = r.cards.map((c) => itemByName(input.items, c.name)?.id ?? 0);
  if (held.some((id) => !tier.has(id))) return null;
  const cards = held.map((id, i) => ({ id, tier: tier.get(id) as number, enhanced: r.cards[i].enhanced }));
  const seed = r.round * SEED_PER_ROUND + r.choice * SEED_PER_CHOICE + held.reduce((a, id) => a + id, 0);
  const after: Reads = { ...r, rerolls: Math.max(0, (r.rerolls ?? 1) - 1) };
  const sets = redraws(ctx, cards, r.owned, REROLL_DEALS, seeded(seed));
  const offers = new Map<string, Offer>();
  for (const set of sets) for (const d of set) offers.set(`${d.id}:${d.enhanced}`, { itemId: d.id, enhanced: d.enhanced });
  const at = setAt(r.choice);
  const all: Offer[][] = [[], [], []];
  all[at] = [...offers.values()];
  const ranked = adviseDraft(input, { round: r.round, owned: r.owned, enemies: r.enemies, sets: all, rerollsLeft: 0 }).sets[at];
  const names = new Map(input.items.map((i) => [i.id, i.name]));
  const now = Math.max(...s.u);
  let sum = 0;
  let better = 0;
  let n = 0;
  for (const set of sets) {
    const reads: Reads = { ...after, cards: set.map((d) => ({ name: names.get(d.id) ?? '', enhanced: d.enhanced })) };
    const ruled = ruleCall(input, grades, reads, extras, ranked);
    if (ruled.plates.some((p, i) => p.itemId !== set[i].id)) continue;
    const dealt = fitCardsOf(m, reads, ruled, info);
    if (!dealt) continue;
    const top = Math.max(...scoreSet(m, r.hero, dealt).u);
    sum += top;
    if (top > now) better++;
    n++;
  }
  return n ? { best: cents(now), expected: cents(sum / n), chance: cents(better / n), deals: n } : null;
}
