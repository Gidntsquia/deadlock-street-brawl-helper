import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { abilityPanelFor, brawlAbilityOrder } from '@app/src/brawl/abilities';
import { statValue } from '@app/src/brawl/kit';
import type { Ability, Hero, Item } from '@app/src/types';
import type { BrawlAnalytics, BrawlConfig, BrawlInput } from '@app/src/brawl/types';
import type { ClassRow, Packed, SlimData, SlimHeroStats } from '../../src/draft/core/hero-input.ts';
import type { ImbueFile } from './imbue-fetch.ts';
import type { PackedFit } from '../../src/draft/core/fit-table.ts';
import type { PackedSe } from '../../src/draft/core/win-se.ts';
import type { PackedWin } from '../../src/draft/core/win-table.ts';
import { APP, EXTRACTED, ROOT, VERSION } from '../paths.ts';

type Row = { item_id: number; wins: number; matches: number };
const json = (...rel: string[]): unknown => JSON.parse(readFileSync(join(APP, 'public', 'data', ...rel), 'utf8'));

export function cssClasses(vdata: string): Map<string, string> {
  const out = new Map<string, string>();
  let key = '';
  for (const line of vdata.split('\n')) {
    const top = /^\t([A-Za-z0-9_]+) = *$/.exec(line.replace(/\r$/, ''));
    if (top) {
      key = top[1];
      out.set(key, '');
      continue;
    }
    const cls = /^\t\tm_strCSSClass = "([^"]*)"/.exec(line);
    if (cls && key) out.set(key, cls[1]);
  }
  return out;
}

const IMBUE_FLAGS = [
  'CITADEL_TARGET_ABILITY_BEHAVIOR_IMBUE_ACTIVE',
  'CITADEL_TARGET_ABILITY_BEHAVIOR_IMBUE_ACTIVE_NON_ULT',
  'CITADEL_TARGET_ABILITY_BEHAVIOR_IMBUE_MODIFIER_VALUE',
];
function imbueFlags(vdata: string): Map<string, boolean> {
  const out = new Map<string, boolean>();
  let key = '';
  for (const line of vdata.split('\n')) {
    const top = /^\t([A-Za-z0-9_]+) = *$/.exec(line.replace(/\r$/, ''));
    if (top) {
      key = top[1];
      continue;
    }
    const m = /^\t\tm_TargetAbilityEffectsToApply = "([^"]*)"/.exec(line);
    if (!m || !key) continue;
    const flags = m[1].split('|').map((f) => f.trim());
    if (flags.some((f) => IMBUE_FLAGS.includes(f))) out.set(key, flags.includes('CITADEL_TARGET_ABILITY_BEHAVIOR_IMBUE_ACTIVE_NON_ULT'));
  }
  return out;
}

const IMBUE_JSON = join(ROOT, 'data', 'imbue.json');
function imbueFile(): ImbueFile {
  if (!existsSync(IMBUE_JSON)) throw new Error(`${IMBUE_JSON} is missing: run npm run fetch-imbue`);
  return JSON.parse(readFileSync(IMBUE_JSON, 'utf8')) as ImbueFile;
}

function imbueData(full: FullData, vdata: string, file: ImbueFile): Pick<SlimData, 'imbue' | 'imbueItems' | 'imbueNonUlt'> {
  const flags = imbueFlags(vdata);
  const items = full.items.filter((i) => flags.has(i.class_name) && !i.disabled);
  const ids = new Set<number>(items.map((i) => i.id));
  const abilityId = new Map<string, number>(full.abilities.map((a) => [a.class_name, a.id]));
  const imbue: SlimData['imbue'] = {};
  for (const h of full.heroes) {
    const bar = new Map<number, number>((h.abilities as string[]).map((cls, k) => [abilityId.get(cls) ?? -1, k + 1]));
    for (const r of file.rows) {
      if (r.hero !== h.id || !ids.has(r.item)) continue;
      const n = bar.get(r.ability);
      if (!n) continue;
      ((imbue[String(h.id)] ??= {})[String(r.item)] ??= []).push(n, r.matches, r.wins);
    }
  }
  return { imbue, imbueItems: items.map((i) => i.id), imbueNonUlt: items.filter((i) => flags.get(i.class_name)).map((i) => i.id) };
}

const MODEL = join(ROOT, 'data', 'model.json');
export const FIT_TABLE = join(ROOT, 'data', 'fit-table.json');
export const WIN_TABLE = join(ROOT, 'data', 'win-table.json');
export const WIN_SE = join(ROOT, 'data', 'win-se.json');
const tableOf = <T>(file: string): T | null => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')).table as T) : null);
const VDATA = join(EXTRACTED, 'vdata', 'scripts', 'abilities.vdata');

export function classRows(items: Item[], css: Map<string, string>): ClassRow[] {
  return items
    .filter((i) => !i.disabled && i.item_tier >= 1 && i.shopable !== false && !/^upgrade_|Disabled/.test(i.name))
    .map((i) => ({ id: i.id, cls: css.get(i.class_name) ?? '', type: String(i.item_slot_type ?? ''), tier: i.item_tier, active: !!i.is_active_item }));
}

export interface FullData {
  items: Item[];
  heroes: Hero[];
  abilities: Ability[];
  config: BrawlConfig;
  tiers: { hero_games: number; items: Row[] };
  analytics: Record<string, BrawlAnalytics>;
}

export function fullData(): FullData {
  const analytics: Record<string, BrawlAnalytics> = {};
  for (const f of readdirSync(join(APP, 'public', 'data', 'analytics', 'brawl'))) {
    const m = /^(\d+)\.json$/.exec(f);
    if (m) analytics[m[1]] = json('analytics', 'brawl', f) as BrawlAnalytics;
  }
  return {
    items: json('items.json') as Item[],
    heroes: json('heroes.json') as Hero[],
    abilities: json('abilities.json') as Ability[],
    config: json('brawl-config.json') as BrawlConfig,
    tiers: json('analytics', 'brawl', 'tier-list.json') as FullData['tiers'],
    analytics,
  };
}

export function fullInput(full: FullData, heroId: number): BrawlInput | null {
  const hero = full.heroes.find((h) => h.id === heroId);
  const analytics = full.analytics[String(heroId)];
  return hero && analytics ? ({ hero, abilities: full.abilities, items: full.items, analytics, config: full.config } as BrawlInput) : null;
}

const ORDERS = join(ROOT, 'data', 'ability-orders.json');
export function abilityOrders(): Record<string, number[]> {
  if (!existsSync(ORDERS)) return {};
  const heroes = JSON.parse(readFileSync(ORDERS, 'utf8')).heroes as Record<string, { rounds: number[] }>;
  return Object.fromEntries(Object.entries(heroes).map(([id, h]) => [id, h.rounds]));
}

export function pillRoundsOf(input: BrawlInput): number[] | null {
  const order = brawlAbilityOrder(input);
  const out: number[] = new Array(12).fill(0);
  let any = false;
  for (let round = 1; round <= 5; round++) {
    const panel = abilityPanelFor(order, input.hero, input.abilities, round);
    panel.slots.forEach((s, a) => {
      s.tiers.forEach((state, k) => {
        if (state === 'now') {
          out[a * 3 + (2 - k)] = round;
          any = true;
        }
      });
    });
  }
  return any ? out : null;
}

type Pack = (rows: Row[] | undefined | null) => Packed;
type IndexOf = (id: number) => number;

function idIndex(): { ids: number[]; ix: IndexOf; pack: Pack } {
  const ids: number[] = [];
  const at = new Map<number, number>();
  const ix: IndexOf = (id) => {
    let i = at.get(id);
    if (i === undefined) {
      i = ids.length;
      ids.push(id);
      at.set(id, i);
    }
    return i;
  };
  const pack: Pack = (rows) => (rows ?? []).flatMap((r) => [ix(r.item_id), r.wins, r.matches]);
  return { ids, ix, pack };
}

const WEAPON_POWER = 'WeaponPower';
const GUN_WORDS = /bullet|weapon|fire rate|gun|shoot|ammo/;
const KIT_SCALES = /ETechPower|ETechDuration/;
const priced = (key: string): boolean => key === WEAPON_POWER || statValue({ properties: { [key]: { value: 1 } } } as unknown as Item, {}) !== 0;
const scaleText = (scale: unknown): string => (Array.isArray(scale) ? scale.join(',') : String(scale ?? ''));

function trimmedGame(full: FullData): Pick<SlimData, 'items' | 'heroes' | 'abilities' | 'config'> {
  const items = full.items.map((i) => ({
    id: i.id,
    class_name: i.class_name,
    name: i.name,
    item_tier: i.item_tier,
    item_slot_type: i.item_slot_type,
    disabled: i.disabled,
    is_active_item: i.is_active_item,
    component_items: i.component_items,
    properties: Object.fromEntries(
      Object.entries(i.properties ?? {})
        .filter(([k]) => priced(k))
        .map(([k, p]) => [k, { value: p?.value }]),
    ),
  }));
  const sigClasses = new Set<string>(full.heroes.flatMap((h) => h.abilities));
  const abilities = full.abilities
    .filter((a) => sigClasses.has(a.class_name))
    .map((a) => ({
      id: a.id,
      class_name: a.class_name,
      name: a.name,
      description: GUN_WORDS.exec((a.description ?? '').toLowerCase())?.[0] ?? '',
      properties: Object.fromEntries(
        Object.entries(a.properties ?? {})
          .filter(([, p]) => p && KIT_SCALES.test(scaleText(p.scale)))
          .map(([k, p]) => [k, { scale: p.scale }]),
      ),
    }));
  const heroes = full.heroes.map((h) => ({ id: h.id, name: h.name, abilities: h.abilities, standard_level_up_upgrades: h.standard_level_up_upgrades }));
  const config = {
    item_draft_rerolls_per_round: full.config.item_draft_rerolls_per_round,
    item_draft_rounds_per_game_round: full.config.item_draft_rounds_per_game_round,
    item_drafts: full.config.item_drafts,
  };
  return { items, heroes, abilities, config };
}

function heroStats(full: FullData, ix: IndexOf, pack: Pack): { po: Packed | null; pp: Packed | null; stats: Record<string, SlimHeroStats> } {
  let po: Packed | null = null;
  let pp: Packed | null = null;
  let pooledKey = '';
  const stats: Record<string, SlimHeroStats> = {};
  for (const [id, a] of Object.entries(full.analytics)) {
    const es = a.enhanced_stats;
    if (es) {
      const key = JSON.stringify([es.pooled_only ?? [], es.pooled_plain ?? []]);
      if (pooledKey && key !== pooledKey) throw new Error(`hero ${id}: the pooled enhanced rows differ from the other heroes' (the data stores them once)`);
      if (!pooledKey) {
        pooledKey = key;
        po = pack(es.pooled_only);
        pp = pack(es.pooled_plain);
      }
    }
    const input = fullInput(full, Number(id));
    stats[id] = {
      is: pack(a.item_stats),
      pm: a.permutation_stats.filter((p) => p.item_ids.length === 2).flatMap((p) => [ix(p.item_ids[0]), ix(p.item_ids[1]), p.wins, p.matches]),
      vs: Object.fromEntries(Object.entries(a.vs ?? {}).map(([e, rows]) => [e, pack(rows)])),
      eo: es ? pack(es.only) : null,
      ep: es ? pack(es.plain) : null,
      pills: input ? pillRoundsOf(input) : null,
    };
  }
  return { po, pp, stats };
}

export function slimData(full: FullData = fullData(), vdata?: string, imbue: ImbueFile = imbueFile()): SlimData {
  if (vdata === undefined) {
    if (!existsSync(VDATA)) throw new Error(`${VDATA} is missing: run npm run extract`);
    vdata = readFileSync(VDATA, 'utf8');
  }
  const { ids, ix, pack } = idIndex();
  const game = trimmedGame(full);
  const { po, pp, stats } = heroStats(full, ix, pack);
  return {
    version: VERSION,
    ids,
    ...game,
    tierGames: full.tiers.hero_games,
    tierItems: pack(full.tiers.items),
    po,
    pp,
    stats,
    classes: classRows(full.items, cssClasses(vdata)),
    ...imbueData(full, vdata, imbue),
    model: existsSync(MODEL) ? { ...JSON.parse(readFileSync(MODEL, 'utf8')), version: undefined } : null,
    win: tableOf<PackedWin>(WIN_TABLE),
    se: tableOf<PackedSe>(WIN_SE),
    fit: tableOf<PackedFit>(FIT_TABLE),
    orders: abilityOrders(),
  };
}
