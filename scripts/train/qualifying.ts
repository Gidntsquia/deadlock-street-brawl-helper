// Plan R1 to R5 and R10 (0.5.9): the tables 0.5.9 reads, counted from qualifying high-elo players' Fit replay sets
// only (the older 70% of build/train/drafts.jsonl.gz by match id, as the yardstick splits them; no Test match enters).
// A qualifying player is the one `readMatch` marks `qual` (badge 70+, or a 55%+ win rate over 100+ games, with 10+
// earlier games on the hero) and does not leave out. Counts per hero:
//   cards  picked and offered per card, enhanced copies apart (R2): a set offers each of its cards once when its kept
//          card is known or it was rerolled; the kept card is the pick.
//   items  wins and picks per item, either copy (R3): a pick is one player-match whose kept cards hold the item.
//   only, plain  the same split by the kept copy (no pooled rows: R3 counts a rate on the hero).
//   vs     per enemy hero on the other team, wins and picks per item.  pairs  two items both kept in the match.
// The 50 rules (R4) are applied where the tables are read (`analyticsOf`, `pickRate`), so a hand count can be checked
// against every count. The build-fit model is retrained on qualifying Fit winners' ordered picks (scripts/train/
// train-qual.py), for each hero with 50 or more such winners. Everything is written under build/train/ and holds no
// account id.  npm run qualifying
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrawlAnalytics } from '@app/src/brawl/types';
import { ROOT, etStamp } from '../lib.ts';
import type { DraftMatch } from './drafts.ts';
import { cardKey, rowsOf, splitMatches, tokensOf, type GameFacts, type SetRow } from './yardstick.ts';

export const QUALIFYING = join(ROOT, 'build', 'train', 'qualifying.json');
export const QUAL_SEQS = join(ROOT, 'build', 'train', 'qual-seqs.json');
export const MODEL_059 = join(ROOT, 'build', 'train', 'model-059.json');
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
  /** Qualifying Fit player-matches read, and winners among them with a pick sequence (the model's rows). */
  players: number;
  winners: number;
}
export interface Tables {
  made: string;
  /** Fit match ids: the tables are counted from these only. */
  fit: number[];
  players: number;
  sets: number;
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

/** Counts from the Fit matches' qualifying players (R1 to R3); `seqs` gets each qualifying Fit winner's ordered picks per hero. */
export function buildTables(ds: DraftMatch[], g: GameFacts, fit: Set<number>, seqs: Record<string, number[][]> = {}): Tables {
  const t: Tables = { made: `${etStamp(new Date())} ET`, fit: [...fit].sort((a, b) => a - b), players: 0, sets: 0, heroes: {} };
  for (const d of ds) {
    if (!fit.has(d.m)) continue;
    const rows = rowsOf(d, g);
    for (const [pi, p] of d.players.entries()) {
      if (!p.qual || p.out) continue;
      const h = (t.heroes[String(p.hero)] ??= emptyHero());
      h.players++;
      t.players++;
      if (p.won) {
        const seq = tokensOf(
          g.bar(p.hero),
          [...p.items].sort((a, b) => a[0] - b[0]),
          g.draftable,
        );
        if (seq.length) {
          (seqs[String(p.hero)] ??= []).push(seq);
          h.winners++;
        }
      }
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
      const enemies = d.players.filter((x) => x.team !== p.team).map((x) => x.hero);
      const ids = [...picked.keys()].sort((a, b) => a - b);
      for (const id of ids) {
        const key = String(id);
        add(h.items, key, p.won);
        add(picked.get(id) ? h.only : h.plain, key, p.won);
        for (const e of enemies) add((h.vs[String(e)] ??= {}), key, p.won);
      }
      for (let a = 0; a < ids.length; a++) for (let b = a + 1; b < ids.length; b++) add(h.pairs, `${ids[a]}:${ids[b]}`, p.won);
    }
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
  const g = gameFactsOf(gameOnly());
  const { fit } = splitMatches(ds.map((d) => d.m));
  const seqs: Record<string, number[][]> = {};
  const t = buildTables(ds, g, fit, seqs);
  writeFileSync(QUALIFYING, JSON.stringify(t) + '\n');
  const c = coverage(t);
  console.log(
    `${QUALIFYING}: ${t.fit.length} Fit matches, ${t.players} qualifying player-matches, ${t.sets} sets; hero-cards with a pick rate ${c.cardsRated} of ${c.cards}, hero-items with a win rate ${c.itemsRated} of ${c.items}, pairs ${c.pairsRated}, enemy rows ${c.vsRated}, enhanced or plain rows ${c.enhancedRated}`,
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
