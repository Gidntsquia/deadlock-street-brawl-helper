// The draft sets a scorer is judged on, read from the replays' drafts (npm run drafts:read): one row per set offered to a
// qualifying player with a known round. Matches below FIRST_TEST are Fit, the rest Test. No account id is read here.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { Call, Reads } from '../../src/draft/types.ts';
import { ROOT } from '../lib.ts';
import type { FullData } from '../slim.ts';
import type { DraftMatch, RerollMark } from './drafts.ts';

export const DRAFTS = join(ROOT, 'build', 'train', 'drafts.jsonl.gz');
export const FRESH = join(ROOT, 'build', 'train', 'drafts-fresh.jsonl.gz');
/** The first Test match of the old window. */
export const FIRST_TEST = 149643942;
const TEST_MATCHES = new URL('../../data/test-matches.json', import.meta.url);

interface GameItem {
  id: number;
  name: string;
  disabled?: boolean;
  item_tier: number;
  shopable?: boolean;
  type?: string;
}

/** What a scorer needs of the game's data: item names, draftable items, the hero's ability ids in bar order. */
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
  /** Game round (1 first) and choice in the round (1 to 3). */
  round: number;
  choice: number;
  /** Re-rolls left as the set opened. */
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
 * The sets of one match's qualifying players with what a scorer reads at each: round and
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

/** The matches below `first` are Fit, the rest Test. */
export function splitAt(ids: number[], first = FIRST_TEST): { fit: Set<number>; test: Set<number> } {
  return { fit: new Set(ids.filter((m) => m < first)), test: new Set(ids.filter((m) => m >= first)) };
}

/** A card's key: item id and enhanced flag (`<id>:1` enhanced, `<id>:0` plain). */
export const cardKey = (c: { id: number; enhanced: boolean }): string => `${c.id}:${c.enhanced ? 1 : 0}`;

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

export type Scorer = (reads: Reads) => Call | null;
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

export function readDrafts(file = DRAFTS): DraftMatch[] {
  if (!existsSync(file)) return [];
  const ds = gunzipSync(readFileSync(file))
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as DraftMatch);
  return file === DRAFTS ? frozenOf(ds) : ds;
}

/** The old window with its Test matches frozen: a Test match read after the Test list was fixed is left out. */
export function frozenOf(ds: DraftMatch[], test: number[] = JSON.parse(readFileSync(TEST_MATCHES, 'utf8'))): DraftMatch[] {
  const keep = new Set(test);
  return ds.filter((d) => d.m < FIRST_TEST || keep.has(d.m));
}

/** The game facts the yardstick reads, from the full game data (`fullData()` in scripts/slim.ts). */
export function gameFactsOf(full: FullData): GameFacts {
  const byId = new Map<number, GameItem>(full.items.map((i: GameItem) => [i.id, i]));
  const abilityId = new Map<string, number>(full.abilities.map((a: { class_name: string; id: number }) => [a.class_name, a.id]));
  const draftable = (id: number): boolean => {
    const i = byId.get(id);
    return !!i && !i.disabled && i.item_tier >= 1 && i.shopable !== false && !/^upgrade_|Disabled/.test(i.name) && i.type !== 'ability';
  };
  return {
    name: (id) => byId.get(id)?.name ?? null,
    draftable,
    bar: (hero) => (full.heroes.find((h: { id: number }) => h.id === hero)?.abilities ?? []).map((c: string) => abilityId.get(c) ?? -1),
    rerollsPerRound: full.config.item_draft_rerolls_per_round ?? [1, 1, 1, 1, 1],
  };
}
