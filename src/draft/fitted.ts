import type { BrawlInput } from '@app/src/brawl/types';
import { type Call, type Reads, ROW_KEYS } from './types.ts';

/**
 * A table fitted on high-elo players' replay drafts to predict the card they kept (scripts/train/fit.ts, a
 * conditional logit over a set's cards). A card's utility is `heroCard[<hero>|<key>] + card[<key>]` plus, for each
 * context input j, `w[j] * (x[j] - mean[j]) / sd[j]`; the key is `<item id>:1` for an enhanced copy and `<item id>:0`
 * for a plain one. The context inputs are the rule rows as numbers (ROW_KEYS), the card's tier by the round, its tier by
 * the re-rolls left, and how many owned items share its category.
 */
export interface Fitted {
  mean: number[];
  sd: number[];
  w: number[];
  card: Record<string, number>;
  heroCard: Record<string, number>;
  /**
   * Pair terms, `e<enemy hero>|<key>` and `o<owned item id>|<key>`, added to the utility of the card `key` when
   * that hero is on the enemy team or that item is owned. A table with `pair` reads PAIRED_FIT_INPUTS inputs (`pairedCardsOf`).
   */
  pair?: Record<string, number>;
}
/** A second card is named when its fitted probability is within this of the first's. */
export const CLOSE_PROB = 0.1;
const FIT_TIERS = [1, 2, 3, 4];
const FIT_ROUNDS = [1, 2, 3, 4, 5];
/** Re-rolls left: none, 1, 2 or more. */
const FIT_REROLLS = 3;
/** The count of context inputs: the rows, tier by round, tier by re-rolls left, owned items in the category. */
export const FIT_INPUTS = ROW_KEYS.length + FIT_TIERS.length * FIT_ROUNDS.length + FIT_TIERS.length * FIT_REROLLS + 1;

/** A table with pair terms reads two more inputs: the card's tier and its rule score, each minus the best among the other offered cards. */
export const PAIRED_FIT_INPUTS = FIT_INPUTS + 2;

/** What the context reads of an item: its tier and its category (weapon, vitality, spirit). */
export type ItemInfo = (id: number) => { tier: number; slot: string } | null;
/** One card of a set: its key and its context inputs. */
export interface FitCard {
  key: string;
  x: number[];
  /** The names of the pair terms this card could carry in this draft. */
  pairs?: string[];
}

/**
 * The cards of a draft as the fitted table reads them, from what the mod read and the rule call on it; null when a card
 * is unread or the rule could not score it.
 */
export function cardsOf(r: Reads, ruled: Call, info: ItemInfo): FitCard[] | null {
  return readCards(r, ruled, info)?.cards ?? null;
}

/** `cardsOf` with each card's item tier beside it, which the paired inputs compare. */
function readCards(r: Reads, ruled: Call, info: ItemInfo): { cards: FitCard[]; tiers: number[] } | null {
  const out: FitCard[] = [];
  const tiers: number[] = [];
  for (const p of ruled.plates) {
    const it = p.itemId === null ? null : info(p.itemId);
    const nums = p.nums;
    if (p.itemId === null || !it || !nums) return null;
    const x = new Array<number>(FIT_INPUTS).fill(0);
    ROW_KEYS.forEach((k, i) => (x[i] = nums[k] ?? 0));
    let at = ROW_KEYS.length;
    const ti = FIT_TIERS.indexOf(it.tier);
    const ri = FIT_ROUNDS.indexOf(r.round);
    if (ti >= 0 && ri >= 0) x[at + ti * FIT_ROUNDS.length + ri] = 1;
    at += FIT_TIERS.length * FIT_ROUNDS.length;
    if (ti >= 0) x[at + ti * FIT_REROLLS + Math.min(2, Math.max(0, r.rerolls ?? 0))] = 1;
    at += FIT_TIERS.length * FIT_REROLLS;
    x[at] = r.owned.filter((id) => info(id)?.slot === it.slot).length;
    out.push({ key: `${p.itemId}:${p.enhanced ? 1 : 0}`, x });
    tiers.push(it.tier);
  }
  return out.length ? { cards: out, tiers } : null;
}

/**
 * The cards as a table with pair terms reads them: the plain inputs, then the card's tier and its rule score above
 * the best other card on offer (0 for a lone card), and the pair names of the enemy heroes and the owned items. Null
 * when a card is unread or unscored.
 */
export function pairedCardsOf(r: Reads, ruled: Call, info: ItemInfo): FitCard[] | null {
  const read = readCards(r, ruled, info);
  if (!read || read.cards.length !== r.cards.length) return null;
  const { cards: base, tiers: tier } = read;
  const score = ruled.plates.map((p) => p.score);
  if (score.some((v) => v === null)) return null;
  const above = (v: number[], i: number): number => (v.length < 2 ? 0 : v[i] - Math.max(...v.filter((_, j) => j !== i)));
  return base.map((card, i) => ({
    key: card.key,
    x: [...card.x, above(tier, i), above(score as number[], i)],
    pairs: [...r.enemies.map((h) => `e${h}|${card.key}`), ...r.owned.map((id) => `o${id}|${card.key}`)],
  }));
}

/** The context inputs of a set's cards as the table reads them (`pairedCardsOf` for a table with pair terms). */
export function fitCardsOf(m: Fitted, r: Reads, ruled: Call, info: ItemInfo): FitCard[] | null {
  return m.pair ? pairedCardsOf(r, ruled, info) : cardsOf(r, ruled, info);
}
export function utility(m: Fitted, hero: number, c: FitCard): number {
  let u = (m.heroCard[`${hero}|${c.key}`] ?? 0) + (m.card[c.key] ?? 0);
  if (m.pair && c.pairs) for (const k of c.pairs) u += m.pair[k] ?? 0;
  for (let j = 0; j < m.w.length; j++) if (m.sd[j] > 0) u += (m.w[j] * (c.x[j] - m.mean[j])) / m.sd[j];
  return u;
}
/** The cards' utilities and fitted probabilities (a softmax over the set). */
export function scoreSet(m: Fitted, hero: number, cards: FitCard[]): { u: number[]; p: number[] } {
  const u = cards.map((c) => utility(m, hero, c));
  const top = Math.max(...u);
  const e = u.map((v) => Math.exp(v - top));
  const z = e.reduce((a, b) => a + b, 0);
  return { u, p: e.map((v) => v / z) };
}

const CLOSE_NOTE = 'Close call with ';
/** The rule call with its cards ordered by the utilities `u`, `p` their fitted probabilities */
export function rankCall(ruled: Call, u: number[], p: number[]): Call {
  const order = u.map((_, i) => i).sort((a, b) => u[b] - u[a] || a - b);
  const [first, second] = order;
  const take = ruled.reroll ? 0 : first + 1;
  const tie = take && second !== undefined && p[first] - p[second] <= CLOSE_PROB ? second + 1 : 0;
  return {
    ...ruled,
    plates: ruled.plates.map((pl, i) => {
      const notes = pl.notes.filter((n) => !n.startsWith(CLOSE_NOTE));
      if (tie && i === first) notes.unshift(CLOSE_NOTE + ruled.plates[second].name);
      if (tie && i === second) notes.unshift(CLOSE_NOTE + ruled.plates[first].name);
      return {
        ...pl,
        score: Math.round(u[i] * 100) / 100,
        rows: [`Kept by high-elo players: ${Math.round(p[i] * 100)}%`, `Rule score: ${(pl.score as number).toFixed(2)}, from the rows below`, ...pl.rows],
        notes,
        look: ruled.reroll ? 'other' : i === first || i + 1 === tie ? 'take' : 'other',
      };
    }),
    take,
    tie,
    call: ruled.reroll ? 're-roll' : `take ${ruled.plates[first].name}`,
  };
}

export interface ModelRow {
  label: string;
  /** Hundredths of the model score. */
  cents: number;
}
export const TIER_INPUTS_END = ROW_KEYS.length + FIT_TIERS.length * FIT_ROUNDS.length + FIT_TIERS.length * FIT_REROLLS;
/**
 * The fitted table as the mod carries it (packed by the build from the fit file): `ids` the item ids; `card` a flat list of card number and
 * value; `hero` the same per hero id. A card number is 2 x (index into ids) + 1 for an enhanced copy, written as its
 * step from the one before (the lists are in rising order). Values and `w` are ten-thousandths; `mean` and `sd` are
 * millionths. The fit rounds its table to those steps before it is scored, so the packed table is the scored one.
 */
export interface PackedFit {
  ids: number[];
  w: number[];
  mean: number[];
  sd: number[];
  card: number[];
  hero: Record<string, number[]>;
  /** The pair terms per enemy hero id and per owned item id, each a list as `card`. */
  enemy?: Record<string, number[]>;
  owned?: Record<string, number[]>;
}
export const FIT_STEP = 1e4;
export const FIT_INPUT_STEP = 1e6;
/** A fitted table at the steps the mod carries. */
export function roundFit<T extends Fitted>(m: T): T {
  const at = (step: number) => (v: number) => Math.round(v * step) / step;
  const each = (o: Record<string, number>): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const k of Object.keys(o)) out[k] = at(FIT_STEP)(o[k]);
    return out;
  };
  return {
    ...m,
    w: m.w.map(at(FIT_STEP)),
    mean: m.mean.map(at(FIT_INPUT_STEP)),
    sd: m.sd.map(at(FIT_INPUT_STEP)),
    card: each(m.card),
    heroCard: each(m.heroCard),
    ...(m.pair ? { pair: each(m.pair) } : {}),
  };
}
export function packFit(m: Fitted): PackedFit {
  const idOf = (key: string): number => Number(key.split(':')[0]);
  const keys = [m.heroCard, m.pair ?? {}].flatMap((o) => Object.keys(o).map((k) => k.split('|')[1]));
  const ids = [...new Set([...Object.keys(m.card), ...keys].map(idOf))].sort((a, b) => a - b);
  const at = new Map(ids.map((id, i) => [id, i]));
  const flat = (rows: [string, number][]): number[] => {
    const list = rows
      .map(([key, v]) => [2 * (at.get(idOf(key)) as number) + (key.endsWith(':1') ? 1 : 0), Math.round(v * FIT_STEP)])
      .filter(([, v]) => v !== 0)
      .sort((a, b) => a[0] - b[0]);
    const out: number[] = [];
    let was = 0;
    for (const [n, v] of list) {
      out.push(n - was, v);
      was = n;
    }
    return out;
  };
  /** The entries of `o` whose name starts with `lead`, grouped by the id before the bar. */
  const grouped = (o: Record<string, number>, lead: string): Record<string, number[]> => {
    const by = new Map<string, [string, number][]>();
    for (const k of Object.keys(o)) {
      if (!k.startsWith(lead)) continue;
      const [id, key] = k.slice(lead.length).split('|');
      by.set(id, [...(by.get(id) ?? []), [key, o[k]]]);
    }
    const out: Record<string, number[]> = {};
    for (const id of [...by.keys()].sort((a, b) => Number(a) - Number(b))) {
      const list = flat(by.get(id) as [string, number][]);
      if (list.length) out[id] = list;
    }
    return out;
  };
  const ints = (xs: number[], step: number): number[] => xs.map((v) => Math.round(v * step));
  return {
    ids,
    w: ints(m.w, FIT_STEP),
    mean: ints(m.mean, FIT_INPUT_STEP),
    sd: ints(m.sd, FIT_INPUT_STEP),
    card: flat(Object.entries(m.card)),
    hero: grouped(m.heroCard, ''),
    ...(m.pair ? { enemy: grouped(m.pair, 'e'), owned: grouped(m.pair, 'o') } : {}),
  };
}
export function unpackFit(p: PackedFit): Fitted {
  const read = (flat: number[], into: Record<string, number>, lead: string): void => {
    let n = 0;
    for (let i = 0; i + 1 < flat.length; i += 2) {
      n += flat[i];
      into[`${lead}${p.ids[n >> 1]}:${n & 1}`] = flat[i + 1] / FIT_STEP;
    }
  };
  const card: Record<string, number> = {};
  const heroCard: Record<string, number> = {};
  read(p.card, card, '');
  for (const h of Object.keys(p.hero)) read(p.hero[h], heroCard, `${h}|`);
  const floats = (xs: number[], step: number): number[] => xs.map((v) => v / step);
  const out: Fitted = { w: floats(p.w, FIT_STEP), mean: floats(p.mean, FIT_INPUT_STEP), sd: floats(p.sd, FIT_INPUT_STEP), card, heroCard };
  if (p.enemy || p.owned) {
    out.pair = {};
    for (const [lead, by] of [
      ['e', p.enemy ?? {}],
      ['o', p.owned ?? {}],
    ] as const)
      for (const id of Object.keys(by)) read(by[id], out.pair, `${lead}${id}|`);
  }
  return out;
}

const infos = new WeakMap<object, ItemInfo>();
/** The item facts the fitted table reads, from the engine's item list. */
export function infoFor(input: BrawlInput): ItemInfo {
  let f = infos.get(input.items);
  if (!f) {
    const m = new Map(input.items.map((i) => [i.id, { tier: i.item_tier, slot: String(i.item_slot_type ?? '') }]));
    f = (id) => m.get(id) ?? null;
    infos.set(input.items, f);
  }
  return f;
}
