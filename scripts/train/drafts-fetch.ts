// npm run drafts:fetch: the drafts of high-elo players (plan R1 to R8). Reads Street Brawl metadata for 2026-11-29 to
// 12-06 ET with account ids, marks every player (badge from /v1/players/rank, Street Brawl win rate and earlier games on
// the hero from /v1/players/hero-stats), ranks the matches by qualifying players and runs the research file's demo query
// on the first 500 with a demo, one at a time, at most 200 an hour. Everything it fetched stays under
// build/train/drafts/, so a restart repeats no request: a demo query in flight is polled again, never sent again.
// Writes build/train/drafts.jsonl.gz. Account ids stay in build/.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync, zstdDecompressSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { ROOT, etStamp } from '../lib.ts';
import {
  boundedOrder,
  earlierGames,
  isHigh,
  marksOf,
  readMatch,
  waitBeforePost,
  HERO_GAMES_MIN,
  type DemoRow,
  type DraftMatch,
  type MetaPlayer,
} from './drafts.ts';

const API = 'https://api.deadlock-api.com/v1';
/** R3: 2026-11-29 00:00 ET to 2026-12-07 00:00 ET (EST, UTC-5). */
export const FROM = Date.UTC(2026, 10, 29, 5) / 1000;
export const TO = Date.UTC(2026, 11, 7, 5) / 1000;
export const WANT = Number(process.env.SBH_DRAFTS ?? 500);
/** Matches ranked exactly: the 500 and spares for matches without a demo. */
const SPARE = 2000;
const TRAIN = join(ROOT, 'build', 'train');
/** The caches and restart state; `SBH_DRAFTS_DIR` points it elsewhere (the restart test uses a temporary folder). */
export const DIR = process.env.SBH_DRAFTS_DIR ?? join(TRAIN, 'drafts');
export const OUT = join(TRAIN, 'drafts.jsonl.gz');
const DEMO = join(DIR, 'demo');
const POSTS = join(DIR, 'posts.jsonl');
const PENDING = join(DIR, 'pending.json');
const LOG = join(DIR, 'fetch.log');
/** The research file's demo query ("Drafts inside replays"). */
export const QUERY =
  'SELECT entity_index, "m_ItemDraftRoundState__m_nID" AS id, "m_ItemDraftRoundState__m_nDraftsRemaining" AS dr, "m_ItemDraftRoundState__m_nDraftsTotal" AS dt, "m_ItemDraftRoundState__m_nRoundsRemaining" AS rr, "m_ItemDraftRoundState__m_nRoundsTotal" AS rt, "m_ItemDraftRoundState__m_vecOptions__m_unItemID" AS items, "m_ItemDraftRoundState__m_vecOptions__m_bHasBeenDrafted" AS drafted, "m_ItemDraftRoundState__m_vecOptions__m_bRare" AS rare, "m_ItemDraftRoundState__m_vecOptions__m_nUpgradeBits" AS ub, "m_ItemDraftRoundState__m_vecOptions__m_nAbilityLevel" AS al, MIN(tick) AS t0, MAX(tick) AS t1 FROM CCitadelPlayerPawn GROUP BY 1,2,3,4,5,6,7,8,9,10,11 ORDER BY entity_index, t0';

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
async function get(url: string, okMissing = false, maxWait = 3 * 3600): Promise<any> {
  let last = '';
  let errors = 0;
  let waited = 0;
  for (let busy = 0; ;) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
      if (res.status === 404 && okMissing) return [];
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
async function windowMatches(): Promise<WindowMatch[]> {
  const f = join(DIR, 'window.json.gz');
  if (existsSync(f)) return readGz<WindowMatch[]>(f);
  const out: WindowMatch[] = [];
  let min = 0;
  for (;;) {
    const page: any[] = await get(
      `${API}/matches/metadata?game_mode=street_brawl&extra_player_columns=account_id,hero_id,team&min_unix_timestamp=${FROM}&max_unix_timestamp=${TO - 1}&min_match_id=${min}&order_by=match_id&order_direction=asc&limit=10000`,
      true,
    );
    if (!page.length) break;
    for (const m of page) {
      out.push({
        m: m.match_id,
        t: Math.round(Date.parse(`${m.start_time.replace(' ', 'T')}Z`) / 1000),
        dur: m.duration_s,
        win: teamOf(m.winning_team),
        p: (m.players ?? []).map((p: any) => [p.account_id ?? 0, p.hero_id, teamOf(p.team), p.player_slot]),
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
/** Earlier games on a hero from the kept form: the count below the window plus the ids inside it below this match. */
export const earlierFrom = (kept: number[] | undefined, m: number): number => (kept?.length ? kept[0] + earlierGames(kept.slice(1), m) : 0);

/** Step 2: Street Brawl hero stats of every account, 200 per call, 4 calls at once. Keeps games, wins and per hero the count of ids below the window and the ids inside it. */
async function heroStats(accounts: number[], lo: number, hi: number): Promise<Map<number, AccountStats>> {
  const f = join(DIR, 'herostats.json.gz');
  const have: Record<string, AccountStats> = existsSync(f) ? readGz(f) : {};
  const todo = accounts.filter((a) => !(a in have));
  const batches: number[][] = [];
  for (let i = 0; i < todo.length; i += 200) batches.push(todo.slice(i, i + 200));
  let done = 0;
  async function worker(): Promise<void> {
    for (let b = batches.shift(); b; b = batches.shift()) {
      const rows: any[] = await get(`${API}/players/hero-stats?game_mode=street_brawl&account_ids=${b.join(',')}`, true);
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

/** Step 3: badges, 500 per call; the rank endpoints allow 10,000 accounts a minute and 100,000 an hour. */
async function badges(accounts: number[]): Promise<Map<number, number>> {
  const f = join(DIR, 'ranks.json');
  const have: Record<string, number> = existsSync(f) ? readJson(f) : {};
  const todo = accounts.filter((a) => !(a in have));
  for (let i = 0; i < todo.length; i += 500) {
    const b = todo.slice(i, i + 500);
    const rows: any[] = await get(`${API}/players/rank?account_ids=${b.join(',')}`, true);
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
export async function itemsOf(ids: number[]): Promise<Record<string, MetaPlayer[]>> {
  const f = join(DIR, 'items.json.gz');
  const have: Record<string, MetaPlayer[]> = existsSync(f) ? readGz(f) : {};
  const todo = ids.filter((m) => !(m in have));
  let done = 0;
  async function worker(): Promise<void> {
    for (let m = todo.shift(); m !== undefined; m = todo.shift()) {
      // a match the API cannot serve answers 503 ("A needed request failed"), not 404: after 2 minutes it counts as missing
      const d: any = await get(`${API}/matches/${m}/metadata`, true, 120).catch((e: unknown) => {
        log(`match ${m}: no metadata (${String(e).slice(-120)})`);
        return null;
      });
      have[m] = (d?.match_info?.players ?? []).map((p: any) => ({
        acc: p.account_id ?? 0,
        hero: p.hero_id,
        team: teamOf(p.team),
        slot: p.player_slot,
        items: (p.items ?? [])
          .map((i: any) => [i.game_time_s, i.item_id >>> 0, i.sold_time_s ?? 0, (i.upgrade_info ?? 0) >>> 16])
          .sort((x: number[], y: number[]) => x[0] - y[0]),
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
  status: 'ok' | 'missing' | 'failed';
  error?: string;
  job?: string;
  rows?: DemoRow[];
}
const demoFile = (m: number): string => join(DEMO, `${m}.json.gz`);

function posted(): number[] {
  if (!existsSync(POSTS)) return [];
  return readFileSync(POSTS, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l).at as number);
}

function decompress(buf: Buffer): string {
  if (typeof zstdDecompressSync === 'function') return zstdDecompressSync(buf).toString('utf8');
  return execFileSync('zstd', ['-dc'], { input: buf, maxBuffer: 256 * 1024 * 1024 }).toString('utf8');
}

/** Polls a job to its end and reads its rows. */
async function finish(m: number, job: string): Promise<DemoResult> {
  for (let i = 0; i < 400; i++) {
    const s: any = await get(`${API}/matches/demo/query/${job}`);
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

/** R8: one demo query, never sent twice: a job in flight (pending.json) is polled, a query is sent only after the hour's count allows it. */
export async function demo(m: number): Promise<DemoResult> {
  if (existsSync(PENDING)) {
    const p = readJson<{ m: number; job: string }>(PENDING);
    if (p.m === m) {
      log(`match ${m}: polling job ${p.job} sent before the restart`);
      return finish(m, p.job);
    }
  }
  for (;;) {
    const wait = waitBeforePost(posted(), Date.now());
    if (wait > 0) await sleep(wait);
    const res = await fetch(`${API}/matches/demo/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ match_id: m, format: 'ndjson', query: QUERY }),
    }).catch((e: unknown) => ({ ok: false, status: 0, headers: new Headers(), text: async () => String(e) }) as unknown as Response);
    appendFileSync(POSTS, JSON.stringify({ m, at: Date.now(), status: res.status }) + '\n');
    if (res.status === 429 || res.status === 503 || res.status === 0 || res.status >= 500) {
      const ra = Number(res.headers.get('retry-after')) || 60;
      log(`match ${m}: HTTP ${res.status}, waiting ${ra} s (${(await res.text()).slice(0, 120)})`);
      await sleep(ra * 1000);
      continue;
    }
    if (res.status === 404) return { status: 'missing', error: (await res.text()).slice(0, 200) };
    if (!res.ok) return { status: 'failed', error: `HTTP ${res.status} ${(await res.text()).slice(0, 200)}` };
    const body: any = await res.json();
    writeJson(PENDING, { m, job: body.job_id });
    return finish(m, body.job_id);
  }
}

function writeOut(lines: DraftMatch[]): void {
  writeFileSync(OUT + '.part', gzipSync(lines.map((l) => JSON.stringify(l)).join('\n') + '\n'));
  renameSync(OUT + '.part', OUT);
}

async function main(): Promise<void> {
  mkdirSync(DEMO, { recursive: true });
  log(`start: window ${etStamp(new Date(FROM * 1000))} to ${etStamp(new Date(TO * 1000))} ET, ${WANT} matches wanted`);
  const win = await windowMatches();
  log(`window: ${win.length} matches`);
  const accounts = [...new Set(win.flatMap((w) => w.p.map((p) => p[0])).filter((a) => a > 0))];
  log(`accounts: ${accounts.length}`);
  const lo = win.reduce((a, w) => Math.min(a, w.m), Infinity);
  const hi = win.reduce((a, w) => Math.max(a, w.m), 0);
  const hs = await heroStats(accounts, lo, hi);
  // R3 needs badges only where they can change the order: a match's qualifying count lies between its players marked by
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
  const exact = (m: number): number => byId.get(m)!.p.filter(([a, h]) => qualifies(a, h, m)).length;
  const order = await boundedOrder(bounds, SPARE, async (ms) => {
    const need = new Set<number>();
    for (const m of ms) for (const [acc, hero] of byId.get(m)!.p) if (acc > 0 && !wrMark(acc) && earlier(acc, hero, m) >= HERO_GAMES_MIN) need.add(acc);
    ranks = await badges([...need]);
    return ms.map(exact);
  });
  log(`ranked: ${order.read} matches read with badges of ${ranks.size} accounts`);
  writeJson(
    join(DIR, 'order.json'),
    order.list.map((o) => [o.m, o.q]),
  );
  log(`ranked: first ${order.list[0]?.q} qualifying, 500th ${order.list[Math.min(499, order.list.length - 1)]?.q}, ${SPARE}th ${order.list.at(-1)?.q}`);
  const winById = new Map(win.map((w) => [w.m, w]));

  const lines: DraftMatch[] = [];
  let k = 0;
  let items: Record<string, MetaPlayer[]> = {};
  const build = (m: number, r: DemoResult): DraftMatch => {
    const w = winById.get(m)!;
    return readMatch({ m, t: w.t, dur: w.dur, win: w.win }, items[m], r.rows ?? [], (p) => {
      const s = hs.get(p.acc);
      return { badge: ranks.get(p.acc) ?? null, games: s?.games ?? 0, wins: s?.wins ?? 0, earlier: earlier(p.acc, p.hero, m) };
    });
  };
  while (lines.length < WANT && k < order.list.length) {
    const m = order.list[k++].m;
    if (!(m in items)) {
      const next = order.list.slice(k - 1, k - 1 + 400).map((o) => o.m);
      items = await itemsOf(next);
      // badges of every player of these matches, for the counts by mark
      ranks = await badges([...new Set(next.flatMap((x) => (items[x] ?? []).map((p) => p.acc)).filter((a) => a > 0))]);
    }
    // a match without metadata items cannot give kept cards: the next in rank takes its place, without a demo query
    if (!items[m]?.length) continue;
    let r: DemoResult;
    if (existsSync(demoFile(m))) r = readGz<DemoResult>(demoFile(m));
    else {
      r = await demo(m);
      writeGz(demoFile(m), r);
      rmSync(PENDING, { force: true });
      log(
        `match ${m}: ${r.status}${r.rows ? `, ${r.rows.length} rows` : ''}${r.error ? ` (${r.error})` : ''}; ${lines.length + (r.status === 'ok' ? 1 : 0)} of ${WANT}`,
      );
    }
    if (r.status !== 'ok') continue;
    lines.push(build(m, r));
    if (lines.length % 25 === 0) writeOut(lines);
  }
  writeOut(lines);
  const skipped = readdirSync(DEMO).length - lines.length;
  log(`done: ${lines.length} matches in ${OUT} (${skipped} without a demo or items, replaced by the next in rank)`);
}

if (process.argv[1]?.endsWith('drafts-fetch.ts')) await main();
