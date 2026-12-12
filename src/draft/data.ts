import type { PackedFit } from './core.ts';
import type { ModelFile } from './model.ts';
// The data the draft script carries: every hero's Street Brawl numbers cut down to the fields the app's engine reads.
// `inputFor` turns one hero's packed rows back into the objects `adviseDraft` takes.
import type { BrawlInput } from '@app/src/brawl/types';

/** Rows of `{item_id, wins, matches}` as one flat list: index into `SlimData.ids`, wins, matches. */
export type Packed = number[];

export interface SlimHeroStats {
  /** item_stats */
  is: Packed;
  /** permutation_stats of two items: index a, index b, wins, matches */
  pm: number[];
  /** vs: enemy hero id -> rows */
  vs: Record<string, Packed>;
  /** enhanced_stats.only / .plain; null when the hero file has no enhanced_stats */
  eo: Packed | null;
  ep: Packed | null;
  /** Round (1-5) that buys each pill in the app's standard order: 4 abilities in bar order x tier 1, 2, 3; null: no reliable order. */
  pills: number[] | null;
}

/** One owned-grid entry: what the grid shows for an item. */
export interface ClassRow {
  id: number;
  /** `m_strCSSClass` from the local abilities.vdata; '' when the item has none (the grid then shows `item_passive`). */
  cls: string;
  /** weapon | vitality | spirit */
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
  /** tier-list.json: hero_games and the items rows, packed */
  tierGames: number;
  tierItems: Packed;
  /** enhanced_stats.pooled_only / .pooled_plain: the same rows in every hero file, stored once */
  po: Packed | null;
  pp: Packed | null;
  stats: Record<string, SlimHeroStats>;
  classes: ClassRow[];
  /** Imbue items: hero id -> item id -> flat `[bar number 1-4, matches, wins, ...]`, from data/imbue.json. */
  imbue: Record<string, Record<string, number[]>>;
  /** Every imbue item id (the local abilities.vdata flag), and those that cannot go on ability 4. */
  imbueItems: number[];
  imbueNonUlt: number[];
  /** Picture key -> item ids (abilities.vdata m_strAbilityImage), to name a card's bonus item from its picture. */
  images: Record<string, number[]>;
  /** The build-fit model (data/model.json), null before it is trained. */
  model: ModelFile | null;
  /** The fitted table, packed (0.5.10: data/fit-0510.json; 0.5.9: data/fit-059.json); null: the cards are ordered as 0.5.8 did. */
  fitted: PackedFit | null;
  /**
   * 0.5.13: hero id -> the round (1 to 5) that buys each pill in the hero's most common high-elo order (4 abilities in
   * bar order x tier 1, 2, 3), from data/ability-orders.json; a hero without an entry keeps the model's marking.
   */
  orders?: Record<string, number[]>;
}

export function unpack(ids: number[], p: Packed): { item_id: number; wins: number; matches: number }[] {
  const out: { item_id: number; wins: number; matches: number }[] = [];
  for (let i = 0; i + 2 < p.length; i += 3) out.push({ item_id: ids[p[i]], wins: p[i + 1], matches: p[i + 2] });
  return out;
}

let last: { id: number; input: BrawlInput } | null = null;

/** The engine input of one hero, or null when the hero or its numbers are not in the data. The last hero is kept. */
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

/** tier-list.json in the shape `itemTiers` takes. */
export function tierData(data: SlimData): { hero_games: number; items: { item_id: number; wins: number; matches: number }[] } {
  return { hero_games: data.tierGames, items: unpack(data.ids, data.tierItems) };
}
