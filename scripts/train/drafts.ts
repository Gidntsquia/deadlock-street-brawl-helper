// Pure parts of the high-elo drafts (plan R1 to R7): the marks, the demo rows read into sets, each pawn matched to its
// player, the kept card, the re-roll mark and the time to pick. No network here; scripts/train/drafts-fetch.ts fetches
// and scripts/train/yardstick.ts measures.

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

export type RerollMark = 'yes' | 'no' | 'unknown';

/** One offered set of one pawn (R4), with the marks of R5 to R7 filled in by `readMatch`. */
export interface DraftSet {
  /** Round of the match, 1 first, shared by all pawns. */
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
  /** R5: the kept card, or null when none or two or more options are in the player's items. */
  kept: number | null;
  /** R6. */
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
 * The demo rows read into sets (R4): per pawn, rows with the no-draft id or three ids of 0 are left out, rows of the same
 * set id and options are one set, a set's rows of zero ids under the same id after it mark it `z`. Rounds: a pawn's rows
 * run tick after tick inside a round; a gap starts a new one when rr goes back up (a round opens at rr 3 and counts down)
 * or lasts over ROUND_GAP_S, and round starts within 10 s across pawns are one round. On the 546 fetched replays, gaps where
 * rr did not go up lasted 17 s at most (the replay drops a pawn's draft for a few seconds, often at a 60 s mark) and a
 * new round's rr went up after 12 s or more; without the rr rule, such a gap made a round of its own (6 of 500 matches).
 */
export const ROUND_GAP_S = 40;

export function setsOf(rows: DemoRow[], rate = TICKS_ASSUMED): PawnSets[] {
  const byPawn = new Map<number, DemoRow[]>();
  for (const r of rows) {
    const list = byPawn.get(r.entity_index) ?? [];
    list.push(r);
    byPawn.set(r.entity_index, list);
  }
  // per pawn: contiguous blocks of draft rows (any id but the no-draft one) are rounds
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
  // round starts shared across pawns, 10 s apart or more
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
          kept: null,
          rer: 'no',
        });
      }
    }
    sets.sort((a, b) => a.t0 - b.t0);
    out.push({ pawn, sets });
  }
  return out;
}

/** R5: each pawn's player, the one whose items hold the most of its option ids (one pawn per player, most matches first). */
export function matchPawns(pawns: PawnSets[], playerItems: number[][]): Map<number, number> {
  const pairs: { pawn: number; player: number; n: number }[] = [];
  for (const p of pawns) {
    const opts = new Set(p.sets.flatMap((s) => s.o).filter((x) => x));
    playerItems.forEach((items, player) => {
      const own = new Set(items);
      let n = 0;
      for (const id of opts) if (own.has(id)) n++;
      if (n) pairs.push({ pawn: p.pawn, player, n });
    });
  }
  pairs.sort((a, b) => b.n - a.n || a.pawn - b.pawn || a.player - b.player);
  const out = new Map<number, number>();
  const taken = new Set<number>();
  for (const x of pairs) {
    if (out.has(x.pawn) || taken.has(x.player)) continue;
    out.set(x.pawn, x.player);
    taken.add(x.player);
  }
  return out;
}

/** R5: the option found in the player's items, or null with none or two or more found. */
export function keptOf(options: number[], items: Set<number>): number | null {
  const found = options.filter((x) => x && items.has(x));
  return found.length === 1 ? found[0] : null;
}

/** R6: rounds that hold more than this many `rerolled` sets have all their sets marked `unknown`. */
export const REROLLS_MAX = 2;

/** R5 and R6 on one pawn's sets, in place: the kept card, then `rerolled` for a set followed by a new id at the same rr none of whose options the player holds. */
export function markSets(sets: DraftSet[], items: Set<number>): void {
  for (const s of sets) {
    s.kept = keptOf(s.o, items);
    s.rer = 'no';
  }
  for (let i = 0; i + 1 < sets.length; i++) {
    const a = sets[i];
    const b = sets[i + 1];
    if (a.r !== b.r) continue;
    if (b.id !== a.id && b.rr === a.rr && !a.o.some((x) => x && items.has(x))) a.rer = 'yes';
  }
  const byRound = new Map<number, DraftSet[]>();
  for (const s of sets) byRound.set(s.r, [...(byRound.get(s.r) ?? []), s]);
  for (const list of byRound.values()) {
    if (list.filter((s) => s.rer === 'yes').length > REROLLS_MAX) for (const s of list) s.rer = 'unknown';
  }
}

/** A metadata player as the fetch keeps it. */
export interface MetaPlayer {
  acc: number;
  hero: number;
  team: number;
  slot: number;
  /** Items as [game_time_s, item_id, sold_time_s, upgrade bits (upgrade_info >>> 16; 3 = enhanced)]. */
  items: [number, number, number, number][];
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
  items: [number, number, number, number][];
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
  players: DraftPlayer[];
}

export interface PlayerFacts {
  badge: number | null;
  games: number;
  wins: number;
  earlier: number;
}

/** The demo rows and metadata of one match read into its line (R4 to R7). */
export function readMatch(
  match: { m: number; t: number; dur: number; win: number },
  players: MetaPlayer[],
  rows: DemoRow[],
  facts: (p: MetaPlayer) => PlayerFacts,
): DraftMatch {
  const tick = tickRateOf(rows);
  const pawns = setsOf(rows, tick.rate);
  const owner = matchPawns(
    pawns,
    players.map((p) => p.items.map((i) => i[1])),
  );
  const byPlayer = new Map<number, PawnSets>();
  for (const p of pawns) {
    const k = owner.get(p.pawn);
    if (k !== undefined) byPlayer.set(k, p);
  }
  return {
    ...match,
    tickRate: tick.rate,
    tickAssumed: tick.assumed,
    players: players.map((p, k) => {
      const f = facts(p);
      const marks = marksOf(f.badge, f.games, f.wins);
      const high = isHigh(marks);
      const ps = byPlayer.get(k);
      const sets = ps?.sets ?? [];
      markSets(sets, new Set(p.items.map((i) => i[1])));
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
