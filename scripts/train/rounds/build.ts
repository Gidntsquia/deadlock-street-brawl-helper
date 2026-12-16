export interface LakePlayer {
  team: string;
  hero: number;
  account: number;
  left: number;
  it: number[];
  ii: number[];
  isold: number[];
  iu: number[];
}
export interface LakeMatch {
  m: number;
  t: number;
  mode: string;
  won: string[];
  secs: number[];
  players: LakePlayer[];
}
export type Owned = [id: number, enhanced: 0 | 1, from: number, until: number];
export interface RoundPlayer {
  a: number;
  h: number;
  team: 0 | 1;
  items: Owned[];
  pills: number[];
}
export interface RoundMatch {
  m: number;
  t: number;
  w: number[];
  p: RoundPlayer[];
}
export interface RoundSide {
  hero: number;
  account: number;
  items: { id: number; enhanced: boolean }[];
}
export interface Round {
  m: number;
  r: number;
  score: [number, number];
  won: 0 | 1;
  teams: [RoundSide[], RoundSide[]];
}
export interface BuildFacts {
  draftable: (id: number) => boolean;
  bar: (hero: number) => number[];
}
export type Drop = 'mode' | 'players' | 'rounds' | 'left' | 'windows';

const BUY_GAP_S = 30;
const NEVER = 9;
const TEAM_SIZE = 4;
const WINS_NEEDED = 3;
const ENHANCED_BITS = 3;
const PILL_BITS = [3, 7, 15];
const TEAMS = ['Team0', 'Team1'];

export function windowStarts(times: number[]): number[] {
  const sorted = [...times].sort((a, b) => a - b);
  return sorted.filter((t, i) => i === 0 || t - sorted[i - 1] > BUY_GAP_S);
}
const windowAt = (starts: number[], t: number): number => Math.max(1, starts.filter((s) => s <= t).length);

function winnersOf(won: string[]): number[] | null {
  const w = won.map((x) => TEAMS.indexOf(x));
  if (w.length < WINS_NEEDED || w.length > 2 * WINS_NEEDED - 1 || w.some((x) => x < 0)) return null;
  const wins = [0, 1].map((team) => w.filter((x) => x === team).length);
  const last = w[w.length - 1];
  return wins[last] === WINS_NEEDED && wins[1 - last] < WINS_NEEDED ? w : null;
}

function playerOf(p: LakePlayer, starts: number[], g: BuildFacts): RoundPlayer {
  const bar = g.bar(p.hero);
  const items = new Map<number, Owned>();
  const pills: number[] = [];
  const order = p.it.map((_, i) => i).sort((a, b) => p.it[a] - p.it[b] || a - b);
  for (const i of order) {
    const id = p.ii[i];
    const bits = p.iu[i] >>> 16;
    const ability = bar.indexOf(id);
    if (ability >= 0) {
      const tier = PILL_BITS.indexOf(bits);
      if (tier >= 0) pills.push(ability * 3 + tier);
      continue;
    }
    if (!g.draftable(id)) continue;
    const from = windowAt(starts, p.it[i]);
    const until = p.isold[i] > 0 ? windowAt(starts, p.isold[i]) : NEVER;
    if (until <= from) continue;
    const had = items.get(id);
    const enhanced = bits === ENHANCED_BITS || had?.[1] === 1 ? 1 : 0;
    items.set(id, had ? [id, enhanced, Math.min(had[2], from), Math.max(had[3], until)] : [id, enhanced, from, until]);
  }
  return { a: p.account, h: p.hero, team: TEAMS.indexOf(p.team) as 0 | 1, items: [...items.values()], pills };
}

export function buildMatch(d: LakeMatch, g: BuildFacts): RoundMatch | Drop {
  if (d.mode !== 'Unranked') return 'mode';
  const sides = TEAMS.map((team) => d.players.filter((p) => p.team === team).length);
  if (d.players.length !== 2 * TEAM_SIZE || sides.some((n) => n !== TEAM_SIZE)) return 'players';
  const w = winnersOf(d.won);
  if (!w) return 'rounds';
  if (d.players.some((p) => p.left > 0)) return 'left';
  const buys = d.players.map((p) => p.it.filter((_, i) => g.draftable(p.ii[i])));
  const pooled = windowStarts(buys.flat());
  const p: RoundPlayer[] = [];
  for (const [k, player] of d.players.entries()) {
    const own = windowStarts(buys[k]);
    const starts = pooled.length === w.length ? pooled : own.length === w.length ? own : null;
    if (!starts) return 'windows';
    p.push(playerOf(player, starts, g));
  }
  return { m: d.m, t: d.t, w, p };
}

export function roundsOf(d: RoundMatch): Round[] {
  const score: [number, number] = [0, 0];
  return d.w.map((won, k) => {
    const r = k + 1;
    const side = (team: number): RoundSide[] =>
      d.p
        .filter((p) => p.team === team)
        .map((p) => ({ hero: p.h, account: p.a, items: p.items.filter((i) => i[2] <= r && r < i[3]).map((i) => ({ id: i[0], enhanced: i[1] === 1 })) }));
    const round: Round = { m: d.m, r, score: [score[0], score[1]], won: won as 0 | 1, teams: [side(0), side(1)] };
    score[won]++;
    return round;
  });
}
