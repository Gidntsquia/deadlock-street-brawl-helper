import assert from 'node:assert/strict';
import { test } from 'node:test';
import { packFit, PAIRED_FIT_INPUTS, fitCardsOf, scoreSet, unpackFit } from '../../../src/draft/core/fit-table.ts';
import { type Fitted, type Reads, ROW_KEYS, type Ruled, type RuledPlate } from '../../../src/draft/core/types.ts';
import { FIT_INPUTS, type FitCard, type ItemInfo } from '../../../src/draft/core/fit-table.ts';
import { tiedTop } from '../fit.ts';
import { fitX } from '../fit-pairs.ts';
import { trainable, xSetOf, type XSet } from '../fit-sets.ts';
import { y1Of } from '../fit-tables.ts';
import { rng, type GameFacts, type SetRow } from '../sets.ts';

function must<T>(x: T | null | undefined): T {
  assert.ok(x !== null && x !== undefined);
  return x;
}

const zero = (): number[] => new Array<number>(FIT_INPUTS).fill(0);
const fit = (sets: XSet[], l2: number, inputs = FIT_INPUTS): ReturnType<typeof fitX> => fitX(sets, { l2, inputs, pairs: false });
const card = (key: string, x: Partial<Record<number, number>> = {}): XSet['cards'][number] => {
  const v = zero();
  for (const [j, val] of Object.entries(x)) v[Number(j)] = val as number;
  return { key, inputs: v, pairs: [] };
};
const set = (m: number, hero: number, keys: string[], kept: number): XSet => ({ m, hero, cards: keys.map((k) => card(k)), kept });

test('made-up sets where one card is always kept: that card ranks first, on its hero and on a hero that never saw it', () => {
  const sets: XSet[] = [];
  for (let m = 1; m <= 40; m++) {
    sets.push(set(m, 1, ['10:0', '20:0', '30:0'], 1));
    sets.push(set(m, 1, ['20:0', '40:0', '50:0'], 0));
    sets.push(set(m, 2, ['30:0', '40:0', '50:0'], 0));
  }
  for (const l2 of [0.1, 0.5, 2]) {
    const m = fit(sets, l2);
    assert.ok(m.converged || m.iterations > 0);
    const s = scoreSet(m, 1, [card('50:0'), card('10:0'), card('20:0')]);
    assert.equal(s.utility.indexOf(Math.max(...s.utility)), 2, `L2 ${l2}`);
    assert.ok(s.share[2] > 0.5);
    assert.ok(Math.abs(s.share.reduce((a, b) => a + b, 0) - 1) < 1e-9);
    const other = scoreSet(m, 3, [card('50:0'), card('10:0'), card('20:0')]);
    assert.equal(other.utility.indexOf(Math.max(...other.utility)), 2);
    assert.ok(m.card['20:0'] > 0 && m.heroCard['1|20:0'] > 0);
    assert.equal(m.heroCard['3|20:0'], undefined);
    assert.equal(y1Of(m, sets), 100);
  }
  assert.ok(Math.abs(fit(sets, 2).heroCard['1|20:0']) < Math.abs(fit(sets, 0.1).heroCard['1|20:0']));
});

test('an enhanced copy is a card of its own, and the strength on the hero outweighs the strength across heroes', () => {
  const sets: XSet[] = [];
  for (let m = 1; m <= 60; m++) {
    sets.push(set(m, 1, ['10:1', '20:0', '30:0'], 0));
    sets.push(set(m, 1, ['10:0', '20:0', '30:0'], 1));
    for (const h of [2, 3, 4]) sets.push(set(m, h, ['20:0', '30:0', '40:0'], 1));
  }
  const m = fit(sets, 0.5);
  const u = (hero: number, keys: string[]): number[] =>
    scoreSet(
      m,
      hero,
      keys.map((k) => card(k)),
    ).utility;
  const a = u(1, ['10:1', '10:0', '20:0']);
  assert.ok(a[0] > a[2] && a[2] > a[1]);
  const mine = u(1, ['20:0', '30:0']);
  const theirs = u(5, ['20:0', '30:0']);
  assert.ok(mine[0] > mine[1]);
  assert.ok(theirs[1] > theirs[0]);
});

test('a context input that decides the kept card gets the weight; the per-card fit has no context', () => {
  const r = rng(5);
  const sets: XSet[] = [];
  for (let m = 1; m <= 600; m++) {
    const xs = [r(), r(), r()];
    sets.push({ m, hero: 1, cards: xs.map((x, k) => card(`${k + 1}:0`, { 0: x })), kept: xs.indexOf(Math.max(...xs)) });
  }
  const full = fit(sets, 0.5);
  assert.ok(y1Of(full, sets) > 95, String(y1Of(full, sets)));
  assert.equal(full.weights.indexOf(Math.max(...full.weights.map(Math.abs))), 0);
  assert.ok(full.weights[0] > 1);
  const per = fit(sets, 0.5, 0);
  assert.equal(per.weights.length, 0);
  assert.ok(y1Of(per, sets) < 45, String(y1Of(per, sets)));
  assert.equal(full.sd[1], 0);
  assert.equal(scoreSet(full, 1, [card('1:0', { 1: 9 }), card('1:0')]).utility[0], scoreSet(full, 1, [card('1:0', { 1: 9 }), card('1:0')]).utility[1]);
});

const info: ItemInfo = (id) => (id >= 100 ? { tier: Math.floor(id / 100), slot: id % 2 ? 'weapon' : 'spirit' } : null);
const nums = (v: Partial<Record<(typeof ROW_KEYS)[number], number>>): RuledPlate['nums'] =>
  ({ ...Object.fromEntries(ROW_KEYS.map((k) => [k, 0])), ...v }) as RuledPlate['nums'];
const baseCall = (ids: (number | null)[], opts: { enhanced?: boolean[]; nums?: RuledPlate['nums'][] } = {}): Ruled => ({
  plates: ids.map((id, k) => ({
    slot: k + 1,
    name: `card ${id}`,
    itemId: id,
    score: 3 - k,
    enhanced: opts.enhanced?.[k] ?? false,
    nums: opts.nums ? opts.nums[k] : nums({}),
    rows: [`row of ${id}`],
    lead: [],
    notes: [],
    grade: 'B',
    bonus: null,
    bonusCounted: false,
  })),
  take: 1,
  tie: 0,
});
const reads = (over: Partial<Reads> = {}): Reads => ({
  hero: 1,
  enemies: [],
  cards: [],
  round: 2,
  choice: 1,
  rerolls: 1,
  owned: [],
  ownedEnhanced: [],
  seq: [],
  ...over,
});

const ROW = (k: (typeof ROW_KEYS)[number]): number => ROW_KEYS.indexOf(k);
const TIER_ROUND = (tier: number, round: number): number => ROW_KEYS.length + (tier - 1) * 5 + round - 1;
const TIER_REROLLS = (tier: number, left: number): number => ROW_KEYS.length + 20 + (tier - 1) * 3 + left;
const OWNED_IN_CATEGORY = ROW_KEYS.length + 32;
const dealt = (n: number): Reads['cards'] => Array.from({ length: n }, (_, k) => ({ name: `card ${k + 1}` })) as unknown as Reads['cards'];
const set_ = (x: FitCard): Record<number, number> =>
  Object.fromEntries(
    x.inputs
      .slice(0, FIT_INPUTS)
      .map((v, j) => [j, v] as const)
      .filter(([, v]) => v !== 0),
  );

test("a card's inputs: the rule score's rows as numbers, tier by round, tier by re-rolls left, owned items in its category", () => {
  const c = baseCall([101, 202, 303], { enhanced: [false, true, false], nums: [nums({ winLift: 0.4, fit: 0.1 }), nums({ tier: 1 }), nums({ beats: 0.25 })] });
  const cards = fitCardsOf(reads({ cards: dealt(3), round: 3, rerolls: 5, owned: [101, 103, 104, 7] }), c, info) as FitCard[];
  assert.deepEqual(
    cards.map((x) => x.key),
    ['101:0', '202:1', '303:0'],
  );
  assert.deepEqual(set_(cards[0]), { [ROW('winLift')]: 0.4, [ROW('fit')]: 0.1, [TIER_ROUND(1, 3)]: 1, [TIER_REROLLS(1, 2)]: 1, [OWNED_IN_CATEGORY]: 2 });
  assert.deepEqual(set_(cards[1]), { [ROW('tier')]: 1, [TIER_ROUND(2, 3)]: 1, [TIER_REROLLS(2, 2)]: 1, [OWNED_IN_CATEGORY]: 1 });
  assert.equal(set_(cards[2])[ROW('beats')], 0.25);
  assert.equal(set_(must(fitCardsOf(reads({ cards: dealt(3), rerolls: null }), c, info))[0])[TIER_REROLLS(1, 0)], 1);
  assert.equal(FIT_INPUTS, OWNED_IN_CATEGORY + 1);
  assert.equal(fitCardsOf(reads({ cards: dealt(3) }), baseCall([101, null, 303]), info), null);
  assert.equal(fitCardsOf(reads({ cards: dealt(3) }), baseCall([101, 202, 303], { nums: [nums({}), null, nums({})] }), info), null);
  assert.equal(fitCardsOf(reads({ cards: dealt(1) }), baseCall([101]), info)?.length, 1);
});

test('the cards that tie for first are those within a cent of the best', () => {
  assert.deepEqual(tiedTop([1.204, 1.2, 0.5]), [0, 1]);
  assert.deepEqual(tiedTop([1.21, 1.2, 0.5]), [0]);
});

test('a replay set as the fit reads it: the kept card by its place among the cards; a set with no kept card or one card is not fitted on', () => {
  const g: GameFacts = { name: (id) => `card ${id}`, draftable: () => true, bar: () => [], rerollsPerRound: [1, 1, 1, 1, 1] };
  const row: SetRow = {
    m: 9,
    p: 0,
    hero: 4,
    won: true,
    round: 1,
    choice: 1,
    rerolls: 1,
    enemies: [],
    owned: [],
    ownedEnhanced: [],
    seq: [],
    cards: [101, 202, 303].map((id) => ({ id, enhanced: false })),
    kept: 303,
    rer: 'no',
    s: 1,
  };
  const ruled = (r: Reads): Ruled => baseCall(r.cards.map((c) => Number(c.name.slice(5))));
  assert.deepEqual(
    [must(xSetOf(row, g, ruled, info))].map((x) => [x.m, x.hero, x.kept, x.cards.map((c) => c.key)]),
    [[9, 4, 2, ['101:0', '202:0', '303:0']]],
  );
  assert.equal(must(xSetOf({ ...row, kept: null }, g, ruled, info)).kept, -1);
  assert.equal(trainable([must(xSetOf({ ...row, kept: null }, g, ruled, info))]).length, 0);
  assert.equal(trainable([must(xSetOf({ ...row, cards: [{ id: 303, enhanced: false }], kept: 303 }, g, ruled, info))]).length, 0);
  assert.equal(
    xSetOf(row, g, () => null, info),
    null,
  );
});

test('two more inputs against the best other card, pair terms for the enemy team and owned items, and the packed table reads back the same', () => {
  const three = dealt(3);
  const r = reads({ cards: three, enemies: [7, 8], owned: [105] });
  const a = baseCall([101, 202, 303]);
  const cards = fitCardsOf(r, a, info) as FitCard[];
  assert.equal(cards[0].inputs.length, PAIRED_FIT_INPUTS);
  assert.deepEqual(
    cards.map((c) => c.inputs.slice(FIT_INPUTS, FIT_INPUTS + 2)),
    [
      [-2, 1],
      [-1, -1],
      [1, -2],
    ],
  );
  assert.deepEqual(cards[1].pairs, ['e7|202:0', 'e8|202:0', 'o105|202:0']);
  assert.deepEqual(must(fitCardsOf(reads({ cards: three.slice(0, 1) }), baseCall([101]), info))[0].inputs.slice(FIT_INPUTS, FIT_INPUTS + 2), [0, 0]);
  assert.equal(fitCardsOf(r, baseCall([101, 202]), info), null);
  const z = new Array<number>(PAIRED_FIT_INPUTS).fill(0);
  const model: Fitted = {
    mean: z,
    sd: z.map((_, j) => (j === FIT_INPUTS || j === FIT_INPUTS + 1 ? 1 : 0)),
    weights: z.map((_, j) => (j === FIT_INPUTS + 1 ? 0.1 : 0)),
    card: { '101:0': 0.5 },
    heroCard: { '1|202:0': 0.25 },
    pair: { 'e7|202:0': 1.5, 'o105|303:0': -0.75, 'e9|101:0': 4 },
  };
  const cents = (u: number[]): number[] => u.map((v) => Math.round(v * 100) / 100);
  assert.deepEqual(cents(scoreSet(model, 1, cards).utility), [0.6, 1.65, -0.95]);
  const alone = scoreSet(model, 1, must(fitCardsOf(reads({ cards: three, owned: [105] }), a, info))).utility;
  assert.equal(alone.indexOf(Math.max(...alone)), 0);
  const packed = packFit(model);
  assert.deepEqual(Object.keys(packed.enemy ?? {}), ['7', '9']);
  assert.deepEqual(unpackFit(JSON.parse(JSON.stringify(packed))), { ...model, mean: z, sd: model.sd, weights: model.weights });
  const old = packFit({ ...model, pair: undefined });
  assert.equal(old.enemy, undefined);
  assert.equal(unpackFit(old).pair, undefined);
});
