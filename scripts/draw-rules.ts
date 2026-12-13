// data/draw-rules.json from the game's decompiled generic_data.vdata and heroes.vdata (npm run extract): the item
// draft's rare and enhanced chances, buckets, weights and counter weights, as numbers and ids only.
import type { DrawRound, DrawRules } from '../src/draft/draw.ts';
import type { Kv3 } from './kv3text.ts';

/** Players a side. Not in the game's files: every match in build/train/picks.jsonl.gz has 4 players per team. */
const TEAM_PLAYERS = 4;
/** Cards one player sees in a round: 3 sets of 3. */
const CARDS_PER_SET = 3;

type Obj = { [key: string]: Kv3 };
const obj = (v: Kv3 | undefined, what: string): Obj => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`draw rules: ${what} is missing`);
  return v as Obj;
};
const arr = (v: Kv3 | undefined, what: string): Kv3[] => {
  if (!Array.isArray(v)) throw new Error(`draw rules: ${what} is missing`);
  return v;
};
const tierOf = (v: Kv3 | undefined): number => {
  const m = /^EModTier_(\d+)$/.exec(String(v));
  if (!m) throw new Error(`draw rules: tier ${String(v)} does not read`);
  return Number(m[1]);
};
const weights = (v: Kv3 | undefined, what: string): Record<string, number> => Object.fromEntries(Object.entries(obj(v, what)).map(([k, x]) => [k, Number(x)]));
/** Expected count under weights over counts. */
const expected = (w: Record<string, number>): number => {
  const total = Object.values(w).reduce((a, x) => a + x, 0);
  return total ? Object.entries(w).reduce((a, [k, x]) => a + Number(k) * x, 0) / total : 0;
};
const PHASES = ['ECitadelItemGamePhase_EarlyGame', 'ECitadelItemGamePhase_MidGame', 'ECitadelItemGamePhase_LateGame'];

function roundsOf(sb: Obj, players: number): DrawRound[] {
  return arr(sb.m_vecItemDraftRoundsPerGameRound, 'm_vecItemDraftRoundsPerGameRound').map((rv, k) => {
    const r = obj(rv, `round ${k + 1}`);
    const sets = arr(r.m_vecItemDraftRounds, `round ${k + 1} sets`).map((sv) => {
      const s = obj(sv, 'set');
      return {
        normal: tierOf(s.m_eNormalModTier),
        rare: tierOf(s.m_eRareModTier),
        rareWeight: s.m_flRareWeight === undefined ? null : Number(s.m_flRareWeight),
      };
    });
    const rareCount = weights(r.m_chanceRare, `round ${k + 1} m_chanceRare`);
    const enhancedCount = weights(r.m_chanceEnhanced, `round ${k + 1} m_chanceEnhanced`);
    const setWeights = sets.some((s) => s.rareWeight !== null) ? sets.map((s) => s.rareWeight ?? 0) : sets.map(() => 1);
    const weightSum = setWeights.reduce((a, x) => a + x, 0);
    const setCards = players * CARDS_PER_SET;
    return {
      sets,
      rareCount,
      enhancedCount,
      rarePerCard: setWeights.map((w) => (weightSum ? (expected(rareCount) * w) / weightSum / setCards : 0)),
      enhancedPerCard: expected(enhancedCount) / (setCards * sets.length),
    };
  });
}

function bucketsOf(sb: Obj): DrawRules['buckets'] {
  const buckets: DrawRules['buckets'] = {};
  for (const [k, bv] of Object.entries(obj(sb.m_mapItemTierToItemDraftBuckets, 'm_mapItemTierToItemDraftBuckets'))) {
    const b = obj(bv, k);
    const shares = obj(b.m_mapBuckets, `${k} m_mapBuckets`);
    buckets[String(tierOf(k))] = {
      good: Number(shares.Good ?? 0),
      normal: Number(shares.Normal ?? 0),
      threshold: b.m_flGoodItemPickRateThreshold === undefined ? null : Number(b.m_flGoodItemPickRateThreshold),
    };
  }
  return buckets;
}

/**
 * The table. `items`: the app's item list (id, class_name, item_tier and the draftable test's fields); `heroIds`
 * comes from each hero's m_HeroID. An item is Good for a hero when its pick rate in any phase of the hero's
 * m_PopularItems is above its tier's threshold (the highest phase fit the 858 logged cards best: 335 Good cards
 * against 338 expected; early, mid or late alone fit worse).
 */
export function drawRules(generic: Kv3, heroes: Kv3, items: { id: number; class_name: string; item_tier: number }[], players = TEAM_PLAYERS): DrawRules {
  const sb = obj(obj(generic, 'generic data').m_StreetBrawl, 'm_StreetBrawl');
  const idOf = new Map(items.map((i) => [i.class_name, i.id]));
  const tierOfItem = new Map(items.map((i) => [i.id, i.item_tier]));
  const rounds = roundsOf(sb, players);
  const buckets = bucketsOf(sb);
  const hs = obj(heroes, 'heroes');
  const base = obj(hs.hero_base, 'hero_base');
  const weightsOf = (h: Obj): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const [cls, v] of Object.entries((h.m_mapItemDraftBucketing as Obj) ?? {})) {
      const id = idOf.get(cls);
      const w = Number((v as Obj)?.m_flWeight);
      if (id !== undefined && Number.isFinite(w) && w !== 1) out[String(id)] = w;
    }
    return out;
  };
  const shared = weightsOf(base);
  const counters: DrawRules['counters'] = {};
  const good: DrawRules['good'] = {};
  for (const [key, hv] of Object.entries(hs)) {
    if (!key.startsWith('hero_') || !hv || typeof hv !== 'object' || Array.isArray(hv)) continue;
    const h = hv as Obj;
    if (typeof h.m_HeroID !== 'number' || key === 'hero_base') continue;
    const id = String(h.m_HeroID);
    if (h.m_mapItemDraftBucketing && JSON.stringify(weightsOf(h)) !== JSON.stringify(shared))
      throw new Error(`draw rules: ${key} has its own item weights; the table keeps one set for every hero`);
    const cw = (h.m_mapItemDraftCounterWeights as Obj | undefined) ?? {};
    for (const [cls, v] of Object.entries(cw)) {
      const item = idOf.get(cls);
      if (item !== undefined) (counters[id] ??= {})[String(item)] = Number(v);
    }
    const phases = ((h.m_PopularItems as Obj | null)?.m_mapGeneratedItemPopularity as Obj | null) ?? null;
    if (!phases) continue;
    const top = new Map<number, number>();
    for (const ph of PHASES)
      for (const [cls, v] of Object.entries((phases[ph] as Obj) ?? {})) {
        const item = idOf.get(cls);
        const pct = Number((v as Obj)?.m_flPickPct);
        if (item !== undefined && Number.isFinite(pct)) top.set(item, Math.max(top.get(item) ?? 0, pct));
      }
    const list = [...top.entries()]
      .filter(([item, pct]) => {
        const t = buckets[String(tierOfItem.get(item))]?.threshold;
        return t !== null && t !== undefined && pct > t;
      })
      .map(([item]) => item)
      .sort((a, b) => a - b);
    if (list.length) good[id] = list;
  }
  return { players, rounds, buckets, weights: shared, counters, good };
}
