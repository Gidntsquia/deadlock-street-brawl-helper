// The held-out measure of an item score (plan R9 to R11), used by npm run heldout and the approach scripts.
//
// The player rows of build/train/picks.jsonl.gz (npm run train:fetch) are read once into build/train/rows.bin and split
// into three blocks by Eastern day: Fit, Choose and Final. Every hero's item rows are built from Fit alone, and a
// setting is scored on the picks of Choose or Final with four numbers, each with a match-cluster bootstrap SE:
//   M1  the win rate of held-out picks in the top third of their hero and tier minus the win rate of the other picks
//   M3  the share of matches won by the team whose players' picks rank higher on average (rank percentile in hero and
//       tier, a mean per player, then per team)
//   M5  over sets of 3 cards dealt by the game's draw table (data/draw-rules.json): the held-out win rate of the card
//       the score ranks first minus the mean of the 3 cards' rates, sets whose cards all have 50+ held-out picks,
//       heroes weighted by matches
//   M6  the Spearman correlation of score and held-out win rate inside each hero and tier (items with 50+ held-out
//       picks), the mean over groups
// and the number earlier builds printed, the win rate of the top third. Scores are a plain card's: nothing owned, no
// enemies, no build fit. A setting with a pair row is ranked with the items its player held before each pick in M1
// and M3 (a plain card holds nothing, so the row would add nothing there).
import { closeSync, createReadStream, existsSync, openSync, readFileSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { createGunzip } from 'node:zlib';
import { baseScores } from '@app/src/brawl/engine';
import type { BrawlInput } from '@app/src/brawl/types';
import {
  drawCtx,
  pairRowLifts,
  scoreMove,
  winTable,
  withItemValues,
  withRules,
  withScoring,
  type ItemValues,
  type Rules,
  type Scoring,
} from '../src/draft/core.ts';
import { freshSet, seeded } from '../src/draft/draw.ts';
import { ROOT } from './lib.ts';
import type { FullData } from './slim.ts';

export const PICKS = join(ROOT, 'build', 'train', 'picks.jsonl.gz');
export const ROWS = join(ROOT, 'build', 'train', 'rows.bin');
/** The three blocks by Eastern calendar day (plan R10): item rows and fits read Fit, settings are chosen on Choose, Final is read by nothing but the table. */
export const BLOCKS = [
  { name: 'Fit', from: '2026-11-25', to: '2026-12-02' },
  { name: 'Choose', from: '2026-12-03', to: '2026-12-05' },
  { name: 'Final', from: '2026-12-06', to: '2026-12-08' },
] as const;
export const FIT = 0;
export const CHOOSE = 1;
export const FINAL = 2;
/** Bootstrap resamples of matches behind each SE. */
export const RESAMPLES = 200;
/** Held-out picks a hero-item row needs before M5 and M6 read its win rate. */
export const MIN_HELD = 50;
/** M5's dealt sets per hero, round and set. */
export const SETS_PER = 100;
/** Two-item rows kept per hero, the most played first, as the shipped data has them. */
export const PAIRS_PER_HERO = 600;
/** The enhanced flag on a pick (the rest is the item's index). */
export const ENH = 0x8000;

// ---- player rows -------------------------------------------------------------------------------------------------
/** Every player row: match, hero, won, start time, and the draft items in the order taken (first copy only). */
export interface Rows {
  /** Item id by index. */
  ids: number[];
  n: number;
  matches: number;
  match: Int32Array;
  hero: Int32Array;
  win: Uint8Array;
  t: Int32Array;
  /** Row r's picks are pick[off[r]] up to pick[off[r + 1]]. */
  off: Int32Array;
  pick: Uint16Array;
}

/** The items a row keeps: what the draft deals (tiers 1 to 5, not disabled, no ability upgrades), by id. */
export const draftIds = (items: { id: number; name: string; item_tier: number; disabled?: boolean }[]): number[] =>
  items
    .filter((i) => !i.disabled && i.item_tier >= 1 && !/^upgrade_|Disabled/.test(i.name))
    .map((i) => i.id)
    .sort((a, b) => a - b);

/** Collects rows from lines of picks.jsonl; a row with no draft item is left out. An item's first copy counts; it is enhanced when its upgrade bits are 3. */
export function rowsBuilder(ids: number[]): { add: (line: string) => void; done: () => Rows } {
  const ix = new Map(ids.map((id, i) => [id, i]));
  const matchIx = new Map<number, number>();
  let cap = 1 << 16;
  let pcap = 1 << 20;
  let n = 0;
  let np = 0;
  let match = new Int32Array(cap);
  let hero = new Int32Array(cap);
  let win = new Uint8Array(cap);
  let t = new Int32Array(cap);
  let off = new Int32Array(cap + 1);
  let pick = new Uint16Array(pcap);
  const grown = <T extends Int32Array | Uint8Array | Uint16Array>(a: T, size: number): T => {
    const b = new (a.constructor as new (n: number) => T)(size);
    b.set(a);
    return b;
  };
  const seen = new Set<number>();
  return {
    add(line: string): void {
      if (!line) return;
      const r = JSON.parse(line) as { m: number; h: number; w: number; t: number; p: number[][] };
      seen.clear();
      const start = np;
      for (const p of r.p) {
        const i = ix.get(p[1]);
        if (i === undefined || seen.has(i)) continue;
        seen.add(i);
        if (np >= pcap) pick = grown(pick, (pcap *= 2));
        pick[np++] = i | (p[2] === 3 ? ENH : 0);
      }
      if (np === start) return;
      if (n >= cap) {
        cap *= 2;
        match = grown(match, cap);
        hero = grown(hero, cap);
        win = grown(win, cap);
        t = grown(t, cap);
        off = grown(off, cap + 1);
      }
      let m = matchIx.get(r.m);
      if (m === undefined) matchIx.set(r.m, (m = matchIx.size));
      match[n] = m;
      hero[n] = r.h;
      win[n] = r.w ? 1 : 0;
      t[n] = r.t;
      off[n + 1] = np;
      n++;
    },
    done: (): Rows => ({
      ids,
      n,
      matches: matchIx.size,
      match: match.slice(0, n),
      hero: hero.slice(0, n),
      win: win.slice(0, n),
      t: t.slice(0, n),
      off: off.slice(0, n + 1),
      pick: pick.slice(0, np),
    }),
  };
}

async function readRows(file: string, ids: number[]): Promise<Rows> {
  const b = rowsBuilder(ids);
  const dec = new StringDecoder('utf8');
  let rest = '';
  let lines = 0;
  for await (const chunk of createReadStream(file).pipe(createGunzip())) {
    const parts = (rest + dec.write(chunk as Buffer)).split('\n');
    rest = parts.pop() ?? '';
    for (const l of parts) b.add(l);
    if ((lines += parts.length) % 1000000 < parts.length) console.log(`${Math.floor(lines / 1000000)}M player rows read`);
  }
  b.add(rest + dec.end());
  return b.done();
}

const ARRAYS = ['match', 'hero', 'win', 't', 'off', 'pick'] as const;
function writeRows(file: string, key: string, r: Rows): void {
  const head = Buffer.from(JSON.stringify({ key, n: r.n, matches: r.matches, np: r.pick.length }));
  const len = Buffer.alloc(4);
  len.writeUInt32LE(head.length);
  const fd = openSync(file, 'w');
  try {
    writeSync(fd, len);
    writeSync(fd, head);
    for (const k of ARRAYS) writeSync(fd, Buffer.from(r[k].buffer, r[k].byteOffset, r[k].byteLength));
  } finally {
    closeSync(fd);
  }
}
function readCached(file: string, key: string, ids: number[]): Rows | null {
  const buf = readFileSync(file);
  const len = buf.readUInt32LE(0);
  const head = JSON.parse(buf.subarray(4, 4 + len).toString('utf8')) as { key: string; n: number; matches: number; np: number };
  if (head.key !== key) return null;
  let at = 4 + len;
  const take = <T extends Int32Array | Uint8Array | Uint16Array>(ctor: new (n: number) => T, size: number): T => {
    const a = new ctor(size);
    Buffer.from(a.buffer).set(buf.subarray(at, at + a.byteLength));
    at += a.byteLength;
    return a;
  };
  const n = head.n;
  return {
    ids,
    n,
    matches: head.matches,
    match: take(Int32Array, n),
    hero: take(Int32Array, n),
    win: take(Uint8Array, n),
    t: take(Int32Array, n),
    off: take(Int32Array, n + 1),
    pick: take(Uint16Array, head.np),
  };
}

/** The player rows, from build/train/rows.bin when it was made from this picks file and these items, else read from the picks file (about two minutes) and cached. */
export async function loadRows(full: FullData, file = PICKS, cache = ROWS): Promise<Rows> {
  if (!existsSync(file)) throw new Error(`${file} is missing: run npm run train:fetch`);
  const ids = draftIds(full.items);
  const st = statSync(file);
  const key = JSON.stringify({ size: st.size, mtime: Math.round(st.mtimeMs), ids });
  const hit = existsSync(cache) ? readCached(cache, key, ids) : null;
  if (hit) return hit;
  const rows = await readRows(file, ids);
  writeRows(cache, key, rows);
  return rows;
}

// ---- blocks ------------------------------------------------------------------------------------------------------
const etParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
});
/** Epoch seconds of midnight Eastern time starting this day (yyyy-mm-dd). */
export function etMidnight(day: string): number {
  const utc = Date.parse(`${day}T00:00:00Z`) / 1000;
  for (const h of [5, 4]) {
    const p = Object.fromEntries(etParts.formatToParts(new Date((utc + h * 3600) * 1000)).map((x) => [x.type, x.value]));
    if (`${p.year}-${p.month}-${p.day}` === day && p.hour === '00') return utc + h * 3600;
  }
  throw new Error(`no Eastern midnight found for ${day}`);
}
/** Each row's block (FIT, CHOOSE, FINAL), -1 for a row outside them. */
export function blocksOf(rows: Rows): Int8Array {
  // a block runs from midnight of its first day to midnight after its last
  const nextDay = (d: string): string => new Date(Date.parse(`${d}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const bounds = BLOCKS.map((b) => [etMidnight(b.from), etMidnight(nextDay(b.to))] as const);
  const out = new Int8Array(rows.n).fill(-1);
  for (let r = 0; r < rows.n; r++) {
    const t = rows.t[r];
    for (let b = 0; b < bounds.length; b++)
      if (t >= bounds[b][0] && t < bounds[b][1]) {
        out[r] = b;
        break;
      }
  }
  return out;
}

// ---- item rows from the Fit days ------------------------------------------------------------------------------------
interface HeroCounts {
  w: Float64Array;
  m: Float64Array;
  ow: Float64Array;
  om: Float64Array;
  pw: Float64Array;
  pm: Float64Array;
  pairW: Int32Array;
  pairM: Int32Array;
}
/**
 * Every hero's input as the mod reads it, built from the rows `keep` passes: the item rows, the enhanced-only and plain
 * rows (the hero's and all heroes pooled) and the hero's most played two-item rows. No enemy rows: the measure scores
 * a card with no enemies known.
 */
export function fitInputs(rows: Rows, full: FullData, keep: (r: number) => boolean): Map<number, BrawlInput> {
  const I = rows.ids.length;
  const heroes = new Map<number, unknown>(full.heroes.map((h: { id: number }) => [h.id, h]));
  const per = new Map<number, HeroCounts>();
  const pool = { ow: new Float64Array(I), om: new Float64Array(I), pw: new Float64Array(I), pm: new Float64Array(I) };
  for (let r = 0; r < rows.n; r++) {
    if (!keep(r)) continue;
    const h = rows.hero[r];
    if (!heroes.has(h)) continue;
    let c = per.get(h);
    if (!c) {
      const f = (): Float64Array => new Float64Array(I);
      c = { w: f(), m: f(), ow: f(), om: f(), pw: f(), pm: f(), pairW: new Int32Array(I * I), pairM: new Int32Array(I * I) };
      per.set(h, c);
    }
    const w = rows.win[r];
    const a = rows.off[r];
    const b = rows.off[r + 1];
    for (let k = a; k < b; k++) {
      const v = rows.pick[k];
      const i = v & ~ENH;
      c.m[i]++;
      c.w[i] += w;
      if (v & ENH) {
        c.om[i]++;
        c.ow[i] += w;
        pool.om[i]++;
        pool.ow[i] += w;
      } else {
        c.pm[i]++;
        c.pw[i] += w;
        pool.pm[i]++;
        pool.pw[i] += w;
      }
      for (let l = a; l < k; l++) {
        const j = rows.pick[l] & ~ENH;
        const x = i < j ? i * I + j : j * I + i;
        c.pairM[x]++;
        c.pairW[x] += w;
      }
    }
  }
  const list = (w: Float64Array, m: Float64Array): { item_id: number; wins: number; matches: number }[] => {
    const out: { item_id: number; wins: number; matches: number }[] = [];
    for (let i = 0; i < I; i++) if (m[i] > 0) out.push({ item_id: rows.ids[i], wins: w[i], matches: m[i] });
    return out;
  };
  const pooledOnly = list(pool.ow, pool.om);
  const pooledPlain = list(pool.pw, pool.pm);
  const inputs = new Map<number, BrawlInput>();
  for (const [h, c] of [...per].sort((x, y) => x[0] - y[0])) {
    const pairs: number[] = [];
    for (let x = 0; x < I * I; x++) if (c.pairM[x] > 0) pairs.push(x);
    pairs.sort((x, y) => c.pairM[y] - c.pairM[x] || x - y);
    const permutation_stats = pairs.slice(0, PAIRS_PER_HERO).map((x) => ({
      item_ids: [rows.ids[Math.floor(x / I)], rows.ids[x % I]],
      wins: c.pairW[x],
      matches: c.pairM[x],
    }));
    inputs.set(h, {
      hero: heroes.get(h),
      abilities: full.abilities,
      items: full.items,
      config: full.config,
      analytics: {
        hero_id: h,
        game_mode: 'street_brawl',
        item_stats: list(c.w, c.m),
        permutation_stats,
        vs: {},
        enhanced_stats: { only: list(c.ow, c.om), plain: list(c.pw, c.pm), pooled_only: pooledOnly, pooled_plain: pooledPlain },
      },
    } as unknown as BrawlInput);
  }
  return inputs;
}

const basesMemo = new WeakMap<BrawlInput, ReturnType<typeof baseScores>>();
/** The engine's rows for every item of the hero, once per input. */
export function basesFor(input: BrawlInput): ReturnType<typeof baseScores> {
  let b = basesMemo.get(input);
  if (!b) basesMemo.set(input, (b = baseScores(input)));
  return b;
}

// ---- a block of held-out picks ---------------------------------------------------------------------------------------
export interface Block {
  name: string;
  /** Item ids by index, and the reverse. */
  ids: number[];
  itemIx: Map<number, number>;
  I: number;
  /** Hero ids by index (the heroes with Fit rows). */
  heroes: number[];
  H: number;
  /** Matches and players of the block; a player's picks are pItem[pOff[p]] up to pItem[pOff[p + 1]], in the order taken. */
  M: number;
  P: number;
  pMatch: Int32Array;
  pHero: Int32Array;
  pWin: Uint8Array;
  pOff: Int32Array;
  pItem: Uint16Array;
  /** Per hero x item: held-out wins and picks over the whole block; per hero: players (one per match). */
  wins: Float64Array;
  picks: Float64Array;
  heroRows: Float64Array;
  /** Per hero x item: MIN_HELD held-out picks or more. */
  valid: Uint8Array;
  /** Per hero x item: its hero-tier group, -1 for an item with no Fit row on the hero. */
  groupOf: Int32Array;
  groups: { h: number; tier: number; items: number[] }[];
  /** M5's sets: the hero (index) and 3 item indices per set; `setOk` when all 3 are valid. */
  setHero: Int32Array;
  setCard: Int32Array;
  setOk: Uint8Array;
}

/**
 * The held-out picks of one block, the hero-tier groups (items with a Fit row on the hero, 3 or more to a group) and
 * M5's sets: per hero, round and set, SETS_PER seeded deals of the game's draw with nothing owned and no enemies.
 */
export function makeBlock(rows: Rows, blocks: Int8Array, which: number, inputs: Map<number, BrawlInput>): Block {
  const ids = rows.ids;
  const I = ids.length;
  const itemIx = new Map(ids.map((id, i) => [id, i]));
  const heroes = [...inputs.keys()].sort((a, b) => a - b);
  const H = heroes.length;
  const heroIx = new Map(heroes.map((h, i) => [h, i]));
  const matchIx = new Map<number, number>();
  let P = 0;
  let np = 0;
  for (let r = 0; r < rows.n; r++)
    if (blocks[r] === which && heroIx.has(rows.hero[r])) {
      P++;
      np += rows.off[r + 1] - rows.off[r];
    }
  const pMatch = new Int32Array(P);
  const pHero = new Int32Array(P);
  const pWin = new Uint8Array(P);
  const pOff = new Int32Array(P + 1);
  const pItem = new Uint16Array(np);
  const wins = new Float64Array(H * I);
  const picks = new Float64Array(H * I);
  const heroRows = new Float64Array(H);
  let p = 0;
  let q = 0;
  for (let r = 0; r < rows.n; r++) {
    if (blocks[r] !== which) continue;
    const h = heroIx.get(rows.hero[r]);
    if (h === undefined) continue;
    let m = matchIx.get(rows.match[r]);
    if (m === undefined) matchIx.set(rows.match[r], (m = matchIx.size));
    pMatch[p] = m;
    pHero[p] = h;
    pWin[p] = rows.win[r];
    heroRows[h]++;
    for (let k = rows.off[r]; k < rows.off[r + 1]; k++) {
      const i = rows.pick[k] & ~ENH;
      pItem[q++] = i;
      picks[h * I + i]++;
      wins[h * I + i] += rows.win[r];
    }
    pOff[++p] = q;
  }
  const valid = new Uint8Array(H * I);
  for (let x = 0; x < H * I; x++) valid[x] = picks[x] >= MIN_HELD ? 1 : 0;
  const groupOf = new Int32Array(H * I).fill(-1);
  const groups: Block['groups'] = [];
  const setHero: number[] = [];
  const setCard: number[] = [];
  heroes.forEach((hid, h) => {
    const input = inputs.get(hid)!;
    const wt = winTable(input).rows;
    const bases = basesFor(input);
    for (const tier of [1, 2, 3, 4, 5]) {
      const items = [...bases.values()]
        .filter((b) => b.item.item_tier === tier && wt.has(b.item.id) && itemIx.has(b.item.id))
        .map((b) => itemIx.get(b.item.id)!)
        .sort((a, b) => ids[a] - ids[b]);
      if (items.length < 3) continue;
      for (const i of items) groupOf[h * I + i] = groups.length;
      groups.push({ h, tier, items });
    }
    const ctx = drawCtx(input, [], undefined, bases);
    for (let round = 1; round <= 5; round++)
      for (let set = 0; set < 3; set++) {
        const rnd = seeded(hid * 1009 + round * 101 + set * 13 + 7);
        for (let k = 0; k < SETS_PER; k++) {
          const cards = freshSet(ctx, round, set, [], rnd);
          if (!cards || cards.some((c) => !itemIx.has(c.id))) continue;
          setHero.push(h);
          for (const c of cards) setCard.push(itemIx.get(c.id)!);
        }
      }
  });
  const S = setHero.length;
  const setOk = new Uint8Array(S);
  for (let s = 0; s < S; s++) {
    const h = setHero[s];
    setOk[s] = valid[h * I + setCard[3 * s]] && valid[h * I + setCard[3 * s + 1]] && valid[h * I + setCard[3 * s + 2]] ? 1 : 0;
  }
  return {
    name: BLOCKS[which]?.name ?? String(which),
    ids,
    itemIx,
    I,
    heroes,
    H,
    M: matchIx.size,
    P,
    pMatch,
    pHero,
    pWin,
    pOff,
    pItem,
    wins,
    picks,
    heroRows,
    valid,
    groupOf,
    groups,
    setHero: Int32Array.from(setHero),
    setCard: Int32Array.from(setCard),
    setOk,
  };
}

// ---- bootstrap ---------------------------------------------------------------------------------------------------
/** Average ranks, 0 for the smallest; ties share the mean of their places. */
export function ranks(xs: ArrayLike<number>): Float64Array {
  const n = xs.length;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => xs[a] - xs[b]);
  const out = new Float64Array(n);
  for (let k = 0; k < n;) {
    let e = k;
    while (e + 1 < n && xs[order[e + 1]] === xs[order[k]]) e++;
    for (let q = k; q <= e; q++) out[order[q]] = (k + e) / 2;
    k = e + 1;
  }
  return out;
}
/** Pearson correlation; 0 when either side does not vary. */
export function pearson(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    sab += (a[i] - ma) * (b[i] - mb);
    saa += (a[i] - ma) ** 2;
    sbb += (b[i] - mb) ** 2;
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0;
}

/** The resamples of a block: matches drawn with replacement, and what each resample makes of the held-out win rates. */
export interface Boot {
  R: number;
  /** R x M: how many times each match is drawn. */
  W: Uint8Array;
  /** R x H x I: the held-out win rate in each resample (NaN with no picks). */
  rate: Float32Array;
  /** R x H: the hero's players in each resample. */
  heroW: Float64Array;
  /** M6: the groups with 3 or more valid items, their items (hero x item), and the ranks of the held-out rates. */
  m6Off: Int32Array;
  m6Items: Int32Array;
  rankFull: Float64Array;
  /** R x the items above. */
  rankBoot: Float64Array;
}

export function makeBoot(b: Block, R = RESAMPLES, seed = 20261209): Boot {
  const { M, H, I } = b;
  const rnd = seeded(seed);
  const W = new Uint8Array(R * M);
  for (let r = 0; r < R; r++) for (let k = 0; k < M; k++) W[r * M + Math.floor(rnd() * M)]++;
  const rate = new Float32Array(R * H * I);
  const heroW = new Float64Array(R * H);
  const pk = new Float64Array(H * I);
  const wn = new Float64Array(H * I);
  for (let r = 0; r < R; r++) {
    pk.fill(0);
    wn.fill(0);
    for (let p = 0; p < b.P; p++) {
      const w = W[r * M + b.pMatch[p]];
      if (!w) continue;
      const base = b.pHero[p] * I;
      heroW[r * H + b.pHero[p]] += w;
      const ww = w * b.pWin[p];
      for (let k = b.pOff[p]; k < b.pOff[p + 1]; k++) {
        const x = base + b.pItem[k];
        pk[x] += w;
        wn[x] += ww;
      }
    }
    for (let x = 0; x < H * I; x++) rate[r * H * I + x] = pk[x] > 0 ? wn[x] / pk[x] : NaN;
  }
  const off = [0];
  const items: number[] = [];
  for (const g of b.groups) {
    const xs = g.items.map((i) => g.h * I + i).filter((x) => b.valid[x]);
    if (xs.length < 3) continue;
    items.push(...xs);
    off.push(items.length);
  }
  const V = items.length;
  const rankFull = new Float64Array(V);
  const rankBoot = new Float64Array(R * V);
  for (let g = 0; g + 1 < off.length; g++) {
    const xs = items.slice(off[g], off[g + 1]);
    rankFull.set(ranks(xs.map((x) => b.wins[x] / b.picks[x])), off[g]);
    for (let r = 0; r < R; r++) rankBoot.set(ranks(xs.map((x) => rate[r * H * I + x])), r * V + off[g]);
  }
  return { R, W, rate, heroW, m6Off: Int32Array.from(off), m6Items: Int32Array.from(items), rankFull, rankBoot };
}

// ---- the four numbers -------------------------------------------------------------------------------------------------
export const KEYS = ['m1', 'm3', 'm5', 'm6', 'top'] as const;
export type Key = (typeof KEYS)[number];
export type Numbers = Record<Key, number>;
export interface Measured {
  value: Numbers;
  se: Numbers;
  boot: Record<Key, Float64Array>;
}
/** A setting's pair row for M1 and M3: its weight and, per hero index, the I x I lifts (card x owned item). */
export interface PairRow {
  weight: number;
  lifts: Float32Array[];
}

const sd = (xs: ArrayLike<number>): number => {
  const n = xs.length;
  let m = 0;
  for (let i = 0; i < n; i++) m += xs[i];
  m /= n;
  let v = 0;
  for (let i = 0; i < n; i++) v += (xs[i] - m) ** 2;
  return n > 1 ? Math.sqrt(v / (n - 1)) : NaN;
};
const val = (x: number): number => (Number.isNaN(x) ? -Infinity : x);

/** The four numbers and the top-third rate of one score table (per hero x item, NaN where there is none) on a block, with their resamples. */
export function measure(b: Block, boot: Boot, scores: Float64Array, pair?: PairRow): Measured {
  const { I, M } = b;
  const R = boot.R;
  // plain ranks inside each group: the top floor(n / 3) by score (ties by item id) and the rank percentile (ties share)
  const pct = new Float64Array(b.H * I);
  const top = new Uint8Array(b.H * I);
  for (const g of b.groups) {
    const xs = g.items.map((i) => ({ i, s: val(scores[g.h * I + i]) })).sort((x, y) => y.s - x.s || b.ids[x.i] - b.ids[y.i]);
    const n = xs.length;
    for (let k = 0; k < n;) {
      let e = k;
      while (e + 1 < n && xs[e + 1].s === xs[k].s) e++;
      for (let q = k; q <= e; q++) pct[g.h * I + xs[q].i] = 1 - (k + e) / 2 / (n - 1);
      k = e + 1;
    }
    for (let q = 0; q < Math.floor(n / 3); q++) top[g.h * I + xs[q].i] = 1;
  }
  // per match: M1's wins and picks in and out of the top third; M3's team sums of player means
  const tW = new Float64Array(M);
  const tN = new Float64Array(M);
  const rW = new Float64Array(M);
  const rN = new Float64Array(M);
  const s1 = new Float64Array(M);
  const c1 = new Float64Array(M);
  const s0 = new Float64Array(M);
  const c0 = new Float64Array(M);
  const ctx = new Float64Array(I);
  for (let p = 0; p < b.P; p++) {
    const h = b.pHero[p];
    const m = b.pMatch[p];
    const win = b.pWin[p];
    let sum = 0;
    let cnt = 0;
    for (let k = b.pOff[p]; k < b.pOff[p + 1]; k++) {
      const i = b.pItem[k];
      const g = b.groupOf[h * I + i];
      if (g < 0) continue;
      let isTop: number;
      let pc: number;
      if (pair && pair.weight && k > b.pOff[p]) {
        // ranked with the items held before this pick
        const L = pair.lifts[h];
        const c10 = pair.weight * 10;
        const items = b.groups[g].items;
        for (const j of items) {
          let add = 0;
          for (let o = b.pOff[p]; o < k; o++) add += L[j * I + b.pItem[o]];
          ctx[j] = val(scores[h * I + j]) + c10 * add;
        }
        const me = ctx[i];
        let above = 0;
        let tieBefore = 0;
        let ties = 0;
        for (const j of items) {
          if (j === i) continue;
          if (ctx[j] > me) above++;
          else if (ctx[j] === me) {
            ties++;
            if (b.ids[j] < b.ids[i]) tieBefore++;
          }
        }
        const n = items.length;
        isTop = above + tieBefore < Math.floor(n / 3) ? 1 : 0;
        pc = 1 - (above + ties / 2) / (n - 1);
      } else {
        isTop = top[h * I + i];
        pc = pct[h * I + i];
      }
      if (isTop) {
        tW[m] += win;
        tN[m]++;
      } else {
        rW[m] += win;
        rN[m]++;
      }
      sum += pc;
      cnt++;
    }
    if (!cnt) continue;
    if (win) {
      s1[m] += sum / cnt;
      c1[m]++;
    } else {
      s0[m] += sum / cnt;
      c0[m]++;
    }
  }
  const out3 = new Float64Array(M).fill(NaN);
  for (let m = 0; m < M; m++) {
    if (!c1[m] || !c0[m]) continue;
    const a = s1[m] / c1[m];
    const z = s0[m] / c0[m];
    out3[m] = a > z ? 1 : a < z ? 0 : 0.5;
  }
  const m13 = (w: (m: number) => number): { m1: number; m3: number; top: number } => {
    let a = 0;
    let an = 0;
    let c = 0;
    let cn = 0;
    let o = 0;
    let on = 0;
    for (let m = 0; m < M; m++) {
      const x = w(m);
      if (!x) continue;
      a += x * tW[m];
      an += x * tN[m];
      c += x * rW[m];
      cn += x * rN[m];
      if (!Number.isNaN(out3[m])) {
        o += x * out3[m];
        on += x;
      }
    }
    return { m1: 100 * (a / an - c / cn), m3: (100 * o) / on, top: (100 * a) / an };
  };
  // M5: the card each set's score ranks first
  const S = b.setHero.length;
  const first = new Int32Array(S);
  for (let s = 0; s < S; s++) {
    const h = b.setHero[s];
    let best = 0;
    for (let c = 1; c < 3; c++) if (val(scores[h * I + b.setCard[3 * s + c]]) > val(scores[h * I + b.setCard[3 * s + best]])) best = c;
    first[s] = b.setCard[3 * s + best];
  }
  const m5 = (rate: (x: number) => number, heroW: (h: number) => number): number => {
    const sum = new Float64Array(b.H);
    const cnt = new Float64Array(b.H);
    for (let s = 0; s < S; s++) {
      if (!b.setOk[s]) continue;
      const h = b.setHero[s];
      const base = h * I;
      const mean = (rate(base + b.setCard[3 * s]) + rate(base + b.setCard[3 * s + 1]) + rate(base + b.setCard[3 * s + 2])) / 3;
      sum[h] += rate(base + first[s]) - mean;
      cnt[h]++;
    }
    let a = 0;
    let wsum = 0;
    for (let h = 0; h < b.H; h++) {
      if (!cnt[h]) continue;
      a += heroW(h) * (sum[h] / cnt[h]);
      wsum += heroW(h);
    }
    return (100 * a) / wsum;
  };
  // M6: score ranks inside each group's valid items, against the held-out rate ranks
  const G6 = boot.m6Off.length - 1;
  const V = boot.m6Items.length;
  const scoreRank = new Float64Array(V);
  for (let g = 0; g < G6; g++) {
    const xs = Array.from(boot.m6Items.subarray(boot.m6Off[g], boot.m6Off[g + 1]), (x) => val(scores[x]));
    scoreRank.set(ranks(xs.map((x) => (x === -Infinity ? -1e300 : x))), boot.m6Off[g]);
  }
  const m6 = (rk: Float64Array, at: number): number => {
    let a = 0;
    for (let g = 0; g < G6; g++) a += pearson(scoreRank.subarray(boot.m6Off[g], boot.m6Off[g + 1]), rk.subarray(at + boot.m6Off[g], at + boot.m6Off[g + 1]));
    return a / G6;
  };
  const value: Numbers = {
    ...m13(() => 1),
    m5: m5(
      (x) => b.wins[x] / b.picks[x],
      (h) => b.heroRows[h],
    ),
    m6: m6(boot.rankFull, 0),
  };
  const bootOut = Object.fromEntries(KEYS.map((k) => [k, new Float64Array(R)])) as Record<Key, Float64Array>;
  const HI = b.H * I;
  for (let r = 0; r < R; r++) {
    const x = m13((m) => boot.W[r * M + m]);
    bootOut.m1[r] = x.m1;
    bootOut.m3[r] = x.m3;
    bootOut.top[r] = x.top;
    bootOut.m5[r] = m5(
      (y) => boot.rate[r * HI + y],
      (h) => boot.heroW[r * b.H + h],
    );
    bootOut.m6[r] = m6(boot.rankBoot, r * V);
  }
  const se = Object.fromEntries(KEYS.map((k) => [k, sd(bootOut[k])])) as Numbers;
  return { value, se, boot: bootOut };
}

/** One setting minus another on the same block and resamples: the change and its paired SE. */
export function change(a: Measured, b: Measured): { value: Numbers; se: Numbers } {
  const value = Object.fromEntries(KEYS.map((k) => [k, a.value[k] - b.value[k]])) as Numbers;
  const se = Object.fromEntries(KEYS.map((k) => [k, sd(a.boot[k].map((x, r) => x - b.boot[k][r]))])) as Numbers;
  return { value, se };
}
/** The four numbers the plan judges by (the top-third rate is printed, not judged). */
export const JUDGED = ['m1', 'm3', 'm5', 'm6'] as const;
/** Plan R8: kept when at least 3 of the 4 numbers rise by more than 2 SE and none falls by more than 2 SE. */
export function keeps(d: { value: Numbers; se: Numbers }): boolean {
  const up = JUDGED.filter((k) => d.value[k] > 2 * d.se[k]).length;
  const down = JUDGED.filter((k) => d.value[k] < -2 * d.se[k]).length;
  return up >= 3 && down === 0;
}
/**
 * Plan R7: each setting's rank on each of the 4 numbers (1 for the highest, ties share), the mean of the 4 ranks, and the
 * setting with the lowest mean; on a tie the earlier one.
 */
export function bestByRank(xs: Numbers[]): { ranks: number[]; best: number } {
  const mean = xs.map(() => 0);
  for (const k of JUDGED) {
    const r = ranks(xs.map((x) => -x[k]));
    r.forEach((v, i) => (mean[i] += (v + 1) / JUDGED.length));
  }
  let best = 0;
  mean.forEach((v, i) => {
    if (v < mean[best]) best = i;
  });
  return { ranks: mean, best };
}

// ---- score tables ------------------------------------------------------------------------------------------------------
export type Run = <T>(fn: () => T) => T;
const table = (b: Block, f: (h: number, input: BrawlInput, out: (id: number, v: number) => void) => void, inputs: Map<number, BrawlInput>): Float64Array => {
  const out = new Float64Array(b.H * b.I).fill(NaN);
  b.heroes.forEach((hid, h) => {
    const input = inputs.get(hid);
    if (!input) return;
    f(h, input, (id, v) => {
      const i = b.itemIx.get(id);
      if (i !== undefined) out[h * b.I + i] = v;
    });
  });
  return out;
};
/** A plain card's score under the rules `run` puts in force: the engine's base and the mod's moves. */
export function scoresOf(b: Block, inputs: Map<number, BrawlInput>, run: Run): Float64Array {
  return table(
    b,
    (_h, input, put) =>
      run(() => {
        for (const x of basesFor(input).values()) put(x.item.id, x.base + scoreMove(input, x.item.id));
      }),
    inputs,
  );
}
/** The scores of the builds before 0.5.8, by their rules. */
export const rulesRun =
  (r: Rules): Run =>
  (fn) =>
    withRules(r, fn);
/** Rules 8 with a setting and, for a model win row, its item-value table. */
export const settingRun =
  (s: Scoring, values: ItemValues | null = null): Run =>
  (fn) =>
    withItemValues(values, () => withScoring(s, fn));
/** A setting's pair row as M1 and M3 read it (none when its weight is 0). */
export function pairOf(b: Block, inputs: Map<number, BrawlInput>, s: Scoring): PairRow | undefined {
  if (!s.pair) return undefined;
  const lifts = b.heroes.map((hid) => {
    const L = new Float32Array(b.I * b.I);
    const input = inputs.get(hid);
    if (!input) return L;
    for (const [c, row] of pairRowLifts(input)) {
      const ci = b.itemIx.get(c);
      if (ci === undefined) continue;
      for (const [o, v] of row) {
        const oi = b.itemIx.get(o);
        if (oi !== undefined) L[ci * b.I + oi] = v;
      }
    }
    return L;
  });
  return { weight: s.pair, lifts };
}
/** The baselines of the table: no tier term in any of them. */
export const baselines = {
  random: (b: Block, inputs: Map<number, BrawlInput>): Float64Array => {
    const rnd = seeded(4242);
    return table(
      b,
      (_h, input, put) => {
        for (const x of [...basesFor(input).values()].sort((p, q) => p.item.id - q.item.id)) put(x.item.id, rnd());
      },
      inputs,
    );
  },
  pickCount: (b: Block, inputs: Map<number, BrawlInput>): Float64Array =>
    table(
      b,
      (_h, input, put) => {
        for (const s of input.analytics.item_stats) put(s.item_id, s.matches);
      },
      inputs,
    ),
  winRate: (b: Block, inputs: Map<number, BrawlInput>): Float64Array =>
    table(
      b,
      (_h, input, put) => {
        for (const [id, w] of winTable(input).rows) put(id, w.rate);
      },
      inputs,
    ),
  /** The block's own win rates: as high as a score can go. */
  hindsight: (b: Block): Float64Array => b.wins.map((w, x) => (b.picks[x] > 0 ? w / b.picks[x] : NaN)),
};
