import type { Hit } from './yardstick.ts';
import { rng } from './sets.ts';

export type Packed = [tied: number[], second: number, reroll: 0 | 1, cents: number[]];

export interface CardFacts {
  active: boolean;
  slot: string;
  tier: number;
  enhanced: boolean;
}
export interface ProofSet {
  m: number;
  round: number;
  rerolls: number;
  rerolled: boolean;
  kept: number;
  cards: CardFacts[];
}

export function hitOfPacked(c: Packed, kept: number): Hit {
  const y1 = c[0].includes(kept);
  return { y1, either: y1 || c[1] === kept };
}

export function marginOf(c: Packed): number {
  const [first, second] = [...c[3]].sort((a, b) => b - a);
  return second === undefined ? Infinity : (first - second) / 100;
}

export const SLICE_MARGIN = 0.5;
export const SLICES: { name: string; has: (c: Packed) => boolean }[] = [
  { name: `Top two cards under ${SLICE_MARGIN} apart`, has: (c) => marginOf(c) < SLICE_MARGIN },
  { name: 'Every card scored below zero', has: (c) => c[3].every((x) => x < 0) },
];

export function sharesOf(cents: number[]): number[] {
  const top = Math.max(...cents);
  const e = cents.map((x) => Math.exp((x - top) / 100));
  const z = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / z);
}

export interface CalRow {
  group: string;
  offers: number;
  predicted: number;
  kept: number;
  se: number;
}
const GROUPS: { name: string; of: (c: CardFacts, s: ProofSet) => string }[] = [
  { name: 'Activation', of: (c) => (c.active ? 'active' : 'passive') },
  { name: 'Slot', of: (c) => c.slot },
  { name: 'Tier', of: (c) => String(c.tier) },
  { name: 'Round', of: (_, s) => String(s.round) },
  { name: 'Enhanced', of: (c) => (c.enhanced ? 'yes' : 'no') },
];

export function calibration(sets: ProofSet[], calls: (Packed | null)[]): CalRow[] {
  const sums = new Map<string, { p: number; k: number; n: number }>();
  sets.forEach((s, i) => {
    const c = calls[i];
    if (!c || s.kept < 0 || c[3].length !== s.cards.length) return;
    sharesOf(c[3]).forEach((p, k) => {
      for (const g of GROUPS) {
        const key = `${g.name}: ${g.of(s.cards[k], s)}`;
        const v = sums.get(key) ?? { p: 0, k: 0, n: 0 };
        sums.set(key, { p: v.p + p, k: v.k + (k === s.kept ? 1 : 0), n: v.n + 1 });
      }
    });
  });
  const order = (key: string): number => GROUPS.findIndex((g) => key.startsWith(`${g.name}:`));
  return [...sums]
    .sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0]))
    .map(([group, v]) => {
      const kept = v.k / v.n;
      return { group, offers: v.n, predicted: (100 * v.p) / v.n, kept: 100 * kept, se: 100 * Math.sqrt((kept * (1 - kept)) / v.n) };
    });
}

export function sampleOf(from: number[], n: number, seed: number): number[] {
  const draw = rng(seed);
  const pool = [...from];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(draw() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, n).sort((a, b) => a - b);
}

export interface Agreement {
  sets: number;
  rerolled: number;
  called: number;
  agree: number;
}
export function rerollAgreement(sets: ProofSet[], calls: (Packed | null)[], picks: number[]): Agreement {
  const out = { sets: picks.length, rerolled: 0, called: 0, agree: 0 };
  for (const i of picks) {
    const called = calls[i]?.[2] === 1;
    if (sets[i].rerolled) out.rerolled++;
    if (called) out.called++;
    if (called === sets[i].rerolled) out.agree++;
  }
  return out;
}
