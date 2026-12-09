// Plan R9 to R15: the pick-agreement yardstick on the high-elo drafts of build/train/drafts.jsonl.gz (npm run
// drafts:fetch). Sets of qualifying players with a known kept card; the older 70% of matches by id are Fit, the newer
// 30% Test. Y1 is the share of Test sets where a scorer's first card is the kept card; Y2 the match win rate of Test
// sets where kept = first card minus that of the other Test sets, in points. Rows: random, 0.5.8 and the high-elo pick
// share (kept over offered per hero on Fit, all heroes pooled under 30 offers). Each number has a match-cluster
// bootstrap SE (200 resamples). Writes data/yardstick.json, which REPORT.md prints; it holds no account id.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import type { Call, Reads } from '../../src/draft/core.ts';
import { ROOT, etStamp } from '../lib.ts';
import type { DraftMatch, DraftPlayer, DraftSet, RerollMark } from './drafts.ts';

export const DRAFTS = join(ROOT, 'build', 'train', 'drafts.jsonl.gz');
export const YARDSTICK = join(ROOT, 'data', 'yardstick.json');
export const FIT_SHARE = 0.7;
export const RESAMPLES = 200;
/** Under this many Fit offers of a card on a hero, the card's share pools all heroes (R12). */
export const POOL_UNDER = 30;
/** Heroes with this many Test sets or more get their own Y1 line (R13). */
export const HERO_SETS_MIN = 200;
/**
 * Round 1's draft opens at 30 to 46 s of game time and round 2's at 105 s or later (first 25 fetched matches): a replay
 * whose first round opens after this is missing round 1.
 */
const ROUND2_EARLIEST_S = 75;

/** What the yardstick needs of the game's data: item names, draftable items, the hero's ability ids in bar order. */
export interface GameFacts {
  name: (id: number) => string | null;
  draftable: (id: number) => boolean;
  bar: (hero: number) => number[];
  rerollsPerRound: number[];
}

/** One offered set of a qualifying player, as a scorer sees it. */
export interface SetRow {
  m: number;
  hero: number;
  won: boolean;
  /** Game round (1 first) and choice in the round (1 to 3). */
  round: number;
  choice: number;
  /** Re-rolls left as the set opened; null when the round's re-roll marks are unknown. */
  rerolls: number | null;
  enemies: number[];
  owned: number[];
  ownedEnhanced: number[];
  seq: number[];
  cards: { id: number; enhanced: boolean }[];
  kept: number | null;
  rer: RerollMark;
  s: number;
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const k = s.length >> 1;
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
};

/** Game time = tick / rate + offset; the offset is the median over the match's kept cards of purchase time minus close tick. */
export function offsetOf(d: DraftMatch): number | null {
  const xs: number[] = [];
  for (const p of d.players)
    for (const s of p.sets) {
      if (s.kept === null) continue;
      const buy = p.items.find((i) => i[1] === s.kept);
      if (buy) xs.push(buy[0] - s.t1 / d.tickRate);
    }
  return median(xs);
}

/** The slope of purchase time on close tick within matches (seconds per tick), over every kept card: 1 / slope is the tick rate. */
export function tickSlope(ds: DraftMatch[]): { ticksPerSecond: number | null; n: number } {
  let sxy = 0;
  let sxx = 0;
  let n = 0;
  for (const d of ds) {
    const pts: [number, number][] = [];
    for (const p of d.players)
      for (const s of p.sets) {
        if (s.kept === null) continue;
        const buy = p.items.find((i) => i[1] === s.kept);
        if (buy) pts.push([s.t1, buy[0]]);
      }
    if (pts.length < 2) continue;
    const mx = pts.reduce((a, q) => a + q[0], 0) / pts.length;
    const my = pts.reduce((a, q) => a + q[1], 0) / pts.length;
    for (const [x, y] of pts) {
      sxy += (x - mx) * (y - my);
      sxx += (x - mx) ** 2;
    }
    n += pts.length;
  }
  return { ticksPerSecond: sxx > 0 && sxy > 0 ? sxx / sxy : null, n };
}

/** Sets that closed on a tick shared with sets of two or more other pawns of the match: a round closing them, not a pick. */
export function sharedCloses(d: DraftMatch): Set<DraftSet> {
  const byTick = new Map<number, { pawn: number; s: DraftSet }[]>();
  for (const p of d.players)
    for (const s of p.sets) {
      if (p.pawn === null) continue;
      const l = byTick.get(s.t1) ?? [];
      l.push({ pawn: p.pawn, s });
      byTick.set(s.t1, l);
    }
  const out = new Set<DraftSet>();
  for (const l of byTick.values()) if (new Set(l.map((x) => x.pawn)).size >= 3) for (const x of l) out.add(x.s);
  return out;
}

/** The model's picks as scripts/train/train.py reads them: ability points as -(bar * 3 + tier), draftable items bought plain. */
export function tokensOf(bar: number[], picks: [number, number, number, number][], draftable: (id: number) => boolean): number[] {
  const out: number[] = [];
  for (const [, id, , bits] of picks) {
    const k = bar.indexOf(id);
    if (k >= 0) {
      let tier = -1;
      for (let b = bits; b; b >>>= 1) tier += b & 1;
      if (tier >= 1 && tier <= 3) out.push(-(k * 3 + tier));
    } else if (draftable(id) && bits <= 1) out.push(id);
  }
  return out;
}

/** The sets of one match's qualifying players with what a scorer reads at each (R10). */
export function rowsOf(d: DraftMatch, g: GameFacts, onlyQual = true): SetRow[] {
  const off = offsetOf(d);
  if (off === null) return [];
  // The replay mostly shows round 1's draft at about 30 s of game time; when it starts after round 1 closed, its first round
  // is the game's round 2. The shift applies only when the first set lies in the replay's first round: a first round with
  // only empty sets is still counted in s.r (match 149475237).
  const first = d.players.flatMap((p) => p.sets).reduce<DraftSet | null>((a, s) => (!a || s.t0 < a.t0 ? s : a), null);
  const shift = first && first.r === 1 && first.t0 / d.tickRate + off > ROUND2_EARLIEST_S ? 1 : 0;
  const out: SetRow[] = [];
  for (const p of d.players) {
    if (onlyQual && !p.qual) continue;
    const enemies = d.players.filter((x) => x.team !== p.team).map((x) => x.hero);
    const bar = g.bar(p.hero);
    const picks = [...p.items].sort((a, b) => a[0] - b[0]);
    const used = new Map<number, number>();
    const unknownRound = new Set(p.sets.filter((s) => s.rer === 'unknown').map((s) => s.r));
    for (const s of p.sets) {
      const at = s.t0 / d.tickRate + off + 1;
      const offered = new Set(s.o);
      const before = picks.filter((i) => i[0] < at && !offered.has(i[1]));
      const owned = new Set<number>();
      const enh = new Set<number>();
      for (const [, id, sold, bits] of before) {
        if (!g.draftable(id) || (sold > 0 && sold < at)) continue;
        owned.add(id);
        if (bits & 2) enh.add(id);
      }
      const round = s.r + shift;
      const left = g.rerollsPerRound[round - 1] ?? 1;
      out.push({
        m: d.m,
        hero: p.hero,
        won: p.won,
        round,
        choice: Math.min(3, Math.max(1, 4 - s.rr)),
        rerolls: unknownRound.has(s.r) ? null : Math.max(0, left - (used.get(s.r) ?? 0)),
        enemies,
        owned: [...owned],
        ownedEnhanced: [...enh],
        seq: tokensOf(bar, before, g.draftable),
        cards: s.o.map((id, k) => ({ id, enhanced: ((s.ub[k] ?? 0) & 4) !== 0 })).filter((c) => c.id !== 0),
        kept: s.kept,
        rer: s.rer,
        s: s.s,
      });
      if (s.rer === 'yes') used.set(s.r, (used.get(s.r) ?? 0) + 1);
    }
  }
  return out;
}

/** The older share of matches by id are Fit, the rest Test (R9). */
export function splitMatches(ids: number[], fit = FIT_SHARE): { fit: Set<number>; test: Set<number> } {
  const s = [...new Set(ids)].sort((a, b) => a - b);
  const k = Math.round(s.length * fit);
  return { fit: new Set(s.slice(0, k)), test: new Set(s.slice(k)) };
}

/** Kept and offered counts per hero and card, and pooled over heroes (R12). */
export interface Shares {
  hero: Record<string, Record<string, [number, number]>>;
  pooled: Record<string, [number, number]>;
}
export function sharesOf(rows: SetRow[]): Shares {
  const out: Shares = { hero: {}, pooled: {} };
  for (const r of rows) {
    if (r.kept === null) continue;
    const h = (out.hero[String(r.hero)] ??= {});
    for (const c of r.cards) {
      const k = String(c.id);
      const add = (t: Record<string, [number, number]>): void => {
        const v = (t[k] ??= [0, 0]);
        v[1]++;
        if (c.id === r.kept) v[0]++;
      };
      add(h);
      add(out.pooled);
    }
  }
  return out;
}
/** A card's high-elo pick share on a hero: kept over offered, pooled over heroes under 30 offers; null when never offered. */
export function shareOf(sh: Shares, hero: number, id: number): number | null {
  const own = sh.hero[String(hero)]?.[String(id)];
  if (own && own[1] >= POOL_UNDER) return own[0] / own[1];
  const all = sh.pooled[String(id)];
  return all && all[1] ? all[0] / all[1] : null;
}
/** The card the pick share puts first: the highest share, the earlier slot on a tie; null when no card has a share. */
export function shareFirst(sh: Shares, hero: number, cards: { id: number }[]): number | null {
  let best: number | null = null;
  let top = -1;
  for (const c of cards) {
    const v = shareOf(sh, hero, c.id);
    if (v !== null && v > top) {
      top = v;
      best = c.id;
    }
  }
  return best;
}

/** One scored Test set: the chance the scorer's first card is the kept card (0 or 1, or 1/k for random), and the win. */
export interface Scored {
  m: number;
  agree: number;
  won: boolean;
}
/** Y1 and Y2 (R10, R11), both in percent points. */
export function y12(xs: Scored[]): { y1: number | null; y2: number | null } {
  if (!xs.length) return { y1: null, y2: null };
  let a = 0;
  let aw = 0;
  let b = 0;
  let bw = 0;
  for (const x of xs) {
    a += x.agree;
    b += 1 - x.agree;
    if (x.won) {
      aw += x.agree;
      bw += 1 - x.agree;
    }
  }
  return { y1: (100 * a) / xs.length, y2: a > 0 && b > 0 ? 100 * (aw / a - bw / b) : null };
}

/** A seeded generator, so the SEs are the same on every run. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sd = (xs: number[]): number | null => {
  if (xs.length < 2) return null;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
};

/** Y1 and Y2 with match-cluster bootstrap SEs: whole matches drawn with replacement, `n` times (R12). */
export function withSe(
  xs: Scored[],
  n = RESAMPLES,
  seed = 1,
): { y1: number | null; y1se: number | null; y2: number | null; y2se: number | null; sets: number } {
  const byMatch = new Map<number, Scored[]>();
  for (const x of xs) byMatch.set(x.m, [...(byMatch.get(x.m) ?? []), x]);
  const ms = [...byMatch.keys()].sort((a, b) => a - b);
  const r = rng(seed);
  const y1s: number[] = [];
  const y2s: number[] = [];
  for (let i = 0; i < n; i++) {
    const draw: Scored[] = [];
    for (let k = 0; k < ms.length; k++) draw.push(...byMatch.get(ms[Math.floor(r() * ms.length)])!);
    const y = y12(draw);
    if (y.y1 !== null) y1s.push(y.y1);
    if (y.y2 !== null) y2s.push(y.y2);
  }
  const y = y12(xs);
  return { ...y, y1se: sd(y1s), y2se: sd(y2s), sets: xs.length };
}

/** The 0.5.8 call on a set, and the card it puts first: the card to take, else the best scored card. */
export type Scorer = (reads: Reads) => Call | null;
export function firstOf(c: Call): number | null {
  const p = c.take
    ? c.plates[c.take - 1]
    : [...c.plates].filter((x) => x.score !== null).sort((a, b) => (b.score as number) - (a.score as number) || a.slot - b.slot)[0];
  return p?.itemId ?? null;
}
export function readsOf(r: SetRow, g: GameFacts): Reads | null {
  const cards = r.cards.map((c) => ({ name: g.name(c.id), enhanced: c.enhanced }));
  if (cards.some((c) => !c.name)) return null;
  return {
    hero: r.hero,
    enemies: r.enemies,
    cards: cards.map((c) => ({ name: c.name as string, enhanced: c.enhanced })),
    round: r.round,
    choice: r.choice,
    rerolls: r.rerolls,
    owned: r.owned,
    ownedEnhanced: r.ownedEnhanced,
    seq: r.seq,
  };
}

export interface PairCount {
  cards: [string, string];
  who: string;
  sets: number;
  kept: [number, number];
  other: number;
  unknown: number;
  rerolled: number;
}
/** R15: sets offering both cards, and what was kept. */
export function pairCount(rows: SetRow[], ids: [number, number], cards: [string, string], who: string): PairCount {
  const out: PairCount = { cards, who, sets: 0, kept: [0, 0], other: 0, unknown: 0, rerolled: 0 };
  for (const r of rows) {
    const o = r.cards.map((c) => c.id);
    if (!o.includes(ids[0]) || !o.includes(ids[1])) continue;
    out.sets++;
    if (r.kept === ids[0]) out.kept[0]++;
    else if (r.kept === ids[1]) out.kept[1]++;
    else if (r.kept !== null) out.other++;
    else if (r.rer === 'yes') out.rerolled++;
    else out.unknown++;
  }
  return out;
}

/** What REPORT.md prints of the drafts (R13, R15 and the extras); no account id. */
export interface Yardstick {
  made: string;
  matches: number;
  fitMatches: number;
  testMatches: number;
  tickRate: number;
  tickAssumed: boolean;
  tickFitted: { ticksPerSecond: number | null; n: number };
  /** Player slots of the fetched matches by mark, and distinct players. */
  players: {
    slots: number;
    badge: number;
    wr: number;
    both: number;
    qualifying: number;
    accounts: { all: number; badge: number; wr: number; both: number; qualifying?: number };
  };
  sets: { all: number; keptKnown: number; rerolled: number; unknown: number; sharedClose: number };
  table: { name: string; y1: number | null; y1se: number | null; y2: number | null; y2se: number | null; sets: number }[];
  /** Test sets the 0.5.8 scorer could not read (a card's id has no item). */
  unread: number;
  heroes: { hero: number; sets: number; random: number | null; v058: number | null; share: number | null }[];
  reroll: { sets: number; callYesRerolled: number; callYesKept: number; callNoRerolled: number; callNoKept: number };
  medians: { round: number; sets: number; seconds: number | null }[];
  pairs: PairCount[];
  /** How often the replays show each card of the pairs, against how many qualifying players bought it. */
  cards: CardSeen[];
  shares: Shares;
}

export interface CardSeen {
  card: string;
  /** Sets of qualifying players showing the card, and of them round 1 choice 1. */
  offered: number;
  round1choice1: number;
  /** Qualifying players who bought the card in the match, and of them Solomon players. */
  bought: number;
  boughtSolomon: number;
}
/** Choice 1 of a round mostly shows no cards in the replay: a card dealt there is seen offered far less often than bought. */
export function cardSeen(ds: DraftMatch[], rows: SetRow[], id: number, card: string, solomon: number): CardSeen {
  const out: CardSeen = { card, offered: 0, round1choice1: 0, bought: 0, boughtSolomon: 0 };
  for (const r of rows) {
    if (!r.cards.some((c) => c.id === id)) continue;
    out.offered++;
    if (r.round === 1 && r.choice === 1) out.round1choice1++;
  }
  for (const d of ds)
    for (const p of d.players) {
      if (!p.qual || !p.items.some((i) => i[1] === id)) continue;
      out.bought++;
      if (p.hero === solomon) out.boughtSolomon++;
    }
  return out;
}

const kindOf = (p: DraftPlayer): 'badge' | 'wr' | 'both' | null => (p.marks.badge && p.marks.wr ? 'both' : p.marks.badge ? 'badge' : p.marks.wr ? 'wr' : null);

export function yardstick(
  ds: DraftMatch[],
  g: GameFacts,
  score: Scorer,
  itemId: (name: string) => number | null,
  heroId: (name: string) => number | null,
): Yardstick {
  const { fit, test } = splitMatches(ds.map((d) => d.m));
  const players = { slots: 0, badge: 0, wr: 0, both: 0, qualifying: 0, accounts: { all: 0, badge: 0, wr: 0, both: 0, qualifying: 0 } };
  const seen = new Map<number, DraftPlayer>();
  const qualAccounts = new Set<number>();
  const sets = { all: 0, keptKnown: 0, rerolled: 0, unknown: 0, sharedClose: 0 };
  const all: SetRow[] = [];
  for (const d of ds) {
    const closes = sharedCloses(d);
    for (const p of d.players) {
      players.slots++;
      const k = kindOf(p);
      if (k) players[k]++;
      if (p.qual) {
        players.qualifying++;
        qualAccounts.add(p.acc);
      }
      seen.set(p.acc, p);
      if (!p.qual) continue;
      for (const s of p.sets) {
        sets.all++;
        if (s.kept !== null) sets.keptKnown++;
        if (s.rer === 'yes') sets.rerolled++;
        if (s.rer === 'unknown') sets.unknown++;
        if (closes.has(s)) sets.sharedClose++;
      }
    }
    all.push(...rowsOf(d, g));
  }
  players.accounts.all = seen.size;
  players.accounts.qualifying = qualAccounts.size;
  for (const p of seen.values()) {
    const k = kindOf(p);
    if (k) players.accounts[k]++;
  }
  const known = all.filter((r) => r.kept !== null);
  const shares = sharesOf(known.filter((r) => fit.has(r.m)));
  const tests = known.filter((r) => test.has(r.m));
  const rnd: Scored[] = [];
  const v058: Scored[] = [];
  const share: Scored[] = [];
  const perHero = new Map<number, { r: Scored[]; v: Scored[]; s: Scored[] }>();
  let unread = 0;
  const calls = new Map<SetRow, Call | null>();
  const callOf = (r: SetRow): Call | null => {
    if (!calls.has(r)) {
      const reads = readsOf(r, g);
      calls.set(r, reads ? score(reads) : null);
    }
    return calls.get(r) ?? null;
  };
  for (const r of tests) {
    const c = callOf(r);
    const first = c && c.call !== 'none' ? firstOf(c) : null;
    if (first === null) {
      unread++;
      continue;
    }
    const h = perHero.get(r.hero) ?? { r: [], v: [], s: [] };
    perHero.set(r.hero, h);
    const add = (l: Scored[], hl: Scored[], agree: number): void => {
      l.push({ m: r.m, agree, won: r.won });
      hl.push({ m: r.m, agree, won: r.won });
    };
    add(rnd, h.r, 1 / r.cards.length);
    add(v058, h.v, first === r.kept ? 1 : 0);
    add(share, h.s, shareFirst(shares, r.hero, r.cards) === r.kept ? 1 : 0);
  }
  // re-roll calls of 0.5.8 against what the player did, on Test sets with a re-roll left and known marks
  const reroll = { sets: 0, callYesRerolled: 0, callYesKept: 0, callNoRerolled: 0, callNoKept: 0 };
  for (const r of all) {
    if (!test.has(r.m) || !r.rerolls || r.rer === 'unknown' || (r.rer === 'no' && r.kept === null)) continue;
    const c = callOf(r);
    if (!c || c.call === 'none') continue;
    reroll.sets++;
    if (c.reroll) {
      if (r.rer === 'yes') reroll.callYesRerolled++;
      else reroll.callYesKept++;
    } else if (r.rer === 'yes') reroll.callNoRerolled++;
    else reroll.callNoKept++;
  }
  const rounds = [...new Set(known.map((r) => r.round))].sort((a, b) => a - b);
  const medians = rounds.map((round) => {
    const xs = known.filter((r) => r.round === round).map((r) => r.s);
    return { round, sets: xs.length, seconds: median(xs) };
  });
  const id = (n: string): number => itemId(n) ?? -1;
  const solomon = heroId('Solomon') ?? -1;
  const pairs: PairCount[] = [];
  for (const [a, b] of [
    ['Spirit Burn', 'Greater Expansion'],
    ['Mystic Expansion', 'Extra Spirit'],
  ] as [string, string][]) {
    pairs.push(
      pairCount(
        all.filter((r) => r.hero === solomon),
        [id(a), id(b)],
        [a, b],
        'qualifying Solomon players',
      ),
    );
    pairs.push(pairCount(all, [id(a), id(b)], [a, b], 'qualifying players, all heroes'));
  }
  const cards = ['Spirit Burn', 'Greater Expansion', 'Mystic Expansion', 'Extra Spirit'].map((c) => cardSeen(ds, all, id(c), c, solomon));
  const heroes = [...perHero]
    .filter(([, h]) => h.v.length >= HERO_SETS_MIN)
    .map(([hero, h]) => ({ hero, sets: h.v.length, random: y12(h.r).y1, v058: y12(h.v).y1, share: y12(h.s).y1 }))
    .sort((a, b) => b.sets - a.sets || a.hero - b.hero);
  return {
    made: `${etStamp(new Date())} ET`,
    matches: ds.length,
    fitMatches: fit.size,
    testMatches: test.size,
    tickRate: ds[0]?.tickRate ?? 64,
    tickAssumed: ds.every((d) => d.tickAssumed),
    tickFitted: tickSlope(ds),
    players,
    sets,
    table: [
      { name: 'random', ...withSe(rnd) },
      { name: '0.5.8', ...withSe(v058) },
      { name: 'high-elo pick share', ...withSe(share) },
    ],
    unread,
    heroes,
    reroll,
    medians,
    pairs,
    cards,
    shares,
  };
}

export function readDrafts(file = DRAFTS): DraftMatch[] {
  if (!existsSync(file)) return [];
  return gunzipSync(readFileSync(file))
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as DraftMatch);
}

export function readYardstick(file = YARDSTICK): Yardstick | null {
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Yardstick) : null;
}

/** The game facts the yardstick reads, from the full game data (`fullData()` in scripts/slim.ts). */
export function gameFactsOf(full: any): GameFacts {
  const byId = new Map<number, any>(full.items.map((i: any) => [i.id, i]));
  const abilityId = new Map<string, number>(full.abilities.map((a: any) => [a.class_name, a.id]));
  const draftable = (id: number): boolean => {
    const i = byId.get(id);
    return !!i && !i.disabled && i.item_tier >= 1 && i.shopable !== false && !/^upgrade_|Disabled/.test(i.name) && i.type !== 'ability';
  };
  return {
    name: (id) => byId.get(id)?.name ?? null,
    draftable,
    bar: (hero) => (full.heroes.find((h: any) => h.id === hero)?.abilities ?? []).map((c: string) => abilityId.get(c) ?? -1),
    rerollsPerRound: full.config.item_draft_rerolls_per_round ?? [1, 1, 1, 1, 1],
  };
}

/** npm run yardstick. Not awaited at the top level: report.ts imports this module, so the module has to finish loading first. */
async function main(): Promise<void> {
  const { fullData } = await import('../slim.ts');
  const { callAs } = await import('../report.ts');
  const full = fullData();
  const g = gameFactsOf(full);
  const ds = readDrafts();
  if (!ds.length) {
    console.log(`no drafts at ${DRAFTS}: run npm run drafts:fetch first`);
    process.exit(1);
  }
  const t = Date.now();
  const y = yardstick(
    ds,
    g,
    (reads) => callAs(reads, 8),
    (n) => full.items.find((i: any) => i.name === n && g.draftable(i.id))?.id ?? null,
    (n) => full.heroes.find((h: any) => h.name === n)?.id ?? null,
  );
  writeFileSync(YARDSTICK, JSON.stringify(y, null, 1) + '\n');
  console.log(`${YARDSTICK} written in ${Math.round((Date.now() - t) / 1000)} s: ${y.matches} matches, ${y.sets.all} sets of qualifying players`);
  for (const r of y.table)
    console.log(`${r.name}: Y1 ${r.y1?.toFixed(1)} (SE ${r.y1se?.toFixed(1)}), Y2 ${r.y2?.toFixed(1)} (SE ${r.y2se?.toFixed(1)}), ${r.sets} Test sets`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
