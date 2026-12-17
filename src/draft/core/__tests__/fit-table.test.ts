import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FIT_INPUTS, fitCardsOf, infoFor, packFit, PAIRED_FIT_INPUTS, roundFit, scoreSet, unpackFit, utility } from '../fit-table.ts';
import { ruleCall } from '../rule.ts';
import type { Fitted } from '../types.ts';
import { LOGGED, sideOf, table } from './fixtures.ts';

const m = table();
const small = (): Fitted => ({
  mean: new Array<number>(FIT_INPUTS).fill(0.12345),
  sd: new Array<number>(FIT_INPUTS).fill(1),
  weights: Array.from({ length: FIT_INPUTS }, (_, j) => (j % 3 ? 0 : 0.123456)),
  card: { '11:0': 0.50004, '11:1': -0.25, '12:0': 0 },
  heroCard: { '7|11:0': 0.1, '7|12:1': -0.33336 },
  pair: { 'e3|11:0': 0.2, 'o12|11:1': -0.1 },
});

test('the packed table is the rounded one: enhanced copies apart, zero values left out, pair terms kept', () => {
  const rounded = roundFit(small());
  const back = unpackFit(JSON.parse(JSON.stringify(packFit(small()))));
  assert.equal(rounded.card['11:0'], 0.5);
  assert.equal(back.card['11:0'], 0.5);
  assert.equal(back.card['11:1'], -0.25);
  assert.ok(!('12:0' in back.card));
  assert.equal(back.heroCard['7|12:1'], rounded.heroCard['7|12:1']);
  assert.deepEqual(back.pair, rounded.pair);
  assert.deepEqual(back.weights, rounded.weights);
});

test('the shipped table reads back as itself and carries pair terms', () => {
  assert.deepEqual(unpackFit(packFit(m)), m);
  assert.ok(m.pair && Object.keys(m.pair).length > 100);
  assert.ok(m.weights.length <= PAIRED_FIT_INPUTS);
});

test('a logged set becomes one card per plate, with the enemy and owned pairs of that set', () => {
  const s = sideOf(LOGGED[2].hero);
  const r = LOGGED[2];
  const ruled = ruleCall(s.input, s.grades, r);
  const cards = fitCardsOf(r, ruled, infoFor(s.input));
  assert.ok(cards);
  cards.forEach((c, i) => {
    assert.equal(c.key, `${ruled.plates[i].itemId}:0`);
    assert.equal(c.inputs.length, PAIRED_FIT_INPUTS);
    assert.deepEqual(c.pairs, [...r.enemies.map((h) => `e${h}|${c.key}`), ...r.owned.map((id) => `o${id}|${c.key}`)]);
  });
  const { utility: u, share: p } = scoreSet(m, r.hero, cards);
  assert.deepEqual(
    u,
    cards.map((c) => utility(m, r.hero, c)),
  );
  assert.ok(Math.abs(p.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.equal(u.indexOf(Math.max(...u)), p.indexOf(Math.max(...p)));
});

test('a set with a card the rule could not score has no fitted cards', () => {
  const s = sideOf(LOGGED[1].hero);
  const r = { ...LOGGED[1], cards: [{ name: 'No Such Card', enhanced: false }, ...LOGGED[1].cards.slice(1)] };
  assert.equal(fitCardsOf(r, ruleCall(s.input, s.grades, r), infoFor(s.input)), null);
});
