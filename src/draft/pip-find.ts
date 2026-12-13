// The ability bar's twelve pills: finding the four ability slots in the HUD and reading which pills are bought and
// which can be bought now. Each point bought is logged and goes on the end of the match's pick order.
import { pushSeq } from './hud.ts';
import { abilityToken } from './model.ts';
import { ctx, find, has, hud, kids, parentOf, say, tryGet } from './panel.ts';
import type { PipState } from './pips.ts';
import { state } from './state.ts';

export function pipBought(box: Panel | null): boolean {
  if (!box) return false;
  if (has(box, 'hasAbilityUpgrade')) return true;
  return kids(box).some((k) => has(k, 'hasAbilityUpgrade'));
}
export function newMatchWalk(): void {
  state.pips.walked = false;
}
const hasPips = (p: Panel | null): boolean => !!find(p, 'AbilityUpgradePips');
const isLive = (p: Panel | null): boolean => !!p && tryGet(() => p.IsValid()) !== false && hasPips(p);

/** Pushes a panel's children so they come off the stack in order. */
function pushKids(stack: Panel[], p: Panel): void {
  const ks = kids(p);
  for (let k = ks.length - 1; k >= 0; k--) stack.push(ks[k]);
}
/**
 * The whole HUD less this script's own panel: every panel with id `abilities`, and the `slot_signature_N` with pips
 * that sit under none of them.
 */
function walkHud(): { roots: Panel[]; stray: Panel[]; walked: number } {
  const roots: Panel[] = [];
  const stray: Panel[] = [];
  const all: Panel[] = [hud()];
  let walked = 0;
  while (all.length && walked++ < 60000) {
    const p = all.pop() as Panel;
    if (p === ctx) continue;
    const id = tryGet(() => p.id);
    if (id === 'abilities') roots.push(p);
    else if (typeof id === 'string' && /^slot_signature_[1-4]$/.test(id)) {
      if (hasPips(p)) stray.push(p);
    } else pushKids(all, p);
  }
  return { roots, stray, walked };
}
/** The first `slot_signature_N` with pips for each N under one `abilities` panel, into `out`. */
function slotsUnder(root: Panel, out: (Panel | null)[]): number {
  const stack: Panel[] = [root];
  let seen = 0;
  while (stack.length && seen++ < 20000) {
    const p = stack.pop() as Panel;
    const m = /^slot_signature_([1-4])$/.exec(String(tryGet(() => p.id) ?? ''));
    if (!m) pushKids(stack, p);
    else if (!out[Number(m[1]) - 1] && hasPips(p)) out[Number(m[1]) - 1] = p;
  }
  return seen;
}
/**
 * The four `slot_signature_N` panels that hold the pips. The HUD holds more than one panel with id `abilities`, so
 * every one is walked, each from its own top; only a `slot_signature_N` with an `AbilityUpgradePips` child counts (the
 * bar has a second set with these ids and no pips). The walk costs 0.2 to 0.9 s, so it runs once per match and the
 * slots it found are used again while the game keeps them.
 */
export function pipSlots(): (Panel | null)[] {
  const t0 = Date.now();
  const p = state.pips;
  if (p.slots.length === 4 && p.slots.every(isLive)) {
    p.walk = { walked: 0, roots: 0, slots: 4, outside: 0, ms: Date.now() - t0 };
    return p.slots;
  }
  const out: (Panel | null)[] = [null, null, null, null];
  if (p.walked) {
    // slots found earlier in the match but no longer valid: looked up again under their own `abilities` parents only
    p.walk = { walked: 0, roots: 0, slots: 0, outside: 0, ms: Date.now() - t0 };
    const again = p.slots.map((s, i) => {
      const up = s ? parentOf(s) : null;
      return up ? find(up, `slot_signature_${i + 1}`) : null;
    });
    if (again.length === 4 && again.every(hasPips)) p.slots = again;
    return p.slots.length === 4 ? p.slots : out;
  }
  p.walked = true;
  const { roots, stray, walked } = walkHud();
  let seen = walked;
  for (const root of roots) seen += slotsUnder(root, out);
  const under = out.filter(Boolean).length;
  if (!under) for (const s of stray) out[Number(String(s.id).slice(-1)) - 1] ??= s;
  p.walk = { walked: seen, roots: roots.length, slots: under, outside: stray.length, ms: Date.now() - t0 };
  if (out.every(Boolean)) p.slots = out;
  return out;
}
/** Bought and buyable for the 12 pills, ability * 3 + tier - 1; null when a pill was not found. */
export function pipStates(slots: (Panel | null)[]): PipState[] | null {
  const out: PipState[] = [];
  for (let a = 0; a < 4; a++)
    for (let t = 1; t <= 3; t++) {
      const box = find(find(slots[a], 'AbilityUpgradePips'), `AbilityUnlock${t}`);
      if (!box) return null;
      // `canUnlock` is not "buyable": it was seen on 2:2 while 2:1 was not bought
      out.push({ bought: pipBought(box), buyable: has(box, 'canAffordUpgrade') || kids(box).some((k) => has(k, 'canAffordUpgrade')) });
    }
  return out;
}
export const sigOf = (s: PipState[] | null): string => (s ? s.map((x) => (x.bought ? 'b' : x.buyable ? 'a' : '-')).join('') : '');
/** Reads the 12 pills; each point bought since the last read gets an `SBH ability` line and a token in the pick order. */
export function readPips(slots: (Panel | null)[]): PipState[] | null {
  const now = pipStates(slots);
  if (!now) return null;
  const last = state.pips.last;
  if (last)
    now.forEach((x, i) => {
      if (!x.bought || last[i].bought) return;
      const ability = Math.floor(i / 3);
      const level = (i % 3) + 1;
      say('ability', { ability: ability + 1, level, marked: state.pips.marks.some((m) => m.ability === ability && m.tier === level) });
      pushSeq(abilityToken(ability, level));
    });
  state.pips.last = now;
  return now;
}
/** The ability's cost label inside a pill, searched a few levels down. */
export function costLabel(box: Panel): Panel | null {
  const stack: Panel[] = kids(box);
  let seen = 0;
  while (stack.length && seen++ < 20) {
    const p = stack.pop() as Panel;
    if (has(p, 'abilityUpgradeCostLabel')) return p;
    for (const k of kids(p)) stack.push(k);
  }
  return null;
}
