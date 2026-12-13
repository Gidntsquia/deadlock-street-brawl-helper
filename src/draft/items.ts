import { itemTiers } from '@app/src/brawl/tierlist';
import type { BrawlInput } from '@app/src/brawl/types';

export const norm = (s: string): string =>
  String(s || '')
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

export type AnyItem = BrawlInput['items'][number];
export const draftable = (i: AnyItem): boolean => !i.disabled && i.item_tier >= 1 && !/^upgrade_|Disabled/.test(i.name);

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

/** Class names of every item `item` is built from, directly or through another item. */
export function componentsOf(items: AnyItem[], item: AnyItem): Set<string> {
  const out = new Set<string>();
  const stack = [...(item.component_items ?? [])];
  while (stack.length && out.size < 20) {
    const c = stack.pop() as string;
    if (out.has(c)) continue;
    out.add(c);
    const it = items.find((i) => i.class_name === c);
    if (it) for (const k of it.component_items ?? []) stack.push(k);
  }
  return out;
}
