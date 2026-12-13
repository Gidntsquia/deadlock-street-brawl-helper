// The pick-agreement yardstick (plans/PLAN.md, 0.5.10) on the high-elo drafts: sets of qualifying players with a known
// kept card. Old-window matches below FIRST_TEST are Fit, the rest the frozen Test sets; the fresh window
// (drafts-fresh.jsonl.gz) is Test only. Y1 is the share of Test sets whose kept card is among the cards tied for a
// scorer's first card (equal at 2 decimals); either card also counts the close call's second card; Y2 is the match win
// rate of Test sets where Y1 hits minus that of the others, in points. Each number and each gap has a match-cluster
// bootstrap SE (200 resamples). Writes data/yardstick.json, which the report prints; it holds no account id.
import { fork } from 'node:child_process';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { rankCall } from '../../src/draft/fitted.ts';
import type { Call, Reads } from '../../src/draft/types.ts';
import { ROOT, etStamp } from '../lib.ts';
import type { DraftMatch, RerollMark } from './drafts.ts';
import type { PairedFit } from './qualifying.ts';

export const DRAFTS = join(ROOT, 'build', 'train', 'drafts.jsonl.gz');
export const YARDSTICK = join(ROOT, 'data', 'yardstick.json');
export const FRESH = join(ROOT, 'build', 'train', 'drafts-fresh.jsonl.gz');
/** R1: the first Test match. Old-window matches below it are Fit, the rest of the old window are the frozen Test sets. */
export const FIRST_TEST = 149643942;
/** R12: the vpk's cap (1 MB over the 0.4.0 vpk) and the 0.5.9 vpk, which carries data/fit-059.json. */
export const VPK_CAP = 7_557_186;
export const VPK_059 = 7_509_402;
const TEST_MATCHES = new URL('../../data/test-matches.json', import.meta.url);
/** R11: fewer fresh matches than this are not judged. */
export const MIN_FRESH = 100;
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
  cards: { id: number; enhanced: boolean; rare?: boolean }[];
  /** Game time in minutes as the set opened; the mod does not read it. */
  min?: number;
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
        cards: s.o.map((id, k) => ({ id, enhanced: ((s.ub[k] ?? 0) & 4) !== 0, rare: !!s.rare[k] })).filter((c) => c.id !== 0),
        min: at / 60,
        kept: s.kept,
        rer: s.rer,
        s: s.s,
      });
    }
  }
  return out;
}

/** The matches below `first` are Fit, the rest Test (R1). */
export function splitAt(ids: number[], first = FIRST_TEST): { fit: Set<number>; test: Set<number> } {
  return { fit: new Set(ids.filter((m) => m < first)), test: new Set(ids.filter((m) => m >= first)) };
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
  /** Test sets on which two or more cards tie for the scorer's first card at 2 decimals. */
  tied: number;
}
/** The rows on a list of Test sets, and each row after random, 0.5.8 and 0.5.9 minus 0.5.9. */
export interface Sample {
  sets: number;
  matches: number;
  rows: Row[];
  gaps: (WithSe & { name: string })[];
}
export interface HeroLine {
  hero: number;
  name: string;
  sets: number;
  y059: number | null;
  yNew: number | null;
  d: number | null;
  se: number | null;
}
export interface CurvePoint {
  share: number;
  fitSets: number;
  y1: number | null;
  y1se: number | null;
  /** Frozen Test sets whose cards each have 50+ offers in these Fit sets. */
  covered: number;
}
/** A fitted scorer's call on a draft, given 0.5.8's call on it. */
export type Fitted = (reads: Reads, ruled: Call) => Call | null;
/** A candidate's utilities for a set's cards, given 0.5.8's call on it; null when it cannot score the set. */
export type Utilities = (r: SetRow, ruled: Call) => number[] | null;
export interface Builds {
  firstTest?: number;
  s058: Scorer;
  /** 0.5.9 as shipped (data/fit-059.json). */
  s059: Fitted;
  /** refit, logit, trees, all inputs offline, in that order. */
  scorers: { name: string; u: Utilities }[];
  /** R14: the logit fitted on the oldest shares of the Fit matches; `newest` is the last match each read. */
  curve: { share: number; fitSets: number; newest: number; u: Utilities }[];
  /** The logit's fits on shuffled kept cards, one per seed. */
  shuffles?: Utilities[];
  port058?: Scorer;
  /** The mod's own call under rules 9: checked against 0.5.9's on every Test set. */
  shipped?: Scorer;
  /** The mod's own call with 0.5.10's table: checked against the logit's; the report's check when 0.5.10 ships. */
  shippedNew?: Scorer;
  /** 0.5.14: the mod's call under rules 14, checked against `shippedNew`'s (rules 13) on every Test set. */
  shipped14?: Scorer;
  /** 0.5.12: the cards of the mod's call whose tier row is not the hero part of the call's own inputs. */
  tierRowOff?: (reads: Reads, c: Call) => number;
  /** R12: the bytes the vpk cap leaves a table; trees packed larger are not the candidate. */
  room?: number;
  heroName: (id: number) => string;
  facts: Facts;
}
/** What the fits hand the report (build/train/fit-0510.json). */
export interface Facts {
  fitSets: number;
  fitMatches: number;
  newest: number;
  holdSets: number;
  refit: { l2: number };
  logit: { l2: number; tried: { l2: number; y1: number }[]; pairs: number; weights: { name: string; w: number }[] };
  offline: { l2: number };
  /** `packed`: the smallest JSON the mod could carry the trees in (trees.py). */
  trees: { rounds: number; holdY1: number; bytes: number; packed?: number };
}

/** The shuffled fits on a list of Test sets: see `shuffledOn`. */
export interface ShuffledOn {
  sets: number;
  y1: number | null;
  y1se: number | null;
  low: number | null;
  high: number | null;
  chance: number | null;
  ok: boolean;
}
export interface Verdict {
  candidate: 'logit' | 'trees';
  /** Trees' frozen Y1 minus the logit's, and its paired SE; `help` when it is over 2 SE. */
  trees: { d: number | null; se: number | null; help: boolean };
  /** R12: the trees' packed bytes against the room under the vpk cap; null when either was not measured. */
  cap: { packed: number; room: number; fits: boolean } | null;
  frozen: { d: number | null; se: number | null; ok: boolean };
  /** Null when the fresh matches are under MIN_FRESH. */
  fresh: { d: number | null; se: number | null; ok: boolean } | null;
  better: boolean;
  words: string;
}
export interface Yardstick {
  made: string;
  firstTest: number;
  matches: number;
  fitMatches: number;
  /** Test sets with a known kept card left out of every row (an unread card or no data for the hero). */
  unread: number;
  frozen: Sample;
  fresh: Sample;
  /** The frozen sets whose cards each have 50+ qualifying Fit offers on the hero. */
  covered: Sample;
  verdict: Verdict;
  curve: CurvePoint[];
  shuffled: { fits: number; all: ShuffledOn; three: ShuffledOn; ok: boolean } | null;
  minHeroSets: number;
  /** The candidate minus 0.5.9 per hero on the covered sets. */
  perHero: HeroLine[];
  facts: Facts;
  port: { sets: number; mismatches: number };
  ship: { sets: number; mismatches: number; as?: '0.5.9' | 'logit' } | null;
  /** 0.5.11: what the mod's own call shows on the Test cards under rules 11; null when no plate carried a sign. */
  display?: Display | null;
  /** 0.5.14: rules 14 against rules 13 on every Test set; null when not run. */
  rules14?: Rules14 | null;
}
/**
 * Test sets called under rules 13 and 14, and those where the take, the close call, the re-roll call (with the rule's
 * gain, hold and chance) or a plate differ. `boxes` are the sets whose re-roll box is on the cards' scale, `bestOff`
 * those whose best-now is not the suggested plate's score, `negative` those whose gain on that scale is below zero,
 * `rerollNegative` the re-rolls called among them.
 */
export interface Rules14 {
  sets: number;
  take: number;
  tie: number;
  reroll: number;
  plates: number;
  boxes: number;
  bestOff: number;
  negative: number;
  rerolls: number;
  rerollNegative: number;
  deals: number;
}
/** The cards of a list of Test sets at each sign of the plate (`?`: no model score). */
export interface SignShare {
  cards: number;
  counts: Record<string, number>;
}
export interface Display {
  frozen: SignShare;
  fresh: SignShare;
  /** Cards with model rows, and those whose rows do not sum to the plate's score in hundredths. */
  rows: { cards: number; mismatches: number };
  /** Enhanced cards, their lowest `Enhanced` row, and how many are above 1.00; plain cards that carry an `Enhanced` row. */
  enhanced: { cards: number; min: number | null; over1: number; plainWithRow: number };
  /** 0.5.12: the suggested card's letter against the other cards', and the tier row checked on every card. */
  letters?: Letters;
}
/**
 * Sets, and those where the suggested card (the highest model score, the first of equals) holds a letter below another
 * offered card's: by the all-hero letter 0.5.11 showed (`general`) and by the hero's letter (`hero`); `general2` and
 * `hero2` count the sets where it is two or more letters below. A card with no letter (`-`, `?`) is left out.
 */
export interface LetterShare {
  sets: number;
  general: number;
  general2: number;
  hero: number;
  hero2: number;
}
export interface Letters {
  frozen: LetterShare;
  fresh: LetterShare;
  /** Cards with a tier row, and those whose tier row is not the hero part of this draft's own inputs (to the cent). */
  rows: { cards: number; tierRowOff: number };
  /** Cards at each hero letter over both lists. */
  counts: Record<string, number>;
}
const LETTER_ORDER = 'SABCD';
/** How many letters the suggested card sits below the best other card (0: not below), by `of`. */
export function lettersBelow(c: Call, of: (p: Call['plates'][number]) => string | undefined): number {
  const scored = c.plates.filter((p) => p.score !== null);
  if (!scored.length) return 0;
  const top = scored.reduce((a, p) => ((p.score as number) > (a.score as number) ? p : a));
  const rank = (p: Call['plates'][number]): number => LETTER_ORDER.indexOf(of(p) ?? '?');
  const mine = rank(top);
  if (mine < 0) return 0;
  const best = Math.min(...scored.filter((p) => p !== top && rank(p) >= 0).map(rank), mine);
  return mine - best;
}

/** Heroes with this many covered Test sets get a line. */
export const MIN_HERO_COVERED = 30;
export const MIN_COVER_OFFERS = 50;
export const NAMES = ['random', '0.5.8', '0.5.9'];

const sameCall = (a: Call, b: Call): boolean =>
  a.take === b.take && a.reroll === b.reroll && a.tie === b.tie && a.plates.every((p, i) => p.score === b.plates[i]?.score);
const usable = (c: Call | null): Call | null => (c && c.call !== 'none' && firstOf(c) !== null ? c : null);
const ranked = (ruled: Call, u: number[] | null): Call | null => {
  if (!u || u.length !== ruled.plates.length) return null;
  const top = Math.max(...u);
  const e = u.map((v) => Math.exp(v - top));
  const z = e.reduce((a, b) => a + b, 0);
  return rankCall(
    ruled,
    u,
    e.map((v) => v / z),
  );
};

/** Offers of each hero-card in the sets of Fit matches up to `upTo`: a set offers each card once when its kept card is known or it was rerolled. */
export function offersIn(rows: SetRow[], upTo = Infinity): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    if (r.m > upTo || (r.kept === null && r.rer !== 'yes')) continue;
    for (const c of r.cards) {
      const k = `${r.hero}|${cardKey(c)}`;
      out.set(k, (out.get(k) ?? 0) + 1);
    }
  }
  return out;
}
const isCovered = (r: SetRow, offers: Map<string, number>): boolean => r.cards.every((c) => (offers.get(`${r.hero}|${cardKey(c)}`) ?? 0) >= MIN_COVER_OFFERS);

/** One Test set with every scorer's call on it: 0.5.8, 0.5.9, then the candidates. */
interface Tested {
  r: SetRow;
  calls: Call[];
  sh: (Call | null)[];
  curve: (Call | null)[];
}

function sampleOf(list: Tested[], names: string[]): Sample {
  const pick = rng(7);
  const rnd: Scored[] = [];
  const lists: Scored[][] = names.slice(1).map(() => []);
  const tied = names.map(() => 0);
  for (const { r, calls } of list) {
    const k = r.cards.length;
    // 1 in the cards offered, and one more where 0.5.8 names a second card; Y2 from a seeded random first card
    rnd.push({
      m: r.m,
      y1: 1 / k,
      ec: Math.min(1, (1 + (secondOf(calls[0]) !== null ? 1 : 0)) / k),
      y2: r.cards[Math.floor(pick() * k)].id === r.kept ? 1 : 0,
      won: r.won,
    });
    calls.forEach((c, i) => {
      if (tiedFirst(c).length > 1) tied[i + 1]++;
      lists[i].push(scoredOf(c, r));
    });
  }
  const all = [rnd, ...lists];
  const base = NAMES.indexOf('0.5.9');
  const rows = bootstrap(all, [0, 0]).rows.map((w, i) => ({ name: names[i], ...w, tied: tied[i] }));
  const gaps = names.flatMap((name, i) => (i > base ? [{ name, ...bootstrap(all, [i, base]).diff }] : []));
  return { sets: list.length, matches: new Set(list.map((t) => t.r.m)).size, rows, gaps };
}

export function yardstick(ds: DraftMatch[], fresh: DraftMatch[], g: GameFacts, builds: Builds): Yardstick {
  const first = builds.firstTest ?? FIRST_TEST;
  const { fit } = splitAt(
    ds.map((d) => d.m),
    first,
  );
  const names = [...NAMES, ...builds.scorers.map((s) => s.name)];
  const port = { sets: 0, mismatches: 0 };
  const ship = { sets: 0, mismatches: 0 };
  const shipNew = { sets: 0, mismatches: 0 };
  const r14: Rules14 = { sets: 0, take: 0, tie: 0, reroll: 0, plates: 0, boxes: 0, bestOff: 0, negative: 0, rerolls: 0, rerollNegative: 0, deals: 0 };
  let unread = 0;
  const display: Display = {
    frozen: { cards: 0, counts: {} },
    fresh: { cards: 0, counts: {} },
    rows: { cards: 0, mismatches: 0 },
    enhanced: { cards: 0, min: null, over1: 0, plainWithRow: 0 },
  };
  const blank = (): LetterShare => ({ sets: 0, general: 0, general2: 0, hero: 0, hero2: 0 });
  const letters: Letters = { frozen: blank(), fresh: blank(), rows: { cards: 0, tierRowOff: 0 }, counts: {} };
  const lettered = (c: Call, reads: Reads, into: LetterShare): void => {
    if (!c.plates.some((p) => p.general !== undefined)) return;
    into.sets++;
    const g = lettersBelow(c, (p) => p.general);
    const h = lettersBelow(c, (p) => p.grade);
    if (g > 0) into.general++;
    if (g > 1) into.general2++;
    if (h > 0) into.hero++;
    if (h > 1) into.hero2++;
    for (const p of c.plates) {
      if (p.heroTier === undefined) continue;
      letters.rows.cards++;
      letters.counts[p.grade] = (letters.counts[p.grade] ?? 0) + 1;
    }
    letters.rows.tierRowOff += builds.tierRowOff ? builds.tierRowOff(reads, c) : 0;
  };
  const shown = (c: Call, into: SignShare): void => {
    for (const pl of c.plates) {
      if (pl.sign === undefined) continue;
      into.cards++;
      into.counts[pl.sign] = (into.counts[pl.sign] ?? 0) + 1;
      if (!pl.model || pl.score === null) continue;
      display.rows.cards++;
      if (pl.model.reduce((a, row) => a + row.cents, 0) !== Math.round(pl.score * 100)) display.rows.mismatches++;
      // rules 13 folds the Enhanced row into `Extra`, which every card carries: a plain card's must be 0.00
      const enh = pl.model.find((row) => row.label === 'Enhanced' || (row.label === 'Extra' && (pl.enhanced || row.cents !== 0)));
      if (!pl.enhanced) {
        if (enh) display.enhanced.plainWithRow++;
        continue;
      }
      const v = (enh?.cents ?? 0) / 100;
      display.enhanced.cards++;
      display.enhanced.min = display.enhanced.min === null ? v : Math.min(display.enhanced.min, v);
      if (v > 1) display.enhanced.over1++;
    }
  };
  const test = (rows: SetRow[], signs: SignShare): Tested[] => {
    const out: Tested[] = [];
    for (const r of rows) {
      if (r.kept === null) continue;
      const reads = readsOf(r, g);
      const a = reads ? usable(builds.s058(reads)) : null;
      const b = a && reads ? usable(builds.s059(reads, a)) : null;
      const rest = a ? builds.scorers.map((s) => usable(ranked(a, s.u(r, a)))) : [];
      if (!reads || !a || !b || rest.some((c) => !c)) {
        unread++;
        continue;
      }
      out.push({
        r,
        calls: [a, b, ...(rest as Call[])],
        sh: (builds.shuffles ?? []).map((u) => ranked(a, u(r, a))),
        curve: builds.curve.map((c) => ranked(a, c.u(r, a))),
      });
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
      if (builds.shippedNew) {
        const p = builds.shippedNew(reads);
        const want = rest[builds.scorers.findIndex((s) => s.name === 'logit')] as Call;
        shipNew.sets++;
        if (!p || !sameCall(want, p) || p.call !== want.call) shipNew.mismatches++;
        if (p) shown(p, signs);
        if (p) lettered(p, reads, signs === display.frozen ? letters.frozen : letters.fresh);
        const q = p && builds.shipped14 ? builds.shipped14(reads) : null;
        if (p && q) {
          r14.sets++;
          if (q.take !== p.take) r14.take++;
          if (q.tie !== p.tie) r14.tie++;
          if (q.reroll !== p.reroll || q.call !== p.call || q.gain !== p.gain || q.hold !== p.hold || q.chance !== p.chance) r14.reroll++;
          if (JSON.stringify(q.plates) !== JSON.stringify(p.plates)) r14.plates++;
          if (q.reroll) r14.rerolls++;
          if (q.best != null && q.expected != null) {
            r14.boxes++;
            r14.deals += q.deals ?? 0;
            if (q.best !== Math.max(...q.plates.map((x) => x.score ?? -Infinity))) r14.bestOff++;
            if (q.expected < q.best) {
              r14.negative++;
              if (q.reroll) r14.rerollNegative++;
            }
          }
        }
      }
    }
    return out;
  };
  const rows = ds.flatMap((d) => rowsOf(d, g));
  const fitRows = rows.filter((r) => fit.has(r.m));
  const frozen = test(
    rows.filter((r) => !fit.has(r.m)),
    display.frozen,
  );
  const newer = test(
    fresh.flatMap((d) => rowsOf(d, g)),
    display.fresh,
  );
  const frozenSample = sampleOf(frozen, names);
  const freshSample = sampleOf(newer, names);
  const offers = offersIn(fitRows);
  const cov = frozen.filter((t) => isCovered(t.r, offers));
  // R8: the candidate, then candidate over 0.5.9 by more than 2 paired SE on both
  const at = (name: string) => names.indexOf(name) - 1;
  const gap = (list: Tested[], i: number, j: number) => {
    const d = bootstrap(
      [i, j].map((k) => list.map((t) => scoredOf(t.calls[k], t.r))),
      [0, 1],
    ).diff;
    return { d: d.y1, se: d.y1se };
  };
  const over = (x: { d: number | null; se: number | null }) => x.d !== null && x.se !== null && x.d > 2 * x.se;
  const tg = gap(frozen, at('trees'), at('logit'));
  const packed = builds.facts.trees.packed;
  const cap = packed !== undefined && builds.room !== undefined ? { packed, room: builds.room, fits: packed <= builds.room } : null;
  // R12: trees over the vpk cap make the logit the candidate
  const candidate: 'logit' | 'trees' = over(tg) && cap?.fits !== false ? 'trees' : 'logit';
  const judge = (list: Tested[]) => {
    const x = gap(list, at(candidate), at('0.5.9'));
    return { ...x, ok: over(x) };
  };
  const frozenGap = judge(frozen);
  const freshGap = freshSample.matches >= MIN_FRESH ? judge(newer) : null;
  const better = frozenGap.ok && !!freshGap?.ok;
  const verdict: Verdict = {
    candidate,
    trees: { ...tg, help: over(tg) },
    cap,
    frozen: frozenGap,
    fresh: freshGap,
    better,
    words: freshGap ? (better ? 'better on both' : 'not better') : `not judged on fresh sets: ${freshSample.matches} matches`,
  };
  const curve = builds.curve.map((c, k) => {
    const list = frozen.filter((t) => t.curve[k]).map((t) => scoredOf(t.curve[k] as Call, t.r));
    const w = bootstrap([list], [0, 0]).rows[0];
    const o = offersIn(fitRows, c.newest);
    return { share: c.share, fitSets: c.fitSets, y1: w?.y1 ?? null, y1se: w?.y1se ?? null, covered: frozen.filter((t) => isCovered(t.r, o)).length };
  });
  const perHero: HeroLine[] = [];
  for (const hero of [...new Set(cov.map((t) => t.r.hero))].sort((x, y) => x - y)) {
    const list = cov.filter((t) => t.r.hero === hero);
    if (list.length < MIN_HERO_COVERED) continue;
    const [n, o] = [at(candidate), at('0.5.9')].map((k) => list.map((t) => scoredOf(t.calls[k], t.r)));
    const b = bootstrap([n, o], [0, 1]);
    perHero.push({ hero, name: builds.heroName(hero), sets: list.length, y059: b.rows[1].y1, yNew: b.rows[0].y1, d: b.diff.y1, se: b.diff.y1se });
  }
  // the shuffled fits: a set whose k tied first cards hold the kept card counts 1 / k (a fit that knows nothing rates
  // cards alike), their mean against a random pick on the same sets, the SE from the matches and the spread of the fits
  const fits = builds.shuffles?.length ?? 0;
  const shuffledOn = (list: Tested[]): ShuffledOn => {
    if (!list.length) return { sets: 0, y1: null, y1se: null, low: null, high: null, chance: null, ok: false };
    const mean: Scored[] = [];
    const chance: Scored[] = [];
    const frac = new Array<number>(fits).fill(0);
    for (const { r, sh } of list) {
      let f = 0;
      sh.forEach((c, k) => {
        const t = c ? tiedFirst(c) : [];
        if (!t.includes(r.kept as number)) return;
        frac[k] += 1 / t.length;
        f += 1 / t.length;
      });
      mean.push({ m: r.m, y1: f / fits, ec: 0, y2: 0, won: r.won });
      chance.push({ m: r.m, y1: 1 / r.cards.length, ec: 0, y2: 0, won: r.won });
    }
    const bs = bootstrap([mean, chance], [0, 1]);
    const y1s = frac.map((v) => (100 * v) / list.length);
    const seFits = fits > 1 ? (sd(y1s) ?? 0) / Math.sqrt(fits) : 0;
    const se = Math.sqrt((bs.diff.y1se ?? 0) ** 2 + seFits ** 2);
    return {
      sets: list.length,
      y1: bs.rows[0].y1,
      y1se: se,
      low: Math.min(...y1s),
      high: Math.max(...y1s),
      chance: bs.rows[1].y1,
      ok: bs.diff.y1 !== null && Math.abs(bs.diff.y1) <= 2 * se + 1e-9,
    };
  };
  let shuffled: Yardstick['shuffled'] = null;
  if (fits && frozen.length) {
    const all = shuffledOn(frozen);
    const three = shuffledOn(frozen.filter((t) => t.r.cards.length === 3));
    shuffled = { fits, all, three, ok: all.ok && three.ok };
  }
  return {
    made: `${etStamp(new Date())} ET`,
    firstTest: first,
    matches: ds.length,
    fitMatches: fit.size,
    unread,
    frozen: frozenSample,
    fresh: freshSample,
    covered: sampleOf(cov, names),
    verdict,
    curve,
    shuffled,
    minHeroSets: MIN_HERO_COVERED,
    perHero,
    facts: builds.facts,
    port,
    display: display.frozen.cards + display.fresh.cards ? { ...display, ...(letters.frozen.sets + letters.fresh.sets ? { letters } : {}) } : null,
    rules14: r14.sets ? r14 : null,
    ship: better && candidate === 'logit' && builds.shippedNew ? { ...shipNew, as: 'logit' } : builds.shipped ? { ...ship, as: '0.5.9' } : null,
  };
}

export function readDrafts(file = DRAFTS): DraftMatch[] {
  if (!existsSync(file)) return [];
  const ds = gunzipSync(readFileSync(file))
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as DraftMatch);
  return file === DRAFTS ? frozenOf(ds) : ds;
}

/** The old window with its Test matches frozen: a match at or above FIRST_TEST that was read after 0.5.9 is left out (R1). */
export function frozenOf(ds: DraftMatch[], test: number[] = JSON.parse(readFileSync(TEST_MATCHES, 'utf8'))): DraftMatch[] {
  const keep = new Set(test);
  return ds.filter((d) => d.m < FIRST_TEST || keep.has(d.m));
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

/**
 * The mod's calls on one draft that cost the time (about 70 ms a set of the yardstick's 120): the rule call (rules 8,
 * which rules 9 to 14 start from), the port's call and the call under rules 14 with its 600 dealt re-rolls.
 */
interface ModCalls {
  rule: Call | null;
  port: Call | null;
  r14: Call | null;
}
async function modCallsHere(full: any): Promise<(reads: Reads) => ModCalls> {
  const { fullInput, slimData } = await import('../slim.ts');
  const { ruleAs, callOnAs } = await import('../report.ts');
  const { callPort } = await import('./port.ts');
  const { movesOf } = await import('../../src/draft/scoring.ts');
  const model = existsSync(join(ROOT, 'data', 'model.json')) ? JSON.parse(readFileSync(join(ROOT, 'data', 'model.json'), 'utf8')) : null;
  const images = slimData(full).images;
  return (reads) => {
    const rule = ruleAs(reads);
    const input = process.env.SBH_PORT === '0' ? null : fullInput(full, reads.hero);
    return {
      rule,
      port: input ? callPort(input, reads, (id) => movesOf(input, id, reads.owned).map((m) => m.value), { model, images }) : null,
      r14: rule && process.env.SBH_RULES14 !== '0' ? callOnAs(reads, 14, rule) : null,
    };
  };
}
/** The Test sets' reads, in a fixed order: the old window's from FIRST_TEST on, then the fresh window's. */
function testReads(ds: DraftMatch[], fresh: DraftMatch[], g: GameFacts): Reads[] {
  const { fit } = splitAt(ds.map((d) => d.m));
  const rows = [...ds.filter((d) => !fit.has(d.m)), ...fresh].flatMap((d) => rowsOf(d, g)).filter((r) => r.kept !== null);
  return rows.map((r) => readsOf(r, g)).filter((r): r is Reads => !!r);
}
/** Other processes on this machine for the mod's calls: SBH_WORKERS, else the cores less one, at most 3; 0 works them out here. */
function workerCount(): number {
  const n = Number(process.env.SBH_WORKERS ?? Math.min(3, availableParallelism() - 1));
  return Number.isInteger(n) && n > 0 ? n : 0;
}
const PART = '--part';
/** A worker process: every `of`th Test set from `part`, each sent to the parent as it is done. */
async function workPart(part: number, of: number): Promise<void> {
  const { fullData } = await import('../slim.ts');
  const full = fullData();
  const here = await modCallsHere(full);
  const reads = testReads(readDrafts(), readDrafts(FRESH), gameFactsOf(full));
  // each send is awaited, so a set leaves this process before the next is worked out
  const send = (msg: unknown): Promise<void> => new Promise((done) => process.send!(msg, () => done()));
  for (let i = part; i < reads.length; i += of) await send({ key: JSON.stringify(reads[i]), calls: here(reads[i]) });
  await send({ done: true });
  process.exit(0);
}
/** The mod's calls on every Test set by its reads as JSON, from `n` processes of this script (none: an empty map). */
function modCallsFromWorkers(n: number): Promise<Map<string, ModCalls>> {
  const out = new Map<string, ModCalls>();
  if (!n) return Promise.resolve(out);
  return new Promise((resolve, reject) => {
    let left = n;
    for (let part = 0; part < n; part++) {
      // advanced: a Call crosses with its undefined and -Infinity as they are, which JSON would turn to null
      const child = fork(fileURLToPath(import.meta.url), [PART, String(part), String(n)], { serialization: 'advanced' });
      let done = false;
      child.on('message', (msg: { key: string; calls: ModCalls } | { done: true }) => {
        if ('done' in msg) done = true;
        else out.set(msg.key, msg.calls);
      });
      child.on('error', reject);
      child.on('exit', (code) => {
        if (code !== 0 || !done) reject(new Error(`yardstick process ${part} of ${n} stopped with exit ${code} before its last set`));
        else if (!--left) resolve(out);
      });
    }
  });
}

/** npm run yardstick. Not awaited at the top level: report.ts imports this module, so the module has to finish loading first. */
async function main(): Promise<void> {
  const { fullData, PLAIN_FIT_FILE } = await import('../slim.ts');
  const { callOnAs } = await import('../report.ts');
  const { readPairedFit, writePairedFitData, PAIRED_FIT_BUILD, PAIRED_FIT_DATA } = await import('./qualifying.ts');
  const { callFitted, infoOf } = await import('./fit.ts');
  const { setKey, utilities, xSetOf, CURVE_SHARES } = await import('./fit-pairs.ts');
  const { unpackFit } = await import('../../src/draft/fitted.ts');
  const { HERO_INPUTS } = await import('../../src/draft/tiers.ts');
  const { ROW_KEYS } = await import('../../src/draft/types.ts');
  const full = fullData();
  const g = gameFactsOf(full);
  const ds = readDrafts();
  const fresh = readDrafts(FRESH);
  const f10: PairedFit | null = readPairedFit();
  if (!ds.length || !f10) {
    console.log(`no drafts at ${DRAFTS} or no fits at ${PAIRED_FIT_BUILD}: run npm run drafts:read and npm run qualifying first`);
    process.exit(1);
  }
  // the mod carries data/fit-0510.json when it is there (scripts/slim.ts): written now, so that the mod's own call with it
  // is checked, and removed below unless the verdict ships it (R12)
  await writePairedFitData(f10, FIRST_TEST);
  const shippedPlain = unpackFit(JSON.parse(readFileSync(join(ROOT, 'data', 'fit-059.json'), 'utf8')).table);
  const info = infoOf(full.items);
  const cache = new Map<SetRow, ReturnType<typeof xSetOf>>();
  const x = (r: SetRow, c: Call) => {
    if (!cache.has(r))
      cache.set(
        r,
        xSetOf(r, g, () => c, info, c),
      );
    return cache.get(r) ?? null;
  };
  const u =
    (m: Parameters<typeof utilities>[0]): Utilities =>
    (r, c) => {
      const s = x(r, c);
      return s ? utilities(m, s) : null;
    };
  let tableNow: ReturnType<typeof unpackFit> | null = null;
  const t = Date.now();
  // the mod's calls, the slow part: worked out by other processes first, then looked up by the draft's reads
  const made = await modCallsFromWorkers(workerCount());
  const here = await modCallsHere(full);
  let last: { reads: Reads; calls: ModCalls } | null = null;
  let missed = 0;
  const mod = (reads: Reads): ModCalls => {
    if (last?.reads === reads) return last.calls;
    let calls = made.get(JSON.stringify(reads));
    if (!calls) {
      missed++;
      calls = here(reads);
    }
    last = { reads, calls };
    return calls;
  };
  const later = (reads: Reads, rules: 9 | 13): Call | null => {
    const rule = mod(reads).rule;
    return rule && callOnAs(reads, rules, rule);
  };
  if (made.size) console.log(`the mod's calls on ${made.size} Test sets from ${workerCount()} processes in ${Math.round((Date.now() - t) / 1000)} s`);
  const y = yardstick(ds, fresh, g, {
    s058: (reads) => mod(reads).rule,
    s059: (reads, c) => callFitted(shippedPlain, reads, c, info),
    scorers: [
      { name: 'refit', u: u(f10.refit) },
      { name: 'logit', u: u(f10.logit) },
      { name: 'trees', u: (r) => f10.trees.scores[setKey(r)] ?? null },
      { name: 'all inputs, offline', u: u(f10.offline) },
    ],
    curve: CURVE_SHARES.map((share, i) => {
      const c = i === CURVE_SHARES.length - 1 ? { model: f10.logit, newest: f10.facts.newest } : f10.curve[i];
      return { share, fitSets: c.model.sets, newest: c.newest, u: u(c.model) };
    }),
    shuffles: f10.shuffles.map(u),
    port058: process.env.SBH_PORT === '0' ? undefined : (reads) => mod(reads).port,
    shipped: (reads) => later(reads, 9),
    // rules 13: 0.5.13 shows the logit's call as the hero's letter, a sign and three hover rows, and its take, tie, re-roll
    // and scores are rules 10's
    shippedNew: (reads) => later(reads, 13),
    // rules 14: 0.5.14 moves the re-roll box onto the cards' scale; the take, the close call and the re-roll call stay
    shipped14: process.env.SBH_RULES14 === '0' ? undefined : (reads) => mod(reads).r14,
    // the tier row against the hero part worked out again from the inputs 0.5.8's call handed the table in this draft
    tierRowOff: (reads, c) => {
      const m = (tableNow ??= unpackFit(JSON.parse(readFileSync(PAIRED_FIT_DATA, 'utf8')).table));
      let off = 0;
      for (const p of c.plates) {
        if (p.heroTier === undefined || !p.nums || p.itemId === null) continue;
        const key = `${p.itemId}:0`;
        let h = (m.heroCard[`${reads.hero}|${key}`] ?? 0) + (m.card[key] ?? 0);
        for (const j of HERO_INPUTS) if (m.sd[j] > 0) h += (m.w[j] * (p.nums[ROW_KEYS[j]] - m.mean[j])) / m.sd[j];
        if (Math.round(h * 100) / 100 !== p.heroTier) off++;
      }
      return off;
    },
    room: VPK_CAP - (VPK_059 - statSync(PLAIN_FIT_FILE).size),
    heroName: (id) => full.heroes.find((h: any) => h.id === id)?.name ?? `hero ${id}`,
    facts: f10.facts,
  });
  const ships = y.verdict.better && y.verdict.candidate === 'logit';
  if (!ships) rmSync(PAIRED_FIT_DATA, { force: true });
  console.log(ships ? `${PAIRED_FIT_DATA} kept: the mod carries 0.5.10's table` : `${PAIRED_FIT_DATA} removed: the mod stays on 0.5.9's table`);
  writeFileSync(YARDSTICK, JSON.stringify(y, null, 1) + '\n');
  console.log(`${YARDSTICK} written in ${Math.round((Date.now() - t) / 1000)} s: ${y.matches} matches`);
  if (made.size && missed) console.log(`${missed} sets were not among the processes' sets and were worked out here`);
  const f = (v: number | null): string => (v === null ? 'none' : v.toFixed(2));
  for (const [name, s] of [
    ['frozen', y.frozen],
    ['fresh', y.fresh],
    ['frozen covered', y.covered],
  ] as const) {
    console.log(`${name}: ${s.sets} sets of ${s.matches} matches`);
    for (const r of s.rows) console.log(`  ${r.name}: Y1 ${f(r.y1)} (SE ${f(r.y1se)}), either ${f(r.ec)} (SE ${f(r.ecse)}), Y2 ${f(r.y2)} (SE ${f(r.y2se)})`);
    for (const r of s.gaps) console.log(`  ${r.name} minus 0.5.9: ${f(r.y1)} (SE ${f(r.y1se)})`);
  }
  if (y.verdict.cap) console.log(`trees packed ${y.verdict.cap.packed} bytes, room under the vpk cap ${y.verdict.cap.room}`);
  console.log(`verdict: ${y.verdict.words}; candidate ${y.verdict.candidate}; trees minus logit ${f(y.verdict.trees.d)} (SE ${f(y.verdict.trees.se)})`);
  console.log(`curve: ${y.curve.map((c) => `${c.share}: ${f(c.y1)} (SE ${f(c.y1se)}), ${c.covered} covered`).join('; ')}`);
  console.log(`unread ${y.unread}; port ${y.port.mismatches} of ${y.port.sets} differ; mod call ${y.ship?.mismatches} of ${y.ship?.sets} differ`);
  const r = y.rules14;
  if (r)
    console.log(
      `rules 14 against rules 13 on ${r.sets} Test sets: take differs on ${r.take}, close call on ${r.tie}, re-roll call on ${r.reroll}, plates on ${r.plates}; ${r.boxes} re-roll boxes on the cards' scale (${r.deals} deals), best-now off the suggested plate on ${r.bestOff}, gain below zero on ${r.negative}; ${r.rerolls} re-rolls called, ${r.rerollNegative} of them with a gain below zero`,
    );
  const d = y.display;
  if (d) {
    for (const [name, sh] of [
      ['frozen', d.frozen],
      ['fresh', d.fresh],
    ] as const)
      console.log(
        `signs ${name}: ${sh.cards} cards; ${Object.entries(sh.counts)
          .map(([k, n]) => `${k} ${n}`)
          .join(', ')}`,
      );
    console.log(`model rows: ${d.rows.mismatches} of ${d.rows.cards} cards do not sum to the plate score`);
    console.log(
      `enhanced: ${d.enhanced.cards} cards, lowest Enhanced row ${f(d.enhanced.min)}, ${d.enhanced.over1} above 1.00; ${d.enhanced.plainWithRow} plain cards with an Enhanced row`,
    );
  }
  const l = d?.letters;
  if (l) {
    for (const [name, sh] of [
      ['frozen', l.frozen],
      ['fresh', l.fresh],
    ] as const)
      console.log(
        `letters ${name}: ${sh.sets} sets; suggested card below another card's letter: all-hero letter ${sh.general} (${f((100 * sh.general) / sh.sets)}%), two or more ${sh.general2}; hero letter ${sh.hero} (${f((100 * sh.hero) / sh.sets)}%), two or more ${sh.hero2}`,
      );
    console.log(
      `tier rows: ${l.rows.tierRowOff} of ${l.rows.cards} cards off the hero part of their own inputs; cards per letter ${Object.entries(l.counts)
        .map(([k, n]) => `${k} ${n}`)
        .join(', ')}`,
    );
  }
  if (y.shuffled)
    console.log(`shuffled: three-card ${f(y.shuffled.three.y1)}, all ${f(y.shuffled.all.y1)} (chance ${f(y.shuffled.all.chance)}), ok ${y.shuffled.ok}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  (process.argv[2] === PART ? workPart(Number(process.argv[3]), Number(process.argv[4])) : main()).catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
