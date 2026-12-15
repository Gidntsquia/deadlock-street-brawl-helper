import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { Reads, Ruled } from '../../src/draft/core/types.ts';
import { ROOT } from '../paths.ts';
import type { FullData } from '../build/bundle-data.ts';
import type { DraftMatch, RerollMark } from './replays/read-match.ts';

export const DRAFTS = join(ROOT, 'build', 'train', 'drafts.jsonl.gz');
export const FRESH = join(ROOT, 'build', 'train', 'drafts-fresh.jsonl.gz');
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

export interface GameFacts {
  name: (id: number) => string | null;
  draftable: (id: number) => boolean;
  bar: (hero: number) => number[];
  rerollsPerRound: number[];
}

export interface SetRow {
  m: number;
  p: number;
  hero: number;
  won: boolean;
  round: number;
  choice: number;
  rerolls: number;
  enemies: number[];
  owned: number[];
  ownedEnhanced: number[];
  seq: number[];
  cards: { id: number; enhanced: boolean; rare?: boolean }[];
  min?: number;
  kept: number | null;
  rer: RerollMark;
  s: number;
}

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

export function splitAt(ids: number[], first = FIRST_TEST): { fit: Set<number>; test: Set<number> } {
  return { fit: new Set(ids.filter((m) => m < first)), test: new Set(ids.filter((m) => m >= first)) };
}

export const cardKey = (c: { id: number; enhanced: boolean }): string => `${c.id}:${c.enhanced ? 1 : 0}`;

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

export type Scorer = (reads: Reads) => Ruled | null;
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

export function frozenOf(ds: DraftMatch[], test: number[] = JSON.parse(readFileSync(TEST_MATCHES, 'utf8'))): DraftMatch[] {
  const keep = new Set(test);
  return ds.filter((d) => d.m < FIRST_TEST || keep.has(d.m));
}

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

export const NEW = join(ROOT, 'build', 'train', 'drafts-new.jsonl.gz');
export const PATCH = Date.UTC(2026, 10, 30, 15, 23) / 1000;
export const MIN_NEW_MATCHES = 300;
const NEW_TEST_SHARE = 0.2;
export interface Windows {
  fit: DraftMatch[];
  frozen: DraftMatch[];
  fresh: DraftMatch[];
  fresher: DraftMatch[];
  newTest: DraftMatch[];
  withNew: boolean;
}
export function windowsOf(old: DraftMatch[], fresh: DraftMatch[], late: DraftMatch[]): Windows {
  const held = new Set([...old, ...fresh].map((d) => d.m));
  const fresher = late.filter((d) => !held.has(d.m)).sort((a, b) => a.m - b.m);
  const withNew = fresher.length >= MIN_NEW_MATCHES;
  const cut = withNew ? Math.round(fresher.length * (1 - NEW_TEST_SHARE)) : 0;
  return {
    fit: [...old.filter((d) => d.m < FIRST_TEST && d.t >= PATCH), ...fresher.slice(0, cut)],
    frozen: old.filter((d) => d.m >= FIRST_TEST),
    fresh,
    fresher,
    newTest: fresher.slice(cut),
    withNew,
  };
}
export const readWindows = (): Windows => windowsOf(readDrafts(), readDrafts(FRESH), readDrafts(NEW));
