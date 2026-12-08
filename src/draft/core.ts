// The part of the draft script that touches no panel: one draft's reads in, the plates to draw out. The report runs
// the same function on the app's whole data files, so "same as app" compares the mod's data and reads, not this code.
import { breakdownRows, formatSigned } from '@app/src/brawl/breakdown';
import { adviseDraft, unknownCeiling } from '@app/src/brawl/engine';
import { itemTiers } from '@app/src/brawl/tierlist';
import type { BrawlInput, Offer } from '@app/src/brawl/types';
import type { ClassRow } from './data.ts';

/** One bonus item pictured on a card (the game gives it with the pick, in place of an owned item the card is built from). */
export interface BonusRead {
  /** The bonus item's name; '' when the game gives a script none (the item is a picture only). */
  name: string;
  /** True when the picture carries the game's active-item class. */
  active: boolean;
}

export interface CardRead {
  name: string;
  enhanced: boolean;
  /** One entry per bonus picture on the card; absent or empty: no bonus. */
  bonus?: BonusRead[];
}

/** What the mod read for one draft: the engine's inputs. */
export interface Reads {
  hero: number;
  enemies: number[];
  cards: CardRead[];
  round: number;
  choice: number;
  /** Re-rolls left as the label says; null when it did not read. */
  rerolls: number | null;
  owned: number[];
  /** Owned item ids whose grid icon shows enhanced; absent: none. */
  ownedEnhanced?: number[];
}

export interface Plate {
  /** Card slot, 1 to 3. */
  slot: number;
  name: string;
  /** null: the name matched no item (grey `?` plate). */
  itemId: number | null;
  grade: string;
  score: number | null;
  enhanced: boolean;
  enhancedBonus: number;
  /** Points the card's bonus items add net of the owned items the card uses up; null: the card shows no bonus. */
  bonus: number | null;
  /** False when the card shows a bonus that could not be counted (the owned item it replaces has no name). */
  bonusCounted: boolean;
  /** Tooltip lines, summing to the score. */
  rows: string[];
  /** take: teal plate and circle; other: grey and veiled; plain: grey, no veil (nothing to take and no re-roll). */
  look: 'take' | 'other' | 'plain';
}

export interface Call {
  plates: Plate[];
  /** Slot to take, 0 when none. */
  take: number;
  reroll: boolean;
  /** `take <name>`, `re-roll` or `none`. */
  call: string;
}

const norm = (s: string): string =>
  String(s || '')
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

type AnyItem = BrawlInput['items'][number];
const draftable = (i: AnyItem): boolean => !i.disabled && i.item_tier >= 1 && !/^upgrade_|Disabled/.test(i.name);

const nameMaps = new WeakMap<object, Map<string, AnyItem>>();
/** Item by the exact name a card prints (case and spacing aside); the first of two items under one name. */
export function itemByName(items: AnyItem[], name: string): AnyItem | null {
  let m = nameMaps.get(items);
  if (!m) {
    m = new Map();
    for (const i of items) if (draftable(i) && !m.has(norm(i.name))) m.set(norm(i.name), i);
    nameMaps.set(items, m);
  }
  return m.get(norm(name)) ?? null;
}

const gradeMaps = new WeakMap<object, Map<number, string>>();
/** The plate's letter: the app's tier list grade of the item among its own tier. */
export function gradesOf(tiers: unknown, items: AnyItem[]): Map<number, string> {
  let m = gradeMaps.get(tiers as object);
  if (!m) {
    m = new Map(itemTiers(tiers as Parameters<typeof itemTiers>[0], items).map((r) => [r.subject.id, r.grade as string]));
    gradeMaps.set(tiers as object, m);
  }
  return m;
}

export const scoreText = (score: number | null): string => (score === null ? '?' : `Score: ${score.toFixed(2)}`);
export const enhancedText = (bonus: number): string => `Enhanced +${(Math.round(bonus * 100) / 100).toFixed(2)}`;
/** The plate's cell on a card with a bonus item: what the bonus adds net of the owned item the card uses up. */
export const bonusText = (net: number, counted = true): string => (counted ? `Bonus ${formatSigned(Math.round(net * 100))}` : 'Bonus ?');

/** Class names of every item `item` is built from, directly or through another item. */
export function componentsOf(items: AnyItem[], item: AnyItem): Set<string> {
  const out = new Set<string>();
  const stack = [...(item.component_items ?? [])];
  while (stack.length && out.size < 20) {
    const c = stack.pop()!;
    if (out.has(c)) continue;
    out.add(c);
    const it = items.find((i) => i.class_name === c);
    if (it) for (const k of it.component_items ?? []) stack.push(k);
  }
  return out;
}

interface BonusAdjust {
  /** Tooltip rows, in hundredths of a point. */
  rows: { label: string; cents: number }[];
  cents: number;
}

/**
 * What a card's bonus is worth. Seen in the 16:06 match of 2026-12-07: a card whose item is built from an owned item
 * (Leech from Spirit Lifesteal, Boundless Spirit from Extra Spirit two steps down) uses that item up and the game gives
 * one item of the used-up item's tier in its place, pictured on the card. So the card is worth its own score, plus
 * the bonus item's score, minus the score of the item it uses up, each scored as a card against the rest of the owned
 * list. The picture has no name a script can read: an unnamed bonus counts as the average of the items it can be
 * (the used-up item's tier, not owned; active items only when the picture has the active class).
 */
function bonusAdjust(input: BrawlInput, r: Reads, at: number, item: AnyItem, bonus: BonusRead[]): BonusAdjust {
  const comps = componentsOf(input.items, item);
  const ownedItems = r.owned.map((id) => input.items.find((i) => i.id === id)).filter((i): i is AnyItem => !!i);
  // the highest tier first: with fewer bonus pictures than owned parts, the part nearest the card is the one used up
  const lost = ownedItems
    .filter((i) => comps.has(i.class_name))
    .sort((a, b) => b.item_tier - a.item_tier)
    .slice(0, bonus.length);
  const rows: { label: string; cents: number }[] = [];
  if (!lost.length) {
    rows.push({ label: 'Bonus not counted, replaced item not identified', cents: 0 });
    return { rows, cents: 0 };
  }
  const owned = r.owned.filter((id) => !lost.some((l) => l.id === id));
  const named = bonus.map((b) => (b.name ? itemByName(input.items, b.name) : null));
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
  lost.forEach((l, k) => {
    const n = named[k];
    if (n) rows.push({ label: `Bonus ${n.name}`, cents: Math.round(scoreOf(n.id) * 100) });
    else if (pools[k].length) {
      const mean = pools[k].reduce((a, i) => a + scoreOf(i.id), 0) / pools[k].length;
      rows.push({
        label: `Bonus, average of ${pools[k].length} tier ${l.item_tier}${bonus[k].active && pools[k].every((i) => i.is_active_item) ? ' active' : ''} items`,
        cents: Math.round(mean * 100),
      });
    }
    rows.push({ label: `Replaces ${l.name}${enh.has(l.id) ? ' (enhanced)' : ''}`, cents: -Math.round(scoreOf(l.id) * 100) });
  });
  for (let k = lost.length; k < bonus.length; k++) rows.push({ label: 'Second bonus not counted, replaced item not identified', cents: 0 });
  return { rows, cents: rows.reduce((a, x) => a + x.cents, 0) };
}

/** The app's call for one draft, as BrawlView makes it: the cards go in as the set of this choice. */
export function callFor(input: BrawlInput, grades: Map<number, string>, r: Reads): Call {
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
    grade: matched[i] ? (grades.get(matched[i]!.id) ?? '-') : '?',
    score: null,
    enhanced: c.enhanced,
    enhancedBonus: 0,
    bonus: null,
    bonusCounted: false,
    rows: [],
    look: 'plain',
  }));
  if (!cards.length) return { plates, take: 0, reroll: false, call: 'none' };
  const sets: Offer[][] = [[], [], []];
  const at = Math.min(3, Math.max(1, r.choice)) - 1;
  sets[at] = cards;
  const state = { round: r.round, owned: r.owned, enemies: r.enemies, sets };
  const advice = adviseDraft(input, { ...state, rerollsLeft: r.rerolls });
  const ranked = advice.sets[at] ?? [];
  let best: Plate | null = null;
  let bestRank = 0;
  /** The set's best card on the scale the engine's re-roll gain uses (no synergy, counter or upgrade part), bonus included. */
  let poolBest = -Infinity;
  let moved = false;
  for (const p of plates) {
    const ro = ranked.find((x) => x.item.id === p.itemId && x.enhanced === p.enhanced) ?? ranked.find((x) => x.item.id === p.itemId);
    if (!ro) continue;
    p.score = ro.score;
    p.enhancedBonus = ro.enhancedBonus;
    p.rows = breakdownRows(ro.parts, ro.score, ro.known, ro.enhancedBonus, ro.enhancedNote).map(
      (row) => `${row.label} ${formatSigned(row.cents)}${row.note ? ` (${row.note})` : ''}`,
    );
    const bonus = r.cards[p.slot - 1].bonus;
    if (bonus && bonus.length) {
      // the plate's score is the rows' sum, so the tooltip still adds up to it
      const adj = bonusAdjust(input, r, at, ro.item, bonus);
      p.bonus = adj.cents / 100;
      p.bonusCounted = adj.rows.some((row) => !/not counted/.test(row.label));
      if (adj.cents) moved = true;
      p.score = (Math.round(ro.score * 100) + adj.cents) / 100;
      for (const row of adj.rows) p.rows.push(/not counted/.test(row.label) ? row.label : `${row.label} ${formatSigned(row.cents)}`);
    }
    // the card to take is the best by plate score; the engine's order breaks a tie
    poolBest = Math.max(poolBest, ro.score - ro.parts.synergy - ro.parts.counter - ro.parts.upgrade + (p.bonus ?? 0));
    const rank = ranked.indexOf(ro);
    if (!best || p.score > (best.score as number) || (p.score === best.score && rank < bestRank)) {
      best = p;
      bestRank = rank;
    }
  }
  // No re-roll call on a set with an unread card. A counted bonus moves the set's best card, and the engine's gain
  // from a re-roll (a fresh draw's expected best minus this set's best) is worked out again from the moved best, under
  // the engine's own rule: above 0 and above the worth of keeping the re-roll.
  let reroll = !unsure && !!advice.reroll;
  const cons = advice.considered?.find((c) => c.set === at);
  if (!unsure && moved && cons) {
    const gain = cons.expectedBest - poolBest;
    reroll = gain > 0 && gain > cons.holdValue;
  }
  const takeOk = !unsure || (best ? (best.score as number) > unknownCeiling(input, state, at) : false);
  const take = !reroll && takeOk && best ? best.slot : 0;
  for (const p of plates) p.look = reroll ? 'other' : take ? (p.slot === take ? 'take' : 'other') : 'plain';
  return { plates, take, reroll, call: reroll ? 're-roll' : take ? `take ${plates[take - 1].name}` : 'none' };
}

// ---- owned items ----------------------------------------------------------------------------------------------

/** What the script reads off one filled slot of the owned grid. */
export interface SlotRead {
  /** Slot number in the grid, 0 to 14. */
  i: number;
  /** The table class found on #modIconContainer; '' when none of the table's classes is on it. */
  cls: string;
  /** weapon | vitality | spirit, '' when no type class is on the icon. */
  type: string;
  /** 1 to 5, 0 when the tier label did not read. */
  tier: number;
  active: boolean;
  enhanced: boolean;
  /** `$.Localize('{s:mod_name}', icon)`, '' when empty. */
  localized: string;
}

export interface SlotName extends SlotRead {
  id: number | null;
  name: string;
  /** pick: a card the player picked this match; class: one candidate; localize: the icon's own name; tooltip: a name seen in a tooltip, sell popup or quickbuy row; none. */
  route: 'class' | 'localize' | 'pick' | 'tooltip' | 'none';
  candidates: string[];
}

/** The table's items a slot can be: same class (or no class), and the same type, tier and active flag where they read. */
export function candidatesOf(table: ClassRow[], s: SlotRead): ClassRow[] {
  return table.filter((c) => c.cls === s.cls && (!s.type || c.type === s.type) && (!s.tier || c.tier === s.tier) && c.active === s.active);
}

/** Names every filled slot. `seen`: item names shown this match by a tooltip, the sell popup or a quickbuy row. */
export function nameSlots(table: ClassRow[], nameOf: (id: number) => string, slots: SlotRead[], seen: string[], picked: string[] = []): SlotName[] {
  const out: SlotName[] = slots.map((s) => {
    const cands = candidatesOf(table, s);
    const base = { ...s, candidates: cands.map((c) => nameOf(c.id)) };
    if (cands.length === 1) return { ...base, id: cands[0].id, name: nameOf(cands[0].id), route: 'class' as const };
    const loc = norm(s.localized);
    const byLoc = loc ? cands.find((c) => norm(nameOf(c.id)) === loc) : undefined;
    if (byLoc) return { ...base, id: byLoc.id, name: nameOf(byLoc.id), route: 'localize' as const };
    return { ...base, id: null, name: '', route: 'none' as const };
  });
  // Slots that share a candidate list are named together, since the list of owned ids has no order. The cards the
  // player picked are tried first (a pick is owned for sure); then the names seen in a tooltip, sell popup or quickbuy row.
  const pass = (list: string[], route: 'pick' | 'tooltip'): void => {
    const set = new Set(list.map(norm));
    const groups = new Map<string, SlotName[]>();
    for (const s of out) {
      if (s.route !== 'none' || !s.candidates.length) continue;
      const key = s.candidates.join('|');
      groups.set(key, [...(groups.get(key) ?? []), s]);
    }
    for (const group of groups.values()) {
      const cands = candidatesOf(table, group[0]);
      const taken = new Set(out.filter((s) => s.id !== null).map((s) => s.id));
      const hits = cands.filter((c) => set.has(norm(nameOf(c.id))) && !taken.has(c.id));
      if (hits.length !== group.length) continue;
      group.forEach((s, k) => {
        s.id = hits[k].id;
        s.name = nameOf(hits[k].id);
        s.route = route;
      });
    }
  };
  pass(picked, 'pick');
  pass(seen, 'tooltip');
  return out;
}

/** The line under the cards for the first slot that has no name; '' when every slot is named. */
export function unnamedLine(slots: SlotName[]): string {
  const s = slots.find((x) => x.route === 'none');
  if (!s) return '';
  const which = s.candidates.length ? `it is ${s.candidates.join(' or ')}` : 'no item fits its icon';
  return `One owned item is not identified (${which}), so advice leaves it out. Hover it in your item grid to fix this`;
}

// ---- small reads ----------------------------------------------------------------------------------------------

/** `ROUND 2` -> 2; 0 when it does not read. */
export const roundOf = (text: string): number => {
  const m = /(\d+)/.exec(String(text || ''));
  return m ? Number(m[1]) : 0;
};
/** `CHOICE 2 OF 3` -> 2; 0 when it does not read. */
export const choiceOf = (text: string): number => {
  const m = /(\d+)\s+OF\s+\d+/i.exec(String(text || ''));
  return m ? Number(m[1]) : 0;
};
/** `1 Re-Roll Remaining` -> 1; a depleted panel -> 0; null when neither reads. */
export const rerollsOf = (text: string, depleted: boolean): number | null => {
  const m = /^\s*(\d+)\b/.exec(String(text || ''));
  if (m) return Number(m[1]);
  return depleted ? 0 : null;
};

/** Pills (ability 0-3, tier 1-3) the standard order buys in `round`. */
export function pillsFor(pills: number[] | null, round: number): { ability: number; tier: number }[] {
  const out: { ability: number; tier: number }[] = [];
  if (!pills) return out;
  pills.forEach((r, k) => {
    if (r === round) out.push({ ability: Math.floor(k / 3), tier: (k % 3) + 1 });
  });
  return out;
}

// ---- imbue ----------------------------------------------------------------------------------------------------

/** One ability an imbue item was put on: its place on the bar (1 to 4), matches and wins. */
export interface ImbueStat {
  bar: number;
  matches: number;
  wins: number;
}
export const IMBUE_MIN_MATCHES = 200;

/**
 * The ability to imbue: the best win rate among abilities with 200 or more matches; with none at 200, the one with
 * the most matches; 0 with no rows. `nonUlt`: the item cannot go on ability 4.
 */
export function suggestImbue(rows: ImbueStat[], nonUlt: boolean): number {
  const ok = rows.filter((r) => r.bar >= 1 && r.bar <= (nonUlt ? 3 : 4) && r.matches > 0);
  if (!ok.length) return 0;
  const enough = ok.filter((r) => r.matches >= IMBUE_MIN_MATCHES);
  const best = enough.length
    ? enough.reduce((a, b) => (b.wins / b.matches > a.wins / a.matches ? b : a))
    : ok.reduce((a, b) => (b.matches > a.matches ? b : a));
  return best.bar;
}

/** Flat `[bar, matches, wins, ...]` rows (the form the script's data carries) as objects. */
export function imbueStats(flat: number[] | undefined | null): ImbueStat[] {
  const out: ImbueStat[] = [];
  if (flat) for (let i = 0; i + 2 < flat.length; i += 3) out.push({ bar: flat[i], matches: flat[i + 1], wins: flat[i + 2] });
  return out;
}

/** The plate's last cell on an imbue card. */
export const imbueText = (bar: number, ability: string, short: boolean): string => (short || !ability ? `Imbue: ${bar}` : `Imbue: ${bar} ${ability}`);

/** Rough width in layout px of a plate holding these cells (20 px text, 8 px between cells, 10 px padding each side). */
export function plateWidth(cells: string[]): number {
  return 22 + cells.filter(Boolean).reduce((w, c) => w + c.length * 10.5 + 10, 0);
}

/** True when two plates (centre x, top y, width) would touch or overlap: closer than 8 px on the same row. */
export function platesTouch(plates: { cx: number; y: number; w: number }[], h: number): boolean {
  for (let i = 0; i < plates.length; i++)
    for (let j = i + 1; j < plates.length; j++) {
      const a = plates[i];
      const b = plates[j];
      if (!a.w || !b.w || Math.abs(a.y - b.y) >= h) continue;
      if (Math.abs(a.cx - b.cx) < (a.w + b.w) / 2 + 8) return true;
    }
  return false;
}
