import { readFileSync } from 'node:fs';
import { DUEL_VALUES, type DuelFile } from '../duel-values.ts';
import type { RoundMatch } from './build.ts';
import { eachMatch, windowOf, type Window } from './read.ts';

export const ROUNDS = 5;
export const TEAM = 4;
export const SEATS = 2 * TEAM;
const NEVER = ROUNDS + 1;

export interface Axes {
  heroes: number[];
  items: number[];
  heroAt: Map<number, number>;
  itemAt: Map<number, number>;
  duel: Float64Array;
  duelEnhanced: Float64Array;
}
export interface RoundSet {
  matches: number;
  id: Float64Array;
  rounds: Uint8Array;
  won: Uint8Array;
  hero: Uint8Array;
  account: Int32Array;
  itemStart: Int32Array;
  item: Uint8Array;
  span: Uint8Array;
}

export function axesOf(file: DuelFile = JSON.parse(readFileSync(DUEL_VALUES, 'utf8')) as DuelFile): Axes {
  const heroes = Object.keys(file.heroes)
    .map(Number)
    .sort((a, b) => a - b);
  const items = file.items;
  const n = items.length;
  const duel = new Float64Array(heroes.length * n);
  const duelEnhanced = new Float64Array(n);
  heroes.forEach((h, k) => {
    const row = file.heroes[String(h)];
    for (let i = 0; i < n; i++) {
      duel[k * n + i] = row.plain[i];
      duelEnhanced[i] += (row.enhanced[i] - row.plain[i]) / heroes.length;
    }
  });
  return { heroes, items, heroAt: new Map(heroes.map((h, k) => [h, k])), itemAt: new Map(items.map((i, k) => [i, k])), duel, duelEnhanced };
}

export const spanOf = (enhanced: number, from: number, until: number): number => (enhanced << 6) | (from << 3) | Math.min(NEVER, until);
export const spanFrom = (s: number): number => (s >> 3) & 7;
export const spanUntil = (s: number): number => s & 7;
export const spanEnhanced = (s: number): number => s >> 6;

type Buffer = Uint8Array | Int32Array | Float64Array;
class Grown<T extends Buffer> {
  n = 0;
  constructor(private at: T) {}
  push(v: number): void {
    if (this.n === this.at.length) {
      const next = new (this.at.constructor as new (n: number) => T)(this.at.length * 2);
      next.set(this.at);
      this.at = next;
    }
    this.at[this.n++] = v;
  }
  done(): T {
    return this.at.slice(0, this.n) as T;
  }
}
const START = 1 << 16;

class Grower {
  hero = new Grown(new Uint8Array(START));
  account = new Grown(new Int32Array(START));
  id = new Grown(new Float64Array(START));
  rounds = new Grown(new Uint8Array(START));
  won = new Grown(new Uint8Array(START));
  itemStart = new Grown(new Int32Array(START));
  item = new Grown(new Uint8Array(START));
  span = new Grown(new Uint8Array(START));
  constructor() {
    this.itemStart.push(0);
  }
  add(d: RoundMatch, ax: Axes, accountAt: (a: number) => number): void {
    const seats = [...d.p].sort((a, b) => a.team - b.team);
    if (seats.some((p) => !ax.heroAt.has(p.h))) return;
    this.id.push(d.m);
    this.rounds.push(d.w.length);
    this.won.push(d.w.reduce((bits, w, k) => bits | (w << k), 0));
    for (const p of seats) {
      this.hero.push(ax.heroAt.get(p.h) as number);
      this.account.push(accountAt(p.a));
      for (const [id, enhanced, from, until] of p.items) {
        const at = ax.itemAt.get(id);
        if (at === undefined) continue;
        this.item.push(at);
        this.span.push(spanOf(enhanced, from, until));
      }
      this.itemStart.push(this.item.n);
    }
  }
  done(): RoundSet {
    return {
      matches: this.id.n,
      id: this.id.done(),
      rounds: this.rounds.done(),
      won: this.won.done(),
      hero: this.hero.done(),
      account: this.account.done(),
      itemStart: this.itemStart.done(),
      item: this.item.done(),
      span: this.span.done(),
    };
  }
}

export function roundSetOf(ds: RoundMatch[], ax: Axes, accountAt: (a: number) => number): RoundSet {
  const grow = new Grower();
  for (const d of ds) grow.add(d, ax, accountAt);
  return grow.done();
}

export interface Windows {
  sets: Record<Window, RoundSet>;
  accounts: number;
  leftOut: number;
}
export async function readWindows(ax: Axes, leaveOut: Set<number>): Promise<Windows> {
  const grow: Record<Window, Grower> = { fit: new Grower(), tune: new Grower(), held: new Grower() };
  const accounts = new Map<number, number>();
  let leftOut = 0;
  const accountAt = (a: number): number => {
    let at = accounts.get(a);
    if (at === undefined) accounts.set(a, (at = accounts.size));
    return at;
  };
  await eachMatch((d) => {
    const win = windowOf(d);
    if (!win) return;
    if (win === 'fit' && leaveOut.has(d.m)) {
      leftOut++;
      return;
    }
    grow[win].add(d, ax, accountAt);
  });
  return { sets: { fit: grow.fit.done(), tune: grow.tune.done(), held: grow.held.done() }, accounts: accounts.size, leftOut };
}
