// Pure parts of the high-elo drafts: the marks, the demo rows read into sets, each pawn paired with its player (plan R10),
// game time (R11), the kept card (R12), choice and round (R13), the re-roll mark (R14) and the time to pick. No network
// here; scripts/train/drafts-fetch.ts fetches, scripts/train/drafts-read.ts rebuilds the drafts file from the caches and
// scripts/train/yardstick.ts measures.

/** R1: badge 70 or more from /v1/players/rank. */
export const BADGE_MIN = 70;
/** R1: or a Street Brawl win rate of 55% or more over 100 or more games. */
export const WR_MIN = 0.55;
export const WR_GAMES_MIN = 100;
/** R2: 10 or more earlier Street Brawl games on the hero. */
export const HERO_GAMES_MIN = 10;
/** R7: ticks per second when the result has no tick-rate column. */
export const TICKS_ASSUMED = 64;
/** The id a pawn shows while no draft is open. */
export const NO_DRAFT = 0xffffffff;

export interface Marks {
  badge: boolean;
  wr: boolean;
}
export function marksOf(badge: number | null | undefined, games: number, wins: number): Marks {
  return { badge: (badge ?? 0) >= BADGE_MIN, wr: games >= WR_GAMES_MIN && wins / games >= WR_MIN };
}
export const isHigh = (m: Marks): boolean => m.badge || m.wr;

/** R2: Street Brawl match ids on the hero below this match's id. */
export function earlierGames(heroMatches: number[] | undefined, matchId: number): number {
  let n = 0;
  for (const id of heroMatches ?? []) if (id < matchId) n++;
  return n;
}

/** A little-endian hex string from the demo (`4f91272900000000`) as uint32. Numbers pass through. */
export function hexU32(v: string | number | null | undefined): number {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'number') return v >>> 0;
  const s = v.padEnd(8, '0');
  return parseInt(s.slice(6, 8) + s.slice(4, 6) + s.slice(2, 4) + s.slice(0, 2), 16) >>> 0;
}

/** One row of the research file's demo query. */
export interface DemoRow {
  entity_index: number;
  id: string | number;
  dr?: number;
  dt?: number;
  rr: number;
  rt?: number;
  items: (string | number)[];
  drafted?: boolean[];
  rare: boolean[];
  ub: (string | number)[];
  al?: number[];
  t0: number;
  t1: number;
  [k: string]: unknown;
}

export type RerollMark = 'yes' | 'no';

/** One offered set of one pawn, with the marks of plan R10 to R14 filled in by `readMatch`. */
export interface DraftSet {
  /** Round of the replay (a pawn's draft rows run tick after tick inside a round), 1 first, shared by all pawns. */
  r: number;
  rr: number;
  id: number;
  /** The three item ids (0 = an empty slot). */
  o: number[];
  rare: boolean[];
  ub: number[];
  t0: number;
  t1: number;
  /** Seconds on screen: (t1 - t0) / ticks per second. */
  s: number;
  /** The set's options went to zero under the same id after it (the game clearing a set once a card is taken). */
  z: boolean;
  /** R13: choice in the round, 4 - rr (the zero-id rr 3 set, an unscored choice 1, is not kept as a set). */
  choice: number;
  /** R13: the game round, the cluster of the player's draftable purchases that holds the kept purchase; null when unknown. */
  round: number | null;
  /** R12: purchases credited to the set (an option bought in its window). */
  credit: number;
  /** R12: the kept card, or null (`kept unknown`) when no option or two or more were bought in its window. */
  kept: number | null;
  /** R12: game time of the kept purchase. */
  kt: number | null;
  /** R14. */
  rer: RerollMark;
}

/** Rows of one pawn, in tick order. */
export interface PawnSets {
  pawn: number;
  sets: DraftSet[];
}

const allZero = (ids: number[]): boolean => ids.every((x) => x === 0);

/** R7: a tick-rate column of the result, if one exists. */
export function tickRateOf(rows: DemoRow[]): { rate: number; assumed: boolean } {
  for (const r of rows) {
    for (const [k, v] of Object.entries(r)) {
      if (/tick_?rate|ticks_?per_?s|tickrate|m_flTickInterval/i.test(k) && typeof v === 'number' && v > 0) {
        return { rate: /interval/i.test(k) ? 1 / v : v, assumed: false };
      }
    }
  }
  return { rate: TICKS_ASSUMED, assumed: true };
}

/**
 * The demo rows read into sets: per pawn, rows with the no-draft id or three ids of 0 are left out, rows of the same
 * set id and options are one set, a set's rows of zero ids under the same id after it mark it `z`. Replay rounds: a pawn's
 * rows run tick after tick inside a round; a gap starts a new one when rr goes back up (a round opens at rr 3 and counts
 * down) or lasts over ROUND_GAP_S, and round starts within 10 s across pawns are one round. On the 546 fetched replays,
 * gaps where rr did not go up lasted 17 s at most (the replay drops a pawn's draft for a few seconds, often at a 60 s mark)
 * and a new round's rr went up after 12 s or more. The game round of a set comes from purchases (`roundsOf`), not from here.
 */
export const ROUND_GAP_S = 40;

export function setsOf(rows: DemoRow[], rate = TICKS_ASSUMED): PawnSets[] {
  const byPawn = new Map<number, DemoRow[]>();
  for (const r of rows) {
    const list = byPawn.get(r.entity_index) ?? [];
    list.push(r);
    byPawn.set(r.entity_index, list);
  }
  const pawnRounds = new Map<number, { start: number; rows: DemoRow[] }[]>();
  for (const [pawn, list] of byPawn) {
    const draft = list.filter((r) => hexU32(r.id) !== NO_DRAFT).sort((a, b) => a.t0 - b.t0);
    const rounds: { start: number; rows: DemoRow[] }[] = [];
    let lastEnd = -Infinity;
    let lastRr = Infinity;
    for (const r of draft) {
      const gap = r.t0 - lastEnd;
      if (!rounds.length || (gap > 1 && (r.rr > lastRr || gap > ROUND_GAP_S * rate))) rounds.push({ start: r.t0, rows: [] });
      rounds[rounds.length - 1].rows.push(r);
      lastEnd = Math.max(lastEnd, r.t1);
      lastRr = r.rr;
    }
    pawnRounds.set(pawn, rounds);
  }
  const starts = [...pawnRounds.values()].flatMap((rs) => rs.map((x) => x.start)).sort((a, b) => a - b);
  const clusters: number[] = [];
  for (const s of starts) if (!clusters.length || s - clusters[clusters.length - 1] > rate * 10) clusters.push(s);
  const roundOf = (start: number): number => {
    let k = 0;
    for (let i = 0; i < clusters.length; i++) if (clusters[i] <= start) k = i;
    return k + 1;
  };
  const out: PawnSets[] = [];
  for (const [pawn, rounds] of [...pawnRounds].sort((a, b) => a[0] - b[0])) {
    const sets: DraftSet[] = [];
    for (const round of rounds) {
      const r = roundOf(round.start);
      for (const row of round.rows) {
        const o = (row.items ?? []).map(hexU32);
        const id = hexU32(row.id);
        if (o.length === 0) continue;
        const prev = sets.find((s) => s.r === r && s.id === id && !allZero(s.o));
        if (allZero(o)) {
          if (prev && row.t0 >= prev.t1) prev.z = true;
          continue;
        }
        if (prev && prev.o.join() === o.join()) {
          prev.t0 = Math.min(prev.t0, row.t0);
          prev.t1 = Math.max(prev.t1, row.t1);
          prev.s = (prev.t1 - prev.t0) / rate;
          continue;
        }
        sets.push({
          r,
          rr: row.rr,
          id,
          o,
          rare: (row.rare ?? []).map(Boolean),
          ub: (row.ub ?? []).map(hexU32),
          t0: row.t0,
          t1: row.t1,
          s: (row.t1 - row.t0) / rate,
          z: false,
          choice: Math.min(3, Math.max(1, 4 - row.rr)),
          round: null,
          credit: 0,
          kept: null,
          kt: null,
          rer: 'no',
        });
      }
    }
    sets.sort((a, b) => a.t0 - b.t0);
    out.push({ pawn, sets });
  }
  return out;
}

/** R10: a pawn pairs with a player only on 3 or more distinct option ids bought. */
export const PAIR_MIN = 3;

export type OutReason = 'no pawn' | 'pawn under 3' | 'pawn two ways' | 'no game time' | 'over 5 rounds';

/**
 * R10: pawns and players paired by the assignment (one pawn per player) that matches the most distinct pawn option ids to
 * the players' purchases in all. A pawn whose player differs between best assignments (or is none in one of them), or
 * whose player holds under PAIR_MIN of its option ids, is left out. Returns each paired player's pawn, and why each other
 * player has none.
 */
export function pairPawns(pawns: PawnSets[], playerItems: number[][]): { pawnOf: Map<number, PawnSets>; why: Map<number, OutReason> } {
  const P = pawns.length;
  const K = playerItems.length;
  const n = pawns.map((p) => {
    const opts = new Set(p.sets.flatMap((s) => s.o).filter((x) => x));
    return playerItems.map((items) => {
      const own = new Set(items);
      let c = 0;
      for (const id of opts) if (own.has(id)) c++;
      return c;
    });
  });
  const M = 1 << K;
  const NEG = -Infinity;
  // fwd[i][mask]: the most ids matched by pawns before i using exactly the players in mask; bwd[i][mask]: by pawns from i on, players in mask taken
  const fwd = Array.from({ length: P + 1 }, () => new Array<number>(M).fill(NEG));
  const bwd = Array.from({ length: P + 1 }, () => new Array<number>(M).fill(0));
  fwd[0][0] = 0;
  for (let i = 0; i < P; i++)
    for (let mask = 0; mask < M; mask++) {
      const f = fwd[i][mask];
      if (f === NEG) continue;
      if (f > fwd[i + 1][mask]) fwd[i + 1][mask] = f;
      for (let k = 0; k < K; k++) {
        if (mask & (1 << k) || n[i][k] === 0) continue;
        const v = f + n[i][k];
        if (v > fwd[i + 1][mask | (1 << k)]) fwd[i + 1][mask | (1 << k)] = v;
      }
    }
  for (let i = P - 1; i >= 0; i--)
    for (let mask = 0; mask < M; mask++) {
      let b = bwd[i + 1][mask];
      for (let k = 0; k < K; k++) if (!(mask & (1 << k)) && n[i][k] > 0) b = Math.max(b, n[i][k] + bwd[i + 1][mask | (1 << k)]);
      bwd[i][mask] = b;
    }
  const best = bwd[0][0];
  const pawnOf = new Map<number, PawnSets>();
  const why = new Map<number, OutReason>();
  for (let i = 0; i < P; i++) {
    // the best total with pawn i given to no one (-1) or to player k
    const ways: number[] = [];
    let none = NEG;
    for (let mask = 0; mask < M; mask++) if (fwd[i][mask] !== NEG) none = Math.max(none, fwd[i][mask] + bwd[i + 1][mask]);
    if (none === best) ways.push(-1);
    for (let k = 0; k < K; k++) {
      if (n[i][k] === 0) continue;
      let v = NEG;
      for (let mask = 0; mask < M; mask++)
        if (!(mask & (1 << k)) && fwd[i][mask] !== NEG) v = Math.max(v, fwd[i][mask] + n[i][k] + bwd[i + 1][mask | (1 << k)]);
      if (v === best) ways.push(k);
    }
    if (ways.length > 1) {
      for (const k of ways) if (k >= 0 && !why.has(k)) why.set(k, 'pawn two ways');
      continue;
    }
    const k = ways[0];
    if (k === undefined || k < 0) continue;
    if (n[i][k] < PAIR_MIN) why.set(k, 'pawn under 3');
    else pawnOf.set(k, pawns[i]);
  }
  for (const k of pawnOf.keys()) why.delete(k);
  return { pawnOf, why };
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
 * R11: game time = tick / rate + the match's offset, the median over paired sets with exactly one option bought (anywhere
 * in the match) of that option's first purchase time minus the set's last tick / rate.
 */
export function offsetOf(paired: { sets: DraftSet[]; items: Purchase[] }[], rate = TICKS_ASSUMED): number | null {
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

/** R12: a set's window runs from its first tick to this many seconds after its last. */
export const KEPT_AFTER_S = 10;

/**
 * R12 on one player's sets, in place: each purchase of an option inside a set's window (first tick to KEPT_AFTER_S after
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

/** R14 on one player's sets (in tick order), in place: no purchase credited, then the next set of the replay round has other options at the same rr. */
export function markRerolls(sets: DraftSet[]): void {
  const key = (o: number[]): string => [...o].sort((a, b) => a - b).join();
  for (let i = 0; i < sets.length; i++) {
    const a = sets[i];
    const b = sets[i + 1];
    a.rer = b && a.credit === 0 && a.r === b.r && b.rr === a.rr && key(a.o) !== key(b.o) ? 'yes' : 'no';
  }
}

/** R13: a player's draftable purchases split into rounds at gaps over this many seconds. */
export const PURCHASE_GAP_S = 25;
/** R13: a player with more rounds than this is left out. */
export const ROUNDS_MAX = 5;

/** R13: the clusters of a player's draftable purchase times, as [first, last] game times in order. */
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
export function clusterAt(clusters: [number, number][], t: number): number | null {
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
 * R13 on one player's sets, in place: a set's round is the cluster number of its kept purchase. A set with no kept card
 * takes the round of the nearest set of the same replay round that has one, else the cluster near its window's end.
 * Returns the number of clusters.
 */
export function roundsOf(sets: DraftSet[], items: Purchase[], draftable: (id: number) => boolean, offset: number, rate = TICKS_ASSUMED): number {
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
  /** R2: high elo and 10 or more earlier games on this hero. */
  qual: boolean;
  pawn: number | null;
  /** Why the player's sets are left out (R10, R11, R13); null when they are read. */
  out: OutReason | null;
  /** R13: the clusters of his draftable purchases. */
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
  /** R11: game time = tick / tickRate + offset; null with no paired set of one option bought. */
  offset: number | null;
  players: DraftPlayer[];
}

export interface PlayerFacts {
  badge: number | null;
  games: number;
  wins: number;
  earlier: number;
}

/** The demo rows and metadata of one match read into its line (R10 to R14). */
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

/** R3: matches with the most qualifying players first, the higher match id on a tie. */
export function rankMatches(counts: { m: number; q: number }[]): { m: number; q: number }[] {
  return [...counts].sort((a, b) => b.q - a.q || b.m - a.m);
}

/**
 * R3 without every badge. Each match's qualifying count lies in [lo, hi]; `exactOf` reads badges for a batch and returns
 * the exact counts. Matches are read from the highest hi down, in batches, until the n-th best count so far (or the
 * n-th highest lo, which no exact count falls under) is over the next hi: no match left can enter the first n. Returns
 * the first n by R3's order, and how many matches were read.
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

/** R8: how long to wait before the next demo query so that no hour holds more than `perHour` (and queries are `gap` ms apart). */
export function waitBeforePost(posted: number[], now: number, perHour = 200, gap = 18500): number {
  const hour = 3600_000;
  const recent = posted.filter((t) => t > now - hour).sort((a, b) => a - b);
  let wait = 0;
  if (recent.length) wait = Math.max(wait, recent[recent.length - 1] + gap - now);
  if (recent.length >= perHour) wait = Math.max(wait, recent[recent.length - perHour] + hour - now);
  return Math.max(0, wait);
}
