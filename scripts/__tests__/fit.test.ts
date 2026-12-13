import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Fitted, packFit, PAIRED_FIT_INPUTS, pairedCardsOf, unpackFit } from '../../src/draft/fitted.ts';
import { type Call, type Plate, type Reads, ROW_KEYS } from '../../src/draft/types.ts';
import {
  CLOSE_PROB,
  CONTEXT,
  L2_GRID,
  SHUFFLE_SEEDS,
  callFitted,
  cardsOf,
  fit,
  fitSetOf,
  fitTable,
  scoreSet,
  shuffled,
  tiedTop,
  topWeights,
  y1Of,
  type FitCard,
  type FitSet,
  type ItemInfo,
} from '../train/fit.ts';
import { rng, type GameFacts, type SetRow } from '../train/sets.ts';

function must<T>(x: T | null | undefined): T {
  assert.ok(x !== null && x !== undefined);
  return x;
}

const zero = (): number[] => new Array<number>(CONTEXT.length).fill(0);
const card = (key: string, x: Partial<Record<number, number>> = {}): FitCard => {
  const v = zero();
  for (const [j, val] of Object.entries(x)) v[Number(j)] = val as number;
  return { key, x: v };
};
const set = (m: number, hero: number, keys: string[], kept: number): FitSet => ({ m, hero, cards: keys.map((k) => card(k)), kept });

test('made-up sets where one card is always kept: that card ranks first, on its hero and on a hero that never saw it', () => {
  const sets: FitSet[] = [];
  // hero 1 always keeps card 20 whatever stands beside it; hero 2 keeps 30 over 40
  for (let m = 1; m <= 40; m++) {
    sets.push(set(m, 1, ['10:0', '20:0', '30:0'], 1));
    sets.push(set(m, 1, ['20:0', '40:0', '50:0'], 0));
    sets.push(set(m, 2, ['30:0', '40:0', '50:0'], 0));
  }
  for (const l2 of L2_GRID) {
    const m = fit(sets, l2);
    assert.ok(m.converged || m.iterations > 0);
    const s = scoreSet(m, 1, [card('50:0'), card('10:0'), card('20:0')]);
    assert.equal(s.u.indexOf(Math.max(...s.u)), 2, `L2 ${l2}`);
    assert.ok(s.p[2] > 0.5);
    assert.ok(Math.abs(s.p.reduce((a, b) => a + b, 0) - 1) < 1e-9);
    // hero 3 has no set: the card's strength across heroes still puts 20 first
    const other = scoreSet(m, 3, [card('50:0'), card('10:0'), card('20:0')]);
    assert.equal(other.u.indexOf(Math.max(...other.u)), 2);
    assert.ok(m.card['20:0'] > 0 && m.heroCard['1|20:0'] > 0);
    assert.equal(m.heroCard['3|20:0'], undefined);
    assert.equal(y1Of(m, sets), 100);
  }
  // a heavier penalty shrinks the strengths
  assert.ok(Math.abs(fit(sets, 2).heroCard['1|20:0']) < Math.abs(fit(sets, 0.1).heroCard['1|20:0']));
});

test('an enhanced copy is a card of its own, and the strength on the hero outweighs the strength across heroes', () => {
  const sets: FitSet[] = [];
  for (let m = 1; m <= 60; m++) {
    // the enhanced copy of 10 is kept over 20, the plain copy never
    sets.push(set(m, 1, ['10:1', '20:0', '30:0'], 0));
    sets.push(set(m, 1, ['10:0', '20:0', '30:0'], 1));
    // heroes 2 to 4 keep 30 over 20; hero 1 keeps 20 over 30
    for (const h of [2, 3, 4]) sets.push(set(m, h, ['20:0', '30:0', '40:0'], 1));
  }
  const m = fit(sets, 0.5);
  const u = (hero: number, keys: string[]): number[] =>
    scoreSet(
      m,
      hero,
      keys.map((k) => card(k)),
    ).u;
  const a = u(1, ['10:1', '10:0', '20:0']);
  assert.ok(a[0] > a[2] && a[2] > a[1]);
  const mine = u(1, ['20:0', '30:0']);
  const theirs = u(5, ['20:0', '30:0']);
  assert.ok(mine[0] > mine[1]);
  assert.ok(theirs[1] > theirs[0]);
});

test('a context input that decides the kept card gets the weight; the per-card fit has no context', () => {
  const r = rng(5);
  const sets: FitSet[] = [];
  // every set offers the same three cards; the kept one is the card with the highest first input
  for (let m = 1; m <= 600; m++) {
    const xs = [r(), r(), r()];
    sets.push({ m, hero: 1, cards: xs.map((x, k) => card(`${k + 1}:0`, { 0: x })), kept: xs.indexOf(Math.max(...xs)) });
  }
  const full = fit(sets, 0.5);
  assert.ok(y1Of(full, sets) > 95, String(y1Of(full, sets)));
  assert.equal(topWeights(full, 1)[0].name, CONTEXT[0]);
  assert.ok(topWeights(full, 1)[0].w > 1);
  const per = fit(sets, 0.5, false);
  assert.deepEqual([per.context.length, per.w.length], [0, 0]);
  // without the input the three cards are alike: about 1 in 3
  assert.ok(y1Of(per, sets) < 45, String(y1Of(per, sets)));
  // an input that never varies has no weight and moves no utility
  assert.equal(full.sd[1], 0);
  assert.equal(scoreSet(full, 1, [card('1:0', { 1: 9 }), card('1:0')]).u[0], scoreSet(full, 1, [card('1:0', { 1: 9 }), card('1:0')]).u[1]);
});

/** Made-up sets with a real signal: of cards 1 to 200, the lowest id offered is kept 4 times in 5. With few cards one
 * noise ranking of them would lean the same way on every Test set; with 200 it averages out, as on the real hero-cards. */
const signal = (from: number, n: number, seed: number): FitSet[] => {
  const r = rng(seed);
  const out: FitSet[] = [];
  for (let m = from; m < from + n; m++) {
    const ids = new Set<number>();
    while (ids.size < 3) ids.add(1 + Math.floor(r() * 200));
    const keys = [...ids];
    const low = keys.indexOf(Math.min(...keys));
    out.push(
      set(
        m,
        1 + (m % 3),
        keys.map((k) => `${k}:0`),
        r() < 0.8 ? low : (low + 1) % 3,
      ),
    );
  }
  return out;
};
/** Y1 in percent with a tie for first counted as 1 / k, and its SE. */
const y1Frac = (m: ReturnType<typeof fit>, sets: FitSet[]): { y1: number; se: number } => {
  const hits = sets.map((s) => {
    const t = tiedTop(scoreSet(m, s.hero, s.cards).u);
    return t.includes(s.kept) ? 1 / t.length : 0;
  });
  const mean = hits.reduce((a, b) => a + b, 0) / hits.length;
  const v = hits.reduce((a, b) => a + (b - mean) ** 2, 0) / (hits.length - 1);
  return { y1: 100 * mean, se: 100 * Math.sqrt(v / hits.length) };
};

test('a fit on shuffled kept cards scores within 2 SE of 33.3 on Test, where the true fit is far above it', () => {
  const fitSets = signal(1, 3000, 1);
  const testSets = signal(5000, 3000, 2);
  const real = y1Frac(fit(fitSets, 0.5), testSets);
  assert.ok(real.y1 > 60, String(real.y1));
  const sh = shuffled(fitSets);
  // the shuffle keeps the sets and draws each kept card again
  assert.equal(sh.length, fitSets.length);
  assert.ok(sh.every((s, i) => s.cards === fitSets[i].cards && s.kept >= 0 && s.kept < 3));
  assert.ok(sh.filter((s, i) => s.kept !== fitSets[i].kept).length > 1500);
  const blind = y1Frac(fit(sh, 0.5), testSets);
  console.log(`shuffled ${blind.y1.toFixed(1)} (SE ${blind.se.toFixed(1)}), real ${real.y1.toFixed(1)}`);
  assert.ok(Math.abs(blind.y1 - 100 / 3) <= 2 * blind.se, `${blind.y1} (SE ${blind.se})`);
});

test('the penalty is chosen on the newest 20% of Fit matches, the final fit uses them all, and no Test match may enter', () => {
  const sets = signal(1, 500, 3);
  const logs: string[] = [];
  const t = fitTable(sets, 501, 'now', (l) => logs.push(l));
  assert.deepEqual(
    t.tried.map((x) => x.l2),
    L2_GRID,
  );
  // a line per penalty tried, then one per final fit, each converged
  assert.equal(logs.length, L2_GRID.length + 2 + SHUFFLE_SEEDS.length);
  assert.deepEqual(
    logs.slice(L2_GRID.length).map((l) => l.replace(/\d+ iterations/, 'n iterations')),
    [
      'context fit: n iterations, converged',
      'per-card fit: n iterations, converged',
      ...SHUFFLE_SEEDS.map((seed) => `shuffled (seed ${seed}) fit: n iterations, converged`),
    ],
  );
  assert.ok(t.full.converged && t.perCard.converged && t.shuffles.every((m) => m.converged));
  assert.equal(t.shuffles.length, SHUFFLE_SEEDS.length);
  // matches 401 to 500 are held out for the choice: one set each
  assert.equal(t.holdSets, 100);
  const best = Math.max(...t.tried.map((x) => x.y1));
  assert.equal(must(t.tried.find((x) => x.l2 === t.full.l2)).y1, best);
  assert.equal(must(t.tried.find((x) => x.l2 === t.perCard.l2)).perCard, Math.max(...t.tried.map((x) => x.perCard)));
  assert.deepEqual(
    [t.sets, t.matches, t.newest, t.before, t.full.sets, t.perCard.sets, ...new Set(t.shuffles.map((m) => m.sets))],
    [500, 500, 500, 501, 500, 500, 500],
  );
  assert.ok(t.shuffles.every((m) => m.l2 === t.full.l2));
  // each seed is a shuffle of its own
  assert.notDeepEqual(t.shuffles[0].heroCard, t.shuffles[1].heroCard);
  assert.equal(t.perCard.w.length, 0);
  // a set from the first Test match on is refused
  assert.throws(() => fitTable([...sets, set(501, 1, ['1:0', '2:0'], 0)], 501, 'now'), /not below the first Test match 501/);
  assert.throws(() => fitTable(sets, 500, 'now'), /match 500 is not below/);
  // a fit cut short is not a fit
  assert.equal(fit(sets, 0.5, true, 2).converged, false);
});

const info: ItemInfo = (id) => (id >= 100 ? { tier: Math.floor(id / 100), slot: id % 2 ? 'weapon' : 'spirit' } : null);
const nums = (v: Partial<Record<(typeof ROW_KEYS)[number], number>>): Plate['nums'] =>
  ({ ...Object.fromEntries(ROW_KEYS.map((k) => [k, 0])), ...v }) as Plate['nums'];
const baseCall = (ids: (number | null)[], opts: { reroll?: boolean; enhanced?: boolean[]; nums?: Plate['nums'][] } = {}): Call => ({
  plates: ids.map(
    (id, k) =>
      ({
        slot: k + 1,
        name: `card ${id}`,
        itemId: id,
        score: 3 - k,
        enhanced: opts.enhanced?.[k] ?? false,
        nums: opts.nums ? opts.nums[k] : nums({}),
        rows: [`row of ${id}`],
        notes: k === 0 ? ['Close call with card 0', 'a note'] : [],
        look: 'other',
      }) as unknown as Plate,
  ),
  take: opts.reroll ? 0 : 1,
  reroll: !!opts.reroll,
  call: opts.reroll ? 're-roll' : `take card ${ids[0]}`,
  tie: 0,
  gain: 1,
  hold: 0.5,
  chance: 0.6,
});
const reads = (over: Partial<Reads> = {}): Reads => ({ hero: 1, enemies: [], cards: [], round: 2, choice: 1, rerolls: 1, owned: [], ...over });

test("a card's context inputs: the rule score's rows as numbers, tier by round, tier by re-rolls left, owned items in its category", () => {
  const c = baseCall([101, 202, 303], { enhanced: [false, true, false], nums: [nums({ winLift: 0.4, fit: 0.1 }), nums({ tier: 1 }), nums({ beats: 0.25 })] });
  const cards = cardsOf(reads({ round: 3, rerolls: 5, owned: [101, 103, 104, 7] }), c, info) as FitCard[];
  assert.deepEqual(
    cards.map((x) => x.key),
    ['101:0', '202:1', '303:0'],
  );
  const named = (x: FitCard): Record<string, number> => Object.fromEntries(x.x.map((v, j) => [CONTEXT[j], v] as const).filter(([, v]) => v !== 0));
  assert.deepEqual(named(cards[0]), {
    "the rule's win rate row": 0.4,
    "the rule's build fit row": 0.1,
    'a tier 1 card in round 3': 1,
    'a tier 1 card with 2 or more re-rolls left': 1,
    // 101 and 103 are weapon items like the card; 104 is spirit and 7 is unknown
    'owned items in the card category': 2,
  });
  assert.deepEqual(named(cards[1]), {
    "the rule's item tier row": 1,
    'a tier 2 card in round 3': 1,
    'a tier 2 card with 2 or more re-rolls left': 1,
    'owned items in the card category': 1,
  });
  assert.deepEqual(named(cards[2])["the rule's enhanced beats row"], 0.25);
  // no re-roll read counts as none left
  assert.equal(named(must(cardsOf(reads({ rerolls: null }), c, info))[0])['a tier 1 card with no re-roll left'], 1);
  assert.equal(new Set(CONTEXT).size, CONTEXT.length);
  assert.equal(CONTEXT.length, ROW_KEYS.length + 20 + 12 + 1);
  // an unread card, or one the rule score did not score: no cards
  assert.equal(cardsOf(reads(), baseCall([101, null, 303]), info), null);
  assert.equal(cardsOf(reads(), baseCall([101, 202, 303], { nums: [nums({}), undefined, nums({})] }), info), null);
  // a set of one card is read, so the scorer can take it
  assert.equal(cardsOf(reads(), baseCall([101]), info)?.length, 1);
});

test("the fitted call: the highest utility first, a second card within 0.10 of fitted probability, the rule score's rows and re-roll call kept", () => {
  const model = fit([set(1, 1, ['101:0', '202:0', '303:0'], 0)], 0.5, false);
  // utilities by hand: 303 first, 202 close behind, 101 far behind
  model.heroCard = {};
  model.card = { '101:0': -2, '202:0': 1, '303:0': 1.204 };
  const a = baseCall([101, 202, 303]);
  const c = callFitted(model, reads(), a, info) as Call;
  assert.deepEqual([c.take, c.call, c.reroll], [3, 'take card 303', false]);
  assert.deepEqual(
    c.plates.map((p) => p.score),
    [-2, 1, 1.2],
  );
  const { p } = scoreSet(model, 1, must(cardsOf(reads(), a, info)));
  assert.ok(p[2] - p[1] <= CLOSE_PROB);
  assert.equal(c.tie, 2);
  assert.deepEqual(
    c.plates.map((x) => x.look),
    ['other', 'take', 'take'],
  );
  // the rule score's rows stay on the plates under the two new ones, and its plates are not changed
  assert.deepEqual(
    c.plates.map((x) => x.rows.slice(2)),
    a.plates.map((x) => x.rows),
  );
  assert.deepEqual(c.plates[2].rows.slice(0, 2), [`Kept by high-elo players: ${Math.round(p[2] * 100)}%`, 'Rule score: 1.00, from the rows below']);
  assert.deepEqual(c.plates[2].notes, ['Close call with card 202']);
  assert.deepEqual(c.plates[1].notes, ['Close call with card 303']);
  assert.deepEqual(c.plates[0].notes, ['a note']);
  assert.deepEqual(
    a.plates.map((x) => x.score),
    [3, 2, 1],
  );
  // a second card further than 0.10 behind is not named
  model.card['202:0'] = 0;
  assert.equal((callFitted(model, reads(), a, info) as Call).tie, 0);
  // the rule score calls a re-roll: the fitted call does too, names no card to take and no second card, and the utilities still rank
  model.card['202:0'] = 1;
  const rr = callFitted(model, reads(), baseCall([101, 202, 303], { reroll: true }), info) as Call;
  assert.deepEqual([rr.take, rr.tie, rr.reroll, rr.call, rr.gain, rr.chance], [0, 0, true, 're-roll', 1, 0.6]);
  assert.deepEqual(
    rr.plates.map((x) => x.score),
    [-2, 1, 1.2],
  );
  assert.equal(callFitted(model, reads(), baseCall([101, null, 303]), info), null);
  // equal at 2 decimals is a tie for first
  assert.deepEqual(tiedTop([1.204, 1.2, 0.5]), [0, 1]);
  assert.deepEqual(tiedTop([1.21, 1.2, 0.5]), [0]);
});

test('a replay set as the fit reads it: the kept card by its place among the cards, none without a kept card', () => {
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
  const ruled = (r: Reads): Call => baseCall(r.cards.map((c) => Number(c.name.slice(5))));
  assert.deepEqual(
    [must(fitSetOf(row, g, ruled, info))].map((s) => [s.m, s.hero, s.kept, s.cards.map((c) => c.key)]),
    [[9, 4, 2, ['101:0', '202:0', '303:0']]],
  );
  assert.equal(fitSetOf({ ...row, kept: null }, g, ruled, info), null);
  // a set that offered one card has nothing to choose, so the fit leaves it out
  assert.equal(fitSetOf({ ...row, cards: [{ id: 303, enhanced: false }], kept: 303 }, g, ruled, info), null);
  assert.equal(
    fitSetOf(row, g, () => null, info),
    null,
  );
});

test('two more inputs against the best other card, pair terms for the enemy team and owned items, and the packed table reads back the same', () => {
  const three = [1, 2, 3].map((k) => ({ name: `card ${k}` })) as unknown as Reads['cards'];
  const r = reads({ cards: three, enemies: [7, 8], owned: [105] });
  const a = baseCall([101, 202, 303]);
  const cards = pairedCardsOf(r, a, info) as FitCard[];
  assert.equal(cards[0].x.length, PAIRED_FIT_INPUTS);
  // tiers 1, 2, 3 and the rule score 3, 2, 1: each minus the best of the other two
  assert.deepEqual(
    cards.map((c) => c.x.slice(-2)),
    [
      [-2, 1],
      [-1, -1],
      [1, -2],
    ],
  );
  assert.deepEqual(cards[1].pairs, ['e7|202:0', 'e8|202:0', 'o105|202:0']);
  // a lone card has nothing to stand above; a set with fewer plates than cards read is not scored
  assert.deepEqual(must(pairedCardsOf(reads({ cards: three.slice(0, 1) }), baseCall([101]), info))[0].x.slice(-2), [0, 0]);
  assert.equal(pairedCardsOf(r, baseCall([101, 202]), info), null);
  const z = new Array<number>(PAIRED_FIT_INPUTS).fill(0);
  const model: Fitted = {
    mean: z,
    sd: z.map((_, j) => (j >= PAIRED_FIT_INPUTS - 2 ? 1 : 0)),
    w: z.map((_, j) => (j === PAIRED_FIT_INPUTS - 1 ? 0.1 : 0)),
    card: { '101:0': 0.5 },
    heroCard: { '1|202:0': 0.25 },
    pair: { 'e7|202:0': 1.5, 'o105|303:0': -0.75, 'e9|101:0': 4 },
  };
  // card 101: half plus 0.1 times 1; card 202: 0.25 plus 1.5 (enemy 7) minus 0.1; card 303: -0.75 (owned 105) minus 0.2; enemy 9 is not in the match
  const c = callFitted(model, r, a, info) as Call;
  assert.deepEqual(
    c.plates.map((p) => p.score),
    [0.6, 1.65, -0.95],
  );
  assert.deepEqual([c.take, c.call], [2, 'take card 202']);
  // without the enemy on the other team the pair term is not added
  assert.equal((callFitted(model, reads({ cards: three, owned: [105] }), a, info) as Call).take, 1);
  const packed = packFit(model);
  assert.deepEqual(Object.keys(packed.enemy ?? {}), ['7', '9']);
  assert.deepEqual(unpackFit(JSON.parse(JSON.stringify(packed))), { ...model, mean: z, sd: model.sd, w: model.w });
  // a table without pair lists is read as before
  const old = packFit({ ...model, pair: undefined });
  assert.equal(old.enemy, undefined);
  assert.equal(unpackFit(old).pair, undefined);
});
