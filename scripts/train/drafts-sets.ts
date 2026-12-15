// The demo rows of one match read into sets per pawn, and the pawns paired with the players by what they bought.
// No network here; drafts.ts reads a whole match, drafts-fetch.ts fetches.

/** Ticks per second when the result has no tick-rate column. */
export const TICKS_ASSUMED = 64;
/** The id a pawn shows while no draft is open. */
const NO_DRAFT = 0xffffffff;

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

/** One offered set of one pawn, with the marks filled in by `readMatch`. */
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
  /** Choice in the round, 4 - rr (the zero-id rr 3 set, an unscored choice 1, is not kept as a set). */
  choice: number;
  /** The game round, the cluster of the player's draftable purchases that holds the kept purchase; null when unknown. */
  round: number | null;
  /** Purchases credited to the set (an option bought in its window). */
  credit: number;
  /** The kept card, or null (`kept unknown`) when no option or two or more were bought in its window. */
  kept: number | null;
  /** Game time of the kept purchase. */
  kt: number | null;
  /** Re-roll mark; see `markRerolls`. */
  rer: RerollMark;
}

/** Rows of one pawn, in tick order. */
export interface PawnSets {
  pawn: number;
  sets: DraftSet[];
}

const allZero = (ids: number[]): boolean => ids.every((x) => x === 0);

/** A tick-rate column of the result, if one exists. */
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
const ROUND_GAP_S = 40;

interface PawnRound {
  start: number;
  rows: DemoRow[];
}

/** One pawn's draft rows cut into replay rounds. */
function roundsOfPawn(list: DemoRow[], rate: number): PawnRound[] {
  const draft = list.filter((r) => hexU32(r.id) !== NO_DRAFT).sort((a, b) => a.t0 - b.t0);
  const rounds: PawnRound[] = [];
  let lastEnd = -Infinity;
  let lastRr = Infinity;
  for (const r of draft) {
    const gap = r.t0 - lastEnd;
    if (!rounds.length || (gap > 1 && (r.rr > lastRr || gap > ROUND_GAP_S * rate))) rounds.push({ start: r.t0, rows: [] });
    rounds[rounds.length - 1].rows.push(r);
    lastEnd = Math.max(lastEnd, r.t1);
    lastRr = r.rr;
  }
  return rounds;
}

/** Adds one demo row to the sets of its replay round: a repeat of the open set widens it, zero ids mark it cleared. */
function addRow(sets: DraftSet[], row: DemoRow, r: number, rate: number): void {
  const o = (row.items ?? []).map(hexU32);
  const id = hexU32(row.id);
  if (o.length === 0) return;
  const prev = sets.find((s) => s.r === r && s.id === id && !allZero(s.o));
  if (allZero(o)) {
    if (prev && row.t0 >= prev.t1) prev.z = true;
    return;
  }
  if (prev && prev.o.join() === o.join()) {
    prev.t0 = Math.min(prev.t0, row.t0);
    prev.t1 = Math.max(prev.t1, row.t1);
    prev.s = (prev.t1 - prev.t0) / rate;
    return;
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

export function setsOf(rows: DemoRow[], rate = TICKS_ASSUMED): PawnSets[] {
  const byPawn = new Map<number, DemoRow[]>();
  for (const r of rows) {
    const list = byPawn.get(r.entity_index) ?? [];
    list.push(r);
    byPawn.set(r.entity_index, list);
  }
  const pawnRounds = new Map<number, PawnRound[]>();
  for (const [pawn, list] of byPawn) pawnRounds.set(pawn, roundsOfPawn(list, rate));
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
    for (const round of rounds) for (const row of round.rows) addRow(sets, row, roundOf(round.start), rate);
    sets.sort((a, b) => a.t0 - b.t0);
    out.push({ pawn, sets });
  }
  return out;
}

/** A pawn pairs with a player only on 3 or more distinct option ids bought. */
const PAIR_MIN = 3;

export type OutReason = 'no pawn' | 'pawn under 3' | 'pawn two ways' | 'no game time' | 'over 5 rounds';

/**
 * Pawns and players paired by the assignment (one pawn per player) that matches the most distinct pawn option ids to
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
