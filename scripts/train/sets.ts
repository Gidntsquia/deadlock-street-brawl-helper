import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { BonusRead, Reads, Ruled } from '../../src/draft/core/types.ts';
import { ROOT } from '../paths.ts';
import type { FullData } from '../build/bundle-data.ts';
import type { DraftMatch, RerollMark, ShopFacts } from './replays/read-match.ts';

export const DRAFTS = join(ROOT, 'build', 'train', 'drafts.jsonl.gz');
export const FRESH = join(ROOT, 'build', 'train', 'drafts-fresh.jsonl.gz');
export const FIRST_TEST = 149643942;
const DRAW_RULES = new URL('../../data/draw-rules.json', import.meta.url);
const TEST_MATCHES = new URL('../../data/test-matches.json', import.meta.url);

interface GameItem {
  id: number;
  name: string;
  disabled?: boolean;
  item_tier: number;
  shopable?: boolean;
  type?: string;
  class_name?: string;
  component_items?: string[];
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
  cards: { id: number; enhanced: boolean; rare?: boolean; bonus?: number }[];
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
      if (s.round === null || s.bad) continue;
      const at = s.t0 / d.tickRate + off;
      const before = picks.filter((i) => i[0] < at);
      const held = before.filter(([, id, sold]) => g.draftable(id) && !(sold > 0 && sold <= at));
      const owned = new Set(held.map((i) => i[1]));
      const enh = new Set(held.filter((i) => i[3] & 2).map((i) => i[1]));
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
        cards: s.o
          .map((id, k) => ({ id, enhanced: ((s.ub[k] ?? 0) & 4) !== 0, rare: !!s.rare[k], ...(s.bonus?.[k] ? { bonus: s.bonus[k] } : {}) }))
          .filter((c) => c.id !== 0),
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
export const proofKey = (r: SetRow): string => `${r.m}:${r.p}:${r.round}:${r.choice}:${r.cards.map((c) => c.id).join(',')}:${r.kept}`;

export function readsOf(r: SetRow, g: GameFacts): Reads | null {
  const bonusOf = (id: number | undefined): { bonus?: BonusRead[] } => {
    const name = id ? g.name(id) : undefined;
    return name ? { bonus: [{ name, active: false }] } : {};
  };
  const cards = r.cards.map((c) => ({ name: g.name(c.id), enhanced: c.enhanced, ...bonusOf(c.bonus) }));
  if (cards.some((c) => !c.name)) return null;
  return {
    hero: r.hero,
    enemies: r.enemies,
    cards: cards.map((c) => ({ ...c, name: c.name as string })),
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

export function gameFactsOf(full: FullData): GameFacts & ShopFacts {
  const byId = new Map<number, GameItem>(full.items.map((i: GameItem) => [i.id, i]));
  const abilityId = new Map<string, number>(full.abilities.map((a: { class_name: string; id: number }) => [a.class_name, a.id]));
  const draftable = (id: number): boolean => {
    const i = byId.get(id);
    return !!i && !i.disabled && i.item_tier >= 1 && i.shopable !== false && !/^upgrade_|Disabled/.test(i.name) && i.type !== 'ability';
  };
  const dealt = (JSON.parse(readFileSync(DRAW_RULES, 'utf8')) as { rounds: { sets: { normal: number; rare: number }[] }[] }).rounds;
  const byClass = new Map<string, GameItem>(full.items.map((i: GameItem) => [i.class_name ?? '', i]));
  const partsOf = new Map<number, number[]>();
  const parts = (id: number): number[] => {
    const known = partsOf.get(id);
    if (known) return known;
    const out: number[] = [];
    partsOf.set(id, out);
    for (const c of byId.get(id)?.component_items ?? []) {
      const part = byClass.get(c);
      if (part) out.push(part.id, ...parts(part.id));
    }
    return out;
  };
  return {
    name: (id) => byId.get(id)?.name ?? null,
    draftable,
    tier: (id) => byId.get(id)?.item_tier ?? 0,
    parts,
    shop: full.items.map((i: GameItem) => i.id).filter(draftable),
    setTiers: (round, choice) => {
      const set = dealt[round - 1]?.sets[choice - 1];
      return set ? [set.normal, set.rare] : null;
    },
    bar: (hero) => (full.heroes.find((h: { id: number }) => h.id === hero)?.abilities ?? []).map((c: string) => abilityId.get(c) ?? -1),
    rerollsPerRound: full.config.item_draft_rerolls_per_round ?? [1, 1, 1, 1, 1],
  };
}

export const NEW = join(ROOT, 'build', 'train', 'drafts-new.jsonl.gz');
export const PATCH = Date.UTC(2026, 10, 30, 15, 23) / 1000;
export interface Windows {
  fit: DraftMatch[];
  frozen: DraftMatch[];
  fresh: DraftMatch[];
  newTest: DraftMatch[];
}
export const fitOf = (old: DraftMatch[]): DraftMatch[] => old.filter((d) => d.m < FIRST_TEST && d.t >= PATCH);
export function windowsOf(old: DraftMatch[], fresh: DraftMatch[], late: DraftMatch[]): Windows {
  const held = new Set([...old, ...fresh].map((d) => d.m));
  return {
    fit: fitOf(old),
    frozen: old.filter((d) => d.m >= FIRST_TEST),
    fresh,
    newTest: late.filter((d) => !held.has(d.m)).sort((a, b) => a.m - b.m),
  };
}
export const readWindows = (): Windows => windowsOf(readDrafts(), readDrafts(FRESH), readDrafts(NEW));
