import { roundsOfOrder } from '../../../src/draft/core/pip-plan.ts';
import type { RoundMatch } from './build.ts';
import { eachMatch, windowOf } from './read.ts';

export const WIN_ORDER_MIN = 2500;
const PRIOR_ROUNDS = 20;

interface Tally {
  rounds: number;
  won: number;
}
export interface OrderSum {
  rounds: number[];
  matches: number;
  wins: number;
  played: number;
  lift: number;
}
export interface WinOrder extends OrderSum {
  rate: number;
  full: number;
}

const roundsWon = (d: RoundMatch, team: number): number => d.w.filter((w) => w === team).length;
export const expectedRate = (other: Tally): number => (other.won + PRIOR_ROUNDS / 2) / (other.rounds + PRIOR_ROUNDS);

export class OrderBook {
  private players = new Map<number, Tally>();
  private heroes = new Map<number, { full: number; by: Map<string, OrderSum> }>();
  count(d: RoundMatch): void {
    for (const p of d.p) {
      let t = this.players.get(p.a);
      if (!t) this.players.set(p.a, (t = { rounds: 0, won: 0 }));
      t.rounds += d.w.length;
      t.won += roundsWon(d, p.team);
    }
  }
  add(d: RoundMatch): void {
    for (const p of d.p) {
      const rounds = roundsOfOrder(p.pills);
      const all = this.players.get(p.a);
      if (!rounds || !all) continue;
      let hero = this.heroes.get(p.h);
      if (!hero) this.heroes.set(p.h, (hero = { full: 0, by: new Map() }));
      hero.full++;
      const key = rounds.join('');
      let sum = hero.by.get(key);
      if (!sum) hero.by.set(key, (sum = { rounds, matches: 0, wins: 0, played: 0, lift: 0 }));
      const won = roundsWon(d, p.team);
      sum.matches++;
      sum.wins += 2 * won > d.w.length ? 1 : 0;
      sum.played += d.w.length;
      sum.lift += won - d.w.length * expectedRate({ rounds: all.rounds - d.w.length, won: all.won - won });
    }
  }
  best(hero: number, min = WIN_ORDER_MIN): WinOrder | null {
    const h = this.heroes.get(hero);
    if (!h) return null;
    const ranked = [...h.by.values()]
      .filter((s) => s.matches >= min)
      .map((s) => ({ ...s, rate: Math.round((0.5 + s.lift / s.played) * 1e4) / 1e4, full: h.full }))
      .sort((a, b) => b.rate - a.rate || b.matches - a.matches);
    return ranked[0] ?? null;
  }
}

export async function winOrders(): Promise<OrderBook> {
  const book = new OrderBook();
  await eachMatch((d) => {
    if (windowOf(d) === 'fit') book.count(d);
  });
  await eachMatch((d) => {
    if (windowOf(d) === 'fit') book.add(d);
  });
  return book;
}
