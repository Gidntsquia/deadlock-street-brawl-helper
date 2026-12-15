import { adviseDraft } from '@app/src/brawl/engine';
import type { BrawlInput, Offer } from '@app/src/brawl/types';
import { type AnyItem, componentsOf, draftable, itemByName } from './items.ts';
import { type BonusRead, type Reads, setAt } from './types.ts';

/** The bonus picture cannot be read by a script, but the player sees it: with this many items or fewer it can be, the tooltip lists the card's score for each. */
const BONUS_NAMED_MAX = 6;
interface BonusAdjust {
  /** In hundredths of a point. */
  rows: { label: string; cents: number }[];
  cents: number;
  /** An unnamed bonus with few items it can be: each one, and what it adds over the average the score counts. */
  cands: { name: string; cents: number }[];
}

/**
 * A card built from an owned item uses that item up, and the game gives one item of its tier in its place: the card is
 * worth the bonus item's score less the used-up item's, each scored against the rest of the owned list. An unnamed
 * bonus counts as the average of the items it can be (that tier, not owned; actives only under the active class).
 */
export function bonusAdjust(input: BrawlInput, r: Reads, item: AnyItem, bonus: BonusRead[]): BonusAdjust {
  const at = setAt(r.choice);
  const comps = componentsOf(input.items, item);
  const ownedItems = r.owned.map((id) => input.items.find((i) => i.id === id)).filter((i): i is AnyItem => !!i);
  // the highest tier first: with fewer bonus pictures than owned parts, the part nearest the card is the one used up
  const lost = ownedItems
    .filter((i) => comps.has(i.class_name))
    .sort((a, b) => b.item_tier - a.item_tier)
    .slice(0, bonus.length);
  const rows: { label: string; cents: number }[] = [];
  const cands: { name: string; cents: number }[] = [];
  if (!lost.length) {
    rows.push({ label: 'Bonus not counted, replaced item not identified', cents: 0 });
    return { rows, cents: 0, cands: [] };
  }
  const owned = r.owned.filter((id) => !lost.some((l) => l.id === id));
  // a name counts once, for the used-up item of its own tier
  const tips = bonus.map((b) => (b.name ? itemByName(input.items, b.name) : null)).filter((i): i is AnyItem => !!i);
  const named = bonus.map((_, k) => {
    if (!lost[k]) return null;
    const tip = tips.findIndex((i) => i.item_tier === lost[k].item_tier && i.id !== item.id);
    return tip < 0 ? null : tips.splice(tip, 1)[0];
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
  // the engine scores every offer of every set it is given, so a missing score is a fault, not a zero
  const scored = adviseDraft(input, { round: r.round, owned, enemies: r.enemies, sets, rerollsLeft: 0 }).sets[at];
  const scoreOf = (id: number): number => {
    const x = scored.find((o) => o.item.id === id);
    if (!x) throw new Error(`bonus: no score for item ${id}`);
    return x.score;
  };
  lost.forEach((l, k) => {
    const n = named[k];
    if (n) rows.push({ label: `Bonus ${n.name}`, cents: Math.round(scoreOf(n.id) * 100) });
    else if (pools[k].length) {
      const mean = pools[k].reduce((a, i) => a + scoreOf(i.id), 0) / pools[k].length;
      rows.push({
        label: `Bonus, average of ${pools[k].length} tier ${l.item_tier}${bonus[k].active && pools[k].every((i) => i.is_active_item) ? ' active' : ''} items`,
        cents: Math.round(mean * 100),
      });
      if (lost.length === 1 && pools[k].length <= BONUS_NAMED_MAX)
        for (const i of [...pools[k]].sort((a, b) => scoreOf(b.id) - scoreOf(a.id)))
          cands.push({ name: i.name, cents: Math.round(scoreOf(i.id) * 100) - Math.round(mean * 100) });
    }
    rows.push({ label: `Uses up ${l.name}${enh.has(l.id) ? ' (enhanced)' : ''}`, cents: -Math.round(scoreOf(l.id) * 100) });
  });
  for (let k = lost.length; k < bonus.length; k++) rows.push({ label: 'Second bonus not counted, replaced item not identified', cents: 0 });
  return { rows, cents: rows.reduce((a, x) => a + x.cents, 0), cands };
}

/**
 * The bonus item the game's tooltip names while the cursor is on the picture, which a script cannot read: the name
 * counts when it is a draftable item, none of the three cards, and not owned.
 */
export function bonusFromTip(items: AnyItem[], cards: string[], owned: number[], tip: string): string {
  const it = tip ? itemByName(items, tip) : null;
  if (!it || !draftable(it) || owned.indexOf(it.id) >= 0) return '';
  if (cards.some((c) => c && itemByName(items, c)?.id === it.id)) return '';
  return it.name;
}

/** The first bonus picture with no name yet and tries left; `got` holds the names read so far, by position. */
export function bonusTarget(cards: { bonus: number[]; got: string[]; tries: number[] }[], maxTries: number): { slot: number; n: number; idx: number } | null {
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    for (let idx = 0; idx < c.bonus.length; idx++) {
      const n = c.bonus[idx];
      if (!c.got[idx] && (c.tries[n - 1] ?? 0) < maxTries) return { slot: i + 1, n, idx };
    }
  }
  return null;
}
