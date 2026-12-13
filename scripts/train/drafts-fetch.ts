// npm run drafts:fetch: the drafts of high-elo players. First the old window (2026-11-29 to 12-06 ET): every match of the
// ranked pool (build/train/drafts/order.json) not yet fetched. Then a fresh window, 2026-12-07 00:00 ET to the fetch's
// first start, into build/train/drafts-fresh/ (ranked while the pool is fetched). Each window: Street Brawl metadata with
// account ids, every player marked (badge from /v1/players/rank, Street Brawl win rate and earlier games on the hero from
// /v1/players/hero-stats), matches ranked by qualifying players, the demo query run in that order, one at a time, at
// most 200 an hour. SBH_DEADLINE (e.g. 2026-12-11T10:00:00-05:00): no demo query is sent after it. Everything fetched
// stays on disk, so a restart repeats no request: a demo query in flight is polled again, never sent again. Writes
// build/train/drafts.jsonl.gz and drafts-fresh.jsonl.gz. Account ids stay in build/.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gunzipSync, gzipSync, zstdDecompressSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { ROOT, etStamp } from '../lib.ts';
import { boundedOrder, isHigh, marksOf, waitBeforePost, HERO_GAMES_MIN, type DemoRow, type MetaPlayer } from './drafts.ts';
import { earlierFrom, readCaches, writeDrafts } from './drafts-read.ts';

const API = 'https://api.deadlock-api.com/v1';
/** The old window's start: 2026-11-29 00:00 ET (EST, UTC-5). */
const FROM = Date.UTC(2026, 10, 29, 5) / 1000;
const TO = Date.UTC(2026, 11, 7, 5) / 1000;
/** The fresh window starts where the old one ends. */
const FRESH_FROM = TO;
/** Matches ranked exactly. */
const SPARE = 2000;
const TRAIN = join(ROOT, 'build', 'train');
/** The caches and restart state; `SBH_DRAFTS_DIR` points it elsewhere (the restart test uses a temporary folder). */
export const DIR = process.env.SBH_DRAFTS_DIR ?? join(TRAIN, 'drafts');
const FRESH_DIR = `${DIR}-fresh`;
const LOG = join(DIR, 'fetch.log');
/** The research file's demo query ("Drafts inside replays"). */
const QUERY =
  'SELECT entity_index, "m_ItemDraftRoundState__m_nID" AS id, "m_ItemDraftRoundState__m_nDraftsRemaining" AS dr, "m_ItemDraftRoundState__m_nDraftsTotal" AS dt, "m_ItemDraftRoundState__m_nRoundsRemaining" AS rr, "m_ItemDraftRoundState__m_nRoundsTotal" AS rt, "m_ItemDraftRoundState__m_vecOptions__m_unItemID" AS items, "m_ItemDraftRoundState__m_vecOptions__m_bHasBeenDrafted" AS drafted, "m_ItemDraftRoundState__m_vecOptions__m_bRare" AS rare, "m_ItemDraftRoundState__m_vecOptions__m_nUpgradeBits" AS ub, "m_ItemDraftRoundState__m_vecOptions__m_nAbilityLevel" AS al, MIN(tick) AS t0, MAX(tick) AS t1 FROM CCitadelPlayerPawn GROUP BY 1,2,3,4,5,6,7,8,9,10,11 ORDER BY entity_index, t0';

interface ApiMatch {
  match_id: number;
  start_time: string;
  duration_s: number;
  winning_team: number | string;
  players?: { account_id?: number; hero_id: number; team: number | string; player_slot?: number }[];
}
interface ApiHeroStat {
  account_id: number;
  hero_id: number;
  matches_played?: number;
  wins?: number;
  matches?: number[];
}
interface ApiDetail {
  match_info?: {
    players?: {
      account_id?: number;
      hero_id: number;
      team: number | string;
      player_slot: number;
      items?: { game_time_s: number; item_id: number; sold_time_s?: number; upgrade_info?: number }[];
    }[];
  };
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
function log(s: string): void {
  const line = `${etStamp(new Date())} ET  ${s}`;
  console.log(line);
  appendFileSync(LOG, line + '\n');
}
const readJson = <T>(f: string): T => JSON.parse(readFileSync(f, 'utf8')) as T;
function writeJson(f: string, v: unknown): void {
  writeFileSync(f + '.part', JSON.stringify(v));
  renameSync(f + '.part', f);
}
const writeGz = (f: string, v: unknown): void => {
  writeFileSync(f + '.part', gzipSync(JSON.stringify(v)));
  renameSync(f + '.part', f);
};
const readGz = <T>(f: string): T => JSON.parse(gunzipSync(readFileSync(f)).toString('utf8')) as T;

/**
 * A GET that waits out 429 and 503 (the larger of `Retry-After`, the body's `next_request_in` and a backoff up to a minute)
 * for up to three hours of quota (hero-stats and metadata share a budget of 65,000 MB read per IP per hour; a hero-stats call of
 * 200 accounts reads about 22 MB), and retries network errors 10 times.
 */
export async function get<T = never>(url: string, okMissing = false, maxWait = 3 * 3600): Promise<T> {
  let last = '';
  let errors = 0;
  let waited = 0;
  for (let busy = 0; ;) {
    try {
      const res = await fetch(url);
      if (res.ok) return (await res.json()) as T;
      if (res.status === 404 && okMissing) return [] as T;
      const text = await res.text();
      last = `HTTP ${res.status} ${text.slice(0, 200)}`;
      if (res.status === 429 || res.status === 503) {
        busy++;
        let next = 0;
        try {
          next = Number(JSON.parse(text)?.error?.quota?.next_request_in) || 0;
        } catch {
          next = 0;
        }
        const s = Math.max(Number(res.headers.get('retry-after')) || 0, next, Math.min(60, 5 * busy));
        if (busy === 1 || busy % 10 === 0) log(`HTTP ${res.status} on ${url.slice(0, 60)}: waiting ${s} s (${text.slice(0, 120)})`);
        waited += s;
        if (waited > maxWait) break;
        await sleep(s * 1000);
        continue;
      }
      if (++errors >= 10) break;
      await sleep(3000 * errors);
    } catch (e) {
      last = String(e);
      if (++errors >= 10) break;
      await sleep(3000 * errors);
    }
  }
  throw new Error(`${url.slice(0, 200)}: ${last}`);
}

interface WindowMatch {
  m: number;
  t: number;
  dur: number;
  win: number;
  /** [account, hero, team, slot] */
  p: [number, number, number, number][];
}
const teamOf = (t: string | number): number => (typeof t === 'number' ? t : t === 'Team1' ? 1 : 0);

/** Step 1: every Street Brawl match of the window with its players' accounts, heroes and teams. */
async function windowMatches(dir: string, from: number, to: number): Promise<WindowMatch[]> {
  const f = join(dir, 'window.json.gz');
  if (existsSync(f)) return readGz<WindowMatch[]>(f);
  const out: WindowMatch[] = [];
  let min = 0;
  for (;;) {
    const page = await get<ApiMatch[]>(
      `${API}/matches/metadata?game_mode=street_brawl&extra_player_columns=account_id,hero_id,team&min_unix_timestamp=${from}&max_unix_timestamp=${to - 1}&min_match_id=${min}&order_by=match_id&order_direction=asc&limit=10000`,
      true,
    );
    if (!page.length) break;
    for (const m of page) {
      out.push({
        m: m.match_id,
        t: Math.round(Date.parse(`${m.start_time.replace(' ', 'T')}Z`) / 1000),
        dur: m.duration_s,
        win: teamOf(m.winning_team),
        p: (m.players ?? []).map((p): [number, number, number, number] => [p.account_id ?? 0, p.hero_id, teamOf(p.team), p.player_slot ?? 0]),
      });
    }
    min = Math.max(...page.map((m) => m.match_id)) + 1;
    log(`window: ${out.length} matches`);
    if (page.length < 10000) break;
  }
  writeGz(f, out);
  return out;
}

interface AccountStats {
  games: number;
  wins: number;
  /** hero id -> [games below the window's first match id, then the hero's match ids from there up to the window's last] */
  heroes: Record<string, number[]>;
}

/** Step 2: Street Brawl hero stats of every account, 200 per call, 4 calls at once. Keeps games, wins and per hero the count of ids below the window and the ids inside it. */
async function heroStats(dir: string, accounts: number[], lo: number, hi: number): Promise<Map<number, AccountStats>> {
  const f = join(dir, 'herostats.json.gz');
  const have: Record<string, AccountStats> = existsSync(f) ? readGz(f) : {};
  const todo = accounts.filter((a) => !(a in have));
  const batches: number[][] = [];
  for (let i = 0; i < todo.length; i += 200) batches.push(todo.slice(i, i + 200));
  let done = 0;
  async function worker(): Promise<void> {
    for (let b = batches.shift(); b; b = batches.shift()) {
      const rows = await get<ApiHeroStat[]>(`${API}/players/hero-stats?game_mode=street_brawl&account_ids=${b.join(',')}`, true);
      for (const a of b) have[a] = have[a] ?? { games: 0, wins: 0, heroes: {} };
      for (const r of rows) {
        const s = have[r.account_id] ?? (have[r.account_id] = { games: 0, wins: 0, heroes: {} });
        s.games += r.matches_played ?? 0;
        s.wins += r.wins ?? 0;
        const ids = (r.matches ?? []) as number[];
        s.heroes[r.hero_id] = [ids.filter((x) => x < lo).length, ...ids.filter((x) => x >= lo && x <= hi)];
      }
      done += b.length;
      if (done % 10000 < 200) log(`hero-stats: ${done} of ${todo.length} accounts`);
      if (done % 20000 < 200) writeGz(f, have);
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  writeGz(f, have);
  return new Map(Object.entries(have).map(([k, v]) => [Number(k), v]));
}

/** The hero stats already on disk, with no call. */
function cachedStats(dir: string): Map<number, AccountStats> {
  const f = join(dir, 'herostats.json.gz');
  const have: Record<string, AccountStats> = existsSync(f) ? readGz(f) : {};
  return new Map(Object.entries(have).map(([k, v]) => [Number(k), v]));
}

/** Step 3: badges, 500 per call; the rank endpoints allow 10,000 accounts a minute and 100,000 an hour. */
async function badges(dir: string, accounts: number[]): Promise<Map<number, number>> {
  const f = join(dir, 'ranks.json');
  const have: Record<string, number> = existsSync(f) ? readJson(f) : {};
  const todo = accounts.filter((a) => !(a in have));
  for (let i = 0; i < todo.length; i += 500) {
    const b = todo.slice(i, i + 500);
    const rows = await get<{ account_id: number; badge?: number }[]>(`${API}/players/rank?account_ids=${b.join(',')}`, true);
    for (const a of b) have[a] = 0;
    for (const r of rows) have[r.account_id] = r.badge ?? 0;
    writeJson(f, have);
    log(`rank: ${Math.min(i + 500, todo.length)} of ${todo.length} accounts`);
    await sleep(3200);
  }
  return new Map(Object.entries(have).map(([k, v]) => [Number(k), v]));
}

/**
 * Items of the players of these matches, from the per-match metadata (`/v1/matches/{id}/metadata`, served from S3 at 100
 * calls per 10 s per IP). The bulk metadata endpoint gives the same items (checked on match 149525546, all 8 players) but
 * draws on the 65,000 MB an hour read budget that hero-stats uses up. 4 calls at once, at most 8 a second.
 */
async function itemsOf(dir: string, ids: number[]): Promise<Record<string, MetaPlayer[]>> {
  const f = join(dir, 'items.json.gz');
  const have: Record<string, MetaPlayer[]> = existsSync(f) ? readGz(f) : {};
  const todo = ids.filter((m) => !(m in have));
  let done = 0;
  async function worker(): Promise<void> {
    for (let m = todo.shift(); m !== undefined; m = todo.shift()) {
      // a match the API cannot serve answers 503 ("A needed request failed"), not 404: after 2 minutes it counts as missing
      const d = await get<ApiDetail | null>(`${API}/matches/${m}/metadata`, true, 120).catch((e: unknown) => {
        log(`match ${m}: no metadata (${String(e).slice(-120)})`);
        return null;
      });
      have[m] = (d?.match_info?.players ?? []).map((p) => ({
        acc: p.account_id ?? 0,
        hero: p.hero_id,
        team: teamOf(p.team),
        slot: p.player_slot,
        items: (p.items ?? [])
          .map((i): [number, number, number, number] => [i.game_time_s, i.item_id >>> 0, i.sold_time_s ?? 0, (i.upgrade_info ?? 0) >>> 16])
          .sort((x, y) => x[0] - y[0]),
      }));
      if (++done % 50 === 0) writeGz(f, have);
      await sleep(500);
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  writeGz(f, have);
  return have;
}

export interface DemoResult {
  status: 'ok' | 'missing' | 'failed' | 'deadline';
  error?: string;
  job?: string;
  rows?: DemoRow[];
}
/** Times of every demo query sent from either window: the hour's limit is per IP. */
function posted(dir: string): number[] {
  return [...new Set([dir, DIR, FRESH_DIR])].flatMap((d) => {
    const f = join(d, 'posts.jsonl');
    if (!existsSync(f)) return [];
    return readFileSync(f, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l).at as number);
  });
}

/** Epoch ms after which no demo query is sent. */
function deadlineOf(v: string | undefined): number {
  if (!v) return Infinity;
  const t = Date.parse(v);
  if (Number.isNaN(t)) throw new Error(`SBH_DEADLINE is not a time: ${v}`);
  return t;
}

function decompress(buf: Buffer): string {
  if (typeof zstdDecompressSync === 'function') return zstdDecompressSync(buf).toString('utf8');
  return execFileSync('zstd', ['-dc'], { input: buf, maxBuffer: 256 * 1024 * 1024 }).toString('utf8');
}

/** Polls a job to its end and reads its rows. */
async function finish(m: number, job: string): Promise<DemoResult> {
  for (let i = 0; i < 400; i++) {
    const s = await get<{ status: string; result_url: string; error?: string; estimated_wait_seconds?: number }>(`${API}/matches/demo/query/${job}`);
    if (s.status === 'done') {
      const res = await fetch(s.result_url);
      if (!res.ok) return { status: 'failed', job, error: `result HTTP ${res.status}` };
      const text = decompress(Buffer.from(await res.arrayBuffer()));
      const rows = text
        .split('\n')
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l) as DemoRow);
      return { status: 'ok', job, rows };
    }
    if (s.status === 'failed') return { status: 'failed', job, error: String(s.error ?? 'failed') };
    await sleep(Math.min(10, Math.max(2, Number(s.estimated_wait_seconds) || 3)) * 1000);
  }
  return { status: 'failed', job, error: `match ${m}: job ${job} still running after polling` };
}

/** One demo query, never sent twice: a job in flight (pending.json) is polled, a query is sent only after the hour's count allows it. */
export async function demo(m: number, dir = DIR, deadline = Infinity): Promise<DemoResult> {
  const pending = join(dir, 'pending.json');
  if (existsSync(pending)) {
    const p = readJson<{ m: number; job: string }>(pending);
    if (p.m === m) {
      log(`match ${m}: polling job ${p.job} sent before the restart`);
      return finish(m, p.job);
    }
  }
  for (;;) {
    const wait = waitBeforePost(posted(dir), Date.now());
    if (Date.now() + wait >= deadline) return { status: 'deadline' };
    if (wait > 0) await sleep(wait);
    const res = await fetch(`${API}/matches/demo/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ match_id: m, format: 'ndjson', query: QUERY }),
    }).catch((e: unknown) => ({ ok: false, status: 0, headers: new Headers(), text: async () => String(e) }) as unknown as Response);
    appendFileSync(join(dir, 'posts.jsonl'), JSON.stringify({ m, at: Date.now(), status: res.status }) + '\n');
    if (res.status === 429 || res.status === 503 || res.status === 0 || res.status >= 500) {
      const ra = Number(res.headers.get('retry-after')) || 60;
      log(`match ${m}: HTTP ${res.status}, waiting ${ra} s (${(await res.text()).slice(0, 120)})`);
      await sleep(ra * 1000);
      continue;
    }
    if (res.status === 404) return { status: 'missing', error: (await res.text()).slice(0, 200) };
    if (!res.ok) return { status: 'failed', error: `HTTP ${res.status} ${(await res.text()).slice(0, 200)}` };
    const body = (await res.json()) as { job_id: string };
    writeJson(pending, { m, job: body.job_id });
    return finish(m, body.job_id);
  }
}

/** Steps 1 to 3: the window's matches ranked by qualifying players, kept in order.json (read from there once ranked). */
async function rank(dir: string, from: number, to: number): Promise<[number, number][]> {
  const done = join(dir, 'order.json');
  if (existsSync(done)) return readJson<[number, number][]>(done);
  mkdirSync(dir, { recursive: true });
  log(`ranking: window ${etStamp(new Date(from * 1000))} to ${etStamp(new Date(to * 1000))} ET`);
  const win = await windowMatches(dir, from, to);
  log(`window: ${win.length} matches`);
  const accounts = [...new Set(win.flatMap((w) => w.p.map((p) => p[0])).filter((a) => a > 0))];
  log(`accounts: ${accounts.length}`);
  const lo = win.reduce((a, w) => Math.min(a, w.m), Infinity);
  const hi = win.reduce((a, w) => Math.max(a, w.m), 0);
  // SBH_FRESH_PARTIAL=1: rank on the hero stats already in the cache and fetch no more. An account without stats does
  // not qualify, so a set still counts only for a qualifying player; the ranking just misses some matches.
  const partial = dir === FRESH_DIR && process.env.SBH_FRESH_PARTIAL === '1';
  const hs = partial ? cachedStats(dir) : await heroStats(dir, accounts, lo, hi);
  if (partial) log(`partial ranking: hero stats of ${accounts.filter((x) => hs.has(x)).length} of ${accounts.length} accounts, from the cache only`);
  // badges are needed only where they can change the order: a match's qualifying count lies between its players marked by
  // win rate with 10 or more earlier games (lo) and all its players with 10 or more earlier games (hi). Matches are read
  // from the highest hi down; once the SPARE-th best exact count (or lo) is over the next match's hi, no later match can
  // enter the first SPARE, so the rest need no badge.
  const earlier = (acc: number, hero: number, m: number): number => earlierFrom(hs.get(acc)?.heroes[hero], m);
  const wrMark = (acc: number): boolean => {
    const s = hs.get(acc);
    return !!s && marksOf(0, s.games, s.wins).wr;
  };
  const byId = new Map(win.map((w) => [w.m, w]));
  const bounds = win.map((w) => {
    const exp = w.p.filter(([a, h]) => a > 0 && earlier(a, h, w.m) >= HERO_GAMES_MIN);
    return { m: w.m, lo: exp.filter(([a]) => wrMark(a)).length, hi: exp.length };
  });
  let ranks = new Map<number, number>();
  const qualifies = (acc: number, hero: number, m: number): boolean => {
    const s = hs.get(acc);
    if (!s || acc <= 0) return false;
    return isHigh(marksOf(ranks.get(acc) ?? 0, s.games, s.wins)) && earlier(acc, hero, m) >= HERO_GAMES_MIN;
  };
  const playersOf = (m: number): WindowMatch['p'] => byId.get(m)?.p ?? [];
  const exact = (m: number): number => playersOf(m).filter(([a, h]) => qualifies(a, h, m)).length;
  const order = await boundedOrder(bounds, SPARE, async (ms) => {
    const need = new Set<number>();
    for (const m of ms) for (const [acc, hero] of playersOf(m)) if (acc > 0 && !wrMark(acc) && earlier(acc, hero, m) >= HERO_GAMES_MIN) need.add(acc);
    ranks = await badges(dir, [...need]);
    return ms.map(exact);
  });
  log(`ranked: ${order.read} matches read with badges of ${ranks.size} accounts`);
  const list = order.list.map((o): [number, number] => [o.m, o.q]);
  writeJson(done, list);
  log(`ranked: first ${list[0]?.[1]} qualifying, 500th ${list[Math.min(499, list.length - 1)]?.[1]}, last ${list.at(-1)?.[1]}`);
  return list;
}

/**
 * Step 4: the demo query on the ranked matches in order until the list or the deadline ends. read.json holds how far the
 * order was worked through, so drafts:read knows which caches must be there.
 */
async function demos(dir: string, order: [number, number][], deadline: number, stop?: (ok: number) => boolean): Promise<void> {
  mkdirSync(join(dir, 'demo'), { recursive: true });
  let ok = 0;
  let k = 0;
  let items: Record<string, MetaPlayer[]> = {};
  for (; k < order.length; k++) {
    const m = order[k][0];
    const file = join(dir, 'demo', `${m}.json.gz`);
    const cached = existsSync(file);
    if (!cached && (Date.now() >= deadline || stop?.(ok))) break;
    if (!(m in items)) {
      const next = order.slice(k, k + 400).map((o) => o[0]);
      items = await itemsOf(dir, next);
      // badges of every player of these matches, for the counts by mark
      await badges(dir, [...new Set(next.flatMap((x) => (items[x] ?? []).map((p) => p.acc)).filter((a) => a > 0))]);
    }
    // a match without metadata items cannot give kept cards: the next in rank takes its place, without a demo query
    if (items[m]?.length) {
      let r: DemoResult;
      if (cached) r = readGz<DemoResult>(file);
      else {
        r = await demo(m, dir, deadline);
        if (r.status === 'deadline') break;
        writeGz(file, r);
        rmSync(join(dir, 'pending.json'), { force: true });
        log(
          `match ${m}: ${r.status}${r.rows ? `, ${r.rows.length} rows` : ''}${r.error ? ` (${r.error})` : ''}; ${ok + (r.status === 'ok' ? 1 : 0)} ok, ${k + 1} of ${order.length} in ${relative(ROOT, dir)}`,
        );
      }
      if (r.status === 'ok') ok++;
    }
    if (!cached || k % 100 === 0) writeJson(join(dir, 'read.json'), { read: k + 1 });
  }
  writeJson(join(dir, 'read.json'), { read: k });
  log(`${relative(ROOT, dir)}: ${ok} matches with a demo, ${k} of ${order.length} worked through`);
}

/** The drafts file, read from the caches just written, the same way npm run drafts:read reads them. */
async function write(dir: string, out: string): Promise<void> {
  const { fullData } = await import('../slim.ts');
  const { gameFactsOf } = await import('./sets.ts');
  const read = readCaches(dir, gameFactsOf(fullData()).draftable, Infinity);
  if (read.missing.length) throw new Error(`cache files missing after the fetch: ${read.missing.slice(0, 5).join(', ')}`);
  writeDrafts(read.lines, out);
  log(`done: ${read.lines.length} matches in ${relative(ROOT, out)}`);
}

/** The fresh window's end: the fetch's first start, kept so a restart ranks the same window. */
function freshEnd(): number {
  const f = join(FRESH_DIR, 'bounds.json');
  mkdirSync(FRESH_DIR, { recursive: true });
  if (!existsSync(f)) writeJson(f, { from: FRESH_FROM, to: Math.floor(Date.now() / 1000) });
  return readJson<{ to: number }>(f).to;
}

async function main(): Promise<void> {
  const deadline = deadlineOf(process.env.SBH_DEADLINE);
  log(`start: demo queries until ${deadline === Infinity ? 'the pools end' : `${etStamp(new Date(deadline))} ET`}`);
  const pool = await rank(DIR, FROM, TO);
  // the fresh window is ranked while the pool is fetched: hero stats and badges, no demo query
  const fresh = rank(FRESH_DIR, FRESH_FROM, freshEnd());
  fresh.catch((e: unknown) => log(`fresh ranking failed: ${String(e).slice(0, 200)}`));
  // SBH_FRESH_FIRST=<n>: once the fresh window is ranked, its first n matches with a demo come before the rest of the pool
  const first = Number(process.env.SBH_FRESH_FIRST ?? 0);
  if (first > 0) {
    let ranked = false;
    fresh.then(
      () => (ranked = true),
      () => {},
    );
    await demos(DIR, pool, deadline, () => ranked);
    await demos(FRESH_DIR, await fresh, deadline, (ok) => ok >= first);
  }
  await demos(DIR, pool, deadline);
  await write(DIR, join(TRAIN, 'drafts.jsonl.gz'));
  await demos(FRESH_DIR, await fresh, deadline);
  await write(FRESH_DIR, join(TRAIN, 'drafts-fresh.jsonl.gz'));
}

if (process.argv[1]?.endsWith('drafts-fetch.ts')) await main();
