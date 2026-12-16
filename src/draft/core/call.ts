import type { BrawlInput } from '@app/src/brawl/types';
import { boxLines, modelRows } from './plate-text.ts';
import { drawCtx, redraws, seeded } from './card-deal.ts';
import { itemByName } from './items.ts';
import { ruleCall } from './rule.ts';
import { type Call, type Extras, type Plate, type Reads, type Ruled } from './types.ts';
import { winLetters, winScore, winSign, type WinScore, type WinTable } from './win-table.ts';

const REROLL_TIES = [2, 1];
export const rerollMargin = (tie: number, left: number): number => tie * REROLL_TIES[left > 1 ? 1 : 0];
const CLOSE_NOTE = 'Close call with ';
const NO_ODDS = { gain: null, chance: null, best: null, expected: null, deals: null };
const REROLL_DEALS = 600;
const SEED_PER_ROUND = 131;
const SEED_PER_CHOICE = 17;
const shown = (x: number): number => (Math.round(x * 1000) + 0) / 1000;

interface WinSet {
  t: WinTable;
  r: Reads;
  scores: WinScore[];
}
interface Odds {
  best: number;
  expected: number;
  chance: number;
  deals: number;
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
  return { plates, take, tie, reroll: false, call: take ? `take ${plates[take - 1].name}` : 'none', ...NO_ODDS };
}

function winCall(s: WinSet, ruled: Ruled, odds: Odds | null): Call {
  const u = s.scores.map((x) => x.total);
  const reroll = odds !== null && odds.expected > odds.best + rerollMargin(s.t.tie, s.r.rerolls ?? 0);
  const [first, second] = u.map((_, i) => i).sort((a, b) => u[b] - u[a] || a - b);
  const take = reroll ? 0 : first + 1;
  const tie = take && second !== undefined && u[first] - u[second] < s.t.tie ? second + 1 : 0;
  const letters = winLetters(s.t, s.r.hero, s.r.round);
  const plates = ruled.plates.map((pl, i): Plate => {
    const { nums, ...card } = pl;
    const id = pl.itemId as number;
    const model = modelRows(s.scores[i]);
    const box = boxLines(model);
    const close = tie && (i === first || i === second) ? [CLOSE_NOTE + ruled.plates[i === first ? second : first].name] : [];
    return {
      ...card,
      grade: letters.get(id) ?? '-',
      general: pl.grade,
      heroTier: shown(winScore(s.t, s.r.hero, { id, enhanced: false }, s.r.round)?.total ?? 0),
      score: shown(u[i]),
      sign: winSign(s.t, s.scores[i], s.r.round),
      rows: box,
      notes: [...(odds ? [`Better card on a re-roll: ${Math.round(odds.chance * 100)}%`] : []), ...close],
      look: !reroll && (i === first || i + 1 === tie) ? 'take' : 'other',
      model,
      box,
    };
  });
  const call = reroll ? 're-roll' : `take ${ruled.plates[first].name}`;
  return { plates, take, tie, reroll, call, ...(odds ? { ...odds, gain: shown(odds.expected - odds.best) } : NO_ODDS) };
}

export function callFor(input: BrawlInput, grades: Map<number, string>, r: Reads, extras: Extras = {}): Call {
  const ruled = ruleCall(input, grades, r, extras);
  const t = extras.win ?? null;
  if (!t) return ruleStands(ruled);
  const scores: WinScore[] = [];
  for (const pl of ruled.plates) {
    const s = pl.itemId === null ? null : winScore(t, r.hero, { id: pl.itemId, enhanced: pl.enhanced }, r.round, r.enemies);
    if (!s) return ruleStands(ruled);
    scores.push(s);
  }
  const s: WinSet = { t, r, scores };
  return winCall(s, ruled, (r.rerolls ?? 0) > 0 ? redealt(s, input, extras) : null);
}

function redealt(s: WinSet, input: BrawlInput, extras: Extras): Odds | null {
  const { t, r } = s;
  const ctx = drawCtx(input, r.enemies, extras.draw ?? undefined);
  const tier = new Map(ctx.items.map((i) => [i.id, i.tier]));
  const held = r.cards.map((c) => itemByName(input.items, c.name)?.id ?? 0);
  if (held.some((id) => !tier.has(id))) return null;
  const cards = held.map((id, i) => ({ id, tier: tier.get(id) as number, enhanced: r.cards[i].enhanced }));
  const seed = r.round * SEED_PER_ROUND + r.choice * SEED_PER_CHOICE + held.reduce((a, id) => a + id, 0);
  const now = Math.max(...s.scores.map((x) => x.total));
  let sum = 0;
  let better = 0;
  let n = 0;
  for (const set of redraws(ctx, cards, r.owned, REROLL_DEALS, seeded(seed))) {
    const dealt = set.map((d) => winScore(t, r.hero, d, r.round, r.enemies));
    if (dealt.some((x) => !x)) continue;
    const top = Math.max(...dealt.map((x) => (x as WinScore).total));
    sum += top;
    if (top > now) better++;
    n++;
  }
  return n ? { best: shown(now), expected: shown(sum / n), chance: shown(better / n), deals: n } : null;
}
