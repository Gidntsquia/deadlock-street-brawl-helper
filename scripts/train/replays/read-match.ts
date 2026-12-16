import { repairSets, type Purchase, type ShopFacts } from './repair.ts';
import { TICKS_ASSUMED, pairPawns, setsOf, tickRateOf, type DemoRow, type DraftSet, type OutReason } from './pair-pawns.ts';

export { TICKS_ASSUMED, hexU32, pairPawns, setsOf, tickRateOf } from './pair-pawns.ts';
export type { DemoRow, DraftSet, OutReason, PawnSets, RerollMark } from './pair-pawns.ts';

const BADGE_MIN = 70;
const WR_MIN = 0.55;
const WR_GAMES_MIN = 100;
export const HERO_GAMES_MIN = 10;

interface Marks {
  badge: boolean;
  wr: boolean;
}
export function marksOf(badge: number | null | undefined, games: number, wins: number): Marks {
  return { badge: (badge ?? 0) >= BADGE_MIN, wr: games >= WR_GAMES_MIN && wins / games >= WR_MIN };
}
export const isHigh = (m: Marks): boolean => m.badge || m.wr;

export function earlierGames(heroMatches: number[] | undefined, matchId: number): number {
  let n = 0;
  for (const id of heroMatches ?? []) if (id < matchId) n++;
  return n;
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const k = s.length >> 1;
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
};

export type { Purchase, ShopFacts } from './repair.ts';

function offsetOf(paired: { sets: DraftSet[]; items: Purchase[] }[], rate = TICKS_ASSUMED): number | null {
  const xs: number[] = [];
  for (const { sets, items } of paired) {
    const first = new Map<number, number>();
    for (const [t, id] of items) if (!first.has(id) || t < (first.get(id) as number)) first.set(id, t);
    for (const s of sets) {
      const bought = [...new Set(s.o.filter((x) => x && first.has(x)))];
      if (bought.length === 1) xs.push((first.get(bought[0]) as number) - s.t1 / rate);
    }
  }
  return median(xs);
}

const KEPT_AFTER_S = 10;

export function creditSets(sets: DraftSet[], items: Purchase[], offset: number, rate = TICKS_ASSUMED): void {
  const credited = new Map<DraftSet, { id: number; t: number }[]>();
  for (const s of sets) {
    s.credit = 0;
    s.kept = null;
    s.kt = null;
  }
  for (const [t, id] of items) {
    if (!id) continue;
    const open = sets.filter((s) => s.o.includes(id) && t >= s.t0 / rate + offset && t <= s.t1 / rate + offset + KEPT_AFTER_S);
    const to = open.reduce<DraftSet | null>((last, s) => (!last || s.t0 > last.t0 ? s : last), null);
    if (to) credited.set(to, [...(credited.get(to) ?? []), { id, t }]);
  }
  for (const s of sets) {
    const l = credited.get(s) ?? [];
    s.credit = l.length;
    const ids = [...new Set(l.map((x) => x.id))];
    if (ids.length === 1) {
      s.kept = ids[0];
      s.kt = Math.min(...l.map((x) => x.t));
    }
  }
}

export function markRerolls(sets: DraftSet[]): void {
  const key = (o: number[]): string => [...o].sort((a, b) => a - b).join();
  for (let i = 0; i < sets.length; i++) {
    const a = sets[i];
    const b = sets[i + 1];
    a.rer = b && a.credit === 0 && a.r === b.r && b.rr === a.rr && key(a.o) !== key(b.o) ? 'yes' : 'no';
  }
}

const PURCHASE_GAP_S = 25;
const ROUNDS_MAX = 5;

export function clustersOf(times: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const t of [...times].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && t - last[1] <= PURCHASE_GAP_S) last[1] = t;
    else out.push([t, t]);
  }
  return out;
}

function clusterAt(clusters: [number, number][], t: number): number | null {
  let best: number | null = null;
  let dist = Infinity;
  clusters.forEach(([a, b], k) => {
    const d = t < a ? a - t : t > b ? t - b : 0;
    if (d < dist) {
      dist = d;
      best = k + 1;
    }
  });
  return dist <= PURCHASE_GAP_S ? best : null;
}

function roundsOf(sets: DraftSet[], items: Purchase[], draftable: (id: number) => boolean, offset: number, rate = TICKS_ASSUMED): number {
  const clusters = clustersOf(items.filter((i) => draftable(i[1])).map((i) => i[0]));
  for (const s of sets) s.round = s.kt === null ? null : clusterAt(clusters, s.kt);
  for (const s of sets) {
    if (s.round !== null) continue;
    const near = sets
      .filter((x) => x !== s && x.r === s.r && x.kt !== null && x.round !== null)
      .sort((a, b) => Math.abs(a.t0 - s.t0) - Math.abs(b.t0 - s.t0))[0];
    s.round = near ? near.round : clusterAt(clusters, s.t1 / rate + offset);
  }
  return clusters.length;
}

export interface MetaPlayer {
  acc: number;
  hero: number;
  team: number;
  slot: number;
  items: Purchase[];
}

export interface DraftPlayer {
  acc: number;
  hero: number;
  team: number;
  won: boolean;
  badge: number | null;
  games: number;
  wins: number;
  earlier: number;
  marks: Marks;
  high: boolean;
  qual: boolean;
  pawn: number | null;
  out: OutReason | null;
  rounds: number;
  items: Purchase[];
  sets: DraftSet[];
}

export interface DraftMatch {
  m: number;
  t: number;
  dur: number;
  win: number;
  tickRate: number;
  tickAssumed: boolean;
  offset: number | null;
  players: DraftPlayer[];
}

interface PlayerFacts {
  badge: number | null;
  games: number;
  wins: number;
  earlier: number;
}

export function readMatch(
  match: { m: number; t: number; dur: number; win: number },
  players: MetaPlayer[],
  rows: DemoRow[],
  facts: (p: MetaPlayer) => PlayerFacts,
  g: ShopFacts,
): DraftMatch {
  const tick = tickRateOf(rows);
  const pawns = setsOf(rows, tick.rate);
  const { pawnOf, why } = pairPawns(
    pawns,
    players.map((p) => p.items.map((i) => i[1])),
  );
  const offset = offsetOf(
    [...pawnOf].map(([k, ps]) => ({ sets: ps.sets, items: players[k].items })),
    tick.rate,
  );
  return {
    ...match,
    tickRate: tick.rate,
    tickAssumed: tick.assumed,
    offset,
    players: players.map((p, k) => {
      const f = facts(p);
      const marks = marksOf(f.badge, f.games, f.wins);
      const high = isHigh(marks);
      const ps = pawnOf.get(k);
      const sets = ps?.sets ?? [];
      let out: OutReason | null = ps ? null : (why.get(k) ?? 'no pawn');
      let rounds = 0;
      if (ps && offset === null) out = 'no game time';
      if (ps && offset !== null) {
        creditSets(sets, p.items, offset, tick.rate);
        roundsOf(sets, p.items, g.draftable, offset, tick.rate);
        repairSets(sets, p.items, (t) => t / tick.rate + offset, KEPT_AFTER_S, g);
        markRerolls(sets);
        rounds = roundsOf(sets, p.items, g.draftable, offset, tick.rate);
        if (rounds > ROUNDS_MAX) out = 'over 5 rounds';
      }
      return {
        acc: p.acc,
        hero: p.hero,
        team: p.team,
        won: p.team === match.win,
        badge: f.badge,
        games: f.games,
        wins: f.wins,
        earlier: f.earlier,
        marks,
        high,
        qual: high && f.earlier >= HERO_GAMES_MIN,
        pawn: ps?.pawn ?? null,
        out,
        rounds,
        items: p.items,
        sets,
      };
    }),
  };
}

export function rankMatches(counts: { m: number; q: number }[]): { m: number; q: number }[] {
  return [...counts].sort((a, b) => b.q - a.q || b.m - a.m);
}

export async function boundedOrder(
  bounds: { m: number; lo: number; hi: number }[],
  n: number,
  exactOf: (ms: number[]) => Promise<number[]>,
  batch = 3000,
): Promise<{ list: { m: number; q: number }[]; read: number }> {
  const los = bounds.map((b) => b.lo).sort((a, b) => b - a);
  const floor = los[Math.min(n, los.length) - 1] ?? 0;
  const todo = [...bounds].sort((a, b) => b.hi - a.hi || b.m - a.m);
  const done: { m: number; q: number }[] = [];
  let i = 0;
  while (i < todo.length) {
    const best = rankMatches(done);
    const bar = Math.max(floor, best.length >= n ? best[n - 1].q : -1);
    if (todo[i].hi < bar) break;
    const part = todo.slice(i, i + batch);
    i += part.length;
    const qs = await exactOf(part.map((b) => b.m));
    part.forEach((b, k) => done.push({ m: b.m, q: qs[k] }));
  }
  return { list: rankMatches(done).slice(0, n), read: done.length };
}

export function waitBeforePost(posted: number[], now: number, perHour = 200, gap = 18500): number {
  const hour = 3600_000;
  const recent = posted.filter((t) => t > now - hour).sort((a, b) => a - b);
  let wait = 0;
  if (recent.length) wait = Math.max(wait, recent[recent.length - 1] + gap - now);
  if (recent.length >= perHour) wait = Math.max(wait, recent[recent.length - perHour] + hour - now);
  return Math.max(0, wait);
}
