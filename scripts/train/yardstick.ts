// The pick-agreement yardstick on the high-elo drafts of build/train/drafts.jsonl.gz (npm run drafts:read). Sets of
// qualifying players with a known kept card; the older 350 matches by id are Fit, the newer 150 Test. Y1 is the share of
// Test sets whose kept card is among the cards tied for a build's first card (equal at 2 decimals); the either-card rate
// also counts the close call's second card; Y2 is the match win rate of Test sets where Y1 hits minus that of the others,
// in points. Rows: random, 0.5.8 and 0.5.9 (scripts/train/score059.ts, from qualifying Fit players only), on every scored
// Test set and on those whose cards each have 50+ qualifying Fit offers on the hero. Each number, and 0.5.9 minus 0.5.8,
// has a match-cluster bootstrap SE (200 resamples); per hero with 200+ Test sets too. Writes data/yardstick.json, which
// the report prints; it holds no account id.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import type { Call, Reads } from '../../src/draft/core.ts';
import { ROOT, etStamp } from '../lib.ts';
import type { DraftMatch, DraftPlayer, OutReason, RerollMark } from './drafts.ts';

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
/** The rows on a set of Test sets and 0.5.9 minus 0.5.8. */
export interface Sample {
  sets: number;
  rows: Row[];
  diff: WithSe;
}
/** R7: a hero with 200+ Test sets, 0.5.9's Y1 minus 0.5.8's with its SE; named when below by over 2 SE. */
export interface HeroLine {
  hero: number;
  name: string;
  sets: number;
  y058: number | null;
  y059: number | null;
  d: number | null;
  se: number | null;
  below: boolean;
}
/** R8: the three checks 0.5.9 has to pass to ship, with their margins. */
export interface Ship {
  beats: boolean;
  /** Test Y1 above 0.5.8 by over 2 SE: the difference, its SE, and how far it is past (positive) or short of (negative) 2 SE. */
  y1: { d: number | null; se: number | null; past: number | null; ok: boolean };
  /** Y2 not below 0.5.8's: the difference. */
  y2: { d: number | null; se: number | null; ok: boolean };
  /** No hero named by R7. */
  heroes: { named: string[]; ok: boolean };
}
export interface RerollCount {
  sets: number;
  callYesRerolled: number;
  callYesKept: number;
  callNoRerolled: number;
  callNoKept: number;
}
/** What the build hands the yardstick: the two calls, the qualifying Fit offers of a card (R11), names, coverage. */
export interface Builds {
  s058: Scorer;
  s059: Scorer;
  /** port.ts with 0.5.8's own rows: checked against s058 on every Test set it scores. */
  port058?: Scorer;
  offers: (hero: number, c: { id: number; enhanced: boolean }) => number;
  heroName: (id: number) => string;
  coverage: Yardstick['coverage'];
}

/** What the report prints of the drafts; no account id. */
export interface Yardstick {
  made: string;
  matches: number;
  fitMatches: number;
  testMatches: number;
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
  /** Test sets with a known kept card that 0.5.8 or 0.5.9 could not score (an unread card or no data for the hero), left out of every row. */
  unread: number;
  /** R9: random, 0.5.8, 0.5.9 on every scored Test set. */
  rows: Row[];
  /** 0.5.9 minus 0.5.8. */
  diff: WithSe;
  /** R11: the Test sets whose cards each have 50+ qualifying Fit offers on the hero. */
  covered: Sample;
  /** R7. */
  minHeroSets: number;
  perHero: HeroLine[];
  ship: Ship;
  reroll: { '0.5.8': RerollCount; '0.5.9': RerollCount };
  /** Hero-cards offered to qualifying Fit players and those with a pick rate (50+ offers); hero-items picked and those with a win rate (50+ picks). */
  coverage: {
    cards: number;
    cardsRated: number;
    items: number;
    itemsRated: number;
    pairsRated: number;
    vsRated: number;
    enhancedRated: number;
    modelHeroes: number[];
    /** Where the counts come from: qualifying player-matches and sets of the Fit replays (offers), qualifying player-matches of the metadata below the first Test match (picks). */
    fitPlayers: number;
    fitSets: number;
    metaPlayers: number;
  };
  /** Test cards (one per card of a scored set) that 0.5.9 has a pick rate for. */
  testCards: { all: number; rated: number };
  /** port.ts with 0.5.8's rows against callFor: Test sets compared and those where the call or a score differs. */
  port: { sets: number; mismatches: number };
}

const kindOf = (p: DraftPlayer): 'badge' | 'wr' | 'both' | null => (p.marks.badge && p.marks.wr ? 'both' : p.marks.badge ? 'badge' : p.marks.wr ? 'wr' : null);
/** R7: heroes with this many scored Test sets get a line. */
export const MIN_HERO_SETS = 200;
/** R11: each card of a well-covered Test set has this many qualifying Fit offers on the hero. */
export const MIN_COVER_OFFERS = 50;

const sameCall = (a: Call, b: Call): boolean =>
  a.take === b.take && a.reroll === b.reroll && a.tie === b.tie && a.plates.every((p, i) => p.score === b.plates[i]?.score);

export function yardstick(ds: DraftMatch[], g: GameFacts, builds: Builds): Yardstick {
  const { fit, test } = splitMatches(ds.map((d) => d.m));
  const out: Record<OutReason, number> = { 'no pawn': 0, 'pawn under 3': 0, 'pawn two ways': 0, 'no game time': 0, 'over 5 rounds': 0 };
  const players = { slots: 0, badge: 0, wr: 0, both: 0, qualifying: 0, accounts: { all: 0, badge: 0, wr: 0, both: 0, qualifying: 0 }, read: 0, out };
  const seen = new Map<number, DraftPlayer>();
  const qualAccounts = new Set<number>();
  const sets = { all: 0, keptKnown: 0, rerolled: 0, fit: 0, test: 0 };
  const all: SetRow[] = [];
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
    all.push(...rowsOf(d, g));
  }
  players.accounts.all = seen.size;
  players.accounts.qualifying = qualAccounts.size;
  for (const p of seen.values()) {
    const k = kindOf(p);
    if (k) players.accounts[k]++;
  }
  const known = all.filter((r) => r.kept !== null);
  const memo = (score: Scorer): ((r: SetRow) => Call | null) => {
    const calls = new Map<SetRow, Call | null>();
    return (r) => {
      if (!calls.has(r)) {
        const reads = readsOf(r, g);
        const c = reads ? score(reads) : null;
        calls.set(r, c && c.call !== 'none' && firstOf(c) !== null ? c : null);
      }
      return calls.get(r) ?? null;
    };
  };
  const c058 = memo(builds.s058);
  const c059 = memo(builds.s059);
  const port = { sets: 0, mismatches: 0 };
  // the Test sets both builds score: every row is measured on these
  const tests: { r: SetRow; a: Call; b: Call }[] = [];
  let unread = 0;
  for (const r of known.filter((x) => test.has(x.m))) {
    const a = c058(r);
    const b = c059(r);
    if (!a || !b) {
      unread++;
      continue;
    }
    tests.push({ r, a, b });
    if (builds.port058) {
      const reads = readsOf(r, g) as Reads;
      const p = builds.port058(reads);
      port.sets++;
      if (!p || !sameCall(a, p)) port.mismatches++;
    }
  }
  sets.fit = known.filter((r) => fit.has(r.m)).length;
  sets.test = tests.length;
  const pick = rng(7);
  const draws = tests.map(({ r }) => r.cards[Math.floor(pick() * r.cards.length)].id);
  const sample = (idx: number[]): Sample => {
    const rnd: Scored[] = [];
    const v058: Scored[] = [];
    const v059: Scored[] = [];
    let two058 = 0;
    let two059 = 0;
    let tied058 = 0;
    let tied059 = 0;
    for (const i of idx) {
      const { r, a, b } = tests[i];
      const second = secondOf(a);
      if (second !== null) two058++;
      if (secondOf(b) !== null) two059++;
      if (tiedFirst(a).length > 1) tied058++;
      if (tiedFirst(b).length > 1) tied059++;
      // 1 in 3, and (1 + s) / 3 over the sets where 0.5.8 names a second card; Y2 from a seeded random first card
      rnd.push({ m: r.m, y1: 1 / 3, ec: (1 + (second !== null ? 1 : 0)) / 3, y2: draws[i] === r.kept ? 1 : 0, won: r.won });
      v058.push(scoredOf(a, r));
      v059.push(scoredOf(b, r));
    }
    const bs = bootstrap([rnd, v058, v059], [2, 1]);
    return {
      sets: idx.length,
      rows: [
        { name: 'random', ...bs.rows[0], twoCard: two058, tied: 0 },
        { name: '0.5.8', ...bs.rows[1], twoCard: two058, tied: tied058 },
        { name: '0.5.9', ...bs.rows[2], twoCard: two059, tied: tied059 },
      ],
      diff: bs.diff,
    };
  };
  const every = tests.map((_, i) => i);
  const full = sample(every);
  const covered = sample(every.filter((i) => tests[i].r.cards.every((c) => builds.offers(tests[i].r.hero, c) >= MIN_COVER_OFFERS)));
  const heroes = [...new Set(tests.map((t) => t.r.hero))].sort((x, y) => x - y);
  const perHero: HeroLine[] = [];
  for (const hero of heroes) {
    const idx = every.filter((i) => tests[i].r.hero === hero);
    if (idx.length < MIN_HERO_SETS) continue;
    const s = sample(idx);
    const d = s.diff.y1;
    const se = s.diff.y1se;
    perHero.push({
      hero,
      name: builds.heroName(hero),
      sets: idx.length,
      y058: s.rows[1].y1,
      y059: s.rows[2].y1,
      d,
      se,
      below: d !== null && se !== null && d < -2 * se,
    });
  }
  const named = perHero.filter((h) => h.below).map((h) => h.name);
  const dy1 = full.diff.y1;
  const se1 = full.diff.y1se;
  const ship: Ship = {
    beats: false,
    y1: { d: dy1, se: se1, past: dy1 !== null && se1 !== null ? dy1 - 2 * se1 : null, ok: dy1 !== null && se1 !== null && dy1 > 2 * se1 },
    y2: { d: full.diff.y2, se: full.diff.y2se, ok: full.diff.y2 !== null && full.diff.y2 >= 0 },
    heroes: { named, ok: named.length === 0 },
  };
  ship.beats = ship.y1.ok && ship.y2.ok && ship.heroes.ok;
  // re-roll calls against what the player did, on Test sets with a re-roll left where the player rerolled or kept a known card
  const rerollOf = (callOf: (r: SetRow) => Call | null): RerollCount => {
    const n: RerollCount = { sets: 0, callYesRerolled: 0, callYesKept: 0, callNoRerolled: 0, callNoKept: 0 };
    for (const r of all) {
      if (!test.has(r.m) || !r.rerolls || (r.rer === 'no' && r.kept === null)) continue;
      const c = callOf(r);
      if (!c) continue;
      n.sets++;
      if (c.reroll) {
        if (r.rer === 'yes') n.callYesRerolled++;
        else n.callYesKept++;
      } else if (r.rer === 'yes') n.callNoRerolled++;
      else n.callNoKept++;
    }
    return n;
  };
  const testCards = { all: 0, rated: 0 };
  for (const { r } of tests)
    for (const c of r.cards) {
      testCards.all++;
      if (builds.offers(r.hero, c) >= MIN_COVER_OFFERS) testCards.rated++;
    }
  return {
    made: `${etStamp(new Date())} ET`,
    matches: ds.length,
    fitMatches: fit.size,
    testMatches: test.size,
    players,
    sets,
    unread,
    rows: full.rows,
    diff: full.diff,
    covered,
    minHeroSets: MIN_HERO_SETS,
    perHero,
    ship,
    reroll: { '0.5.8': rerollOf(c058), '0.5.9': rerollOf(c059) },
    coverage: builds.coverage,
    testCards,
    port,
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
  const { fullData, fullInput, slimData } = await import('../slim.ts');
  const { callAs } = await import('../report.ts');
  const { readTables, offersOf, coverage, QUALIFYING } = await import('./qualifying.ts');
  const { load059, call059, gameOnly } = await import('./score059.ts');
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
  const b = load059(gameOnly());
  if (!tables || !b) {
    console.log(`no qualifying tables at ${QUALIFYING}: run npm run qualifying first`);
    process.exit(1);
  }
  // R10: the tables must come from this split, the pick tables stopping below its first Test match
  const { fit, test } = splitMatches(ds.map((d) => d.m));
  if (tables.fit.length !== fit.size || tables.fit.some((m) => !fit.has(m)) || tables.metaBefore !== Math.min(...test)) {
    console.log(`the tables at ${QUALIFYING} come from another split of the drafts: run npm run qualifying again`);
    process.exit(1);
  }
  const model = existsSync(join(ROOT, 'data', 'model.json')) ? JSON.parse(readFileSync(join(ROOT, 'data', 'model.json'), 'utf8')) : null;
  const images = slimData(full).images;
  const t = Date.now();
  const y = yardstick(ds, g, {
    s058: (reads) => callAs(reads, 8),
    s059: (reads) => call059(b, reads),
    port058: (reads) => {
      const input = fullInput(full, reads.hero);
      return input ? withRules(8, () => callPort(input, reads, (id) => movesOf(input, id, reads.owned).map((m) => m.value), { model, images })) : null;
    },
    offers: (hero, c) => offersOf(tables, hero, c),
    heroName: (id) => full.heroes.find((h: any) => h.id === id)?.name ?? `hero ${id}`,
    coverage: {
      ...coverage(tables),
      modelHeroes: Object.keys(b.model?.heroes ?? {}).map(Number),
      fitPlayers: tables.players,
      fitSets: tables.sets,
      metaPlayers: tables.metaPlayers,
    },
  });
  writeFileSync(YARDSTICK, JSON.stringify(y, null, 1) + '\n');
  console.log(
    `${YARDSTICK} written in ${Math.round((Date.now() - t) / 1000)} s: ${y.matches} matches, ${y.sets.all} sets of qualifying players, ${y.sets.test} Test sets`,
  );
  const f = (v: number | null): string => (v === null ? 'none' : v.toFixed(1));
  const line = (r: WithSe & { name: string }): string =>
    `${r.name}: Y1 ${f(r.y1)} (SE ${f(r.y1se)}), either card ${f(r.ec)} (SE ${f(r.ecse)}), Y2 ${f(r.y2)} (SE ${f(r.y2se)})`;
  for (const r of [...y.rows, { name: '0.5.9 minus 0.5.8', ...y.diff }]) console.log(line(r));
  console.log(`well covered, ${y.covered.sets} sets:`);
  for (const r of [...y.covered.rows, { name: '0.5.9 minus 0.5.8', ...y.covered.diff }]) console.log(`  ${line(r)}`);
  console.log(`port of 0.5.8 against callFor: ${y.port.mismatches} of ${y.port.sets} differ`);
  console.log(`heroes below by over 2 SE: ${y.ship.heroes.named.join(', ') || 'none'}; ships: ${y.ship.beats ? 'yes' : 'no'}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
