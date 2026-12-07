// npm run fetch-imbue: asks deadlock-api.com, once per hero, how each imbue item did on each ability it was put on in
// Street Brawl, and writes data/imbue.json (hero, item, ability, matches, wins). The window starts where the app's
// own data starts (2026-11-26 UTC).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP, ROOT } from './lib.ts';

export const IMBUE_SINCE = 1795651200;
export const IMBUE_FILE = join(ROOT, 'data', 'imbue.json');
export const imbueUrl = (hero: number): string =>
  `https://api.deadlock-api.com/v1/analytics/item-stats?hero_id=${hero}&game_mode=street_brawl&bucket=imbued_ability&min_unix_timestamp=${IMBUE_SINCE}`;

export interface ImbueRow {
  hero: number;
  item: number;
  /** Ability id, as in the app's abilities.json. */
  ability: number;
  matches: number;
  wins: number;
}
export interface ImbueFile {
  since: number;
  fetched: string;
  rows: ImbueRow[];
}

/** The API's rows for one hero as the file keeps them. A row with no ability (bucket 0) is not an imbue. */
export function rowsOf(hero: number, api: unknown): ImbueRow[] {
  if (!Array.isArray(api)) throw new Error(`hero ${hero}: the answer is not a list`);
  return api
    .filter((r) => r && Number(r.bucket) > 0 && Number(r.item_id) > 0)
    .map((r) => ({ hero, item: Number(r.item_id), ability: Number(r.bucket), matches: Number(r.matches) || 0, wins: Number(r.wins) || 0 }))
    .sort((a, b) => a.item - b.item || a.ability - b.ability);
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function one(hero: number): Promise<ImbueRow[]> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(imbueUrl(hero));
    if (res.ok) return rowsOf(hero, await res.json());
    if (res.status !== 429 || attempt >= 4) throw new Error(`hero ${hero}: HTTP ${res.status}`);
    const wait = Math.min(120, Number(res.headers.get('retry-after')) || 20);
    console.log(`hero ${hero}: rate limited, waiting ${wait} s`);
    await sleep(wait * 1000);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const heroes: { id: number; name: string }[] = JSON.parse(readFileSync(join(APP, 'public', 'data', 'heroes.json'), 'utf8'));
  const rows: ImbueRow[] = [];
  for (const h of heroes) {
    const got = await one(h.id);
    rows.push(...got);
    console.log(`${h.id} ${h.name}: ${got.length} rows`);
    await sleep(300);
  }
  mkdirSync(join(ROOT, 'data'), { recursive: true });
  const file: ImbueFile = { since: IMBUE_SINCE, fetched: new Date().toISOString(), rows };
  writeFileSync(IMBUE_FILE, JSON.stringify(file, null, 1) + '\n');
  console.log(`data/imbue.json: ${rows.length} rows for ${heroes.length} heroes`);
}
