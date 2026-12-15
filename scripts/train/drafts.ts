// The drafts file: marks for high-elo players, the game time of a replay, the kept card, choice and round of each
// set, re-rolls, and the ranking of matches by qualifying players. No network here; drafts-fetch.ts fetches,
// drafts-read.ts rebuilds the drafts file from the caches and yardstick.ts measures.
import { TICKS_ASSUMED, pairPawns, setsOf, tickRateOf, type DemoRow, type DraftSet, type OutReason } from './drafts-sets.ts';

export { TICKS_ASSUMED, hexU32, pairPawns, setsOf, tickRateOf } from './drafts-sets.ts';
export type { DemoRow, DraftSet, OutReason, PawnSets, RerollMark } from './drafts-sets.ts';

/** Badge 70 or more from /v1/players/rank. */
const BADGE_MIN = 70;
/** Or a Street Brawl win rate of 55% or more over 100 or more games. */
const WR_MIN = 0.55;
const WR_GAMES_MIN = 100;
/** 10 or more earlier Street Brawl games on the hero. */
export const HERO_GAMES_MIN = 10;

interface Marks {
  badge: boolean;
  wr: boolean;
}
export function marksOf(badge: number | null | undefined, games: number, wins: number): Marks {
  return { badge: (badge ?? 0) >= BADGE_MIN, wr: games >= WR_GAMES_MIN && wins / games >= WR_MIN };
}
export const isHigh = (m: Marks): boolean => m.badge || m.wr;

/** Street Brawl match ids on the hero below this match's id. */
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

/** A player's purchases as the metadata gives them: [game_time_s, item_id, sold_time_s, upgrade bits]. */
export type Purchase = [number, number, number, number];

/**
 * Game time = tick / rate + the match's offset, the median over paired sets with exactly one option bought (anywhere
 * in the match) of that option's first purchase time minus the set's last tick / rate.
 */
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

/** A set's window runs from its first tick to this many seconds after its last. */
const KEPT_AFTER_S = 10;

/**
 * Marks the kept card on one player's sets, in place: each purchase of an option inside a set's window (first tick to KEPT_AFTER_S after
 * its last, in game time) is credited to that set, to the later-opened set when it lies in two windows. The kept card is
 * the one option credited; none or two or more leave it unknown.
 */
export function creditSets(sets: DraftSet[], items: Purchase[], offset: number, rate = TICKS_ASSUMED): void {
  const credited = new Map<DraftSet, { id: number; t: number }[]>();
  for (const s of sets) {
    s.credit = 0;
    s.kept = null;
    s.kt = null;
  }
  for (const [t, id] of items) {
    if (!id) continue;
    let to: DraftSet | null = null;
    for (const s of sets) {
      if (!s.o.includes(id)) continue;
      if (t < s.t0 / rate + offset || t > s.t1 / rate + offset + KEPT_AFTER_S) continue;
      if (!to || s.t0 > to.t0) to = s;
    }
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

/** Marks re-rolls on one player's sets (in tick order), in place: no purchase credited, then the next set of the replay round has other options at the same rr. */
export function markRerolls(sets: DraftSet[]): void {
  const key = (o: number[]): string => [...o].sort((a, b) => a - b).join();
  for (let i = 0; i < sets.length; i++) {
    const a = sets[i];
    const b = sets[i + 1];
    a.rer = b && a.credit === 0 && a.r === b.r && b.rr === a.rr && key(a.o) !== key(b.o) ? 'yes' : 'no';
  }
}

/** A player's draftable purchases split into rounds at gaps over this many seconds. */
const PURCHASE_GAP_S = 25;
/** A player with more rounds than this is left out. */
const ROUNDS_MAX = 5;

/** The clusters of a player's draftable purchase times, as [first, last] game times in order. */
export function clustersOf(times: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const t of [...times].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && t - last[1] <= PURCHASE_GAP_S) last[1] = t;
    else out.push([t, t]);
  }
  return out;
}

/** The round (1 first) of the cluster holding game time t, else of the nearest cluster within PURCHASE_GAP_S; else null. */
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

/**
 * Numbers the rounds on one player's sets, in place: a set's round is the cluster number of its kept purchase. A set with no kept card
 * takes the round of the nearest set of the same replay round that has one, else the cluster near its window's end.
 * Returns the number of clusters.
 */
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

/** A metadata player as the fetch keeps it. */
export interface MetaPlayer {
  acc: number;
  hero: number;
  team: number;
  slot: number;
  /** Items as [game_time_s, item_id, sold_time_s, upgrade bits (upgrade_info >>> 16; 3 = enhanced)]. */
  items: Purchase[];
}

/** One player of a fetched match, as written to build/train/drafts.jsonl.gz. */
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
  /** High elo and 10 or more earlier games on this hero. */
  qual: boolean;
  pawn: number | null;
  /** Why the player's sets are left out; null when they are read. */
  out: OutReason | null;
  /** The clusters of his draftable purchases. */
  rounds: number;
  items: Purchase[];
  sets: DraftSet[];
}

/** One line of build/train/drafts.jsonl.gz. */
export interface DraftMatch {
  m: number;
  t: number;
  dur: number;
  win: number;
  tickRate: number;
  tickAssumed: boolean;
  /** Game time = tick / tickRate + offset; null with no paired set of one option bought. */
  offset: number | null;
  players: DraftPlayer[];
}

interface PlayerFacts {
  badge: number | null;
  games: number;
  wins: number;
  earlier: number;
}

/** The demo rows and metadata of one match read into its line. */
export function readMatch(
  match: { m: number; t: number; dur: number; win: number },
  players: MetaPlayer[],
  rows: DemoRow[],
  facts: (p: MetaPlayer) => PlayerFacts,
  draftable: (id: number) => boolean,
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
        markRerolls(sets);
        rounds = roundsOf(sets, p.items, draftable, offset, tick.rate);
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

/** Matches with the most qualifying players first, the higher match id on a tie. */
export function rankMatches(counts: { m: number; q: number }[]): { m: number; q: number }[] {
  return [...counts].sort((a, b) => b.q - a.q || b.m - a.m);
}

/**
 * Picks the top matches without every badge. Each match's qualifying count lies in [lo, hi]; `exactOf` reads badges for a batch and returns
 * the exact counts. Matches are read from the highest hi down, in batches, until the n-th best count so far (or the
 * n-th highest lo, which no exact count falls under) is over the next hi: no match left can enter the first n. Returns
 * the first n by the same order, and how many matches were read.
 */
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

/** How long to wait before the next demo query so that no hour holds more than `perHour` (and queries are `gap` ms apart). */
export function waitBeforePost(posted: number[], now: number, perHour = 200, gap = 18500): number {
  const hour = 3600_000;
  const recent = posted.filter((t) => t > now - hour).sort((a, b) => a - b);
  let wait = 0;
  if (recent.length) wait = Math.max(wait, recent[recent.length - 1] + gap - now);
  if (recent.length >= perHour) wait = Math.max(wait, recent[recent.length - perHour] + hour - now);
  return Math.max(0, wait);
}
