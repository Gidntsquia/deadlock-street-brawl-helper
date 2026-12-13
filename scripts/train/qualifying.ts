// The tables the fitted scorer reads, counted from qualifying high-elo players only. A qualifying
// player is badge 70+, or a 55%+ win rate over 100+ games, with 10+ earlier games on the hero (`readMatch` in the replays,
// npm run qualifying:meta in the metadata). Nothing from the first Test match on enters (the yardstick's split: the
// newest 30% of build/train/drafts.jsonl.gz by match id). Counts per hero:
//   cards  picked and offered per card, enhanced copies apart, from the Fit replays: a set offers each of its
//          cards once when its kept card is known or it was rerolled; the kept card is the pick.
//   items  wins and picks per item, either copy, from every qualifying player-match of the drafts window's
//          metadata below the first Test match (build/train/qual-meta.jsonl.gz): a pick is a player-match that owned
//          the item (an owned draftable item is a drafted card: every kept card the replays read is owned).
//   only, plain  the same split by the copy he owned (upgrade bits 3 or 1; no pooled rows: a rate is counted on the hero).
//   vs     per enemy hero on the other team, wins and picks per item.  pairs  two items both owned in the match.
// The 50-count rules are applied where the tables are read (`analyticsOf`, `pickRate`), so a hand count can be checked
// against every count. The build-fit model is retrained on the qualifying winners' ordered picks of the same metadata
// (scripts/train/train-qual.py), for each hero with 50 or more such winners. Everything is written under build/train/
// and holds no account id.  npm run qualifying
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrawlAnalytics } from '@app/src/brawl/types';
import { FIT_INPUTS } from '../../src/draft/fitted.ts';
import { ROOT, etStamp } from '../lib.ts';
import type { DraftMatch } from './drafts.ts';
import type * as X from './fit-pairs.ts';
import type { XModel } from './fit-pairs.ts';
import { readMeta, type MetaPick } from './qual-meta.ts';
import { cardKey, rowsOf, tokensOf, type GameFacts, type SetRow } from './sets.ts';

export const QUALIFYING = join(ROOT, 'build', 'train', 'qualifying.json');
export const QUAL_SEQS = join(ROOT, 'build', 'train', 'qual-seqs.json');
export const PLAIN_MODEL_BUILD = join(ROOT, 'build', 'train', 'model-059.json');
/** The fitted table, and the Fit sets it was fitted on (no account id). */
export const PLAIN_FIT_BUILD = join(ROOT, 'build', 'train', 'fit-059.json');
/** The shipped table as the mod carries it (committed; no account id). */
export const FIT_DATA = join(ROOT, 'data', 'fit-059.json');
export const FIT_SETS = join(ROOT, 'build', 'train', 'fit-sets.json.gz');
/** Offers a hero-card needs for a pick rate. */
export const MIN_OFFERS = 50;
/** Picks a hero-item (or enhanced or plain copy, enemy, pair) needs for a win rate. */
export const MIN_PICKS = 50;
/** Qualifying Fit winners a hero needs for a build-fit model (train.py's rows: one winner's ordered picks). */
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

/** One player-match's picks into the tables that count picks: item, kept copy, enemy, pair. */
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
 * Counts from the Fit matches' qualifying players. Offers come from the replays' Fit sets. With `meta`, the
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
 * What the engine reads for a hero, from the counts with 50 or more picks only; every other hero-item has no row,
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
    // no pooled rows: a pooled row mixes the card's picks on every hero, and the rate is counted on the hero
    enhanced_stats: { only: rowsAt(h.only), plain: rowsAt(h.plain), pooled_only: [], pooled_plain: [] },
  };
}

/** Picks over offers of the card on the hero, enhanced copies apart; null under 50 offers. */
export function pickRate(t: Tables, hero: number, c: { id: number; enhanced: boolean }): number | null {
  const v = t.heroes[String(hero)]?.cards[cardKey(c)];
  return v && v[1] >= MIN_OFFERS ? v[0] / v[1] : null;
}
/** Fit offers of the card on the hero. */
export const offersOf = (t: Tables, hero: number, c: { id: number; enhanced: boolean }): number => t.heroes[String(hero)]?.cards[cardKey(c)]?.[1] ?? 0;

/** How many hero-cards and hero-items have a rate under the 50-count rules. */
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

/** What the fits record of themselves (build/train/fit-0510.json). */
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

/** The fits (no account id): models, the trees' scores on the Test sets, and the report's facts. */
export const PAIRED_FIT_BUILD = join(ROOT, 'build', 'train', 'fit-0510.json');
const TREES_IN = join(ROOT, 'build', 'train', 'trees-in.json');
const TREES_OUT = join(ROOT, 'build', 'train', 'trees-out.json');
export interface PairedFit {
  made: string;
  facts: Facts;
  refit: XModel;
  logit: XModel;
  offline: XModel;
  curve: { share: number; newest: number; model: XModel }[];
  shuffles: XModel[];
  trees: { rounds: number; holdY1: number; bytes: number; packed?: number; scores: Record<string, number[]> };
}
/** The logit as the mod carries it; npm run yardstick writes it and keeps it only when its verdict ships it. */
export const PAIRED_FIT_DATA = join(ROOT, 'data', 'fit-0510.json');
export async function writePairedFitData(f: PairedFit, before: number, file = PAIRED_FIT_DATA): Promise<void> {
  const { pairedFitData } = await import('./fit-pairs.ts');
  writeFileSync(file, JSON.stringify(pairedFitData(f.logit, { made: f.made, matches: f.facts.fitMatches, newest: f.facts.newest, before })) + '\n');
}
export function readPairedFit(file = PAIRED_FIT_BUILD): PairedFit | null {
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as PairedFit) : null;
}

// The fitted scorer, from the Fit replays

/**
 * npm run qualifying: the fits from the Fit replays (below FIRST_TEST), and the trees (uv with LightGBM, offline).
 * data/fit-059.json, the shipped table, is not written. SBH_TABLE_SWAP=1 also rebuilds the withdrawn tables.
 */
async function main(): Promise<void> {
  const { gameFactsOf, readDrafts, DRAFTS, FRESH, FIRST_TEST } = await import('./sets.ts');
  const ds = readDrafts();
  if (!ds.length) {
    console.log(`no drafts at ${DRAFTS}: run npm run drafts:read first`);
    process.exit(1);
  }
  const { fullData } = await import('../slim.ts');
  const { callAs } = await import('../report.ts');
  const { infoOf, topWeights, CONTEXT, L2_GRID, SHUFFLE_SEEDS } = await import('./fit.ts');
  const x = await import('./fit-pairs.ts');
  const full = fullData();
  const g = gameFactsOf(full);
  const info = infoOf(full.items);
  const log = (l: string): void => console.log(`${etStamp(new Date())} ET  ${l}`);
  // the rule's rows do not depend on the re-rolls left, and without one its re-roll odds are not worked out
  const setsOf = (rows: SetRow[]): { key: string; s: X.XSet }[] =>
    rows.flatMap((r) => {
      const s = r.kept === null ? null : x.xSetOf(r, g, (reads) => callAs({ ...reads, rerolls: 0 }, 8), info);
      return s ? [{ key: x.setKey(r), s }] : [];
    });
  const rows = ds.flatMap((d) => rowsOf(d, g));
  const fitSets = x.trainable(setsOf(rows.filter((r) => r.m < FIRST_TEST)).map((v) => v.s));
  const test = setsOf(rows.filter((r) => r.m >= FIRST_TEST));
  const fresh = setsOf(readDrafts(FRESH).flatMap((d) => rowsOf(d, g)));
  const matches = [...new Set(fitSets.map((s) => s.m))].sort((a, b) => a - b);
  const newest = matches[matches.length - 1];
  if (!(newest < FIRST_TEST)) throw new Error(`Fit match ${newest} is not below ${FIRST_TEST}`);
  log(`${fitSets.length} Fit sets of ${matches.length} matches, ${test.length} frozen and ${fresh.length} fresh Test sets read`);
  const refit = x.chooseFit(fitSets, L2_GRID, { inputs: FIT_INPUTS, pairs: false }, 'refit', log);
  const logit = x.chooseFit(fitSets, x.WIDE_L2, { inputs: x.MOD_INPUTS, pairs: true }, 'logit', log);
  const offline = x.chooseFit(fitSets, x.WIDE_L2, { inputs: x.ALL_INPUTS, pairs: true }, 'all inputs', log);
  const curve = x.CURVE_SHARES.slice(0, -1).map((share) => {
    const part = x.oldest(fitSets, share);
    const c = x.chooseFit(part, x.WIDE_L2, { inputs: x.MOD_INPUTS, pairs: true }, `oldest ${100 * share}%`, log);
    return { share, newest: Math.max(...part.map((s) => s.m)), model: c.model };
  });
  const shuffles = SHUFFLE_SEEDS.map((seed) => {
    const m = x.fitX(x.shuffledX(fitSets, seed), { l2: logit.model.l2, inputs: x.MOD_INPUTS, pairs: true });
    log(`shuffled (seed ${seed}) fit: ${m.iterations} iterations, ${m.converged ? 'converged' : 'not converged'}`);
    if (!m.converged) throw new Error('a shuffled fit did not converge');
    return m;
  });
  const { old, hold } = x.holdOut(fitSets);
  const keyed = (list: X.XSet[]) => list.map((s, i) => ({ key: String(i), s }));
  writeFileSync(TREES_IN, JSON.stringify(x.treesInput({ old: keyed(old), hold: keyed(hold), fit: keyed(fitSets), test, fresh }, fitSets)));
  execFileSync(
    'uv',
    ['run', '--offline', '--with', 'lightgbm', '--with', 'scipy', '--with', 'numpy', 'python', join(ROOT, 'scripts', 'train', 'trees.py'), TREES_IN, TREES_OUT],
    { stdio: 'inherit' },
  );
  const trees = JSON.parse(readFileSync(TREES_OUT, 'utf8')) as PairedFit['trees'];
  const names = [...CONTEXT, ...x.NEW_INPUT_NAMES];
  const out: PairedFit = {
    made: `${etStamp(new Date())} ET`,
    facts: {
      fitSets: fitSets.length,
      fitMatches: matches.length,
      newest,
      holdSets: logit.holdSets,
      refit: { l2: refit.model.l2 },
      logit: {
        l2: logit.model.l2,
        tried: logit.tried,
        pairs: Object.keys(logit.model.pair).length,
        weights: topWeights({ ...logit.model, context: names.slice(0, x.MOD_INPUTS) }),
      },
      offline: { l2: offline.model.l2 },
      trees: { rounds: trees.rounds, holdY1: trees.holdY1, bytes: trees.bytes, packed: trees.packed },
    },
    refit: refit.model,
    logit: logit.model,
    offline: offline.model,
    curve,
    shuffles,
    trees,
  };
  writeFileSync(PAIRED_FIT_BUILD, JSON.stringify(out) + '\n');
  log(`${PAIRED_FIT_BUILD} written`);

  if (process.env.SBH_TABLE_SWAP === '1') await tableSwap(ds, g);
}

/** The withdrawn table-swap scorer's tables and build-fit model (uv with torch). */
async function tableSwap(ds: DraftMatch[], g: GameFacts): Promise<void> {
  const { splitAt, FIRST_TEST } = await import('./sets.ts');
  const { fit } = splitAt(ds.map((d) => d.m));
  const seqs: Record<string, number[][]> = {};
  const t = buildTables(ds, g, fit, seqs, { rows: readMeta(), before: FIRST_TEST });
  writeFileSync(QUALIFYING, JSON.stringify(t) + '\n');
  const train = Object.fromEntries(Object.entries(seqs).filter(([, xs]) => xs.length >= MIN_MODEL_ROWS));
  writeFileSync(QUAL_SEQS, JSON.stringify({ min: MIN_MODEL_ROWS, heroes: train }) + '\n');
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
      PLAIN_MODEL_BUILD,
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
