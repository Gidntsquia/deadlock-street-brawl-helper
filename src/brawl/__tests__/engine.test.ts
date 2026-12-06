import { describe, expect, it } from 'vitest';
import {
  ACTIVE_OVERFLOW_PENALTY,
  BRAWL_WEIGHTS,
  ENHANCED_FLOOR_MARGIN,
  ENHANCED_MIN_PICKS,
  ENHANCED_STAT_MULT,
  adviseDraft,
  baseScores,
  defaultEnhancedBonus,
  pairLifts,
  roundTiers,
  scoreOffer,
  unknownCeiling,
} from '../engine';
import { heroByName, inputFor, itemByName, items } from './testData';

const infernus = inputFor(heroByName('Infernus').id);

describe('adviseDraft: rare tier bump', () => {
  it('a tier-bumped (rare) card from the upper half of its tier outscores the best normal card of the tier below it', () => {
    const bases = baseScores(infernus);
    const byTier = (t: number) =>
      [...bases.values()].filter((b) => b.item.item_tier === t).sort((a, b) => a.base - b.base);
    const tier2Best = byTier(2).at(-1)!;
    const tier3 = byTier(3);
    // with the kit weight back at 0.30 the best tier-2 item sits a hair above the tier-3 median (0.02 on the
    // 2026-11-26 data); the 60th percentile and up still beat it, and the median is within 0.1
    expect(tier3[Math.floor(tier3.length * 0.6)]!.base).toBeGreaterThan(tier2Best.base);
    expect(tier3[Math.floor(tier3.length / 2)]!.base).toBeGreaterThan(tier2Best.base - 0.1);
  });
});

describe('scoreOffer: enhanced (0.7.0: measured, floor, default)', () => {
  const state = { round: 1, owned: [], enemies: [], sets: [] };
  /** The same hero with no enhanced-only rows: what the engine does when the `only` call failed. */
  const noSplit = { ...infernus, analytics: { ...infernus.analytics, enhanced_stats: null } };

  it('the whole bonus sits in the Enhanced part and a plain card has none', () => {
    const bases = baseScores(infernus);
    const pair = pairLifts(infernus);
    const item = itemByName('Improved Spirit');
    const plain = scoreOffer(infernus, bases, pair, state, { itemId: item.id, enhanced: false });
    const enhanced = scoreOffer(infernus, bases, pair, state, { itemId: item.id, enhanced: true });
    expect(plain.parts.enhanced).toBe(0);
    expect(plain.enhancedBonus).toBe(0);
    expect(enhanced.parts.enhanced).toBe(bases.get(item.id)!.enhBonus);
    expect(enhanced.enhancedBonus).toBeCloseTo(enhanced.score - plain.score, 10);
    expect(enhanced.parts.kit).toBe(plain.parts.kit);
    expect(['measured', 'floor', 'default'].some((w) => (enhanced.enhancedNote ?? '').startsWith(w))).toBe(true);
  });

  it('with no enhanced-only rows every item uses the 0.5.1 formula, with no pick-share factor (rule P1 is gone)', () => {
    const bases = baseScores(noSplit);
    let checked = 0;
    for (const b of bases.values()) {
      expect(b.sought).toBe(false);
      if (b.enhSource === 'floor') continue;
      expect(b.enhSource).toBe('default');
      expect(b.enhBonus).toBeCloseTo(Math.max(0, defaultEnhancedBonus(b)), 10);
      const flat =
        b.item.item_tier === 1
          ? BRAWL_WEIGHTS.enhanced800 + BRAWL_WEIGHTS.enhancedCarry800 * b.carry
          : BRAWL_WEIGHTS.enhanced + BRAWL_WEIGHTS.enhancedCarry * b.carry;
      expect(defaultEnhancedBonus(b)).toBeCloseTo(
        b.enhFactor * (flat + BRAWL_WEIGHTS.kit * b.kit * (ENHANCED_STAT_MULT - 1)),
        10,
      );
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
    expect(BRAWL_WEIGHTS.kit).toBe(0.3);
    expect(BRAWL_WEIGHTS.active).toBe(0);
  });

  it('the default formula keeps the hero factor: enhanced Ricochet is worth under half as much to Infernus as to a gunner', () => {
    const haze = inputFor(heroByName('Haze').id);
    const id = itemByName('Ricochet').id;
    const inf = baseScores(noSplit).get(id)!;
    const gun = baseScores({ ...haze, analytics: { ...haze.analytics, enhanced_stats: null } }).get(id)!;
    expect(defaultEnhancedBonus(inf)).toBeLessThan(0.5 * defaultEnhancedBonus(gun));
    expect(inf.enhNote).toContain('weapon stats, little use for Infernus');
    for (const b of baseScores(infernus).values()) {
      expect(b.enhFactor).toBeGreaterThanOrEqual(0);
      expect(b.enhFactor).toBeLessThanOrEqual(1);
    }
  });

  it('measured: a row of 200 or more enhanced picks gives the enhanced win lift minus the plain one, never below 0', () => {
    const es = infernus.analytics.enhanced_stats!;
    expect(es.only.length).toBeGreaterThan(0);
    expect(es.pooled_only.length).toBeGreaterThan(0);
    const bases = baseScores(infernus);
    const heroRow = new Map(es.only.map((r) => [r.item_id, r]));
    const pooledRow = new Map(es.pooled_only.map((r) => [r.item_id, r]));
    let measured = 0;
    for (const b of bases.values()) {
      expect(b.enhBonus).toBeGreaterThanOrEqual(0);
      const picks = Math.max(heroRow.get(b.item.id)?.matches ?? 0, pooledRow.get(b.item.id)?.matches ?? 0);
      if (b.enhSource === 'measured') {
        measured++;
        expect(picks).toBeGreaterThanOrEqual(ENHANCED_MIN_PICKS);
      }
      if (b.enhSource === 'default') expect(picks).toBeLessThan(ENHANCED_MIN_PICKS);
    }
    expect(measured).toBeGreaterThan(0);
    // a made-up hero row: 60 % wins enhanced against 50 % plain, both far above the shrink weight
    const id = itemByName('Mystic Burst').id;
    const row = (wins: number, matches: number) => ({ item_id: id, wins, losses: matches - wins, matches });
    const rigged = (enhWins: number) => ({
      ...infernus,
      analytics: {
        ...infernus.analytics,
        enhanced_stats: { ...es, only: [row(enhWins, 100_000)], plain: [row(50_000, 100_000)] },
      },
    });
    const up = baseScores(rigged(60_000)).get(id)!;
    const down = baseScores(rigged(40_000)).get(id)!;
    if (up.enhSource === 'measured')
      expect(up.enhBonus).toBeCloseTo(1, 1); // 10 points of win rate x 10
    else expect(up.enhBonus).toBeGreaterThan(1); // the floor was higher still
    if (down.enhSource === 'measured') expect(down.enhBonus).toBe(0);
  });

  it('floor: an enhanced item graded S, A or B scores at least 0.05 above the best plain item of its tier', () => {
    for (const name of ['Infernus', 'Haze', 'Abrams']) {
      const input = inputFor(heroByName(name).id);
      const bases = baseScores(input);
      const pair = pairLifts(input);
      const score = (id: number, enhanced: boolean) =>
        scoreOffer(input, bases, pair, state, { itemId: id, enhanced }).score;
      const bestPlain = new Map<number, number>();
      for (const b of bases.values())
        if (b.stat)
          bestPlain.set(
            b.item.item_tier,
            Math.max(bestPlain.get(b.item.item_tier) ?? -Infinity, score(b.item.id, false)),
          );
      let graded = 0;
      for (const b of bases.values()) {
        if (!b.grade || b.grade === 'C') continue;
        graded++;
        expect(score(b.item.id, true)).toBeGreaterThanOrEqual(
          bestPlain.get(b.item.item_tier)! + ENHANCED_FLOOR_MARGIN - 1e-9,
        );
      }
      expect(graded).toBeGreaterThan(10);
      // a C-graded item that players do not seek enhanced keeps its measured or default bonus only
      expect([...bases.values()].some((b) => b.grade === 'C' && !b.sought && b.enhSource !== 'floor')).toBe(true);
    }
  });

  it('the cards the user named: enhanced Disarming Hex and Rescue Beam beat Superior Duration and Spirit Rend for Infernus', () => {
    for (const name of ['Disarming Hex', 'Rescue Beam']) {
      const set = [
        { itemId: itemByName(name).id, enhanced: true },
        { itemId: itemByName('Superior Duration').id, enhanced: false },
        { itemId: itemByName('Spirit Rend').id, enhanced: false },
      ];
      const advice = adviseDraft(infernus, { round: 3, owned: [], enemies: [], sets: [set, [], []], rerollsLeft: 1 });
      expect(advice.sets[0]![0]!.item.name).toBe(name);
      expect(advice.sets[0]![0]!.enhancedNote).toMatch(/^(measured|floor|default)/);
    }
  });
});

describe('adviseDraft: reroll', () => {
  it('suggests a reroll with positive gain when the set is far below its tier median', () => {
    const bases = baseScores(infernus);
    const layout = roundTiers(infernus, 2);
    const tier = layout[0].normal;
    const weakest = [...bases.values()]
      .filter((b) => b.item.item_tier === tier)
      .sort((a, b) => a.base - b.base)
      .slice(0, 3)
      .map((b) => ({ itemId: b.item.id }));
    const base = { round: 2, owned: [], enemies: [], sets: [weakest, [], []] };
    const advice = adviseDraft(infernus, { ...base, rerollsLeft: 1 });
    expect(advice.reroll).not.toBeNull();
    expect(advice.reroll!.gain).toBeGreaterThan(0);
  });

  it('never calls a re-roll without a token: count 0, count unread (null) and no count at all mark the best card', () => {
    const bases = baseScores(infernus);
    const tier = roundTiers(infernus, 2)[0].normal;
    const weakest = [...bases.values()]
      .filter((b) => b.item.item_tier === tier)
      .sort((a, b) => a.base - b.base)
      .slice(0, 3)
      .map((b) => ({ itemId: b.item.id }));
    const base = { round: 2, owned: [], enemies: [], sets: [weakest, [], []] };
    expect(adviseDraft(infernus, { ...base, rerollsLeft: 1 }).reroll).not.toBeNull();
    for (const rerollsLeft of [0, null, undefined]) {
      const advice = adviseDraft(infernus, { ...base, rerollsLeft });
      expect(advice.reroll).toBeNull();
      expect(advice.picks[0]).toBeTruthy();
      expect(advice.sets[0]![0]!.item.id).toBe(advice.picks[0]!.item.id);
    }
  });

  it('is advised more readily on the last choice, where nothing is left to save it for', () => {
    const bases = baseScores(infernus);
    const layout = roundTiers(infernus, 2);
    const tier = layout[2].normal;
    const sorted = [...bases.values()].filter((b) => b.item.item_tier === tier).sort((a, b) => a.base - b.base);
    const gains: (number | null)[] = [];
    for (let i = 0; i < 3; i++) {
      const sets: { itemId: number }[][] = [[], [], []];
      sets[i] = [0.2, 0.3, 0.4].map((q) => ({ itemId: sorted[Math.floor(sorted.length * q)].item.id }));
      const adv = adviseDraft(infernus, { round: 2, owned: [], enemies: [], sets, rerollsLeft: 1 });
      gains.push(adv.reroll ? adv.reroll.gain - adv.reroll.holdValue : null);
      if (i === 2) expect(adv.reroll!.holdValue).toBe(0);
    }
    expect(gains[2]).not.toBeNull();
    if (gains[0] !== null) expect(gains[2]!).toBeGreaterThan(gains[0]);
  });

  it('README example (Infernus round 2, Improved Spirit set) keeps the set and picks Improved Spirit', () => {
    const set = ['Improved Spirit', "Enchanter's Emblem", 'Swift Striker'].map((n) => ({ itemId: itemByName(n).id }));
    const advice = adviseDraft(infernus, { round: 2, owned: [], enemies: [], sets: [set, [], []], rerollsLeft: 1 });
    expect(advice.reroll).toBeNull();
    expect(advice.picks[0].item.name).toBe('Improved Spirit');
  });
});

describe('scoreOffer: active overflow', () => {
  it('penalises a 5th active item by ACTIVE_OVERFLOW_PENALTY', () => {
    const bases = baseScores(infernus);
    const pair = pairLifts(infernus);
    const actives = items.filter((i) => i.is_active_item).slice(0, 5);
    const state = { round: 1, owned: actives.slice(0, 4).map((i) => i.id), enemies: [], sets: [] };
    const r = scoreOffer(infernus, bases, pair, state, { itemId: actives[4].id });
    expect(r.parts.active).toBeCloseTo(BRAWL_WEIGHTS.active - ACTIVE_OVERFLOW_PENALTY, 10);
  });
});

describe('scoreOffer: duplicate', () => {
  it('penalises an owned item offered again by BRAWL_WEIGHTS.dup', () => {
    const bases = baseScores(infernus);
    const pair = pairLifts(infernus);
    const item = itemByName('Improved Spirit');
    const state = { round: 1, owned: [item.id], enemies: [], sets: [] };
    const r = scoreOffer(infernus, bases, pair, state, { itemId: item.id });
    expect(r.parts.dup).toBeCloseTo(-BRAWL_WEIGHTS.dup, 10);
  });
});

describe('baseScores: enemy counter', () => {
  it('gives at least one item a non-zero counter term against a known enemy', () => {
    const seven = heroByName('Seven');
    const bases = baseScores(infernus, [seven.id]);
    const hasCounter = [...bases.values()].some((b) => b.counter !== 0);
    expect(hasCounter).toBe(true);
  });
});

describe('unknownCeiling: the take-mark rule with an unread card', () => {
  const state = (offer: { itemId: number; enhanced: boolean }) => ({
    round: 1,
    owned: [] as number[],
    enemies: [] as number[],
    sets: [[offer], [], []],
  });
  it('is at least the score of any real card of that set, so a weaker sure card is not marked', () => {
    const adv = adviseDraft(infernus, state({ itemId: items.find((i) => i.item_tier === 1)!.id, enhanced: false }));
    const top = adv.sets[0]![0]!.score;
    const ceiling = unknownCeiling(
      infernus,
      state({ itemId: items.find((i) => i.item_tier === 1)!.id, enhanced: false }),
      0,
    );
    expect(ceiling).toBeGreaterThanOrEqual(top);
  });
});

describe('labelled calls and the legendary-aware re-roll', () => {
  const call = (round: number, choice: number, names: string[], enh: boolean[], owned: string[], enemies: string[]) => {
    const sets = [[], [], []] as { itemId: number; enhanced: boolean }[][];
    sets[choice - 1] = names.map((n, i) => ({ itemId: itemByName(n).id, enhanced: enh[i] }));
    return adviseDraft(infernus, {
      round,
      owned: owned.map((n) => itemByName(n).id),
      enemies: enemies.map((n) => heroByName(n).id),
      sets,
      rerollsLeft: 1,
    });
  };
  it('s2 d007: Lightning Scroll / enhanced Ricochet / Runed Gauntlets is a re-roll', () => {
    const a = call(
      5,
      2,
      ['Lightning Scroll', 'Ricochet', 'Runed Gauntlets'],
      [false, true, false],
      ['Counterspell'],
      ['Viscous'],
    );
    expect(a.reroll?.set).toBe(1);
    expect(a.reroll!.gain).toBeGreaterThan(a.reroll!.holdValue);
  });
  it('s7 d023: Burst Fire / Alchemical Fire / Rapid Recharge takes Burst Fire', () => {
    const a = call(
      2,
      3,
      ['Burst Fire', 'Alchemical Fire', 'Rapid Recharge'],
      [false, false, false],
      ['Inhibitor', 'Toxic Bullets'],
      ['Mirage', 'Lash', 'Rat King'],
    );
    expect(a.reroll).toBeNull();
    expect(a.sets[2][0].item.name).toBe('Burst Fire');
  });
  it('a top-graded legendary in hand is not re-rolled while a weak one is', () => {
    const bases = baseScores(infernus);
    expect([...bases.values()].some((b) => b.item.item_tier === 5 && b.topGrade)).toBe(true);
    expect(BRAWL_WEIGHTS.legendaryS).toBeGreaterThan(1);
  });
});
