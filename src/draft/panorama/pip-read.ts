import { hud, pushSeq } from './hud.ts';
import { say } from './log.ts';
import { abilityToken } from '../core/sequence-model.ts';
import { ctx, find, has, idOf, isValid, kids, parentOf } from './panels.ts';
import type { PipState } from '../core/pip-plan.ts';
import { type Job, jobOf, slice, type Steps } from '../core/slices.ts';
import { state } from './state.ts';

const WALK_STEP = 40;

export function pipBought(box: Panel | null): boolean {
  if (!box) return false;
  if (has(box, 'hasAbilityUpgrade')) return true;
  return kids(box).some((k) => has(k, 'hasAbilityUpgrade'));
}
interface Found {
  out: (Panel | null)[];
  roots: number;
  under: number;
  outside: number;
  walked: number;
}
let walk: Job<Found> | null = null;
export function newMatchWalk(): void {
  state.pips.walked = false;
  walk = null;
}
const hasPips = (p: Panel | null): boolean => !!find(p, 'AbilityUpgradePips');
const isLive = (p: Panel | null): boolean => !!p && isValid(p) && hasPips(p);

function pushKids(stack: Panel[], p: Panel): void {
  const ks = kids(p);
  for (let k = ks.length - 1; k >= 0; k--) stack.push(ks[k]);
}
function* slotsUnder(root: Panel, out: (Panel | null)[]): Steps<number> {
  const stack: Panel[] = [root];
  let seen = 0;
  while (stack.length && seen++ < 20000) {
    const p = stack.pop() as Panel;
    const m = /^slot_signature_([1-4])$/.exec(idOf(p));
    if (!m) pushKids(stack, p);
    else if (!out[Number(m[1]) - 1] && hasPips(p)) out[Number(m[1]) - 1] = p;
    if (seen % WALK_STEP === 0) yield;
  }
  return seen;
}
function* walkSteps(): Steps<Found> {
  const roots: Panel[] = [];
  const stray: Panel[] = [];
  const all: Panel[] = [hud()];
  let walked = 0;
  while (all.length && walked++ < 60000) {
    const p = all.pop() as Panel;
    if (p === ctx) continue;
    const id = idOf(p);
    if (id === 'abilities') roots.push(p);
    else if (/^slot_signature_[1-4]$/.test(id)) {
      if (hasPips(p)) stray.push(p);
    } else pushKids(all, p);
    if (walked % WALK_STEP === 0) yield;
  }
  const out: (Panel | null)[] = [null, null, null, null];
  for (const root of roots) walked += yield* slotsUnder(root, out);
  const under = out.filter(Boolean).length;
  if (!under) for (const s of stray) out[Number(idOf(s).slice(-1)) - 1] ??= s;
  return { out, roots: roots.length, under, outside: stray.length, walked };
}
const slotsLive = (): boolean => state.pips.slots.length === 4 && state.pips.slots.every(isLive);
function walkSlice(): (Panel | null)[] | null {
  const p = state.pips;
  walk ??= jobOf(walkSteps(), Date.now());
  const result = slice(walk, Date.now);
  if (!result.done) return null;
  const { out, roots, under, outside, walked } = result.value;
  p.walk = { walked, roots, slots: under, outside, ms: walk.workMs, slices: walk.slices };
  p.walked = true;
  walk = null;
  if (out.every(Boolean)) p.slots = out;
  return out;
}
export const walkPending = (): boolean => !state.pips.walked && !slotsLive() && !walkSlice();
export function pipSlots(): (Panel | null)[] {
  const t0 = Date.now();
  const p = state.pips;
  if (slotsLive()) {
    p.walk = { walked: 0, roots: 0, slots: 4, outside: 0, ms: Date.now() - t0, slices: 0 };
    return p.slots;
  }
  if (p.walked) {
    p.walk = { walked: 0, roots: 0, slots: 0, outside: 0, ms: Date.now() - t0, slices: 0 };
    const again = p.slots.map((s, i) => {
      const up = s ? parentOf(s) : null;
      return up ? find(up, `slot_signature_${i + 1}`) : null;
    });
    if (again.length === 4 && again.every(hasPips)) p.slots = again;
    return p.slots.length === 4 ? p.slots : [null, null, null, null];
  }
  for (;;) {
    const out = walkSlice();
    if (out) return out;
  }
}
export function pipStates(slots: (Panel | null)[]): PipState[] | null {
  const out: PipState[] = [];
  for (let a = 0; a < 4; a++)
    for (let t = 1; t <= 3; t++) {
      const box = find(find(slots[a], 'AbilityUpgradePips'), `AbilityUnlock${t}`);
      if (!box) return null;
      out.push({ bought: pipBought(box), buyable: has(box, 'canAffordUpgrade') || kids(box).some((k) => has(k, 'canAffordUpgrade')) });
    }
  return out;
}
export const pipSig = (s: PipState[] | null): string => (s ? s.map((x) => (x.bought ? 'b' : x.buyable ? 'a' : '-')).join('') : '');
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
