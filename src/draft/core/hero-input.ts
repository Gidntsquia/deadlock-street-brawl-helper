import type { ModelFile } from './sequence-model.ts';
import type { BrawlInput } from '@app/src/brawl/types';
import type { PackedFit } from './fit-table.ts';
import type { PackedSe } from './win-se.ts';
import type { PackedWin } from './win-table.ts';

export type Packed = number[];

export interface SlimHeroStats {
  is: Packed;
  pm: number[];
  vs: Record<string, Packed>;
  eo: Packed | null;
  ep: Packed | null;
  pills: number[] | null;
}

export interface ClassRow {
  id: number;
  cls: string;
  type: string;
  tier: number;
  active: boolean;
}

export interface SlimData {
  version: string;
  ids: number[];
  items: unknown[];
  heroes: { id: number; name: string; abilities: string[]; standard_level_up_upgrades: Record<string, number> }[];
  abilities: unknown[];
  config: unknown;
  tierGames: number;
  tierItems: Packed;
  po: Packed | null;
  pp: Packed | null;
  stats: Record<string, SlimHeroStats>;
  classes: ClassRow[];
  imbue: Record<string, Record<string, number[]>>;
  imbueItems: number[];
  imbueNonUlt: number[];
  model: ModelFile | null;
  win: PackedWin | null;
  se: PackedSe | null;
  fit: PackedFit | null;
  orders?: Record<string, number[]>;
}

function unpack(ids: number[], p: Packed): { item_id: number; wins: number; matches: number }[] {
  const out: { item_id: number; wins: number; matches: number }[] = [];
  for (let i = 0; i + 2 < p.length; i += 3) out.push({ item_id: ids[p[i]], wins: p[i + 1], matches: p[i + 2] });
  return out;
}

let last: { id: number; input: BrawlInput } | null = null;

export function inputFor(data: SlimData, heroId: number): BrawlInput | null {
  if (last && last.id === heroId) return last.input;
  const hero = data.heroes.find((h) => h.id === heroId);
  const st = data.stats[String(heroId)];
  if (!hero || !st) return null;
  const vs: Record<string, { item_id: number; wins: number; matches: number }[]> = {};
  for (const e of Object.keys(st.vs)) vs[e] = unpack(data.ids, st.vs[e]);
  const pm: { item_ids: number[]; wins: number; matches: number }[] = [];
  for (let i = 0; i + 3 < st.pm.length; i += 4) pm.push({ item_ids: [data.ids[st.pm[i]], data.ids[st.pm[i + 1]]], wins: st.pm[i + 2], matches: st.pm[i + 3] });
  const analytics = {
    hero_id: heroId,
    game_mode: 'street_brawl',
    item_stats: unpack(data.ids, st.is),
    permutation_stats: pm,
    vs,
    enhanced_stats:
      st.eo || st.ep || data.po || data.pp
        ? {
            only: unpack(data.ids, st.eo ?? []),
            plain: unpack(data.ids, st.ep ?? []),
            pooled_only: unpack(data.ids, data.po ?? []),
            pooled_plain: unpack(data.ids, data.pp ?? []),
          }
        : null,
  };
  const input = { hero, abilities: data.abilities, items: data.items, analytics, config: data.config } as unknown as BrawlInput;
  last = { id: heroId, input };
  return input;
}

interface TierData {
  hero_games: number;
  items: { item_id: number; wins: number; matches: number }[];
}
const tiers = new WeakMap<SlimData, TierData>();

export function tierData(data: SlimData): TierData {
  let made = tiers.get(data);
  if (!made) tiers.set(data, (made = { hero_games: data.tierGames, items: unpack(data.ids, data.tierItems) }));
  return made;
}
