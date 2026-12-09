// npm run heldout: the held-out check of the item scores. Reads build/train/picks.jsonl.gz (npm run train:fetch),
// builds every hero's item rows from the matches before the last 3 days, scores each item as 0.5.6 did and as this
// build does, and counts how the picks of the last 3 days did: the win rate of picks that sit in the top third of
// their hero and tier by each score. Writes data/heldout.json, which npm run report prints. Nothing is fetched.
import { createReadStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';
import { baseScores } from '@app/src/brawl/engine';
import type { BrawlInput } from '@app/src/brawl/types';
import { scoreMove, withRules, type Rules } from '../src/draft/core.ts';
import { ROOT, etStamp } from './lib.ts';
import { fullData, type FullData } from './slim.ts';

export const HELDOUT = join(ROOT, 'data', 'heldout.json');
export const PICKS = join(ROOT, 'build', 'train', 'picks.jsonl.gz');
export const HOLDOUT_S = 3 * 86400;
/** Matches a held-out item needs on the hero in the training days to be ranked at all. */
export const MIN_TRAIN = 1;

/** One player of one match: hero, won, start time and the items picked (id, enhanced). */
export interface PlayerRow {
  h: number;
  w: number;
  t: number;
  items: [number, boolean][];
}
interface WM {
  wins: number;
  matches: number;
}
type Rows = Map<number, WM>;
const add = (m: Rows, id: number, w: number): void => {
  const r = m.get(id) ?? { wins: 0, matches: 0 };
  r.wins += w;
  r.matches += 1;
  m.set(id, r);
};
const list = (m: Rows | undefined): { item_id: number; wins: number; matches: number }[] => [...(m ?? [])].map(([item_id, r]) => ({ item_id, ...r }));

export interface Arm {
  /** Held-out picks inside the top third, and how many of them won. */
  picks: number;
  wins: number;
}
export interface Heldout {
  written: string;
  cutoff: number;
  newest: number;
  trainRows: number;
  heldRows: number;
  /** Every held-out item pick of a ranked item. */
  all: Arm;
  top: Record<'0.5.6' | '0.5.7', Arm>;
  /** The bottom third by each score, for contrast. */
  bottom: Record<'0.5.6' | '0.5.7', Arm>;
  /** Hero-tier groups ranked, and those whose top third differs between the two builds. */
  groups: number;
  groupsMoved: number;
  /** Picks of items that are in one build's top third and not the other's. */
  only: Record<'0.5.6' | '0.5.7', Arm>;
}

/**
 * The check. Feed it every player row (`train` for rows before the cutoff, `held` from it), then ask for the result.
 * An item's rows on a hero count a player once; the enhanced copy is a pick whose upgrade bits are 3. Only sums are
 * kept, so the whole file never sits in memory.
 */
export function heldoutCounter(full: FullData): {
  train: (r: PlayerRow) => void;
  held: (r: PlayerRow) => void;
  result: () => Omit<Heldout, 'written' | 'cutoff' | 'newest'>;
} {
  const all = new Map<number, Rows>();
  const only = new Map<number, Rows>();
  const plain = new Map<number, Rows>();
  const late = new Map<number, Rows>();
  const pooledOnly: Rows = new Map();
  const pooledPlain: Rows = new Map();
  const of = (m: Map<number, Rows>, h: number): Rows => {
    let r = m.get(h);
    if (!r) m.set(h, (r = new Map()));
    return r;
  };
  let trainRows = 0;
  let heldRows = 0;
  const train = (r: PlayerRow): void => {
    trainRows++;
    for (const [id, enh] of r.items) {
      add(of(all, r.h), id, r.w);
      add(of(enh ? only : plain, r.h), id, r.w);
      add(enh ? pooledOnly : pooledPlain, id, r.w);
    }
  };
  const held = (r: PlayerRow): void => {
    heldRows++;
    for (const [id] of r.items) add(of(late, r.h), id, r.w);
  };
  return { train, held, result: () => result() };
  function result(): Omit<Heldout, 'written' | 'cutoff' | 'newest'> {
    const tierOf = new Map<number, number>(full.items.map((i: any) => [i.id, i.item_tier]));
    const thirds = (rules: Rules, h: number): { top: Set<number>; bottom: Set<number>; groups: number } | null => {
      const hero = full.heroes.find((x: any) => x.id === h);
      if (!hero || !all.get(h)) return null;
      const input = {
        hero,
        abilities: full.abilities,
        items: full.items,
        config: full.config,
        analytics: {
          hero_id: h,
          game_mode: 'street_brawl',
          item_stats: list(all.get(h)),
          permutation_stats: [],
          vs: {},
          enhanced_stats: { only: list(only.get(h)), plain: list(plain.get(h)), pooled_only: list(pooledOnly), pooled_plain: list(pooledPlain) },
        },
      } as unknown as BrawlInput;
      const top = new Set<number>();
      const bottom = new Set<number>();
      let groups = 0;
      withRules(rules, () => {
        const bases = [...baseScores(input).values()].filter((b) => b.stat && b.stat.matches >= MIN_TRAIN);
        for (const tier of [1, 2, 3, 4, 5]) {
          const xs = bases
            .filter((b) => b.item.item_tier === tier)
            .map((b) => ({ id: b.item.id, s: b.base + scoreMove(input, b.item.id) }))
            .sort((a, b) => b.s - a.s || a.id - b.id);
          if (xs.length < 3) continue;
          groups++;
          const n = Math.floor(xs.length / 3);
          xs.slice(0, n).forEach((x) => top.add(x.id));
          xs.slice(xs.length - n).forEach((x) => bottom.add(x.id));
        }
      });
      return { top, bottom, groups };
    };
    const arm = (): Arm => ({ picks: 0, wins: 0 });
    const out = {
      trainRows,
      heldRows,
      all: arm(),
      top: { '0.5.6': arm(), '0.5.7': arm() },
      bottom: { '0.5.6': arm(), '0.5.7': arm() },
      groups: 0,
      groupsMoved: 0,
      only: { '0.5.6': arm(), '0.5.7': arm() },
    };
    const hit = (a: Arm, r: WM): void => {
      a.picks += r.matches;
      a.wins += r.wins;
    };
    for (const [h, rows] of [...late].sort((x, y) => x[0] - y[0])) {
      const a = thirds(6, h);
      const b = thirds(7, h);
      if (!a || !b) continue;
      out.groups += a.groups;
      for (const tier of [1, 2, 3, 4, 5]) {
        const key = (s: Set<number>): string =>
          [...s]
            .filter((id) => tierOf.get(id) === tier)
            .sort()
            .join(',');
        if (key(a.top) !== key(b.top)) out.groupsMoved++;
      }
      for (const [id, r] of rows) {
        if (!all.get(h)?.has(id)) continue;
        hit(out.all, r);
        const ia = a.top.has(id);
        const ib = b.top.has(id);
        if (ia) hit(out.top['0.5.6'], r);
        if (ib) hit(out.top['0.5.7'], r);
        if (ia && !ib) hit(out.only['0.5.6'], r);
        if (ib && !ia) hit(out.only['0.5.7'], r);
        if (a.bottom.has(id)) hit(out.bottom['0.5.6'], r);
        if (b.bottom.has(id)) hit(out.bottom['0.5.7'], r);
      }
    }
    return out;
  }
}

const pct = (a: Arm): string => (a.picks ? `${((100 * a.wins) / a.picks).toFixed(2)}% of ${a.picks}` : 'no picks');
/** The report's lines for data/heldout.json; one line saying how to make it when it is missing. */
export function heldoutLines(file = HELDOUT): string[] {
  if (!existsSync(file)) return ['No data/heldout.json: run `npm run heldout` (it needs build/train/picks.jsonl.gz from `npm run train:fetch`).'];
  const h = JSON.parse(readFileSync(file, 'utf8')) as Heldout;
  const day = (t: number): string => etStamp(new Date(t * 1000));
  return [
    `Item rows built from ${h.trainRows} player rows before ${day(h.cutoff)} ET; the ${h.heldRows} player rows from then to ${day(h.newest)} ET are held out (written ${h.written} ET).`,
    `Each hero's items are ranked inside their tier by the score of a plain card with nothing owned. ${h.groups} hero-tier groups; the top third differs between the builds in ${h.groupsMoved}.`,
    '',
    '| held-out picks | 0.5.6 score | 0.5.7 score |',
    '| --- | --- | --- |',
    `| in the top third of their hero and tier, win rate | ${pct(h.top['0.5.6'])} | ${pct(h.top['0.5.7'])} |`,
    `| in one build's top third and not the other's | ${pct(h.only['0.5.6'])} | ${pct(h.only['0.5.7'])} |`,
    `| in the bottom third | ${pct(h.bottom['0.5.6'])} | ${pct(h.bottom['0.5.7'])} |`,
    '',
    `All held-out item picks: ${pct(h.all)}.`,
  ];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!existsSync(PICKS)) throw new Error(`${PICKS} is missing: run npm run train:fetch`);
  const full = fullData();
  const ids = new Set<number>(full.items.filter((i: any) => !i.disabled && i.item_tier >= 1).map((i: any) => i.id));
  const read = (): AsyncIterable<string> => createInterface({ input: createReadStream(PICKS).pipe(createGunzip()), crlfDelay: Infinity });
  // first pass: the newest match start, which sets the cutoff
  let newest = 0;
  for await (const line of read()) {
    const m = /"t":(\d+)/.exec(line);
    if (m && Number(m[1]) > newest) newest = Number(m[1]);
  }
  const cutoff = newest - HOLDOUT_S;
  const c = heldoutCounter(full);
  let n = 0;
  for await (const line of read()) {
    if (!line) continue;
    const r = JSON.parse(line);
    const seen = new Map<number, boolean>();
    for (const p of r.p as number[][]) if (ids.has(p[1]) && !seen.has(p[1])) seen.set(p[1], p[2] === 3);
    if (!seen.size) continue;
    const row = { h: r.h, w: r.w, t: r.t, items: [...seen] };
    if (r.t >= cutoff) c.held(row);
    else c.train(row);
    if (++n % 1000000 === 0) console.log(`${n} player rows`);
  }
  const out: Heldout = { written: etStamp(new Date()), cutoff, newest, ...c.result() };
  writeFileSync(HELDOUT, JSON.stringify(out, null, 1) + '\n');
  console.log(heldoutLines().join('\n'));
}
