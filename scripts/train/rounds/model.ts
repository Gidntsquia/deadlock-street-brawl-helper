import { sigmoid, softplus } from '../lbfgs.ts';
import { ROUNDS, SEATS, spanEnhanced, spanFrom, spanUntil, TEAM, type Axes, type RoundSet } from './data.ts';

export interface Layout {
  heroes: number;
  items: number;
  accounts: number;
  rank: number;
  heroRound: number;
  heroItem: number;
  itemRound: number;
  enhanced: number;
  duel: number;
  score: number;
  player: number;
  heroVec: number;
  itemVec: number;
  size: number;
}
export function layoutOf(ax: Axes, accounts: number, rank = 0): Layout {
  const heroes = ax.heroes.length;
  const items = ax.items.length;
  const heroItem = heroes * ROUNDS;
  const itemRound = heroItem + heroes * items;
  const enhanced = itemRound + items * ROUNDS;
  const duel = enhanced + items;
  const score = duel + 1;
  const player = score + ROUNDS;
  const heroVec = player + accounts;
  const itemVec = heroVec + heroes * rank;
  return { heroes, items, accounts, rank, heroRound: 0, heroItem, itemRound, enhanced, duel, score, player, heroVec, itemVec, size: itemVec + items * rank };
}

export interface FitOpts {
  l2: number;
  playerL2: number;
  items: boolean;
  players: boolean;
  weights?: Uint8Array;
}
export interface Model {
  ax: Axes;
  at: Layout;
  opts: FitOpts;
}

const MOST_TERMS = 1 << 12;
class Scratch {
  index = new Int32Array(MOST_TERMS);
  sign = new Float64Array(MOST_TERMS);
  n = 0;
  duel = 0;
  active: [Int32Array, Int32Array] = [new Int32Array(MOST_TERMS), new Int32Array(MOST_TERMS)];
  count: [number, number] = [0, 0];
  heroSum: [Float64Array, Float64Array];
  itemSum: [Float64Array, Float64Array];
  constructor(rank: number) {
    this.heroSum = [new Float64Array(rank), new Float64Array(rank)];
    this.itemSum = [new Float64Array(rank), new Float64Array(rank)];
  }
  add(index: number, sign: number): void {
    this.index[this.n] = index;
    this.sign[this.n++] = sign;
  }
}

function seatTerms(m: Model, d: RoundSet, s: Scratch, seat: number, round: number): void {
  const { at, ax } = m;
  const team = seat % SEATS < TEAM ? 0 : 1;
  const sign = team ? -1 : 1;
  const hero = d.hero[seat];
  s.add(at.heroRound + hero * ROUNDS + round - 1, sign);
  if (m.opts.players) s.add(at.player + d.account[seat], sign);
  if (!m.opts.items) return;
  for (let k = d.itemStart[seat]; k < d.itemStart[seat + 1]; k++) {
    const span = d.span[k];
    if (spanFrom(span) > round || round >= spanUntil(span)) continue;
    const item = d.item[k];
    s.add(at.heroItem + hero * at.items + item, sign);
    s.add(at.itemRound + item * ROUNDS + round - 1, sign);
    s.duel += sign * ax.duel[hero * at.items + item];
    if (spanEnhanced(span)) {
      s.add(at.enhanced + item, sign);
      s.duel += sign * ax.duelEnhanced[item];
    }
    s.active[team][s.count[team]++] = item;
  }
}

function crossSums(m: Model, d: RoundSet, s: Scratch, match: number, x: Float64Array): number {
  const { at } = m;
  let z = 0;
  for (let team = 0; team < 2; team++) {
    const heroSum = s.heroSum[team].fill(0);
    const itemSum = s.itemSum[team].fill(0);
    for (let p = 0; p < TEAM; p++) {
      const from = at.heroVec + d.hero[match * SEATS + team * TEAM + p] * at.rank;
      for (let k = 0; k < at.rank; k++) heroSum[k] += x[from + k];
    }
    for (let j = 0; j < s.count[team]; j++) {
      const from = at.itemVec + s.active[team][j] * at.rank;
      for (let k = 0; k < at.rank; k++) itemSum[k] += x[from + k];
    }
  }
  for (let k = 0; k < at.rank; k++) z += s.heroSum[0][k] * s.itemSum[1][k] - s.heroSum[1][k] * s.itemSum[0][k];
  return z;
}

function crossGradient(m: Model, d: RoundSet, s: Scratch, match: number, to: { g: Float64Array; res: number }): void {
  const { at } = m;
  const { g, res } = to;
  for (let team = 0; team < 2; team++) {
    const pull = team ? -res : res;
    const enemyItems = s.itemSum[1 - team];
    const enemyHeroes = s.heroSum[1 - team];
    for (let p = 0; p < TEAM; p++) {
      const from = at.heroVec + d.hero[match * SEATS + team * TEAM + p] * at.rank;
      for (let k = 0; k < at.rank; k++) g[from + k] += pull * enemyItems[k];
    }
    for (let j = 0; j < s.count[team]; j++) {
      const from = at.itemVec + s.active[team][j] * at.rank;
      for (let k = 0; k < at.rank; k++) g[from + k] -= pull * enemyHeroes[k];
    }
  }
}

function roundLogit(m: Model, d: RoundSet, s: Scratch, x: Float64Array, at: { match: number; round: number; lead: number }): number {
  s.n = 0;
  s.duel = 0;
  s.count[0] = s.count[1] = 0;
  for (let p = 0; p < SEATS; p++) seatTerms(m, d, s, at.match * SEATS + p, at.round);
  let z = x[m.at.score + at.round - 1] * at.lead + x[m.at.duel] * s.duel;
  for (let k = 0; k < s.n; k++) z += s.sign[k] * x[s.index[k]];
  return m.at.rank && m.opts.items ? z + crossSums(m, d, s, at.match, x) : z;
}

const l2At = (m: Model, i: number): number => (i >= m.at.player && i < m.at.heroVec ? m.opts.playerL2 : i >= m.at.duel && i < m.at.player ? 0 : m.opts.l2);

function penalty(m: Model, x: Float64Array, g: Float64Array): number {
  let f = 0;
  for (let i = 0; i < m.at.size; i++) {
    const l2 = l2At(m, i);
    f += 0.5 * l2 * x[i] * x[i];
    g[i] += l2 * x[i];
  }
  return f;
}

export function lossOf(m: Model, d: RoundSet): (x: Float64Array, g: Float64Array) => number {
  const s = new Scratch(m.at.rank);
  return (x, g) => {
    g.fill(0);
    let f = 0;
    for (let match = 0; match < d.matches; match++) {
      const w = m.opts.weights ? m.opts.weights[match] : 1;
      if (!w) continue;
      let lead = 0;
      for (let round = 1; round <= d.rounds[match]; round++) {
        const z = roundLogit(m, d, s, x, { match, round, lead });
        const y = (d.won[match] >> (round - 1)) & 1 ? 0 : 1;
        f += w * (softplus(z) - y * z);
        const res = w * (sigmoid(z) - y);
        for (let k = 0; k < s.n; k++) g[s.index[k]] += res * s.sign[k];
        g[m.at.score + round - 1] += res * lead;
        g[m.at.duel] += res * s.duel;
        if (m.at.rank && m.opts.items) crossGradient(m, d, s, match, { g, res });
        lead += y ? 1 : -1;
      }
    }
    return f + penalty(m, x, g);
  };
}

export function scaleOf(m: Model, d: RoundSet): Float64Array {
  const s = new Scratch(0);
  const flat: Model = { ...m, at: { ...m.at, rank: 0 } };
  const x = new Float64Array(m.at.size);
  const h = Float64Array.from({ length: m.at.size }, (_, i) => l2At(m, i) + (i >= m.at.heroVec ? 1 : 0));
  for (let match = 0; match < d.matches; match++) {
    const w = (m.opts.weights ? m.opts.weights[match] : 1) / 4;
    let lead = 0;
    for (let round = 1; w && round <= d.rounds[match]; round++) {
      roundLogit(flat, d, s, x, { match, round, lead });
      for (let k = 0; k < s.n; k++) h[s.index[k]] += w;
      h[m.at.score + round - 1] += w * lead * lead;
      h[m.at.duel] += w * s.duel * s.duel;
      lead += (d.won[match] >> (round - 1)) & 1 ? -1 : 1;
    }
  }
  return h.map((v) => 1 / Math.sqrt(Math.max(v, 1e-6)));
}

export interface Scored {
  loss: Float64Array;
  rounds: Float64Array;
  p: Float32Array;
  y: Uint8Array;
}
export function scoreOf(m: Model, d: RoundSet, x: Float64Array): Scored {
  const s = new Scratch(m.at.rank);
  const total = d.rounds.reduce((a, n) => a + n, 0);
  const out: Scored = { loss: new Float64Array(d.matches), rounds: new Float64Array(d.matches), p: new Float32Array(total), y: new Uint8Array(total) };
  let k = 0;
  for (let match = 0; match < d.matches; match++) {
    let lead = 0;
    for (let round = 1; round <= d.rounds[match]; round++) {
      const z = roundLogit(m, d, s, x, { match, round, lead });
      const y = (d.won[match] >> (round - 1)) & 1 ? 0 : 1;
      out.loss[match] += softplus(z) - y * z;
      out.rounds[match]++;
      out.p[k] = sigmoid(z);
      out.y[k++] = y;
      lead += y ? 1 : -1;
    }
  }
  return out;
}
