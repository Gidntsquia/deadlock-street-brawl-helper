import type { Scored } from './model.ts';

export interface Gap {
  mean: number;
  se: number;
}
export function meanLoss(s: Scored): number {
  let loss = 0;
  let rounds = 0;
  for (let m = 0; m < s.loss.length; m++) {
    loss += s.loss[m];
    rounds += s.rounds[m];
  }
  return rounds ? loss / rounds : 0;
}
export function pairedGap(a: Scored, b: Scored): Gap {
  const n = a.loss.length;
  let rounds = 0;
  let sum = 0;
  for (let m = 0; m < n; m++) {
    rounds += a.rounds[m];
    sum += a.loss[m] - b.loss[m];
  }
  if (!rounds || n < 2) return { mean: 0, se: 0 };
  const mean = sum / rounds;
  let sq = 0;
  for (let m = 0; m < n; m++) sq += (a.loss[m] - b.loss[m] - mean * a.rounds[m]) ** 2;
  return { mean, se: Math.sqrt((sq * n) / (n - 1)) / rounds };
}
export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length ? (s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2) : 0;
}
export function quantile(sorted: number[], q: number): number {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0;
}
export interface Bin {
  from: number;
  to: number;
  rounds: number;
  predicted: number;
  won: number;
}
export function calibration(s: Scored, bins = 10): Bin[] {
  const order = Array.from(s.p.keys()).sort((a, b) => s.p[a] - s.p[b]);
  const out: Bin[] = [];
  for (let b = 0; b < bins; b++) {
    const part = order.slice(Math.floor((b * order.length) / bins), Math.floor(((b + 1) * order.length) / bins));
    if (!part.length) continue;
    let p = 0;
    let y = 0;
    for (const k of part) {
      p += s.p[k];
      y += s.y[k];
    }
    out.push({ from: s.p[part[0]], to: s.p[part[part.length - 1]], rounds: part.length, predicted: p / part.length, won: y / part.length });
  }
  return out;
}
export function slopeOf(points: { x: number; y: number; w: number }[]): number {
  let w = 0;
  let x = 0;
  let y = 0;
  for (const p of points) {
    w += p.w;
    x += p.w * p.x;
    y += p.w * p.y;
  }
  if (!w) return 0;
  let xy = 0;
  let xx = 0;
  for (const p of points) {
    xy += p.w * (p.x - x / w) * (p.y - y / w);
    xx += p.w * (p.x - x / w) ** 2;
  }
  return xx ? xy / xx : 0;
}
