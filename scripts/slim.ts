// Builds the data the draft script carries (src/draft/data.ts) from the app repo's data files and the user's own
// extracted abilities.vdata. Nothing of the game's is stored in this repo: the class table is made at build time.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { abilityPanelFor, brawlAbilityOrder } from '@app/src/brawl/abilities';
import type { Ability, Hero, Item } from '@app/src/types';
import type { BrawlAnalytics, BrawlConfig, BrawlInput } from '@app/src/brawl/types';
import type { ClassRow, Packed, SlimData, SlimHeroStats } from '../src/draft/data.ts';
import type { ImbueFile } from './fetch-imbue.ts';
import type { PackedFit } from '../src/draft/fitted.ts';
import { imageKey } from '../src/draft/items.ts';
import { APP, EXTRACTED, ROOT, VERSION } from './lib.ts';

type Row = { item_id: number; wins: number; matches: number };
const json = (...rel: string[]): unknown => JSON.parse(readFileSync(join(APP, 'public', 'data', ...rel), 'utf8'));

/** Item class name -> its top-level `m_strCSSClass` in a decompiled abilities.vdata ('' when it has none). */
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

/** Picture key (imageKey of m_strAbilityImage, e.g. `mods_weapon/ricochet`) -> item ids that use it, for every item. */
export function imageIds(items: { id: number; class_name: string }[], vdata: string): Record<string, number[]> {
  const byClass = new Map<string, string>();
  let key = '';
  for (const line of vdata.split('\n')) {
    const top = /^\t([A-Za-z0-9_]+) = *$/.exec(line.replace(/\r$/, ''));
    if (top) {
      key = top[1];
      continue;
    }
    const img = /^\t\tm_strAbilityImage = (?:panorama:)?"([^"]*)"/.exec(line);
    if (img && key) byClass.set(key, imageKey(img[1]));
  }
  const out: Record<string, number[]> = {};
  for (const i of items) {
    const k = byClass.get(i.class_name);
    if (k) (out[k] ??= []).push(i.id);
  }
  return out;
}

const IMBUE_FLAGS = [
  'CITADEL_TARGET_ABILITY_BEHAVIOR_IMBUE_ACTIVE',
  'CITADEL_TARGET_ABILITY_BEHAVIOR_IMBUE_ACTIVE_NON_ULT',
  'CITADEL_TARGET_ABILITY_BEHAVIOR_IMBUE_MODIFIER_VALUE',
];
/** Item class name -> true when it cannot go on ability 4, for every item whose `m_TargetAbilityEffectsToApply` is an imbue flag. */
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

/** The imbue part of the script's data: only imbue items, only the hero's own four abilities, by bar number. */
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
/** The fitted table the mod carries, packed: the new logit's (npm run qualifying writes it), else the older table. */
export const PLAIN_FIT_FILE = join(ROOT, 'data', 'fit-059.json');
const PAIRED_FIT_FILE = join(ROOT, 'data', 'fit-0510.json');
const fittedFile = (): string => (existsSync(PAIRED_FIT_FILE) ? PAIRED_FIT_FILE : PLAIN_FIT_FILE);
const VDATA = join(EXTRACTED, 'vdata', 'scripts', 'abilities.vdata');

/** The items a draft can deal or the grid can hold, with what the grid shows for each. */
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

/** The app's data files, whole. */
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
/** Hero id -> the round per pill of the hero's most common high-elo order (data/ability-orders.json, npm run abilities); {} before it is made. */
export function abilityOrders(): Record<string, number[]> {
  if (!existsSync(ORDERS)) return {};
  const heroes = JSON.parse(readFileSync(ORDERS, 'utf8')).heroes as Record<string, { rounds: number[] }>;
  return Object.fromEntries(Object.entries(heroes).map(([id, h]) => [id, h.rounds]));
}

/** Round that buys each pill (4 abilities x tier 1, 2, 3) in the app's standard order; null with no reliable order. */
export function pillRoundsOf(input: BrawlInput): number[] | null {
  const order = brawlAbilityOrder(input);
  const out: number[] = new Array(12).fill(0);
  let any = false;
  for (let round = 1; round <= 5; round++) {
    const panel = abilityPanelFor(order, input.hero, input.abilities, round);
    panel.slots.forEach((s, a) => {
      // tiers: [tier 3, tier 2, tier 1]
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

/** Hands out each item id's place in the shared id list the packed rows point into. */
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

/** The item, ability and hero fields the script reads, nothing else. */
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
    properties: Object.fromEntries(Object.entries(i.properties ?? {}).map(([k, p]) => [k, { value: p?.value }])),
  }));
  const sigClasses = new Set<string>(full.heroes.flatMap((h) => h.abilities));
  const abilities = full.abilities
    .filter((a) => sigClasses.has(a.class_name))
    .map((a) => ({
      id: a.id,
      class_name: a.class_name,
      name: a.name,
      description: a.description,
      properties: Object.fromEntries(
        Object.entries(a.properties ?? {})
          .filter(([, p]) => p && p.scale !== undefined && p.scale !== null)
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

/** Every hero's packed stats, and the enhanced rows pooled over all heroes (stored once). */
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
    images: imageIds(
      full.items.filter((i) => !i.disabled && i.item_tier >= 1),
      vdata,
    ),
    // the trained file's own version number is read by nothing in the mod and stays out of it
    model: existsSync(MODEL) ? { ...JSON.parse(readFileSync(MODEL, 'utf8')), version: undefined } : null,
    fitted: existsSync(fittedFile()) ? (JSON.parse(readFileSync(fittedFile(), 'utf8')).table as PackedFit) : null,
    orders: abilityOrders(),
  };
}
