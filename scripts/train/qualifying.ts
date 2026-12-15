import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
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

const QUALIFYING = join(ROOT, 'build', 'train', 'qualifying.json');
const QUAL_SEQS = join(ROOT, 'build', 'train', 'qual-seqs.json');
const PLAIN_MODEL_BUILD = join(ROOT, 'build', 'train', 'model-059.json');
export const MIN_OFFERS = 50;
const MIN_PICKS = 50;
const MIN_MODEL_ROWS = 50;

type WinPicks = [number, number];
export interface HeroCounts {
  cards: Record<string, [number, number]>;
  items: Record<string, WinPicks>;
  only: Record<string, WinPicks>;
  plain: Record<string, WinPicks>;
  vs: Record<string, Record<string, WinPicks>>;
  pairs: Record<string, WinPicks>;
  players: number;
  winners: number;
}
export interface Tables {
  made: string;
  fit: number[];
  players: number;
  sets: number;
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

function keptCard(r: SetRow): { id: number; enhanced: boolean } | null {
  return r.kept === null ? null : (r.cards.find((c) => c.id === r.kept) ?? null);
}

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

const enhancedBits = (bits: number): boolean => (bits & 2) !== 0;

interface MetaSource {
  rows: MetaPick[];
  before: number;
}

function countOffers(h: HeroCounts, t: Tables, rows: ReturnType<typeof rowsOf>, pi: number): Map<number, boolean> {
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
  return picked;
}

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
      const picked = countOffers(h, t, rows, pi);
      if (!meta)
        addPicks(
          h,
          p.won,
          picked,
          d.players.filter((x) => x.team !== p.team).map((x) => x.hero),
        );
    }
  }
  const before = meta?.before ?? 0;
  for (const r of meta?.rows ?? []) {
    if (r.m >= before) continue;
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
    enhanced_stats: { only: rowsAt(h.only), plain: rowsAt(h.plain), pooled_only: [], pooled_plain: [] },
  };
}

export function pickRate(t: Tables, hero: number, c: { id: number; enhanced: boolean }): number | null {
  const v = t.heroes[String(hero)]?.cards[cardKey(c)];
  return v && v[1] >= MIN_OFFERS ? v[0] / v[1] : null;
}
export const offersOf = (t: Tables, hero: number, c: { id: number; enhanced: boolean }): number => t.heroes[String(hero)]?.cards[cardKey(c)]?.[1] ?? 0;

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

interface Facts {
  fitSets: number;
  fitMatches: number;
  newest: number;
  holdSets: number;
  refit: { l2: number };
  logit: { l2: number; tried: { l2: number; y1: number }[]; pairs: number; weights: { name: string; w: number }[] };
  offline: { l2: number };
  trees: { rounds: number; holdY1: number; bytes: number; packed?: number };
}

const PAIRED_FIT_BUILD = join(ROOT, 'build', 'train', 'fit-0510.json');
const TREES_IN = join(ROOT, 'build', 'train', 'trees-in.json');
const TREES_OUT = join(ROOT, 'build', 'train', 'trees-out.json');
interface PairedFit {
  made: string;
  facts: Facts;
  refit: XModel;
  logit: XModel;
  offline: XModel;
  curve: { share: number; newest: number; model: XModel }[];
  shuffles: XModel[];
  trees: { rounds: number; holdY1: number; bytes: number; packed?: number; scores: Record<string, number[]> };
}

async function main(): Promise<void> {
  const { gameFactsOf, readDrafts, DRAFTS, FRESH, FIRST_TEST } = await import('./sets.ts');
  const ds = readDrafts();
  if (!ds.length) {
    console.log(`no drafts at ${DRAFTS}: run npm run drafts:read first`);
    process.exit(1);
  }
  const { fullData } = await import('../slim.ts');
  const { replayRule } = await import('../report-engine.ts');
  const { infoOf, topWeights, CONTEXT, L2_GRID, SHUFFLE_SEEDS } = await import('./fit.ts');
  const x = await import('./fit-pairs.ts');
  const full = fullData();
  const g = gameFactsOf(full);
  const info = infoOf(full.items);
  const log = (l: string): void => console.log(`${etStamp(new Date())} ET  ${l}`);
  const setsOf = (rows: SetRow[]): { key: string; s: X.XSet }[] =>
    rows.flatMap((r) => {
      const s = r.kept === null ? null : x.xSetOf(r, g, (reads) => replayRule({ ...reads, rerolls: 0 }), info);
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
