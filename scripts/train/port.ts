// The rule call (`callFor` in src/draft/call.ts) with the rows one setting changes taken from a
// function, so the fitted scorer can keep every other part of it (the engine's rows on its own tables, the enhanced rule, the
// build fit, the bonus pictures, the best card, the close call and the re-roll on the game's draw) while reading its
// pick rate per card, enhanced copies apart. `moves(id, enhanced)` gives the rows a card's score moves by, each rounded
// to hundredths on the plate as callFor does; their sum moves the card's worth on the re-roll scale too. With the rule's
// own moves (`movesOf` in src/draft/scoring.ts) this gives callFor's call: scripts/__tests__/score059.test.ts and the yardstick
// check it on every set they score. Reads nothing itself: the data comes in `input` and `extras`.
import { adviseDraft, ACTIVE_OVERFLOW_PENALTY, baseScores, unknownCeiling } from '@app/src/brawl/engine';
import type { BrawlInput, Offer } from '@app/src/brawl/types';
import DRAW_RULES from '../../data/draw-rules.json';
import { componentsOf, itemByImage, itemByName } from '../../src/draft/items.ts';
import { drawCtx, REROLL_CHANCE } from '../../src/draft/reroll.ts';
import { CLOSE_CALL } from '../../src/draft/rule.ts';
import { BUILD_FIT_WEIGHT, ENHANCED_PRIOR_MATCHES, WIN_PRIOR_MATCHES, winTable } from '../../src/draft/scoring.ts';
import type { BonusRead, Call, Extras, Plate, Reads } from '../../src/draft/types.ts';
import { rerollOdds, type DrawRules, type RerollOdds } from '../../src/draft/draw.ts';
import { nextChances } from '../../src/draft/model.ts';

type AnyItem = BrawlInput['items'][number];
export type Moves = (id: number, enhanced: boolean) => number[];
const MAX_ACTIVES = 4;
const draftable = (i: AnyItem): boolean => !i.disabled && i.item_tier >= 1 && !/^upgrade_|Disabled/.test(i.name);

/** freshDraw of src/draft/reroll.ts with a card's worth on the re-roll scale from `move(id, enhanced)`. */
export function drawOdds(
  input: BrawlInput,
  round: number,
  set: number,
  cards: { id: number; enhanced: boolean }[],
  owned: number[],
  enemies: number[],
  best: number,
  move: (id: number, enhanced: boolean) => number,
  rules: DrawRules = DRAW_RULES as DrawRules,
): RerollOdds | null {
  const bases = baseScores(input);
  const ctx = drawCtx(input, enemies, rules, bases);
  const tier = new Map(ctx.items.map((i) => [i.id, i.tier]));
  if (cards.some((c) => !tier.has(c.id))) return null;
  const actives = owned.filter((id) => input.items.find((i) => i.id === id)?.is_active_item).length;
  const value = (id: number, enhanced: boolean): number => {
    const b = bases.get(id);
    if (!b) return -Infinity;
    return b.base + move(id, enhanced) + (b.item.is_active_item && actives >= MAX_ACTIVES ? -ACTIVE_OVERFLOW_PENALTY : 0) + (enhanced ? b.enhBonus : 0);
  };
  return rerollOdds(
    ctx,
    round,
    set,
    cards.map((c) => ({ id: c.id, tier: tier.get(c.id) as number, enhanced: c.enhanced })),
    owned,
    value,
    best,
  );
}

/** bonusAdjust of src/draft/bonus.ts: what a card's bonus pictures add net of the owned item the card uses up, in hundredths. */
function bonusCents(
  input: BrawlInput,
  r: Reads,
  at: number,
  item: AnyItem,
  bonus: BonusRead[],
  images?: Record<string, number[]> | null,
): { cents: number; counted: boolean } {
  const comps = componentsOf(input.items, item);
  const ownedItems = r.owned.map((id) => input.items.find((i) => i.id === id)).filter((i): i is AnyItem => !!i);
  const lost = ownedItems
    .filter((i) => comps.has(i.class_name))
    .sort((a, b) => b.item_tier - a.item_tier)
    .slice(0, bonus.length);
  if (!lost.length) return { cents: 0, counted: false };
  const owned = r.owned.filter((id) => !lost.some((l) => l.id === id));
  const tips = bonus.map((b) => (b.name ? itemByName(input.items, b.name) : null)).filter((i): i is AnyItem => !!i);
  const named = bonus.map((b, k) => {
    if (!lost[k]) return null;
    if (b.src && images) return itemByImage(images, input.items, b.src, lost[k].item_tier);
    const i = tips.findIndex((x) => x.item_tier === lost[k].item_tier && x.id !== item.id);
    return i < 0 ? null : tips.splice(i, 1)[0];
  });
  const free = (i: AnyItem): boolean => draftable(i) && i.id !== item.id && owned.indexOf(i.id) < 0 && !lost.some((l) => l.id === i.id);
  const pools = lost.map((l, k) => {
    if (named[k]) return [];
    const tier = input.items.filter((i) => free(i) && i.item_tier === l.item_tier);
    const active = bonus[k].active ? tier.filter((i) => i.is_active_item) : [];
    return active.length ? active : tier;
  });
  const enh = new Set(r.ownedEnhanced ?? []);
  const offers: Offer[] = [];
  lost.forEach((l) => offers.push({ itemId: l.id, enhanced: enh.has(l.id) }));
  named.forEach((n) => n && offers.push({ itemId: n.id, enhanced: false }));
  for (const pool of pools) for (const i of pool) if (!offers.some((o) => o.itemId === i.id)) offers.push({ itemId: i.id, enhanced: false });
  const sets: Offer[][] = [[], [], []];
  sets[at] = offers;
  const scored = adviseDraft(input, { round: r.round, owned, enemies: r.enemies, sets, rerollsLeft: 0 }).sets[at] ?? [];
  const scoreOf = (id: number): number => scored.find((x) => x.item.id === id)?.score ?? 0;
  let cents = 0;
  let counted = false;
  lost.forEach((l, k) => {
    const n = named[k];
    if (n) {
      cents += Math.round(scoreOf(n.id) * 100);
      counted = true;
    } else if (pools[k].length) {
      cents += Math.round((pools[k].reduce((a, i) => a + scoreOf(i.id), 0) / pools[k].length) * 100);
      counted = true;
    }
    cents -= Math.round(scoreOf(l.id) * 100);
    counted = true;
  });
  return { cents, counted };
}

/** callFor with the setting's rows from `moves`; plates carry no tooltip rows. */
export function callPort(input: BrawlInput, r: Reads, moves: Moves, extras: Extras = {}): Call {
  const matched = r.cards.map((c) => itemByName(input.items, c.name));
  const cards: Offer[] = [];
  matched.forEach((it, i) => {
    if (it) cards.push({ itemId: it.id, enhanced: r.cards[i].enhanced });
  });
  const unsure = r.cards.length - cards.length;
  const plates: Plate[] = r.cards.map((c, i) => ({
    slot: i + 1,
    name: c.name,
    itemId: matched[i]?.id ?? null,
    grade: matched[i] ? '-' : '?',
    score: null,
    enhanced: c.enhanced,
    enhancedBonus: 0,
    bonus: null,
    bonusCounted: false,
    fit: 0,
    rows: [],
    notes: [],
    look: 'plain',
  }));
  if (!cards.length) return { plates, take: 0, reroll: false, call: 'none', tie: 0, gain: null, hold: null, chance: null };
  const sets: Offer[][] = [[], [], []];
  const at = Math.min(3, Math.max(1, r.choice)) - 1;
  sets[at] = cards;
  const state = { round: r.round, owned: r.owned, enemies: r.enemies, sets };
  // the ranking does not depend on the re-rolls left (the engine's own re-roll advice is not read)
  const ranked = adviseDraft(input, { ...state, rerollsLeft: 0 }).sets[at] ?? [];
  const pool = new Map<Plate, number>();
  const rankOf = new Map<Plate, number>();
  const model = extras.model;
  const chances =
    r.seq && model
      ? nextChances(
          model,
          r.hero,
          r.seq,
          plates.map((p) => p.itemId ?? 0),
        )
      : null;
  const total = chances ? chances.reduce((a, x) => a + x, 0) : 0;
  for (const p of plates) {
    const ro = ranked.find((x) => x.item.id === p.itemId && x.enhanced === p.enhanced) ?? ranked.find((x) => x.item.id === p.itemId);
    if (!ro) continue;
    p.score = ro.score;
    p.enhancedBonus = ro.enhancedBonus;
    let winCents = 0;
    for (const v of moves(ro.item.id, p.enhanced)) winCents += Math.round(v * 100);
    if (winCents) p.score = (Math.round(p.score * 100) + winCents) / 100;
    const bonus = r.cards[p.slot - 1].bonus;
    if (bonus && bonus.length) {
      const adj = bonusCents(input, r, at, ro.item, bonus, extras.images);
      p.bonus = adj.cents / 100;
      p.bonusCounted = adj.counted;
      p.score = (Math.round(p.score * 100) + adj.cents) / 100;
    }
    if (chances && total > 0) {
      p.fit = (BUILD_FIT_WEIGHT * chances[p.slot - 1]) / total;
      p.score = (Math.round(p.score * 100) + Math.round(p.fit * 100)) / 100;
    }
    pool.set(p, ro.score - ro.parts.synergy - ro.parts.counter - ro.parts.upgrade + (p.bonus ?? 0) + winCents / 100);
    rankOf.set(p, ranked.indexOf(ro));
  }
  // the enhanced rule, shrunk as the engine does
  const es = input.analytics.enhanced_stats;
  if (es && !unsure) {
    const rate = (p: Plate): number | null => {
      const row = (p.enhanced ? es.only : es.plain)?.find((x) => x.item_id === p.itemId);
      const item = winTable(input).rows.get(p.itemId ?? -1);
      if (!item) return null;
      if (!row) return item.rate;
      return p.enhanced
        ? (row.wins + ENHANCED_PRIOR_MATCHES * item.rate) / (row.matches + ENHANCED_PRIOR_MATCHES)
        : (row.wins + WIN_PRIOR_MATCHES * item.prior) / (row.matches + WIN_PRIOR_MATCHES);
    };
    const before = new Map(plates.map((p) => [p, p.score]));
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
      e.score = (Math.round((e.score as number) * 100) + lift) / 100;
      pool.set(e, Math.max(pool.get(e) ?? -Infinity, (pool.get(over) ?? -Infinity) + (mine - overRate) * 10));
    }
  }
  let best: Plate | null = null;
  let bestRank = 0;
  let poolBest = -Infinity;
  for (const p of plates) {
    if (p.score === null || !pool.has(p)) continue;
    poolBest = Math.max(poolBest, pool.get(p) as number);
    const rank = rankOf.get(p) as number;
    if (!best || p.score > (best.score as number) || (p.score === best.score && rank < bestRank)) {
      best = p;
      bestRank = rank;
    }
  }
  let reroll = false;
  let gain: number | null = null;
  let hold: number | null = null;
  let chance: number | null = null;
  const scored = plates.filter((p) => pool.has(p));
  if (!unsure && (r.rerolls ?? 0) > 0 && scored.length === plates.length) {
    const odds = drawOdds(
      input,
      r.round,
      at,
      scored.map((p) => ({ id: p.itemId as number, enhanced: p.enhanced })),
      r.owned,
      r.enemies,
      poolBest,
      (id, enhanced) => moves(id, enhanced).reduce((a, v) => a + v, 0),
      extras.draw ?? undefined,
    );
    if (odds) {
      gain = odds.expected - poolBest;
      hold = odds.hold;
      chance = odds.chance;
      reroll = chance > REROLL_CHANCE && gain > hold;
    }
  }
  const takeOk = !unsure || (best ? (best.score as number) > unknownCeiling(input, state, at) : false);
  const take = !reroll && takeOk && best ? best.slot : 0;
  for (const p of plates) p.look = reroll ? 'other' : take ? (p.slot === take ? 'take' : 'other') : 'plain';
  let tie = 0;
  if (take && !unsure) {
    const top = plates[take - 1];
    const second = plates.filter((p) => p !== top && p.score !== null).sort((a, b) => (b.score as number) - (a.score as number) || a.slot - b.slot)[0];
    if (second && Math.round((top.score as number) * 100) - Math.round((second.score as number) * 100) <= Math.round(CLOSE_CALL * 100)) {
      tie = second.slot;
      second.look = 'take';
    }
  }
  const round2 = (x: number | null): number | null => (x === null ? null : Math.round(x * 100) / 100);
  return {
    plates,
    take,
    reroll,
    call: reroll ? 're-roll' : take ? `take ${plates[take - 1].name}` : 'none',
    tie,
    gain: round2(gain),
    hold: round2(hold),
    chance: round2(chance),
  };
}
