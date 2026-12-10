// Plan R1 to R8: the pick-agreement yardstick on the high-elo drafts of build/train/drafts.jsonl.gz (npm run drafts:read).
// Sets of qualifying players with a known kept card; the older 350 matches by id are Fit, the newer 150 Test. Y1 is the
// share of Test sets whose kept card is a scorer's first card; the either-card rate also counts the second card when it
// lies within the scorer's margin of the first; Y2 is the match win rate of Test sets where the kept card is the first card
// minus that of the other Test sets, in points. Rows: random, 0.5.8 and the high-elo row (kept over offered in the hero's
// own Fit sets, per item id and enhanced flag; no other hero's counts). Each number, and the high-elo row minus 0.5.8, has
// a match-cluster bootstrap SE (200 resamples). Writes data/yardstick.json, which the report prints; it holds no account id.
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
/** R5: 0.5.8 names a second card within this of the first when it calls no re-roll (README, `CLOSE_CALL` in core.ts). */
export const MARGIN_058 = 0.1;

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

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const k = s.length >> 1;
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
};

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
  for (const p of d.players) {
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

/** R1: kept and offered counts per hero and card, the card keyed by item id and enhanced flag (`<id>:1` enhanced, `<id>:0` plain). */
export type Shares = Record<string, Record<string, [number, number]>>;
export const cardKey = (c: { id: number; enhanced: boolean }): string => `${c.id}:${c.enhanced ? 1 : 0}`;
export function sharesOf(rows: SetRow[]): Shares {
  const out: Shares = {};
  for (const r of rows) {
    if (r.kept === null) continue;
    const h = (out[String(r.hero)] ??= {});
    for (const c of r.cards) {
      const v = (h[cardKey(c)] ??= [0, 0]);
      v[1]++;
      if (c.id === r.kept) v[0]++;
    }
  }
  return out;
}
/** R1: a card's kept and offered counts in the hero's own Fit sets; [0, 0] when never offered to the hero. */
export function countOf(sh: Shares, hero: number, c: { id: number; enhanced: boolean }): [number, number] {
  return sh[String(hero)]?.[cardKey(c)] ?? [0, 0];
}

export interface Ranked {
  slot: number;
  id: number;
  enhanced: boolean;
  /** Kept over offered on the hero; null when never offered to him (ranks last). */
  share: number | null;
  offers: number;
}
/** R1, R2: the cards in the high-elo row's order: by share, a card never offered to the hero last; ties to more offers, then the earlier slot. */
export function highOrder(sh: Shares, hero: number, cards: { id: number; enhanced: boolean }[]): Ranked[] {
  return cards
    .map((c, k) => {
      const [kept, offers] = countOf(sh, hero, c);
      return { slot: k + 1, id: c.id, enhanced: c.enhanced, share: offers ? kept / offers : null, offers };
    })
    .sort((a, b) => (b.share ?? -1) - (a.share ?? -1) || b.offers - a.offers || a.slot - b.slot);
}
/** How far the second card lies below the first in the high-elo row: 0 when both were never offered, Infinity when only the second was not. */
export function highGap(order: Ranked[]): number {
  const [a, b] = order;
  if (!a || !b) return Infinity;
  if (a.share === null && b.share === null) return 0;
  if (b.share === null) return Infinity;
  return (a.share as number) - b.share;
}

/**
 * R5: the high-elo row's margin, the smallest that names a second card on at least `want` Test sets (0.5.8's count of
 * two-card Test sets); `gaps` are the Test sets' gaps between the first and second card.
 */
export function marginFor(gaps: number[], want: number): number {
  if (want <= 0) return 0;
  const s = gaps.filter((g) => Number.isFinite(g)).sort((a, b) => a - b);
  if (!s.length) return 0;
  return s[Math.min(want, s.length) - 1];
}
/** A gap within the margin, ties included (shares are fractions, so a hair of float slack). */
export const within = (gap: number, margin: number): boolean => gap <= margin + 1e-9;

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

export interface PairCount {
  cards: [string, string];
  sets: number;
  fit: number;
  test: number;
  kept: [number, number];
  other: number;
  unknown: number;
  rerolled: number;
}
/** R18: sets offering both cards, and what was kept. */
export function pairCount(rows: SetRow[], ids: [number, number], cards: [string, string], test: Set<number>): PairCount {
  const out: PairCount = { cards, sets: 0, fit: 0, test: 0, kept: [0, 0], other: 0, unknown: 0, rerolled: 0 };
  for (const r of rows) {
    const o = r.cards.map((c) => c.id);
    if (!o.includes(ids[0]) || !o.includes(ids[1])) continue;
    out.sets++;
    if (test.has(r.m)) out.test++;
    else out.fit++;
    if (r.kept === ids[0]) out.kept[0]++;
    else if (r.kept === ids[1]) out.kept[1]++;
    else if (r.kept !== null) out.other++;
    else if (r.rer === 'yes') out.rerolled++;
    else out.unknown++;
  }
  return out;
}

export interface Row extends WithSe {
  name: string;
  /** Test sets on which the scorer names a second card. */
  twoCard: number;
  /** The margin within which it names a second card; null for random. */
  margin: number | null;
}

/** What the report prints of the drafts (R15 to R18 and the extras); no account id. */
export interface Yardstick {
  made: string;
  matches: number;
  fitMatches: number;
  testMatches: number;
  /** Player slots of the matches by mark, distinct players, and the qualifying slots left out (R10, R11, R13). */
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
  /** Sets of the qualifying players read: all, kept known, rerolled; scored on Fit and Test. */
  sets: { all: number; keptKnown: number; rerolled: number; fit: number; test: number };
  /** Test sets with a known kept card that 0.5.8 could not score (an unread card or no data for the hero), left out of every row. */
  unread: number;
  rows: Row[];
  /** The high-elo row minus 0.5.8. */
  diff: WithSe;
  reroll: { sets: number; callYesRerolled: number; callYesKept: number; callNoRerolled: number; callNoKept: number };
  medians: { round: number; sets: number; seconds: number | null }[];
  /** R18: qualifying Solomon players' Fit and Test sets offering both cards. */
  solomon: number;
  pairs: PairCount[];
  shares: Shares;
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
  const fits = known.filter((r) => fit.has(r.m));
  const shares = sharesOf(fits);
  const calls = new Map<SetRow, Call | null>();
  const callOf = (r: SetRow): Call | null => {
    if (!calls.has(r)) {
      const reads = readsOf(r, g);
      calls.set(r, reads ? score(reads) : null);
    }
    return calls.get(r) ?? null;
  };
  // the Test sets 0.5.8 scores: every row is measured on these
  const tests: { r: SetRow; first: number; second: number | null }[] = [];
  let unread = 0;
  for (const r of known.filter((x) => test.has(x.m))) {
    const c = callOf(r);
    const first = c && c.call !== 'none' ? firstOf(c) : null;
    if (first === null) {
      unread++;
      continue;
    }
    tests.push({ r, first, second: secondOf(c as Call) });
  }
  sets.fit = fits.length;
  sets.test = tests.length;
  const two058 = tests.filter((t) => t.second !== null).length;
  const orders = tests.map((t) => highOrder(shares, t.r.hero, t.r.cards));
  const margin = marginFor(orders.map(highGap), two058);
  const pick = rng(7);
  const rnd: Scored[] = [];
  const v058: Scored[] = [];
  const high: Scored[] = [];
  let twoHigh = 0;
  tests.forEach(({ r, first, second }, i) => {
    // R7: 1 in 3, and (1 + s) / 3 over the sets where 0.5.8 names a second card; Y2 from a seeded random first card
    const draw = r.cards[Math.floor(pick() * r.cards.length)].id;
    rnd.push({ m: r.m, y1: 1 / 3, ec: (1 + (second !== null ? 1 : 0)) / 3, y2: draw === r.kept ? 1 : 0, won: r.won });
    const a = first === r.kept ? 1 : 0;
    v058.push({ m: r.m, y1: a, ec: a || second === r.kept ? 1 : 0, y2: a, won: r.won });
    const o = orders[i];
    const h = o[0].id === r.kept ? 1 : 0;
    const two = o.length > 1 && within(highGap(o), margin);
    if (two) twoHigh++;
    high.push({ m: r.m, y1: h, ec: h || (two && o[1].id === r.kept) ? 1 : 0, y2: h, won: r.won });
  });
  const b = bootstrap([rnd, v058, high], [2, 1]);
  // re-roll calls of 0.5.8 against what the player did, on Test sets with a re-roll left where the player rerolled or kept a known card
  const reroll = { sets: 0, callYesRerolled: 0, callYesKept: 0, callNoRerolled: 0, callNoKept: 0 };
  for (const r of all) {
    if (!test.has(r.m) || !r.rerolls || (r.rer === 'no' && r.kept === null)) continue;
    const c = callOf(r);
    if (!c || c.call === 'none') continue;
    reroll.sets++;
    if (c.reroll) {
      if (r.rer === 'yes') reroll.callYesRerolled++;
      else reroll.callYesKept++;
    } else if (r.rer === 'yes') reroll.callNoRerolled++;
    else reroll.callNoKept++;
  }
  const rounds = [...new Set(known.map((r) => r.round))].sort((x, y) => x - y);
  const medians = rounds.map((round) => {
    const xs = known.filter((r) => r.round === round).map((r) => r.s);
    return { round, sets: xs.length, seconds: median(xs) };
  });
  const id = (n: string): number => itemId(n) ?? -1;
  const solomon = heroId('Solomon') ?? -1;
  const pairs = (
    [
      ['Spirit Burn', 'Greater Expansion'],
      ['Mystic Expansion', 'Extra Spirit'],
    ] as [string, string][]
  ).map(([x, y]) =>
    pairCount(
      all.filter((r) => r.hero === solomon),
      [id(x), id(y)],
      [x, y],
      test,
    ),
  );
  return {
    made: `${etStamp(new Date())} ET`,
    matches: ds.length,
    fitMatches: fit.size,
    testMatches: test.size,
    players,
    sets,
    unread,
    rows: [
      { name: 'random', ...b.rows[0], twoCard: two058, margin: null },
      { name: '0.5.8', ...b.rows[1], twoCard: two058, margin: MARGIN_058 },
      { name: 'high-elo row', ...b.rows[2], twoCard: twoHigh, margin },
    ],
    diff: b.diff,
    reroll,
    medians,
    solomon,
    pairs,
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
    console.log(`no drafts at ${DRAFTS}: run npm run drafts:read (or npm run drafts:fetch) first`);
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
  console.log(
    `${YARDSTICK} written in ${Math.round((Date.now() - t) / 1000)} s: ${y.matches} matches, ${y.sets.all} sets of qualifying players, ${y.sets.test} Test sets`,
  );
  const f = (v: number | null): string => (v === null ? 'none' : v.toFixed(1));
  for (const r of [...y.rows, { name: 'high-elo row minus 0.5.8', ...y.diff, twoCard: 0, margin: null }])
    console.log(
      `${r.name}: Y1 ${f(r.y1)} (SE ${f(r.y1se)}), either card ${f(r.ec)} (SE ${f(r.ecse)}), Y2 ${f(r.y2)} (SE ${f(r.y2se)})${r.margin !== null ? `, margin ${r.margin.toFixed(3)} names two cards on ${r.twoCard}` : ''}`,
    );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
