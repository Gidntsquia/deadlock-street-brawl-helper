import type { ClassRow } from './data.ts';
import { norm } from './items.ts';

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
