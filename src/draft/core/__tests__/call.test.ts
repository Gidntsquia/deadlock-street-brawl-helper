import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callFor, rerollMargin } from '../call.ts';
import { fitCardsOf, infoFor, scoreSet } from '../fit-table.ts';
import { itemByName } from '../items.ts';
import { rerollLines } from '../plate-text.ts';
import { ruleCall } from '../rule.ts';
import type { Call, Reads } from '../types.ts';
import type { WinTable } from '../win-table.ts';
import { LOGGED, sideOf, table, shippedWin } from './fixtures.ts';

const win = shippedWin();
const side = sideOf(LOGGED[0].hero);
const logged = (): Call[] => LOGGED.map((r) => callFor(side.input, side.grades, r, { win }));
const idsOf = (r: Reads): number[] => r.cards.map((c) => itemByName(side.input.items, c.name)?.id as number);

function madeTable(r: Reads, values: number[], tie = 0.01): WinTable {
  const ids = idsOf(r);
  return {
    tie,
    cuts: [-0.02, -0.01, 0.01, 0.02],
    itemAt: new Map(ids.map((id, k) => [id, k])),
    itemRound: new Array<number>(ids.length * 5).fill(0),
    enhanced: new Array<number>(ids.length).fill(0),
    hero: new Map([[r.hero, values]]),
    rank: 0,
    heroVec: new Map(),
    itemVec: [],
  };
}

test('a win table that favours a card the old fit did not makes that card the call', () => {
  const r = { ...LOGGED[1], rerolls: 0 };
  const old = table();
  const ruled = ruleCall(side.input, side.grades, r);
  const cards = fitCardsOf(old, r, ruled, infoFor(side.input));
  assert.ok(cards);
  const { u } = scoreSet(old, r.hero, cards);
  const oldTop = u.indexOf(Math.max(...u));
  const oldLast = u.indexOf(Math.min(...u));
  assert.notEqual(oldTop, oldLast);
  const c = callFor(side.input, side.grades, r, {
    win: madeTable(
      r,
      u.map((_, i) => (i === oldLast ? 0.05 : 0)),
    ),
  });
  assert.equal(c.take, oldLast + 1);
  assert.equal(c.call, `take ${r.cards[oldLast].name}`);
  assert.equal(c.tie, 0);
  assert.equal(c.plates[oldLast].score, 0.25);
  assert.deepEqual(c.plates[oldLast].box, ['Win value +0.25', 'On this hero +0.25', 'Rounds left 0.00']);
});

test("a card's score is its term summed over the current and later rounds", () => {
  const r = { ...LOGGED[0], rerolls: 0 };
  const t = madeTable(r, [0.01, 0, 0]);
  t.itemRound = [0.001, 0.002, 0.004, 0.008, 0.016, ...new Array<number>(10).fill(0)];
  t.enhanced = [0, 0.1, 0];
  const at = (round: number): (number | null)[] => callFor(side.input, side.grades, { ...r, round }, { win: t }).plates.map((p) => p.score);
  assert.deepEqual(at(1), [0.081, 0.5, 0]);
  assert.deepEqual(at(4), [0.044, 0.2, 0]);
  assert.deepEqual(at(5), [0.026, 0.1, 0]);
});

test('two cards closer than the tie margin are a tie: both look taken and each names the other', () => {
  const r = { ...LOGGED[1], rerolls: 0 };
  const c = callFor(side.input, side.grades, r, { win: madeTable(r, [0.01, 0.0101, -0.05], 0.02) });
  const top = c.plates.filter((p) => p.look === 'take');
  assert.equal(c.reroll, false);
  assert.equal(c.take, 2);
  assert.equal(c.tie, 1);
  assert.equal(top.length, 2);
  for (const p of top) assert.ok(p.notes.some((n) => n.startsWith('Close call with ')));
});

test('a logged set is a tie exactly when its two best scores are closer than the margin of the table', () => {
  for (const c of logged()) {
    const [a, b] = c.plates.map((p) => p.score as number).sort((x, y) => y - x);
    if (c.reroll || Math.abs(a - b - win.tie) < 0.0011) continue;
    assert.equal(c.tie !== 0, a - b < win.tie, c.call);
    if (c.tie) assert.notEqual(c.tie, c.take);
  }
});

test('the re-roll margin is two tie margins with one re-roll left and one with two', () => {
  assert.deepEqual([rerollMargin(0.03, 1), rerollMargin(0.03, 2), rerollMargin(0.03, 3)], [0.06, 0.03, 0.03]);
});

test('with a re-roll left the call is re-roll exactly when the expected best is above the best card now by more than the margin', () => {
  for (const [i, c] of logged().entries()) {
    assert.ok(c.best !== null && c.expected !== null && c.deals !== null && c.deals > 500);
    assert.equal(c.reroll, c.expected > c.best + rerollMargin(win.tie, LOGGED[i].rerolls ?? 0), c.call);
    assert.equal(c.take === 0, c.reroll);
    assert.equal(c.best, Math.max(...c.plates.map((p) => p.score as number)));
    assert.equal(rerollLines(c).length, 5);
  }
});

test('with no re-roll left a card is always taken and the re-roll box is empty', () => {
  for (const r of LOGGED) {
    const c = callFor(side.input, side.grades, { ...r, rerolls: 0 }, { win });
    assert.equal(c.reroll, false);
    assert.ok(c.take >= 1 && c.take <= 3);
    assert.equal(c.call, `take ${c.plates[c.take - 1].name}`);
    assert.deepEqual(rerollLines(c), []);
  }
});

test('the same set gives the same call twice, deals included', () => {
  assert.deepEqual(logged()[0], logged()[0]);
});

test('without a win table the rule call stands and the plates carry no model rows', () => {
  const c = callFor(side.input, side.grades, LOGGED[1]);
  assert.equal(c.reroll, false);
  assert.equal(c.best, null);
  for (const p of c.plates) assert.deepEqual([p.sign, p.grade, p.model, p.box], ['?', '?', [], null]);
});

test('a card name no item has leaves its plate unscored and the rule call standing', () => {
  const cards = [{ name: 'No Such Card', enhanced: false }, ...LOGGED[1].cards.slice(1)];
  const c = callFor(side.input, side.grades, { ...LOGGED[1], cards }, { win });
  assert.equal(c.plates[0].score, null);
  assert.equal(c.plates[0].itemId, null);
  assert.equal(c.best, null);
});

test('a card the win table has no row for leaves the rule call standing', () => {
  const r = LOGGED[1];
  const t = madeTable(r, [0, 0, 0]);
  t.itemAt.delete(idsOf(r)[2]);
  const c = callFor(side.input, side.grades, r, { win: t });
  assert.equal(c.best, null);
  for (const p of c.plates) assert.equal(p.box, null);
});

test('an enemy hero moves a card by its vector against the item, over the rounds left', () => {
  const r = { ...LOGGED[1], rerolls: 0, round: 4, enemies: [901, 902] };
  const base = madeTable(r, [0.1, 0.1, 0.1]);
  const t: WinTable = { ...base, rank: 2, heroVec: new Map([[901, [1, 0]]]), itemVec: [0, 0, 0.5, 9, -0.25, 9] };
  const call = callFor(side.input, side.grades, r, { win: t });
  assert.deepEqual(
    call.plates.map((p) => p.score),
    [0.2, -0.8, 0.7],
  );
  assert.equal(call.take, 3);
  assert.deepEqual(call.plates[1].box, ['Win value −0.80', 'On this hero +0.20', 'Rounds left −1.00']);
});
