// Plan R1 to R4 and R10 (0.5.9): the tables 0.5.9 reads, counted from qualifying high-elo players only. A qualifying
// player is badge 70+, or a 55%+ win rate over 100+ games, with 10+ earlier games on the hero (`readMatch` in the replays,
// npm run qualifying:meta in the metadata). Nothing from the first Test match on enters (the yardstick's split: the
// newest 30% of build/train/drafts.jsonl.gz by match id). Counts per hero:
//   cards  picked and offered per card, enhanced copies apart (R2), from the Fit replays: a set offers each of its
//          cards once when its kept card is known or it was rerolled; the kept card is the pick.
//   items  wins and picks per item, either copy (R3), from every qualifying player-match of the drafts window's
//          metadata below the first Test match (build/train/qual-meta.jsonl.gz): a pick is a player-match that owned
//          the item (an owned draftable item is a drafted card: every kept card the replays read is owned).
//   only, plain  the same split by the copy he owned (upgrade bits 3 or 1; no pooled rows: R3 counts a rate on the hero).
//   vs     per enemy hero on the other team, wins and picks per item.  pairs  two items both owned in the match.
// The 50 rules (R4) are applied where the tables are read (`analyticsOf`, `pickRate`), so a hand count can be checked
// against every count. The build-fit model is retrained on the qualifying winners' ordered picks of the same metadata
// (scripts/train/train-qual.py), for each hero with 50 or more such winners. Everything is written under build/train/
// and holds no account id.  npm run qualifying
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import type { BrawlAnalytics } from '@app/src/brawl/types';
import { ROOT, etStamp } from '../lib.ts';
import type { DraftMatch } from './drafts.ts';
import type { FitSet } from './fit059.ts';
import { QUAL_META, readMeta, type MetaPick } from './qual-meta.ts';
import { cardKey, rowsOf, splitMatches, tokensOf, type GameFacts, type SetRow } from './yardstick.ts';

export const QUALIFYING = join(ROOT, 'build', 'train', 'qualifying.json');
export const QUAL_SEQS = join(ROOT, 'build', 'train', 'qual-seqs.json');
export const MODEL_059 = join(ROOT, 'build', 'train', 'model-059.json');
/** 0.5.9's fitted table, and the Fit sets it was fitted on (no account id). */
export const FIT_059 = join(ROOT, 'build', 'train', 'fit-059.json');
/** The 0.5.9 table as the mod carries it (committed; no account id). */
export const FIT_DATA = join(ROOT, 'data', 'fit-059.json');
export const FIT_SETS = join(ROOT, 'build', 'train', 'fit-sets.json.gz');
/** R4: offers a hero-card needs for a pick rate. */
export const MIN_OFFERS = 50;
/** R4: picks a hero-item (or enhanced or plain copy, enemy, pair) needs for a win rate. */
export const MIN_PICKS = 50;
/** R4: qualifying Fit winners a hero needs for a build-fit model (train.py's rows: one winner's ordered picks). */
export const MIN_MODEL_ROWS = 50;

/** Wins and picks. */
export type WinPicks = [number, number];
export interface HeroCounts {
  /** cardKey (`<id>:0` plain, `<id>:1` enhanced) -> [picks, offers]. */
  cards: Record<string, [number, number]>;
  items: Record<string, WinPicks>;
  only: Record<string, WinPicks>;
  plain: Record<string, WinPicks>;
  /** enemy hero -> item -> wins and picks. */
  vs: Record<string, Record<string, WinPicks>>;
  /** `<a>:<b>`, a < b -> wins and picks. */
  pairs: Record<string, WinPicks>;
  /** Qualifying player-matches the pick tables read, and winners among them with a pick sequence (the model's rows). */
  players: number;
  winners: number;
}
export interface Tables {
  made: string;
  /** Fit match ids: the tables are counted from these only. */
  fit: number[];
  /** Qualifying player-matches and their sets in the Fit replays (offers). */
  players: number;
  sets: number;
  /** Qualifying player-matches of the metadata the pick tables were counted from, and the id they stop below. */
  metaPlayers: number;
  metaBefore: number | null;
  heroes: Record<string, HeroCounts>;
}

const emptyHero = (): HeroCounts => ({ cards: {}, items: {}, only: {}, plain: {}, vs: {}, pairs: {}, players: 0, winners: 0 });
const add = (t: Record<string, WinPicks>, k: string, won: boolean): void => {
  const v = (t[k] ??= [0, 0]);
  if (won) v[0]++;
  v[1]++;
};

/** The kept copy of a set: the first card with the kept id. */
export function keptCard(r: SetRow): { id: number; enhanced: boolean } | null {
  return r.kept === null ? null : (r.cards.find((c) => c.id === r.kept) ?? null);
}

/** One player-match's picks into the tables that count picks (R3): item, kept copy, enemy, pair. */
function addPicks(h: HeroCounts, won: boolean, picked: Map<number, boolean>, enemies: number[]): void {
  const ids = [...picked.keys()].sort((a, b) => a - b);
  for (const id of ids) {
    const key = String(id);
    add(h.items, key, won);
    add(picked.get(id) ? h.only : h.plain, key, won);
    for (const e of enemies) add((h.vs[String(e)] ??= {}), key, won);
  }
  for (let a = 0; a < ids.length; a++) for (let b = a + 1; b < ids.length; b++) add(h.pairs, `${ids[a]}:${ids[b]}`, won);
}

/** Upgrade bits of an owned item: 1 plain, 3 enhanced (the replays' kept copies agree on 18,123 of 19,096). */
export const enhancedBits = (bits: number): boolean => (bits & 2) !== 0;

/** The qualifying metadata the pick tables are counted from, and the match id they stop below (the first Test match). */
export interface MetaSource {
  rows: MetaPick[];
  before: number;
}

/**
 * Counts from the Fit matches' qualifying players (R1 to R3). Offers come from the replays' Fit sets. With `meta`, the
 * tables that count picks (and the model's winners) come from every qualifying player-match of the metadata below
 * `meta.before`, the picks being his owned draftable items; without it, from the replays' kept cards. `seqs` gets each
 * qualifying winner's ordered picks per hero.
 */
export function buildTables(ds: DraftMatch[], g: GameFacts, fit: Set<number>, seqs: Record<string, number[][]> = {}, meta?: MetaSource): Tables {
  const t: Tables = {
    made: `${etStamp(new Date())} ET`,
    fit: [...fit].sort((a, b) => a - b),
    players: 0,
    sets: 0,
    metaPlayers: 0,
    metaBefore: meta?.before ?? null,
    heroes: {},
  };
  const winner = (h: HeroCounts, hero: number, items: [number, number, number, number][]): void => {
    const seq = tokensOf(
      g.bar(hero),
      [...items].sort((a, b) => a[0] - b[0]),
      g.draftable,
    );
    if (seq.length) {
      (seqs[String(hero)] ??= []).push(seq);
      h.winners++;
    }
  };
  for (const d of ds) {
    if (!fit.has(d.m)) continue;
    const rows = rowsOf(d, g);
    for (const [pi, p] of d.players.entries()) {
      if (!p.qual || p.out) continue;
      const h = (t.heroes[String(p.hero)] ??= emptyHero());
      t.players++;
      if (!meta) h.players++;
      if (!meta && p.won) winner(h, p.hero, p.items);
      const picked = new Map<number, boolean>();
      for (const r of rows) {
        if (r.p !== pi) continue;
        t.sets++;
        const k = keptCard(r);
        if (k) picked.set(k.id, (picked.get(k.id) ?? false) || k.enhanced);
        if (!k && r.rer !== 'yes') continue;
        for (const c of r.cards) {
          const v = (h.cards[cardKey(c)] ??= [0, 0]);
          v[1]++;
          if (c === k) v[0]++;
        }
      }
      if (!meta)
        addPicks(
          h,
          p.won,
          picked,
          d.players.filter((x) => x.team !== p.team).map((x) => x.hero),
        );
    }
  }
  for (const r of meta?.rows ?? []) {
    if (r.m >= meta!.before) continue;
    const h = (t.heroes[String(r.h)] ??= emptyHero());
    h.players++;
    t.metaPlayers++;
    if (r.w) winner(h, r.h, r.p);
    const picked = new Map<number, boolean>();
    for (const [, id, , bits] of r.p) if (g.draftable(id)) picked.set(id, (picked.get(id) ?? false) || enhancedBits(bits));
    addPicks(h, r.w === 1, picked, r.e);
  }
  return t;
}

const rowsAt = (t: Record<string, WinPicks>, min = MIN_PICKS): { item_id: number; wins: number; matches: number }[] =>
  Object.entries(t)
    .filter(([, [, n]]) => n >= min)
    .map(([k, [w, n]]) => ({ item_id: Number(k), wins: w, matches: n }));

/**
 * R4: what the engine reads for a hero, from the counts with 50 or more picks only; every other hero-item has no row,
 * so its rows give 0. No ability order (it feeds the pill panel, not a card's score).
 */
export function analyticsOf(t: Tables, hero: number): BrawlAnalytics {
  const h = t.heroes[String(hero)] ?? emptyHero();
  const stat = (r: { item_id: number; wins: number; matches: number }) => ({
    ...r,
    losses: r.matches - r.wins,
    players: r.matches,
    avg_buy_time_s: 0,
    avg_sell_time_s: 0,
    avg_buy_time_relative: 0,
    avg_sell_time_relative: 0,
  });
  return {
    hero_id: hero,
    game_mode: 'street_brawl',
    item_stats: rowsAt(h.items).map(stat) as BrawlAnalytics['item_stats'],
    permutation_stats: Object.entries(h.pairs)
      .filter(([, [, n]]) => n >= MIN_PICKS)
      .map(([k, [w, n]]) => ({ item_ids: k.split(':').map(Number), wins: w, losses: n - w, matches: n })),
    vs: Object.fromEntries(
      Object.entries(h.vs)
        .map(([e, rows]) => [e, rowsAt(rows)] as const)
        .filter(([, rows]) => rows.length),
    ),
    // no pooled rows: a pooled row mixes the card's picks on every hero, and R3 counts a rate on the hero
    enhanced_stats: { only: rowsAt(h.only), plain: rowsAt(h.plain), pooled_only: [], pooled_plain: [] },
  };
}

/** R2, R4: picks over offers of the card on the hero, enhanced copies apart; null under 50 offers. */
export function pickRate(t: Tables, hero: number, c: { id: number; enhanced: boolean }): number | null {
  const v = t.heroes[String(hero)]?.cards[cardKey(c)];
  return v && v[1] >= MIN_OFFERS ? v[0] / v[1] : null;
}
/** Fit offers of the card on the hero (R11). */
export const offersOf = (t: Tables, hero: number, c: { id: number; enhanced: boolean }): number => t.heroes[String(hero)]?.cards[cardKey(c)]?.[1] ?? 0;

/** How many hero-cards and hero-items have a rate under the 50 rules (the plan's extras). */
export function coverage(t: Tables): {
  cards: number;
  cardsRated: number;
  items: number;
  itemsRated: number;
  pairsRated: number;
  vsRated: number;
  enhancedRated: number;
} {
  const out = { cards: 0, cardsRated: 0, items: 0, itemsRated: 0, pairsRated: 0, vsRated: 0, enhancedRated: 0 };
  for (const h of Object.values(t.heroes)) {
    for (const [, n] of Object.values(h.cards)) {
      out.cards++;
      if (n >= MIN_OFFERS) out.cardsRated++;
    }
    for (const [, n] of Object.values(h.items)) {
      out.items++;
      if (n >= MIN_PICKS) out.itemsRated++;
    }
    out.pairsRated += Object.values(h.pairs).filter(([, n]) => n >= MIN_PICKS).length;
    for (const rows of Object.values(h.vs)) out.vsRated += Object.values(rows).filter(([, n]) => n >= MIN_PICKS).length;
    out.enhancedRated += [...Object.values(h.only), ...Object.values(h.plain)].filter(([, n]) => n >= MIN_PICKS).length;
  }
  return out;
}

export function readTables(file = QUALIFYING): Tables | null {
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Tables) : null;
}

/** npm run qualifying: the tables, the winners' sequences, then the model (uv with torch, offline: nothing is fetched). */
async function main(): Promise<void> {
  const { gameOnly } = await import('./score059.ts');
  const { gameFactsOf, readDrafts, DRAFTS } = await import('./yardstick.ts');
  const ds = readDrafts();
  if (!ds.length) {
    console.log(`no drafts at ${DRAFTS}: run npm run drafts:read first`);
    process.exit(1);
  }
  if (!existsSync(QUAL_META)) {
    console.log(`no qualifying metadata at ${QUAL_META}: run npm run qualifying:meta first`);
    process.exit(1);
  }
  const g = gameFactsOf(gameOnly());
  const { fit, test } = splitMatches(ds.map((d) => d.m));
  const before = Math.min(...test);
  const seqs: Record<string, number[][]> = {};
  const t = buildTables(ds, g, fit, seqs, { rows: readMeta(), before });
  writeFileSync(QUALIFYING, JSON.stringify(t) + '\n');
  const c = coverage(t);
  console.log(
    `${QUALIFYING}: ${t.fit.length} Fit replays with ${t.players} qualifying player-matches and ${t.sets} sets (offers); ${t.metaPlayers} qualifying player-matches of the metadata below match ${before}, the first Test match (picks); hero-cards with a pick rate ${c.cardsRated} of ${c.cards}, hero-items with a win rate ${c.itemsRated} of ${c.items}, pairs ${c.pairsRated}, enemy rows ${c.vsRated}, enhanced or plain rows ${c.enhancedRated}`,
  );
  const train = Object.fromEntries(Object.entries(seqs).filter(([, xs]) => xs.length >= MIN_MODEL_ROWS));
  writeFileSync(QUAL_SEQS, JSON.stringify({ min: MIN_MODEL_ROWS, heroes: train }) + '\n');
  console.log(
    `${QUAL_SEQS}: heroes with ${MIN_MODEL_ROWS}+ qualifying Fit winners: ${
      Object.entries(train)
        .map(([h, xs]) => `${h} (${xs.length})`)
        .join(', ') || 'none'
    }`,
  );
  // 0.5.9: the fitted scorer, from the Fit replays' sets with a known kept card (scripts/train/fit059.ts)
  const { callAs } = await import('../report.ts');
  const { fitFile, fitSetOf, fitTable, infoOf } = await import('./fit059.ts');
  const { fullData } = await import('../slim.ts');
  const info = infoOf(fullData().items);
  const t0 = Date.now();
  const sets: FitSet[] = [];
  for (const d of ds) {
    if (!fit.has(d.m) || d.m >= before) continue;
    // 0.5.8's rows do not depend on the re-rolls left, and without one its re-roll odds are not worked out
    for (const r of rowsOf(d, g)) {
      const s = fitSetOf(r, g, (reads) => callAs({ ...reads, rerolls: 0 }, 8), info);
      if (s) sets.push(s);
    }
  }
  console.log(`${sets.length} Fit sets with a kept card read in ${Math.round((Date.now() - t0) / 1000)} s`);
  writeFileSync(FIT_SETS, gzipSync(JSON.stringify(sets)));
  const table = fitTable(sets, before, `${etStamp(new Date())} ET`, (l) => console.log(l));
  writeFileSync(FIT_059, JSON.stringify(table) + '\n');
  // what the mod carries: the 0.5.9 table alone, packed
  writeFileSync(FIT_DATA, JSON.stringify(fitFile(table)) + '\n');
  console.log(
    `${FIT_059}: ${table.sets} sets of ${table.matches} Fit matches, the newest ${table.newest}, below the first Test match ${table.before}; L2 ${table.full.l2} with context (${Object.keys(table.full.heroCard).length} hero-cards, ${Object.keys(table.full.card).length} cards, ${table.full.w.length} context weights, ${table.full.iterations} iterations), L2 ${table.perCard.l2} per card, ${table.shuffles.length} fits on shuffled kept cards`,
  );
  // the table-swap scorer is withdrawn: its build-fit model is retrained only on request
  if (process.env.SBH_TABLE_SWAP !== '1') return;
  execFileSync(
    'uv',
    [
      'run',
      '--offline',
      '--with',
      'torch',
      '--with',
      'numpy',
      '--index',
      'https://download.pytorch.org/whl/cpu',
      '--index-strategy',
      'unsafe-best-match',
      'python',
      join(ROOT, 'scripts', 'train', 'train-qual.py'),
      QUAL_SEQS,
      MODEL_059,
    ],
    { stdio: 'inherit' },
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
