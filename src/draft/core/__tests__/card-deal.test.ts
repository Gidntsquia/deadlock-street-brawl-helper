import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawCtx, redrawSteps, seeded, type DrawCtx, type DrawRules } from '../card-deal.ts';
import { finish } from '../slices.ts';
import { LOGGED, sideOf } from './fixtures.ts';

const redraws = (...args: Parameters<typeof redrawSteps>) => finish(redrawSteps(...args));

const RULES: DrawRules = {
  players: 4,
  rounds: [
    {
      sets: [
        { normal: 4, rare: 5, rareWeight: null },
        { normal: 4, rare: 5, rareWeight: null },
        { normal: 4, rare: 5, rareWeight: null },
      ],
      rareCount: { '1': 1 },
      enhancedCount: { '1': 1 },
      rarePerCard: [0.2, 0.2, 0.2],
      enhancedPerCard: 0.1,
    },
  ],
  buckets: { '4': { good: 60, normal: 40, threshold: 5 }, '5': { good: 20, normal: 80, threshold: null } },
  weights: { '16': 0, '12': 0.4 },
  counters: { '900': { '15': 2 } },
  good: { '1': [1, 11] },
};
const ITEMS = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => ({ id, tier: 4 })).concat([11, 12, 13, 14, 15, 16].map((id) => ({ id, tier: 5 })));
const CTX: DrawCtx = { rules: RULES, items: ITEMS, hero: 1, enemies: [900] };
const share = (sets: { id: number }[][], id: number): number => sets.filter((s) => s[0].id === id).length / sets.length;

test('a re-roll keeps each slot rarity and enhanced state, and leaves out the replaced cards, owned items and items of weight 0', () => {
  const cards = [
    { id: 11, tier: 5, enhanced: true },
    { id: 2, tier: 4, enhanced: false },
    { id: 3, tier: 4, enhanced: true },
  ];
  const owned = [4, 13];
  const seen = new Set<number>();
  const deals = redraws(CTX, cards, owned, 2000, seeded(7));
  assert.equal(deals.length, 2000);
  for (const out of deals) {
    assert.deepEqual(
      out.map((c) => [c.tier, c.enhanced]),
      cards.map((c) => [c.tier, c.enhanced]),
    );
    for (const c of out) {
      assert.ok(!cards.some((x) => x.id === c.id) && !owned.includes(c.id) && c.id !== 16, `item ${c.id} dealt`);
      assert.equal(ITEMS.find((i) => i.id === c.id)?.tier, c.tier);
      seen.add(c.id);
    }
    assert.equal(new Set(out.map((c) => c.id)).size, 3);
  }
  assert.deepEqual(
    [...seen].filter((id) => id > 10).sort((a, b) => a - b),
    [12, 14, 15],
  );
});

test('a tier 4 slot draws a Good item by the bucket share; a tier 5 slot follows the weights and counter weights', () => {
  const n = 40000;
  const t4 = redraws(CTX, [{ id: 2, tier: 4, enhanced: false }], [], n, seeded(1));
  assert.ok(Math.abs(share(t4, 1) - 0.6) < 0.01, String(share(t4, 1)));
  const t5 = redraws(CTX, [{ id: 11, tier: 5, enhanced: false }], [], n, seeded(2));
  assert.ok(Math.abs(share(t5, 15) - 2 / 4.4) < 0.01, String(share(t5, 15)));
  const plain = redraws({ ...CTX, enemies: [] }, [{ id: 11, tier: 5, enhanced: false }], [], n, seeded(3));
  assert.ok(Math.abs(share(plain, 15) - 1 / 3.4) < 0.01, String(share(plain, 15)));
  const noGood = redraws(CTX, [{ id: 2, tier: 4, enhanced: false }], [1], n, seeded(4));
  assert.ok(Math.abs(share(noGood, 3) - 1 / 6) < 0.01, String(share(noGood, 3)));
});

test('a deal never repeats a card within a set, and a pool too small for the set deals nothing', () => {
  const slot = (id: number) => ({ id, tier: 5, enhanced: false });
  const deals = redraws(CTX, [slot(14), slot(14), slot(14)], [], 500, seeded(3));
  assert.equal(deals.length, 500);
  for (const out of deals) {
    assert.equal(new Set(out.map((c) => c.id)).size, 3);
    assert.ok(out.every((c) => c.id !== 14 && c.id !== 16));
  }
  assert.deepEqual(redraws(CTX, [slot(11), slot(12), slot(13)], [], 1, seeded(3)), []);
});

test('the same seed deals the same sets, and another seed does not', () => {
  const cards = [
    { id: 2, tier: 4, enhanced: false },
    { id: 11, tier: 5, enhanced: false },
  ];
  assert.deepEqual(redraws(CTX, cards, [], 50, seeded(9)), redraws(CTX, cards, [], 50, seeded(9)));
  assert.notDeepEqual(redraws(CTX, cards, [], 50, seeded(9)), redraws(CTX, cards, [], 50, seeded(10)));
});

test("the shipped rules deal a real hero's set from scored items of the slot's tier", () => {
  const { input } = sideOf(LOGGED[0].hero);
  const ctx = drawCtx(input, LOGGED[0].enemies);
  const tier = new Map(ctx.items.map((i) => [i.id, i.tier]));
  const held = ctx.items.filter((i) => i.tier === 2).slice(0, 3);
  const deals = redraws(
    ctx,
    held.map((i) => ({ ...i, enhanced: false })),
    [],
    200,
    seeded(5),
  );
  assert.equal(deals.length, 200);
  for (const set of deals) for (const c of set) assert.equal(tier.get(c.id), 2);
});
