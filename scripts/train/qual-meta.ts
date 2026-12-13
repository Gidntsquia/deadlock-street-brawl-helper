// npm run qualifying:meta: every qualifying player of the drafts window (2026-11-29 to 12-06 ET, 484k Street Brawl
// matches) with his picks, for the tables that count picks rather than offers (win rate, enhanced and plain copy,
// enemy, pair) and for the build-fit model. A player qualifies as in the replays (`readMatch`): badge 70+, or a 55%+
// Street Brawl win rate over 100+ games, and 10+ earlier games on the hero. Accounts from the window cache, games and
// earlier games from the hero-stats cache, badges from ranks.json and, for the players the replays never needed,
// /v1/players/rank (the only network step, skipped when no badge is missing; 500 accounts a call, under the endpoint's
// 10,000 a minute) into build/train/drafts/qual-ranks.json. Picks from build/train/picks.jsonl.gz (npm run train:fetch),
// joined on match and hero. Writes build/train/qual-meta.jsonl.gz, one line per qualifying player-match:
// { m, h, w, e: enemy heroes, p: [game_time_s, item_id, 0, upgrade bits] } with no account id.
import { createReadStream, createWriteStream, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createGunzip, createGzip, gunzipSync } from 'node:zlib';
import { ROOT } from '../lib.ts';
import { HERO_GAMES_MIN, isHigh, marksOf } from './drafts.ts';
import { earlierFrom } from './drafts-read.ts';

const TRAIN = join(ROOT, 'build', 'train');
const DIR = process.env.SBH_DRAFTS_DIR ?? join(TRAIN, 'drafts');
export const QUAL_META = join(TRAIN, 'qual-meta.jsonl.gz');
const RANKS2 = join(DIR, 'qual-ranks.json');
const API = 'https://api.deadlock-api.com/v1';

/** One qualifying player-match from the metadata. */
export interface MetaPick {
  m: number;
  h: number;
  w: 0 | 1;
  e: number[];
  p: [number, number, number, number][];
}

/** A line of build/train/picks.jsonl.gz. */
interface PicksRow {
  m: number;
  h: number;
  w: number;
  p: [number, number, number][];
}
export interface WindowMatch {
  m: number;
  t: number;
  dur: number;
  win: number;
  /** [account, hero, team, slot] */
  p: [number, number, number, number][];
}
export interface AccountStats {
  games: number;
  wins: number;
  heroes: Record<string, number[]>;
}
type Marked = Map<number, { win: number; heroes: Map<number, { team: number; q: boolean }>; dup: Set<number> }>;

/** Per window match, each hero's team and whether its player qualifies; a hero twice in one match cannot be joined. */
export function markWindow(win: WindowMatch[], hs: Record<string, AccountStats>, badge: (a: number) => number | undefined): Marked {
  const qualifies = (a: number, h: number, m: number): boolean =>
    a > 0 && earlierFrom(hs[a]?.heroes[h], m) >= HERO_GAMES_MIN && isHigh(marksOf(badge(a) ?? 0, hs[a]?.games ?? 0, hs[a]?.wins ?? 0));
  const out: Marked = new Map();
  for (const w of win) {
    const heroes = new Map<number, { team: number; q: boolean }>();
    const dup = new Set<number>();
    for (const [a, h, team] of w.p) {
      if (heroes.has(h)) dup.add(h);
      heroes.set(h, { team, q: qualifies(a, h, w.m) });
    }
    out.set(w.m, { win: w.win, heroes, dup });
  }
  return out;
}

/**
 * A picks line joined to its window match on match and hero: null outside the window (or a hero twice), 'mismatch' when
 * the two win flags disagree, 'not qualifying', or the qualifying player-match.
 */
export function metaPickOf(marked: Marked, r: PicksRow): MetaPick | 'mismatch' | 'not qualifying' | null {
  const w = marked.get(r.m);
  const me = w?.heroes.get(r.h);
  if (!w || !me || w.dup.has(r.h)) return null;
  if ((me.team === w.win ? 1 : 0) !== (r.w ? 1 : 0)) return 'mismatch';
  if (!me.q) return 'not qualifying';
  const e = [...w.heroes].filter(([, x]) => x.team !== me.team).map(([h]) => h);
  return { m: r.m, h: r.h, w: r.w ? 1 : 0, e, p: r.p.map(([t, id, bits]) => [t, id >>> 0, 0, bits]) };
}

const readGz = <T>(f: string): T => JSON.parse(gunzipSync(readFileSync(f)).toString('utf8')) as T;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  const win = readGz<WindowMatch[]>(join(DIR, 'window.json.gz'));
  const hs = readGz<Record<string, AccountStats>>(join(DIR, 'herostats.json.gz'));
  const ranks: Record<string, number> = JSON.parse(readFileSync(join(DIR, 'ranks.json'), 'utf8'));
  const more: Record<string, number> = existsSync(RANKS2) ? JSON.parse(readFileSync(RANKS2, 'utf8')) : {};
  const badge = (a: number): number | undefined => ranks[a] ?? more[a];
  const wr = (a: number): boolean => {
    const s = hs[a];
    return !!s && marksOf(0, s.games, s.wins).wr;
  };
  const experienced = (a: number, h: number, m: number): boolean => a > 0 && earlierFrom(hs[a]?.heroes[h], m) >= HERO_GAMES_MIN;
  // badges are needed only where they decide: an experienced player not marked by win rate
  const need = new Set<number>();
  for (const w of win) for (const [a, h] of w.p) if (experienced(a, h, w.m) && !wr(a) && badge(a) === undefined) need.add(a);
  const todo = [...need];
  console.log(`window: ${win.length} matches; badges to fetch: ${todo.length}`);
  if (todo.length) {
    const { get } = await import('./drafts-fetch.ts');
    for (let i = 0; i < todo.length; i += 500) {
      const b = todo.slice(i, i + 500);
      const rows = await get<{ account_id: number; badge?: number }[]>(`${API}/players/rank?account_ids=${b.join(',')}`, true);
      for (const a of b) more[a] = 0;
      for (const r of rows) more[r.account_id] = r.badge ?? 0;
      writeFileSync(RANKS2 + '.part', JSON.stringify(more));
      renameSync(RANKS2 + '.part', RANKS2);
      if ((i / 500) % 20 === 0) console.log(`rank: ${Math.min(i + 500, todo.length)} of ${todo.length}`);
      await sleep(3200);
    }
  }
  const byMatch = markWindow(win, hs, badge);
  const part = QUAL_META + '.part';
  const gz = createGzip();
  const done = new Promise<void>((r) => gz.pipe(createWriteStream(part)).on('finish', () => r()));
  let rows = 0;
  let joined = 0;
  let out = 0;
  let mismatch = 0;
  const lines = createInterface({ input: createReadStream(join(TRAIN, 'picks.jsonl.gz')).pipe(createGunzip()), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line) continue;
    rows++;
    const pick = metaPickOf(byMatch, JSON.parse(line) as PicksRow);
    if (pick === null) continue;
    joined++;
    if (pick === 'mismatch') {
      mismatch++;
      continue;
    }
    if (pick === 'not qualifying') continue;
    if (!gz.write(JSON.stringify(pick) + '\n')) await new Promise<void>((ok) => gz.once('drain', () => ok()));
    out++;
  }
  gz.end();
  await done;
  renameSync(part, QUAL_META);
  console.log(`picks rows ${rows}, joined to the window ${joined} (win flag disagrees on ${mismatch}), qualifying ${out}: ${QUAL_META}`);
}

export function readMeta(f = QUAL_META): MetaPick[] {
  return gunzipSync(readFileSync(f))
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as MetaPick);
}

if (process.argv[1]?.endsWith('qual-meta.ts')) await main();
