import slim from '@bundled-data';
import { type SlimData } from '../core/hero-input.ts';
import { unpackFit } from '../core/fit-table.ts';
import { unpackSe } from '../core/win-se.ts';
import { unpackWin } from '../core/win-table.ts';
import { imbueStats, suggestImbue } from '../core/imbue.ts';
import { type AnyItem, itemByName } from '../core/items.ts';
import type { Imbue } from './state.ts';

export const data = slim as SlimData;
export const items = data.items as AnyItem[];
export const win = data.win ? unpackWin(data.win) : null;
export const tables = { win, se: data.se ? unpackSe(data.se) : null, fitted: data.fit ? unpackFit(data.fit) : null };

export const CLASS_NAMES: string[] = [];
for (const c of data.classes) if (c.cls && CLASS_NAMES.indexOf(c.cls) < 0) CLASS_NAMES.push(c.cls);
const itemNames = new Map<number, string>();
for (const i of items) itemNames.set(i.id, i.name);
export const nameOf = (id: number): string => itemNames.get(id) ?? String(id);
const abilityNames = new Map<string, string>();
for (const a of data.abilities as { class_name: string; name: string }[]) abilityNames.set(a.class_name, a.name);

export function imbueFor(hero: number, name: string): Imbue | null {
  const item = itemByName(items, name);
  if (!item || data.imbueItems.indexOf(item.id) < 0) return null;
  const bar = suggestImbue(imbueStats(data.imbue[String(hero)]?.[String(item.id)]), data.imbueNonUlt.indexOf(item.id) >= 0);
  if (!bar) return null;
  const h = data.heroes.find((x) => x.id === hero);
  return { item: item.name, bar, ability: (h && abilityNames.get(h.abilities[bar - 1])) || '' };
}
