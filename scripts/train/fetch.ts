// npm run train:fetch: downloads every Street Brawl match since 2026-11-26 with its players' ordered picks from
// deadlock-api.com and keeps one line per player: match, hero, won, start time, average badge, and the picks as
// [game_time_s, id, upgrade bits]. Writes build/train/picks.jsonl.gz. 8 requests at once (the API allows 16), each
// worker walking its own match id range newest first.
import { mkdirSync, renameSync, createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { createGzip } from 'node:zlib';
import { ROOT } from '../lib.ts';

const SINCE = 1795651200;
const BASE = `https://api.deadlock-api.com/v1/matches/metadata?include_player_items=true&game_mode=street_brawl&min_unix_timestamp=${SINCE}&order_by=match_id&limit=1000`;
export const TRAIN = join(ROOT, 'build', 'train');
const WORKERS = 8;
interface MatchPlayer {
  hero_id: number;
  team: number;
  items?: { game_time_s: number; item_id: number; upgrade_info?: number }[];
}
interface MatchRow {
  match_id: number;
  start_time: string;
  winning_team: number;
  average_badge?: number | null;
  players?: MatchPlayer[];
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function get(url: string): Promise<MatchRow[]> {
  let last = '';
  for (let attempt = 1; attempt <= 8; attempt++) {
    try {
      const res = await fetch(url);
      if (res.ok) return (await res.json()) as MatchRow[];
      // an id range with no Street Brawl match answers 404
      if (res.status === 404) return [];
      last = `HTTP ${res.status}`;
      await sleep(res.status === 429 ? Math.min(60, Number(res.headers.get('retry-after')) || 5 * attempt) * 1000 : 3000 * attempt);
    } catch (e) {
      last = String(e);
      await sleep(3000 * attempt);
    }
  }
  throw new Error(`${url}: ${last}`);
}

function rows(m: MatchRow): string[] {
  const t = Math.round(Date.parse(`${m.start_time.replace(' ', 'T')}Z`) / 1000);
  return (m.players ?? []).map((p) =>
    JSON.stringify({
      m: m.match_id,
      h: p.hero_id,
      w: p.team === m.winning_team ? 1 : 0,
      t,
      b: m.average_badge ?? null,
      p: (p.items ?? []).map((i) => [i.game_time_s, i.item_id, (i.upgrade_info ?? 0) >>> 16]).sort((a, b) => a[0] - b[0]),
    }),
  );
}

async function main(): Promise<void> {
  mkdirSync(TRAIN, { recursive: true });
  const newest = (await get(`${BASE.replace('limit=1000', 'limit=1')}&order_direction=desc`))[0].match_id as number;
  const oldest = (await get(`${BASE.replace('limit=1000', 'limit=1')}&order_direction=asc`))[0].match_id as number;
  const n = WORKERS * 4;
  const step = Math.floor((newest - oldest) / n) + 1;
  const ranges = Array.from({ length: n }, (_, k) => [oldest + k * step, Math.min(newest, oldest + (k + 1) * step - 1)]);
  const part = join(TRAIN, 'picks.jsonl.gz.part');
  const gz = createGzip();
  const done = new Promise<void>((r) => gz.pipe(createWriteStream(part)).on('finish', () => r()));
  let count = 0;
  const queue = [...ranges];
  async function worker(): Promise<void> {
    for (let r = queue.shift(); r; r = queue.shift()) {
      let top = r[1];
      while (top >= r[0]) {
        const page = await get(`${BASE}&order_direction=desc&min_match_id=${r[0]}&max_match_id=${top}`);
        if (!page.length) break;
        const lines = page.flatMap(rows);
        if (!gz.write(lines.join('\n') + '\n')) await new Promise<void>((ok) => gz.once('drain', () => ok()));
        const before = count;
        count += page.length;
        if (Math.floor(count / 20000) !== Math.floor(before / 20000)) console.log(`${count} matches`);
        top = Math.min(...page.map((m) => m.match_id)) - 1;
      }
    }
  }
  await Promise.all(Array.from({ length: WORKERS }, worker));
  gz.end();
  await done;
  renameSync(part, join(TRAIN, 'picks.jsonl.gz'));
  console.log(`done: ${count} matches, ids ${oldest} to ${newest}`);
}

await main();
