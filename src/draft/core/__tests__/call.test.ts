import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callFor, rerollMargin, TIE_MARGIN } from '../call.ts';
import { gradesOf } from '../items.ts';
import { rerollLines } from '../plate-text.ts';
import type { Call } from '../types.ts';
import { draftOf, full, LOGGED, madeUp, sideOf, table } from './fixtures.ts';

const m = table();
const logged = (): Call[] => {
  const s = sideOf(LOGGED[0].hero);
  return LOGGED.map((r) => callFor(s.input, s.grades, r, { fitted: m }));
};
const margin = (c: Call): number => {
  const [a, b] = c.plates.map((p) => p.score as number).sort((x, y) => y - x);
  return a - b;
};

test('the tie margin is one of the tenths the plan allows', () => {
  assert.ok([0.1, 0.2, 0.3, 0.4, 0.5].includes(TIE_MARGIN), String(TIE_MARGIN));
});

test('two cards with the same numbers are a tie: both look taken and each names the other', () => {
  const { input, names } = madeUp((k, mean) => (k < 2 ? mean + 0.04 : mean - 0.04));
  const c = callFor(input, gradesOf(full.tiers, input.items), draftOf(names), { fitted: m });
  const top = c.plates.filter((p) => p.look === 'take');
  assert.equal(c.reroll, false);
  assert.notEqual(c.tie, 0);
  assert.equal(top.length, 2);
  for (const p of top) assert.ok(p.notes.some((n) => n.startsWith('Close call with ')));
});

test('a logged set is a tie exactly when its two best scores are closer than the margin', () => {
  for (const c of logged()) {
    const gap = margin(c);
    if (c.reroll || Math.abs(gap - TIE_MARGIN) < 0.011) continue;
    assert.equal(c.tie !== 0, gap < TIE_MARGIN, c.call);
    if (c.tie) assert.notEqual(c.tie, c.take);
  }
});

test('with a re-roll left the call is re-roll exactly when the expected best is above the best card now by more than the margin for the re-rolls left', () => {
  for (const [i, c] of logged().entries()) {
    assert.ok(c.best !== null && c.expected !== null && c.deals !== null && c.deals > 500);
    assert.equal(c.reroll, c.expected > c.best + rerollMargin(LOGGED[i].rerolls ?? 0), c.call);
    assert.equal(c.take === 0, c.reroll);
    assert.equal(c.best, Math.max(...c.plates.map((p) => p.score as number)));
    assert.equal(rerollLines(c).length, 5);
  }
});

test('with no re-roll left a card is always taken and the re-roll box is empty', () => {
  const s = sideOf(LOGGED[0].hero);
  for (const r of LOGGED) {
    const c = callFor(s.input, s.grades, { ...r, rerolls: 0 }, { fitted: m });
    assert.equal(c.reroll, false);
    assert.ok(c.take >= 1 && c.take <= 3);
    assert.equal(c.call, `take ${c.plates[c.take - 1].name}`);
    assert.deepEqual(rerollLines(c), []);
  }
});

test('the same set gives the same call twice, deals included', () => {
  const [a] = logged();
  const [b] = logged();
  assert.deepEqual(a, b);
});

test('without a fitted table the rule call stands and the plates carry no model rows', () => {
  const s = sideOf(LOGGED[1].hero);
  const c = callFor(s.input, s.grades, LOGGED[1]);
  assert.equal(c.reroll, false);
  assert.equal(c.best, null);
  for (const p of c.plates) assert.deepEqual([p.sign, p.model, p.box], ['?', [], null]);
});

test('a card name no item has leaves its plate unscored and the call unfitted', () => {
  const s = sideOf(LOGGED[1].hero);
  const cards = [{ name: 'No Such Card', enhanced: false }, ...LOGGED[1].cards.slice(1)];
  const c = callFor(s.input, s.grades, { ...LOGGED[1], cards }, { fitted: m });
  assert.equal(c.plates[0].score, null);
  assert.equal(c.plates[0].itemId, null);
});
