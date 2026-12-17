import type { ItemInfo } from '../../src/draft/core/fit-table.ts';

export const HOLD_SHARE = 0.2;
export const MAX_ITER = 5000;
export function infoOf(items: { id: number; item_tier: number; item_slot_type: string }[]): ItemInfo {
  const m = new Map(items.map((i) => [i.id, { tier: i.item_tier, slot: i.item_slot_type }]));
  return (id) => m.get(id) ?? null;
}

interface Spread {
  hero: number;
  cards: { key: string; inputs: number[] }[];
}
export function spreadOf(sets: Spread[], nx: number): { mean: number[]; sd: number[] } {
  const mean = new Array<number>(nx).fill(0);
  const sd = new Array<number>(nx).fill(0);
  let n = 0;
  for (const s of sets)
    for (const c of s.cards) {
      n++;
      for (let j = 0; j < nx; j++) mean[j] += c.inputs[j];
    }
  for (let j = 0; j < nx; j++) mean[j] /= Math.max(1, n);
  for (const s of sets) for (const c of s.cards) for (let j = 0; j < nx; j++) sd[j] += (c.inputs[j] - mean[j]) ** 2;
  for (let j = 0; j < nx; j++) sd[j] = Math.sqrt(sd[j] / Math.max(1, n));
  return { mean, sd };
}
export function cardIndexes(sets: Spread[]): { hc: Map<string, number>; cd: Map<string, number> } {
  const hc = new Map<string, number>();
  const cd = new Map<string, number>();
  for (const s of sets)
    for (const c of s.cards) {
      const k = `${s.hero}|${c.key}`;
      if (!hc.has(k)) hc.set(k, hc.size);
      if (!cd.has(c.key)) cd.set(c.key, cd.size);
    }
  return { hc, cd };
}

interface LossSets {
  flat: { kept: number; at: Int32Array[]; z: Float64Array[] }[];
  nx: number;
  ow: number;
  l2: number;
}
export function logitLoss(x: Float64Array, g: Float64Array, { flat, nx, ow, l2 }: LossSets): number {
  let f = 0;
  for (let i = 0; i < x.length; i++) {
    f += (l2 / 2) * x[i] * x[i];
    g[i] = l2 * x[i];
  }
  const u = [0, 0, 0, 0];
  for (const s of flat) {
    const k = s.at.length;
    let top = -Infinity;
    for (let c = 0; c < k; c++) {
      let v = 0;
      const a = s.at[c];
      for (let i = 0; i < a.length; i++) v += x[a[i]];
      const z = s.z[c];
      for (let j = 0; j < nx; j++) v += x[ow + j] * z[j];
      u[c] = v;
      if (v > top) top = v;
    }
    let sum = 0;
    for (let c = 0; c < k; c++) sum += Math.exp(u[c] - top);
    f -= u[s.kept] - top - Math.log(sum);
    for (let c = 0; c < k; c++) {
      const d = Math.exp(u[c] - top) / sum - (c === s.kept ? 1 : 0);
      const a = s.at[c];
      for (let i = 0; i < a.length; i++) g[a[i]] += d;
      const z = s.z[c];
      for (let j = 0; j < nx; j++) g[ow + j] += d * z[j];
    }
  }
  return f;
}

export function tiedTop(u: number[]): number[] {
  const c = u.map((v) => Math.round(v * 100));
  const top = Math.max(...c);
  return c.flatMap((v, i) => (v === top ? [i] : []));
}
