// The pick-agreement yardstick on the high-elo drafts of build/train/drafts.jsonl.gz (npm run drafts:read). Sets of
// qualifying players with a known kept card; the older 350 matches by id are Fit, the newer 150 Test. Y1 is the share of
// Test sets whose kept card is among the cards tied for a build's first card (equal at 2 decimals); the either-card rate
// also counts the close call's second card; Y2 is the match win rate of Test sets where Y1 hits minus that of the others,
// in points. Rows: random (1 in the cards a set offered), 0.5.8, the per-card fit and 0.5.9 (the fitted scorer of
// scripts/train/fit059.ts), on every scored Test set and on those whose cards each have 50+ qualifying Fit offers on the
// hero. Each number, and 0.5.9 minus 0.5.8, has a match-cluster bootstrap SE (200 resamples); per hero with 30+ covered
// sets too. Writes data/yardstick.json, which the report prints; it holds no account id.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { packFit, type Call, type Reads } from '../../src/draft/core.ts';
import { ROOT, etStamp } from '../lib.ts';
import type { DraftMatch, DraftPlayer, OutReason, RerollMark } from './drafts.ts';
import type { FitTable } from './fit059.ts';

export const DRAFTS = join(ROOT, 'build', 'train', 'drafts.jsonl.gz');
export const YARDSTICK = join(ROOT, 'data', 'yardstick.json');
/** R3: the older 350 of 500 matches are Fit. */
export const FIT_SHARE = 0.7;
export const RESAMPLES = 200;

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
  /** The player's index in the match's player list. */
  p: number;
  hero: number;
  won: boolean;
  /** Game round (1 first, R13) and choice in the round (1 to 3). */
  round: number;
  choice: number;
  /** Re-rolls left as the set opened (R14). */
  rerolls: number;
  enemies: number[];
  owned: number[];
  ownedEnhanced: number[];
  seq: number[];
  cards: { id: number; enhanced: boolean }[];
  kept: number | null;
  rer: RerollMark;
  s: number;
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

/**
 * The sets of one match's qualifying players that are read (R10 to R14) with what a scorer reads at each (R8): round and
 * choice, re-rolls left (the round's allowance less the sets marked rerolled before it in the same round), owned items
 * (draftable items bought before the set's first tick in game time and not sold by then) and the other team's heroes.
 */
export function rowsOf(d: DraftMatch, g: GameFacts, onlyQual = true): SetRow[] {
  if (d.offset === null) return [];
  const off = d.offset;
  const out: SetRow[] = [];
  for (const [pi, p] of d.players.entries()) {
    if ((onlyQual && !p.qual) || p.out) continue;
    const enemies = d.players.filter((x) => x.team !== p.team).map((x) => x.hero);
    const bar = g.bar(p.hero);
    const picks = [...p.items].sort((a, b) => a[0] - b[0]);
    const sets = [...p.sets].sort((a, b) => a.t0 - b.t0);
    for (const s of sets) {
      if (s.round === null) continue;
      const at = s.t0 / d.tickRate + off;
      const before = picks.filter((i) => i[0] < at);
      const owned = new Set<number>();
      const enh = new Set<number>();
      for (const [, id, sold, bits] of before) {
        if (!g.draftable(id) || (sold > 0 && sold <= at)) continue;
        owned.add(id);
        if (bits & 2) enh.add(id);
      }
      const used = sets.filter((x) => x.round === s.round && x.t0 < s.t0 && x.rer === 'yes').length;
      out.push({
        m: d.m,
        p: pi,
        hero: p.hero,
        won: p.won,
        round: s.round,
        choice: s.choice,
        rerolls: Math.max(0, (g.rerollsPerRound[s.round - 1] ?? 1) - used),
        enemies,
        owned: [...owned],
        ownedEnhanced: [...enh],
        seq: tokensOf(bar, before, g.draftable),
        cards: s.o.map((id, k) => ({ id, enhanced: ((s.ub[k] ?? 0) & 4) !== 0 })).filter((c) => c.id !== 0),
        kept: s.kept,
        rer: s.rer,
        s: s.s,
      });
    }
  }
  return out;
}

/** The older share of matches by id are Fit, the rest Test (R3). */
export function splitMatches(ids: number[], fit = FIT_SHARE): { fit: Set<number>; test: Set<number> } {
  const s = [...new Set(ids)].sort((a, b) => a - b);
  const k = Math.round(s.length * fit);
  return { fit: new Set(s.slice(0, k)), test: new Set(s.slice(k)) };
}

/** A card's key: item id and enhanced flag (`<id>:1` enhanced, `<id>:0` plain). */
export const cardKey = (c: { id: number; enhanced: boolean }): string => `${c.id}:${c.enhanced ? 1 : 0}`;

/** One scored Test set of one scorer: its Y1 hit (0 to 1), either-card hit, the agreement Y2 reads, and the win. */
export interface Scored {
  m: number;
  y1: number;
  ec: number;
  y2: number;
  won: boolean;
}
export interface Stats {
  y1: number | null;
  ec: number | null;
  y2: number | null;
}
/** Y1 and the either-card rate in percent; Y2 in points (R3, R4, R6). */
export function statsOf(xs: Scored[]): Stats {
  if (!xs.length) return { y1: null, ec: null, y2: null };
  let y1 = 0;
  let ec = 0;
  let a = 0;
  let aw = 0;
  let b = 0;
  let bw = 0;
  for (const x of xs) {
    y1 += x.y1;
    ec += x.ec;
    a += x.y2;
    b += 1 - x.y2;
    if (x.won) {
      aw += x.y2;
      bw += 1 - x.y2;
    }
  }
  return { y1: (100 * y1) / xs.length, ec: (100 * ec) / xs.length, y2: a > 0 && b > 0 ? 100 * (aw / a - bw / b) : null };
}

/** A seeded generator, so the SEs and random's Y2 are the same on every run. */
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

export interface WithSe {
  y1: number | null;
  y1se: number | null;
  ec: number | null;
  ecse: number | null;
  y2: number | null;
  y2se: number | null;
}
const KEYS = ['y1', 'ec', 'y2'] as const;

/**
 * R6: each scorer's numbers and the difference of two of them, with match-cluster bootstrap SEs: whole matches drawn with
 * replacement `n` times, the same draws for every scorer, so the difference's SE is that of the paired difference. The
 * scorers' lists are aligned: entry i of each is the same Test set.
 */
export function bootstrap(rows: Scored[][], diff: [number, number], n = RESAMPLES, seed = 1): { rows: WithSe[]; diff: WithSe } {
  const byMatch = new Map<number, number[]>();
  (rows[0] ?? []).forEach((x, i) => byMatch.set(x.m, [...(byMatch.get(x.m) ?? []), i]));
  const ms = [...byMatch.keys()].sort((a, b) => a - b);
  const r = rng(seed);
  const draws: Stats[][] = rows.map(() => []);
  const diffs: Stats[] = [];
  for (let k = 0; k < n; k++) {
    const idx: number[] = [];
    for (let j = 0; j < ms.length; j++) idx.push(...byMatch.get(ms[Math.floor(r() * ms.length)])!);
    const st = rows.map((l) => statsOf(idx.map((i) => l[i])));
    st.forEach((s, i) => draws[i].push(s));
    const [a, b] = [st[diff[0]], st[diff[1]]];
    diffs.push({
      y1: a.y1 === null || b.y1 === null ? null : a.y1 - b.y1,
      ec: a.ec === null || b.ec === null ? null : a.ec - b.ec,
      y2: a.y2 === null || b.y2 === null ? null : a.y2 - b.y2,
    });
  }
  const se = (xs: Stats[], key: (typeof KEYS)[number]): number | null => sd(xs.map((x) => x[key]).filter((v): v is number => v !== null));
  const full = rows.map((l) => statsOf(l));
  const pack = (v: Stats, xs: Stats[]): WithSe => ({ y1: v.y1, y1se: se(xs, 'y1'), ec: v.ec, ecse: se(xs, 'ec'), y2: v.y2, y2se: se(xs, 'y2') });
  const [a, b] = [full[diff[0]], full[diff[1]]];
  const d: Stats = {
    y1: a.y1 === null || b.y1 === null ? null : a.y1 - b.y1,
    ec: a.ec === null || b.ec === null ? null : a.ec - b.ec,
    y2: a.y2 === null || b.y2 === null ? null : a.y2 - b.y2,
  };
  return { rows: full.map((v, i) => pack(v, draws[i])), diff: pack(d, diffs) };
}

/** The 0.5.8 call on a set, and the cards it puts first and second: the card to take (else the best scored card), and the close call. */
export type Scorer = (reads: Reads) => Call | null;
export function firstOf(c: Call): number | null {
  const p = c.take
    ? c.plates[c.take - 1]
    : [...c.plates].filter((x) => x.score !== null).sort((a, b) => (b.score as number) - (a.score as number) || a.slot - b.slot)[0];
  return p?.itemId ?? null;
}
/** R5: 0.5.8's second card, the one its close call marks (within 0.10 of the first, no re-roll called); else null. */
export function secondOf(c: Call): number | null {
  return c.tie ? (c.plates[c.tie - 1]?.itemId ?? null) : null;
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

/** R6: the item ids of the cards tied for a call's first card at 2 decimals, the first card included. */
export function tiedFirst(c: Call): number[] {
  const first = c.take
    ? c.plates[c.take - 1]
    : [...c.plates].filter((x) => x.score !== null).sort((a, b) => (b.score as number) - (a.score as number) || a.slot - b.slot)[0];
  if (!first || first.itemId === null) return [];
  if (first.score === null) return [first.itemId];
  const top = Math.round(first.score * 100);
  return c.plates.filter((p) => p.itemId !== null && p.score !== null && Math.round(p.score * 100) === top).map((p) => p.itemId as number);
}
/** R6: a build's Y1 and Y2 hit (the kept card among the cards tied for first) and its either-card hit (that, or the close call's second card). */
export function scoredOf(c: Call, r: SetRow): Scored {
  const hit = tiedFirst(c).includes(r.kept as number) ? 1 : 0;
  return { m: r.m, y1: hit, ec: hit || secondOf(c) === r.kept ? 1 : 0, y2: hit, won: r.won };
}

export interface Row extends WithSe {
  name: string;
  /** Test sets on which the build names a second card (its close call). */
  twoCard: number;
  /** Test sets on which two or three cards tie for the build's first card at 2 decimals. */
  tied: number;
}
/** The rows on a set of Test sets (random, 0.5.8, the per-card fit, 0.5.9) and 0.5.9 minus 0.5.8. */
export interface Sample {
  sets: number;
  rows: Row[];
  diff: WithSe;
}
/** A hero with MIN_HERO_COVERED or more covered Test sets: 0.5.9's Y1 minus 0.5.8's on them, with its SE. */
export interface HeroLine {
  hero: number;
  name: string;
  sets: number;
  y058: number | null;
  y059: number | null;
  d: number | null;
  se: number | null;
}
/** R9: solid = 0.5.9's Y1 is SOLID_POINTS or more above 0.5.8's on all Test sets and above it by over 2 SE on the covered sets. */
export interface Solid {
  solid: boolean;
  /** All Test sets: the difference, its SE, and how far it is short of SOLID_POINTS (0 when it is not). */
  all: { d: number | null; se: number | null; ok: boolean; short: number | null };
  /** The covered sets: the difference, its SE, and how far it is short of 2 SE (0 when it is not). */
  covered: { d: number | null; se: number | null; ok: boolean; short: number | null };
}
export interface RerollCount {
  sets: number;
  callYesRerolled: number;
  callYesKept: number;
  callNoRerolled: number;
  callNoKept: number;
}
/** A fitted table's call on a draft, given 0.5.8's call on it (scripts/train/fit059.ts). */
export type Fitted = (reads: Reads, c058: Call) => Call | null;
/** What the fit hands the report (build/train/fit-059.json); no account id. */
export interface FitFacts {
  /** Fit sets and matches fitted, the newest of them, and the first Test match they stop below. */
  sets: number;
  matches: number;
  newest: number;
  before: number;
  /** The penalty chosen for 0.5.9 and for the per-card fit, and Y1 on the newest Fit sets per penalty tried. */
  l2: number;
  perCardL2: number;
  tried: { l2: number; y1: number; perCard: number }[];
  holdSets: number;
  heroCards: number;
  cards: number;
  inputs: number;
  /** The context weights largest in size: utility per standard deviation of the input. */
  weights: { name: string; w: number }[];
  /** The 0.5.9 table packed as the mod carries it (data/fit-059.json's `table`), in bytes of JSON. */
  bytes: number;
}
/** What the build hands the yardstick: the calls, the qualifying Fit offers of a card, names, the fit's facts. */
export interface Builds {
  s058: Scorer;
  /** 0.5.9: the fitted scorer. */
  s059: Fitted;
  /** The per-card fit: the same without context inputs. */
  perCard: Fitted;
  /** 0.5.9's fits on shuffled kept cards, one per seed. */
  shuffles?: Fitted[];
  /** port.ts with 0.5.8's own rows: checked against s058 on every Test set it scores. */
  port058?: Scorer;
  /** The mod's own call (callFor with the packed table of data/fit-059.json): checked against s059 on every Test set. */
  shipped?: Scorer;
  offers: (hero: number, c: { id: number; enhanced: boolean }) => number;
  heroName: (id: number) => string;
  fit: FitFacts;
}

/** What the report prints of the drafts; no account id. */
/**
 * The shuffled fits on a list of Test sets. `y1` is the mean of their Y1s, where a set whose k tied first cards hold the
 * kept card counts 1 / k (a fit that knows nothing rates cards alike, and a tie counted whole would score above chance by
 * the ties alone); `y1Ties` counts such a set whole, as the rows do; `low` and `high` are the single fits furthest out.
 * `chance` is what a random pick scores on the same sets, the mean of 1 over the cards offered. `y1se` is the SE of y1
 * minus chance: `seTest` (the Test matches drawn again, the same draws for both) and `seFits` (the spread of the fits
 * over the root of their count) together. `ok`: y1 within 2 SE of chance.
 */
export interface ShuffledOn {
  sets: number;
  y1: number | null;
  y1se: number | null;
  seTest: number | null;
  seFits: number | null;
  low: number | null;
  high: number | null;
  chance: number | null;
  y1Ties: number | null;
  tied: number;
  ok: boolean;
}

export interface Yardstick {
  made: string;
  matches: number;
  fitMatches: number;
  testMatches: number;
  /** The first Test match. */
  firstTest: number | null;
  /** Player slots of the matches by mark, distinct players, and the qualifying slots left out. */
  players: {
    slots: number;
    badge: number;
    wr: number;
    both: number;
    qualifying: number;
    accounts: { all: number; badge: number; wr: number; both: number; qualifying: number };
    read: number;
    out: Record<OutReason, number>;
  };
  /** Sets of the qualifying players read: all, kept known, rerolled; Fit sets with a kept card, Test sets scored. */
  sets: { all: number; keptKnown: number; rerolled: number; fit: number; test: number };
  /** Test sets with a known kept card that 0.5.8 or a fit could not score (an unread card or no data for the hero), left out of every row. */
  unread: number;
  /** R8: random, 0.5.8, the per-card fit, 0.5.9 on every scored Test set. */
  rows: Row[];
  /** 0.5.9 minus 0.5.8. */
  diff: WithSe;
  /** R7: the Test sets whose cards each have 50+ qualifying Fit offers on the hero, and those with 100+. */
  covered: Sample;
  covered100: Sample;
  solid: Solid;
  /** The scored Test sets by the cards they offered: a slot with no card leaves two, or one. */
  byCards: { one: number; two: number; three: number };
  /**
   * Done 2: the fits on shuffled kept cards (`fits` of them, one per seed), scored on Test. `all` is every scored Test
   * set; `three` the sets that offered three cards, where a random pick scores exactly 33.3 (a set of two or one lifts
   * it). `ok`: both within 2 SE of their chance rate.
   */
  shuffled: { fits: number; all: ShuffledOn; three: ShuffledOn; ok: boolean } | null;
  minHeroSets: number;
  perHero: HeroLine[];
  /** 0.5.8's re-roll calls, which 0.5.9 keeps, against what the player did. */
  reroll: RerollCount;
  fit: FitFacts;
  /** Hero-cards offered to qualifying Fit players, and those with 50+ and 100+ offers. */
  coverage: { cards: number; cards50: number; cards100: number };
  /** port.ts with 0.5.8's rows against callFor: Test sets compared and those where the call or a score differs. */
  port: { sets: number; mismatches: number };
  /** R11: the mod's call (callFor on the packed table it carries) against the 0.5.9 row's call: Test sets compared and those that differ. */
  ship: { sets: number; mismatches: number } | null;
  tableSwap: typeof TABLE_SWAP;
}

/**
 * The withdrawn table-swap 0.5.9 (0.5.8's rows on tables counted from qualifying players only), for the report's Cause
 * screen: its Y1 on the 12,038 Test sets (the yardstick run of 2026-12-10 10:09 ET, commit 95fe88a) and the probes of
 * plans/research/why-table-swap-lost.md, Y1 on every 8th Test set (`sample`) and on the 531 covered sets.
 */
export const TABLE_SWAP = {
  y1: 50.8,
  sampleSets: 1505,
  v058: { sample: 58.4, covered: 58.9 },
  swap: { sample: 51.0, covered: 54.8 },
  /** 0.5.8 with only the table-swap's item_stats. */
  itemStats: { sample: 48.6, covered: 50.8 },
  /** The highest Fit picks over offers first, alone. */
  pickAlone: { sample: 22.6, covered: 59.9 },
};

const kindOf = (p: DraftPlayer): 'badge' | 'wr' | 'both' | null => (p.marks.badge && p.marks.wr ? 'both' : p.marks.badge ? 'badge' : p.marks.wr ? 'wr' : null);
/** Heroes with this many covered Test sets get a line. */
export const MIN_HERO_COVERED = 30;
/** R7: each card of a covered Test set has this many qualifying Fit offers on the hero. */
export const MIN_COVER_OFFERS = 50;
export const MORE_COVER_OFFERS = 100;
/** R9. */
export const SOLID_POINTS = 5;

const sameCall = (a: Call, b: Call): boolean =>
  a.take === b.take && a.reroll === b.reroll && a.tie === b.tie && a.plates.every((p, i) => p.score === b.plates[i]?.score);

/** R9: the verdict from the two differences. */
export function solidOf(all: WithSe, covered: WithSe): Solid {
  const a = all.y1;
  const c = covered.y1;
  const cse = covered.y1se;
  const okA = a !== null && Math.round(a * 10) >= SOLID_POINTS * 10;
  const okC = c !== null && cse !== null && c > 2 * cse;
  return {
    solid: okA && okC,
    all: { d: a, se: all.y1se, ok: okA, short: a === null ? null : okA ? 0 : SOLID_POINTS - a },
    covered: { d: c, se: cse, ok: okC, short: c === null || cse === null ? null : okC ? 0 : 2 * cse - c },
  };
}

export function yardstick(ds: DraftMatch[], g: GameFacts, builds: Builds): Yardstick {
  const { fit, test } = splitMatches(ds.map((d) => d.m));
  const out: Record<OutReason, number> = { 'no pawn': 0, 'pawn under 3': 0, 'pawn two ways': 0, 'no game time': 0, 'over 5 rounds': 0 };
  const players = { slots: 0, badge: 0, wr: 0, both: 0, qualifying: 0, accounts: { all: 0, badge: 0, wr: 0, both: 0, qualifying: 0 }, read: 0, out };
  const seen = new Map<number, DraftPlayer>();
  const qualAccounts = new Set<number>();
  const sets = { all: 0, keptKnown: 0, rerolled: 0, fit: 0, test: 0 };
  const all: SetRow[] = [];
  const offered = new Map<string, number>();
  for (const d of ds) {
    for (const p of d.players) {
      players.slots++;
      const k = kindOf(p);
      if (k) players[k]++;
      seen.set(p.acc, p);
      if (!p.qual) continue;
      players.qualifying++;
      qualAccounts.add(p.acc);
      if (p.out) {
        out[p.out]++;
        continue;
      }
      players.read++;
      for (const s of p.sets) {
        sets.all++;
        if (s.kept !== null) sets.keptKnown++;
        if (s.rer === 'yes') sets.rerolled++;
      }
    }
    const rows = rowsOf(d, g);
    all.push(...rows);
    if (fit.has(d.m)) for (const r of rows) for (const c of r.cards) offered.set(`${r.hero}|${cardKey(c)}`, builds.offers(r.hero, c));
  }
  players.accounts.all = seen.size;
  players.accounts.qualifying = qualAccounts.size;
  for (const p of seen.values()) {
    const k = kindOf(p);
    if (k) players.accounts[k]++;
  }
  const known = all.filter((r) => r.kept !== null);
  const usable = (c: Call | null): Call | null => (c && c.call !== 'none' && firstOf(c) !== null ? c : null);
  const calls = new Map<SetRow, Call | null>();
  const c058 = (r: SetRow): Call | null => {
    if (!calls.has(r)) {
      const reads = readsOf(r, g);
      calls.set(r, usable(reads ? builds.s058(reads) : null));
    }
    return calls.get(r) ?? null;
  };
  const port = { sets: 0, mismatches: 0 };
  const ship = { sets: 0, mismatches: 0 };
  // the Test sets every build scores: every row is measured on these
  const tests: { r: SetRow; a: Call; pc: Call; b: Call; sh: (Call | null)[] }[] = [];
  let unread = 0;
  for (const r of known.filter((x) => test.has(x.m))) {
    const a = c058(r);
    const reads = readsOf(r, g);
    const b = a && reads ? usable(builds.s059(reads, a)) : null;
    const pc = a && reads ? usable(builds.perCard(reads, a)) : null;
    if (!a || !b || !pc || !reads) {
      unread++;
      continue;
    }
    tests.push({ r, a, pc, b, sh: (builds.shuffles ?? []).map((f) => usable(f(reads, a))) });
    if (builds.port058) {
      const p = builds.port058(reads);
      port.sets++;
      if (!p || !sameCall(a, p)) port.mismatches++;
    }
    if (builds.shipped) {
      const p = builds.shipped(reads);
      ship.sets++;
      if (!p || !sameCall(b, p) || p.call !== b.call) ship.mismatches++;
    }
  }
  sets.fit = known.filter((r) => fit.has(r.m)).length;
  sets.test = tests.length;
  const pick = rng(7);
  const draws = tests.map(({ r }) => r.cards[Math.floor(pick() * r.cards.length)].id);
  const sample = (idx: number[]): Sample => {
    const rnd: Scored[] = [];
    const lists: Scored[][] = [[], [], []];
    const two = [0, 0, 0];
    const tied = [0, 0, 0];
    for (const i of idx) {
      const { r, a, pc, b } = tests[i];
      const second = secondOf(a);
      // 1 in the cards offered (1 in 3 on a full set), and one more where 0.5.8 names a second card; Y2 from a seeded
      // random first card
      const k = r.cards.length;
      rnd.push({ m: r.m, y1: 1 / k, ec: Math.min(1, (1 + (second !== null ? 1 : 0)) / k), y2: draws[i] === r.kept ? 1 : 0, won: r.won });
      [a, pc, b].forEach((c, k) => {
        if (secondOf(c) !== null) two[k]++;
        if (tiedFirst(c).length > 1) tied[k]++;
        lists[k].push(scoredOf(c, r));
      });
    }
    const bs = bootstrap([rnd, ...lists], [3, 1]);
    return {
      sets: idx.length,
      rows: [
        { name: 'random', ...bs.rows[0], twoCard: two[0], tied: 0 },
        { name: '0.5.8', ...bs.rows[1], twoCard: two[0], tied: tied[0] },
        { name: 'per-card fit', ...bs.rows[2], twoCard: two[1], tied: tied[1] },
        { name: '0.5.9', ...bs.rows[3], twoCard: two[2], tied: tied[2] },
      ],
      diff: bs.diff,
    };
  };
  const every = tests.map((_, i) => i);
  const full = sample(every);
  const coveredAt = (n: number): number[] => every.filter((i) => tests[i].r.cards.every((c) => builds.offers(tests[i].r.hero, c) >= n));
  const cov = coveredAt(MIN_COVER_OFFERS);
  const covered = sample(cov);
  const covered100 = sample(coveredAt(MORE_COVER_OFFERS));
  const heroes = [...new Set(cov.map((i) => tests[i].r.hero))].sort((x, y) => x - y);
  const perHero: HeroLine[] = [];
  for (const hero of heroes) {
    const idx = cov.filter((i) => tests[i].r.hero === hero);
    if (idx.length < MIN_HERO_COVERED) continue;
    const s = sample(idx);
    perHero.push({ hero, name: builds.heroName(hero), sets: idx.length, y058: s.rows[1].y1, y059: s.rows[3].y1, d: s.diff.y1, se: s.diff.y1se });
  }
  // Done 2: the shuffled fits on Test, a tie for first counted as 1 / k, against a random pick on the same sets
  let shuffled: Yardstick['shuffled'] = null;
  const fits = builds.shuffles?.length ?? 0;
  const shuffledOn = (list: typeof tests): ShuffledOn => {
    const none = { y1: null, y1se: null, seTest: null, seFits: null, low: null, high: null, chance: null, y1Ties: null };
    if (!list.length) return { sets: 0, ...none, tied: 0, ok: false };
    const mean: Scored[] = [];
    const chance: Scored[] = [];
    const frac = new Array<number>(fits).fill(0);
    let whole = 0;
    let ties = 0;
    for (const { r, sh } of list) {
      let f = 0;
      sh.forEach((c, k) => {
        const t = c ? tiedFirst(c) : [];
        if (t.length > 1) ties++;
        if (!t.includes(r.kept as number)) return;
        frac[k] += 1 / t.length;
        whole++;
        f += 1 / t.length;
      });
      mean.push({ m: r.m, y1: f / fits, ec: 0, y2: 0, won: r.won });
      chance.push({ m: r.m, y1: 1 / r.cards.length, ec: 0, y2: 0, won: r.won });
    }
    const bs = bootstrap([mean, chance], [0, 1]);
    const y1s = frac.map((v) => (100 * v) / list.length);
    const seFits = fits > 1 ? (sd(y1s) ?? 0) / Math.sqrt(fits) : 0;
    const seTest = bs.diff.y1se ?? 0;
    const se = Math.sqrt(seTest ** 2 + seFits ** 2);
    return {
      sets: list.length,
      y1: bs.rows[0].y1,
      y1se: se,
      seTest,
      seFits,
      low: Math.min(...y1s),
      high: Math.max(...y1s),
      chance: bs.rows[1].y1,
      y1Ties: (100 * whole) / fits / list.length,
      tied: Math.round(ties / fits),
      ok: bs.diff.y1 !== null && Math.abs(bs.diff.y1) <= 2 * se + 1e-9,
    };
  };
  if (fits && tests.length) {
    const all = shuffledOn(tests);
    const three = shuffledOn(tests.filter((t) => t.r.cards.length === 3));
    shuffled = { fits, all, three, ok: all.ok && three.ok };
  }
  // 0.5.8's re-roll calls (0.5.9 keeps them) against what the player did, on Test sets with a re-roll left where the
  // player rerolled or kept a known card
  const reroll: RerollCount = { sets: 0, callYesRerolled: 0, callYesKept: 0, callNoRerolled: 0, callNoKept: 0 };
  for (const r of all) {
    if (!test.has(r.m) || !r.rerolls || (r.rer === 'no' && r.kept === null)) continue;
    const c = c058(r);
    if (!c) continue;
    reroll.sets++;
    if (c.reroll) {
      if (r.rer === 'yes') reroll.callYesRerolled++;
      else reroll.callYesKept++;
    } else if (r.rer === 'yes') reroll.callNoRerolled++;
    else reroll.callNoKept++;
  }
  const offers = [...offered.values()];
  return {
    made: `${etStamp(new Date())} ET`,
    matches: ds.length,
    fitMatches: fit.size,
    testMatches: test.size,
    firstTest: test.size ? Math.min(...test) : null,
    players,
    sets,
    unread,
    rows: full.rows,
    diff: full.diff,
    covered,
    covered100,
    solid: solidOf(full.diff, covered.diff),
    byCards: {
      one: tests.filter((t) => t.r.cards.length === 1).length,
      two: tests.filter((t) => t.r.cards.length === 2).length,
      three: tests.filter((t) => t.r.cards.length === 3).length,
    },
    shuffled,
    minHeroSets: MIN_HERO_COVERED,
    perHero,
    reroll,
    fit: builds.fit,
    coverage: {
      cards: offers.length,
      cards50: offers.filter((n) => n >= MIN_COVER_OFFERS).length,
      cards100: offers.filter((n) => n >= MORE_COVER_OFFERS).length,
    },
    port,
    ship: builds.shipped ? ship : null,
    tableSwap: TABLE_SWAP,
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

/** The fit's facts for the report. */
export function fitFacts(t: FitTable, weights: { name: string; w: number }[]): FitFacts {
  return {
    sets: t.sets,
    matches: t.matches,
    newest: t.newest,
    before: t.before,
    l2: t.full.l2,
    perCardL2: t.perCard.l2,
    tried: t.tried,
    holdSets: t.holdSets,
    heroCards: Object.keys(t.full.heroCard).length,
    cards: Object.keys(t.full.card).length,
    inputs: t.full.w.length,
    weights,
    bytes: Buffer.byteLength(JSON.stringify(packFit(t.full))),
  };
}

/** npm run yardstick. Not awaited at the top level: report.ts imports this module, so the module has to finish loading first. */
async function main(): Promise<void> {
  const { fullData, fullInput, slimData } = await import('../slim.ts');
  const { callAs } = await import('../report.ts');
  const { readTables, offersOf, QUALIFYING, FIT_059, FIT_DATA } = await import('./qualifying.ts');
  const { callFitted, infoOf, topWeights } = await import('./fit059.ts');
  const { callPort } = await import('./port.ts');
  const { movesOf, withRules } = await import('../../src/draft/core.ts');
  const full = fullData();
  const g = gameFactsOf(full);
  const ds = readDrafts();
  if (!ds.length) {
    console.log(`no drafts at ${DRAFTS}: run npm run drafts:read (or npm run drafts:fetch) first`);
    process.exit(1);
  }
  const tables = readTables();
  const table = existsSync(FIT_059) ? (JSON.parse(readFileSync(FIT_059, 'utf8')) as FitTable) : null;
  if (!tables || !table) {
    console.log(`no qualifying tables at ${QUALIFYING} or no fit at ${FIT_059}: run npm run qualifying first`);
    process.exit(1);
  }
  // R1: the fit must come from this split, every set of it from a match below the first Test match
  const { fit, test } = splitMatches(ds.map((d) => d.m));
  const firstTest = Math.min(...test);
  if (tables.fit.length !== fit.size || tables.fit.some((m) => !fit.has(m)) || table.before !== firstTest || table.newest >= firstTest) {
    console.log(`the tables at ${QUALIFYING} or the fit at ${FIT_059} come from another split of the drafts: run npm run qualifying again`);
    process.exit(1);
  }
  // R11: the table the mod carries must be this fit's
  const carried = existsSync(FIT_DATA) ? (JSON.parse(readFileSync(FIT_DATA, 'utf8')) as { made: string }) : null;
  if (carried?.made !== table.made) {
    console.log(`${FIT_DATA} is not the fit of ${FIT_059} (made ${carried?.made ?? 'never'} against ${table.made}): run npm run qualifying again`);
    process.exit(1);
  }
  const model = existsSync(join(ROOT, 'data', 'model.json')) ? JSON.parse(readFileSync(join(ROOT, 'data', 'model.json'), 'utf8')) : null;
  const images = slimData(full).images;
  const info = infoOf(full.items);
  const t = Date.now();
  const y = yardstick(ds, g, {
    s058: (reads) => callAs(reads, 8),
    s059: (reads, c) => callFitted(table.full, reads, c, info),
    perCard: (reads, c) => callFitted(table.perCard, reads, c, info),
    shuffles: table.shuffles.map((m) => (reads: Reads, c: Call) => callFitted(m, reads, c, info)),
    port058:
      process.env.SBH_PORT === '0'
        ? undefined
        : (reads) => {
            const input = fullInput(full, reads.hero);
            return input ? withRules(8, () => callPort(input, reads, (id) => movesOf(input, id, reads.owned).map((m) => m.value), { model, images })) : null;
          },
    shipped: (reads) => callAs(reads, 9),
    offers: (hero, c) => offersOf(tables, hero, c),
    heroName: (id) => full.heroes.find((h: any) => h.id === id)?.name ?? `hero ${id}`,
    fit: fitFacts(table, topWeights(table.full)),
  });
  writeFileSync(YARDSTICK, JSON.stringify(y, null, 1) + '\n');
  console.log(
    `${YARDSTICK} written in ${Math.round((Date.now() - t) / 1000)} s: ${y.matches} matches, ${y.sets.all} sets of qualifying players, ${y.sets.test} Test sets`,
  );
  const f = (v: number | null): string => (v === null ? 'none' : v.toFixed(1));
  const line = (r: WithSe & { name: string }): string =>
    `${r.name}: Y1 ${f(r.y1)} (SE ${f(r.y1se)}), either card ${f(r.ec)} (SE ${f(r.ecse)}), Y2 ${f(r.y2)} (SE ${f(r.y2se)})`;
  for (const r of [...y.rows, { name: '0.5.9 minus 0.5.8', ...y.diff }]) console.log(line(r));
  for (const [name, s] of [
    ['50+', y.covered],
    ['100+', y.covered100],
  ] as const) {
    console.log(`covered at ${name} Fit offers, ${s.sets} sets:`);
    for (const r of [...s.rows, { name: '0.5.9 minus 0.5.8', ...s.diff }]) console.log(`  ${line(r)}`);
  }
  console.log(`port of 0.5.8 against callFor: ${y.port.mismatches} of ${y.port.sets} differ`);
  if (y.ship) console.log(`the mod's 0.5.9 call (callFor on data/fit-059.json) against the 0.5.9 row: ${y.ship.mismatches} of ${y.ship.sets} differ`);
  if (y.shuffled) {
    const line = (name: string, h: ShuffledOn): string =>
      `${name} (${h.sets} sets): mean Y1 ${f(h.y1)} with a tie counted 1 / k (single fits ${f(h.low)} to ${f(h.high)}; ${f(h.y1Ties)} with ties whole, ${h.tied} tied sets a fit), a random pick ${f(h.chance)}, SE of the difference ${f(h.y1se)} (Test ${f(h.seTest)}, fits ${f(h.seFits)}), within 2 SE: ${h.ok ? 'yes' : 'no'}`;
    console.log(`${y.shuffled.fits} shuffled fits; ${line('three-card Test sets', y.shuffled.three)}; ${line('all Test sets', y.shuffled.all)}`);
  }
  console.log(
    `solid: ${y.solid.solid ? 'yes' : 'no'} (all ${f(y.solid.all.d)}, SE ${f(y.solid.all.se)}; covered ${f(y.solid.covered.d)}, SE ${f(y.solid.covered.se)})`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
