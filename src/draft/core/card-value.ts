import type { BrawlInput } from '@app/src/brawl/types';
import { type AnyItem, componentsOf, draftable, itemByName } from './items.ts';
import type { BonusRead, Reads } from './types.ts';
import { winSe, type WinSe } from './win-se.ts';
import { winScore, type WinScore, type WinTable } from './win-table.ts';

export interface ValueTables {
  win: WinTable;
  se: WinSe | null;
}
interface Part {
  label: string;
  value: number;
}
export interface CardValue {
  id: number;
  main: WinScore;
  total: number;
  used: Part | null;
  bonus: Part | null;
  se: number | null;
}

const partCache = new WeakMap<object, Map<number, Set<string>>>();
function partsOf(items: AnyItem[], item: AnyItem): Set<string> {
  let by = partCache.get(items);
  if (!by) partCache.set(items, (by = new Map()));
  let parts = by.get(item.id);
  if (!parts) by.set(item.id, (parts = componentsOf(items, item)));
  return parts;
}

function usedPart(input: BrawlInput, r: Reads, item: AnyItem): AnyItem | null {
  const parts = partsOf(input.items, item);
  if (!parts.size) return null;
  let best: AnyItem | null = null;
  for (const id of r.owned) {
    const own = input.items.find((i) => i.id === id);
    if (own && parts.has(own.class_name) && (!best || own.item_tier > best.item_tier)) best = own;
  }
  return best;
}

function bonusPart(input: BrawlInput, t: WinTable, r: Reads, card: { item: AnyItem; used: AnyItem }, read: BonusRead[] | undefined): Part | null {
  const { item, used } = card;
  if (read && !read.length) return null;
  const value = (i: AnyItem): number | null => winScore(t, r.hero, { id: i.id, enhanced: false }, r.round, r.enemies)?.total ?? null;
  const fits = (i: AnyItem): boolean => i.item_tier === used.item_tier && i.id !== item.id;
  for (const b of read ?? []) {
    const named = itemByName(input.items, b.name);
    const worth = named && fits(named) ? value(named) : null;
    if (named && worth !== null) return { label: `Bonus ${named.name}`, value: worth };
  }
  const free = input.items.filter((i) => draftable(i) && fits(i) && r.owned.indexOf(i.id) < 0);
  const active = read?.[0]?.active ? free.filter((i) => i.is_active_item) : [];
  const values = (active.length ? active : free).map(value).filter((v): v is number => v !== null);
  if (!values.length) return null;
  const mean = values.reduce((a, v) => a + v, 0) / values.length;
  return { label: `Bonus, average of ${values.length} tier ${used.item_tier}${active.length ? ' active' : ''} items`, value: mean };
}

export function cardValue(input: BrawlInput, t: ValueTables, r: Reads, card: { item: AnyItem; enhanced: boolean }, read?: BonusRead[]): CardValue | null {
  const { item, enhanced } = card;
  const main = winScore(t.win, r.hero, { id: item.id, enhanced }, r.round, r.enemies);
  if (!main) return null;
  const mainSe = t.se ? winSe(t.se, r.hero, { id: item.id, enhanced }, r.round) : null;
  const part = usedPart(input, r, item);
  const partCard = part && { id: part.id, enhanced: (r.ownedEnhanced ?? []).indexOf(part.id) >= 0 };
  const lost = partCard && winScore(t.win, r.hero, partCard, r.round, r.enemies);
  if (!part || !partCard || !lost) return { id: item.id, main, total: main.total, used: null, bonus: null, se: mainSe };
  const bonus = bonusPart(input, t.win, r, { item, used: part }, read);
  const partSe = t.se ? winSe(t.se, r.hero, partCard, r.round) : null;
  return {
    id: item.id,
    main,
    total: main.total - lost.total + (bonus ? bonus.value : 0),
    used: { label: `Uses up ${part.name}${partCard.enhanced ? ' (enhanced)' : ''}`, value: -lost.total },
    bonus,
    se: mainSe === null ? null : Math.hypot(mainSe, partSe ?? 0),
  };
}
