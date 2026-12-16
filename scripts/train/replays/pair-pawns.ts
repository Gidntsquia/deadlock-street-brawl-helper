export const TICKS_ASSUMED = 64;
const NO_DRAFT = 0xffffffff;

export function hexU32(v: string | number | null | undefined): number {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'number') return v >>> 0;
  const s = v.padEnd(8, '0');
  return parseInt(s.slice(6, 8) + s.slice(4, 6) + s.slice(2, 4) + s.slice(0, 2), 16) >>> 0;
}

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

export interface DraftSet {
  r: number;
  rr: number;
  id: number;
  o: number[];
  rare: boolean[];
  ub: number[];
  t0: number;
  t1: number;
  s: number;
  z: boolean;
  choice: number;
  round: number | null;
  credit: number;
  kept: number | null;
  kt: number | null;
  rer: RerollMark;
  fix?: 'bought' | 'part' | 'filled';
  bonus?: number[];
  bad?: 'zero slot' | 'tier spread';
}

export interface PawnSets {
  pawn: number;
  sets: DraftSet[];
}

const allZero = (ids: number[]): boolean => ids.every((x) => x === 0);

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

const ROUND_GAP_S = 40;

interface PawnRound {
  start: number;
  rows: DemoRow[];
}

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

const PAIR_MIN = 3;

export type OutReason = 'no pawn' | 'pawn under 3' | 'pawn two ways' | 'no game time' | 'over 5 rounds';

function sharedCounts(pawns: PawnSets[], playerItems: number[][]): number[][] {
  return pawns.map((p) => {
    const opts = new Set(p.sets.flatMap((s) => s.o).filter((x) => x));
    return playerItems.map((items) => {
      const own = new Set(items);
      return [...opts].filter((id) => own.has(id)).length;
    });
  });
}

const NEG = -Infinity;
const free = (mask: number, k: number, count: number): boolean => !(mask & (1 << k)) && count > 0;

function bestBefore(n: number[][], K: number): number[][] {
  const M = 1 << K;
  const fwd = Array.from({ length: n.length + 1 }, () => new Array<number>(M).fill(NEG));
  fwd[0][0] = 0;
  for (let i = 0; i < n.length; i++)
    for (let mask = 0; mask < M; mask++) {
      const f = fwd[i][mask];
      if (f === NEG) continue;
      fwd[i + 1][mask] = Math.max(fwd[i + 1][mask], f);
      for (let k = 0; k < K; k++) if (free(mask, k, n[i][k])) fwd[i + 1][mask | (1 << k)] = Math.max(fwd[i + 1][mask | (1 << k)], f + n[i][k]);
    }
  return fwd;
}

function bestAfter(n: number[][], K: number): number[][] {
  const M = 1 << K;
  const bwd = Array.from({ length: n.length + 1 }, () => new Array<number>(M).fill(0));
  for (let i = n.length - 1; i >= 0; i--)
    for (let mask = 0; mask < M; mask++) {
      let b = bwd[i + 1][mask];
      for (let k = 0; k < K; k++) if (free(mask, k, n[i][k])) b = Math.max(b, n[i][k] + bwd[i + 1][mask | (1 << k)]);
      bwd[i][mask] = b;
    }
  return bwd;
}

function totalsByPlayer(counts: number[], before: number[], after: number[]): { k: number; total: number }[] {
  const best = (k: number): number => {
    let v = NEG;
    for (let mask = 0; mask < before.length; mask++) {
      if (before[mask] === NEG) continue;
      if (k < 0) v = Math.max(v, before[mask] + after[mask]);
      else if (!(mask & (1 << k))) v = Math.max(v, before[mask] + counts[k] + after[mask | (1 << k)]);
    }
    return v;
  };
  return [-1, ...counts.map((_, k) => k).filter((k) => counts[k] !== 0)].map((k) => ({ k, total: best(k) }));
}

export function pairPawns(pawns: PawnSets[], playerItems: number[][]): { pawnOf: Map<number, PawnSets>; why: Map<number, OutReason> } {
  const K = playerItems.length;
  const n = sharedCounts(pawns, playerItems);
  const fwd = bestBefore(n, K);
  const bwd = bestAfter(n, K);
  const best = bwd[0][0];
  const pawnOf = new Map<number, PawnSets>();
  const why = new Map<number, OutReason>();
  pawns.forEach((pawn, i) => {
    const ways = totalsByPlayer(n[i], fwd[i], bwd[i + 1])
      .filter((w) => w.total === best)
      .map((w) => w.k);
    const players = ways.filter((k) => k >= 0);
    if (ways.length > 1) for (const k of players) if (!why.has(k)) why.set(k, 'pawn two ways');
    if (ways.length !== 1 || !players.length) return;
    if (n[i][players[0]] < PAIR_MIN) why.set(players[0], 'pawn under 3');
    else pawnOf.set(players[0], pawn);
  });
  for (const k of pawnOf.keys()) why.delete(k);
  return { pawnOf, why };
}
