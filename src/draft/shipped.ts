// The data the build packs into the script (slim.ts) and the lookups the draft script makes on it.
import slim from '@slim';
import { type SlimData } from './data.ts';
import { unpackFit } from './fitted.ts';
import { imbueStats, suggestImbue } from './imbue.ts';
import { type AnyItem, itemByName } from './items.ts';
import type { Imbue } from './state.ts';

export const data = slim as SlimData;
export const items = data.items as AnyItem[];
/** The fitted table (with pair terms), read once. */
export const fitted = data.fitted ? unpackFit(data.fitted) : null;

/** Every item class name an owned slot may carry, in the data's order. */
export const CLASS_NAMES: string[] = [];
for (const c of data.classes) if (c.cls && CLASS_NAMES.indexOf(c.cls) < 0) CLASS_NAMES.push(c.cls);
const itemNames = new Map<number, string>();
for (const i of items) itemNames.set(i.id, i.name);
export const nameOf = (id: number): string => itemNames.get(id) ?? String(id);
const abilityNames = new Map<string, string>();
for (const a of data.abilities as { class_name: string; name: string }[]) abilityNames.set(a.class_name, a.name);

/** The ability to put this card's item on, or null: not an imbue item, or no rows for the hero. */
export function imbueFor(hero: number, name: string): Imbue | null {
  const item = itemByName(items, name);
  if (!item || data.imbueItems.indexOf(item.id) < 0) return null;
  const bar = suggestImbue(imbueStats(data.imbue[String(hero)]?.[String(item.id)]), data.imbueNonUlt.indexOf(item.id) >= 0);
  if (!bar) return null;
  const h = data.heroes.find((x) => x.id === hero);
  return { item: item.name, bar, ability: (h && abilityNames.get(h.abilities[bar - 1])) || '' };
}
