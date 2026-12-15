import type { ClassRow } from './data.ts';
import { norm } from './items.ts';

export interface SlotRead {
  i: number;
  cls: string;
  type: string;
  tier: number;
  active: boolean;
  enhanced: boolean;
  localized: string;
}

export interface SlotName extends SlotRead {
  id: number | null;
  name: string;
  route: 'class' | 'localize' | 'pick' | 'tooltip' | 'none';
  candidates: string[];
}

export function candidatesOf(table: ClassRow[], s: SlotRead): ClassRow[] {
  return table.filter((c) => c.cls === s.cls && (!s.type || c.type === s.type) && (!s.tier || c.tier === s.tier) && c.active === s.active);
}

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

export function unnamedLine(slots: SlotName[]): string {
  const s = slots.find((x) => x.route === 'none');
  if (!s) return '';
  const which = s.candidates.length ? `it is ${s.candidates.join(' or ')}` : 'no item fits its icon';
  return `One owned item is not identified (${which}), so advice leaves it out. Hover it in your item grid to fix this`;
}

export const roundOf = (text: string): number => {
  const m = /(\d+)/.exec(text);
  return m ? Number(m[1]) : 0;
};
export const choiceOf = (text: string): number => {
  const m = /(\d+)\s+OF\s+\d+/i.exec(text);
  return m ? Number(m[1]) : 0;
};
export const rerollsOf = (text: string, depleted: boolean): number | null => {
  const m = /^\s*(\d+)\b/.exec(text);
  if (m) return Number(m[1]);
  return depleted ? 0 : null;
};
