import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callFor, estimates, keepValue } from '../call.ts';
import { componentsOf, draftable } from '../items.ts';
import { fitCardsOf, infoFor, scoreSet } from '../fit-table.ts';
import { itemByName } from '../items.ts';
import { rerollLines } from '../plate-text.ts';
import { ruleCall } from '../rule.ts';
import type { Call, Reads } from '../types.ts';
import type { WinSe } from '../win-se.ts';
import { GOOD_SIGNS, reachShares, type WinTable } from '../win-table.ts';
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
    reach: [1, 1, 1, 1, 1],
  };
}
const fitted = table();
const withKeep = (keep: number[][]): typeof fitted => ({ ...fitted, keep });
const HIGH = [0, 0, 0, 0, 0].map(() => [9, 9]);
const LOW = [0, 0, 0, 0, 0].map(() => [-9, -9]);

test('a win table that favours a card the old fit did not makes that card the call', () => {
  const r = { ...LOGGED[1], rerolls: 0 };
  const old = table();
  const ruled = ruleCall(side.input, side.grades, r);
  const cards = fitCardsOf(r, ruled, infoFor(side.input));
  assert.ok(cards);
  const u = scoreSet(old, r.hero, cards).utility;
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
  assert.deepEqual(c.plates[oldLast].hover, ['Win value +0.25', 'On this hero +0.25', 'Rounds left 0.00']);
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
  for (const p of top) assert.ok(p.lead.some((n) => n.startsWith('Close call with ')));
});

test('a logged set is a tie exactly when its two best scores are closer than the margin of the table', () => {
  for (const c of logged()) {
    const [a, b] = c.plates.map((p) => p.score as number).sort((x, y) => y - x);
    if (c.reroll || Math.abs(a - b - win.tie) < 0.0011) continue;
    assert.equal(c.tie !== 0, a - b < win.tie, c.call);
    if (c.tie) assert.notEqual(c.tie, c.take);
  }
});

test('the keep value is the one of the round and set, 0 on the last set and 0 on sets 2 and 3 with two re-rolls left', () => {
  const keep = [
    [0.3, 0.2],
    [0.5, 0.4],
  ];
  const at = (round: number, choice: number, rerolls: number): number => keepValue(keep, { round, choice, rerolls });
  assert.deepEqual([at(1, 1, 1), at(1, 2, 1), at(1, 3, 1), at(2, 1, 1), at(2, 2, 1)], [0.3, 0.2, 0, 0.5, 0.4]);
  assert.deepEqual([at(1, 1, 2), at(1, 2, 2), at(1, 3, 2), at(2, 2, 2)], [0.3, 0, 0, 0]);
});

const goodBest = (c: Call): boolean => {
  const best = c.plates.reduce((a, b) => ((b.score as number) > (a.score as number) ? b : a));
  return GOOD_SIGNS.includes(best.sign);
};
const noneGood = (c: Call): boolean => !c.plates.some((p) => GOOD_SIGNS.includes(p.sign));

test('with a re-roll left the call is re-roll exactly when the pick gap is above the keep value and the best card is not a good one, or above 0 with no good card on the set', () => {
  for (const keep of [HIGH, LOW, fitted.keep as number[][]])
    for (const r of LOGGED) {
      const c = callFor(side.input, side.grades, r, { win, fitted: withKeep(keep) });
      assert.ok(c.gap !== null && c.keep !== null && c.deals !== null && c.deals > 500);
      const fittedKeep = Math.round(keepValue(keep, { ...r, rerolls: r.rerolls ?? 1 }) * 1000) / 1000;
      assert.equal(c.keep, noneGood(c) ? Math.min(fittedKeep, 0) : fittedKeep);
      assert.equal(c.reroll, c.gap > c.keep && !goodBest(c), c.call);
      assert.equal(c.take === 0, c.reroll);
      assert.equal(c.best, Math.max(...c.plates.map((p) => p.score as number)));
      assert.equal(rerollLines(c).length, 7);
    }
});

test('a set with no ++ or +++ card is re-rolled on any pick gap above 0, whatever the keep value, and a set with one is held by the keep value', () => {
  const gapOf = (x: Reads): number => callFor(side.input, side.grades, x, { win, fitted: withKeep(HIGH) }).gap as number;
  const r = LOGGED.map((x) => ({ ...x, rerolls: 1 })).find((x) => gapOf(x) > 0) as Reads;
  const call = (values: number[]): Call => callFor(side.input, side.grades, r, { win: madeTable(r, values), fitted: withKeep(HIGH) });
  const none = call([0.009, 0, 0]);
  assert.ok(noneGood(none) && (none.gap as number) > 0);
  assert.deepEqual([none.keep, none.reroll], [0, true]);
  const one = call([0.011, 0, 0]);
  assert.deepEqual([one.plates[0].sign, one.gap, one.keep, one.reroll], ['++', none.gap, HIGH[0][0], false]);
});

test('with two re-rolls left on set 2 the keep value is 0, so any pick gap above 0 is a re-roll', () => {
  const r = { ...LOGGED[1], rerolls: 2 };
  const c = callFor(side.input, side.grades, r, { win, fitted: withKeep(HIGH) });
  assert.equal(c.keep, 0);
  assert.equal(c.reroll, (c.gap as number) > 0 && !goodBest(c));
});

test('a set whose best card has the sign ++ or +++ is never re-rolled, whatever the pick gap', () => {
  const r = { ...LOGGED[1], rerolls: 1 };
  const call = (best: number): Call => callFor(side.input, side.grades, r, { win: madeTable(r, [best, 0, 0]), fitted: withKeep(LOW) });
  assert.deepEqual([call(0.011).plates[0].sign, call(0.011).reroll], ['++', false]);
  assert.deepEqual([call(0.021).plates[0].sign, call(0.021).reroll], ['+++', false]);
  assert.deepEqual([call(0.009).plates[0].sign, call(0.009).reroll], ['+', true]);
});

test('with no pick table, or one with no keep values, the call is never re-roll', () => {
  for (const extras of [{ win }, { win, fitted: { ...fitted, keep: undefined } }])
    for (const c of LOGGED.map((r) => callFor(side.input, side.grades, r, extras))) {
      assert.equal(c.reroll, false);
      assert.deepEqual([c.gap, c.keep], [null, null]);
      assert.ok(c.take >= 1);
      assert.equal(rerollLines(c).length, 5);
    }
});

test('a second card is close when the gap is under the standard error of the pair, each card with its own', () => {
  const r = { ...LOGGED[1], rerolls: 0 };
  const t = madeTable(r, [0.01, 0.011, -0.05], 9);
  const seOf = (rows: number[]): WinSe => ({
    itemAt: t.itemAt,
    hero: new Map([[r.hero, rows.flatMap((v) => new Array<number>(5).fill(v))]]),
    enhanced: new Array<number>(15).fill(0),
  });
  const wide = callFor(side.input, side.grades, r, { win: t, se: seOf([0.0003, 0.0004, 0.2]) });
  assert.deepEqual([wide.take, wide.tie], [2, 0]);
  const near = callFor(side.input, side.grades, r, { win: t, se: seOf([0.003, 0.0041, 0]) });
  assert.deepEqual([near.take, near.tie], [2, 1]);
  for (const p of near.plates.filter((x) => x.look === 'take')) assert.ok(p.lead.some((n) => n.startsWith('Close call with ')));
});

test('a later round counts by the share of matches that reach it', () => {
  const r = { ...LOGGED[0], rerolls: 0 };
  const t = madeTable(r, [0.01, 0, 0]);
  t.reach = [100, 100, 100, 70, 35];
  assert.deepEqual(reachShares(t, 1), [1, 1, 1, 0.7, 0.35]);
  assert.deepEqual(reachShares(t, 4), [0, 0, 0, 1, 0.5]);
  const at = (round: number): number | null => callFor(side.input, side.grades, { ...r, round }, { win: t }).plates[0].score;
  assert.deepEqual([at(1), at(4), at(5)], [0.041, 0.015, 0.01]);
});

test('a card that uses up an owned part is worth the main item less the part plus the bonus', () => {
  const items = side.input.items;
  const main = items.find(
    (i) => draftable(i) && i.item_tier === 3 && [...componentsOf(items, i)].some((c) => items.some((p) => p.class_name === c && p.item_tier === 2)),
  );
  assert.ok(main);
  const part = items.find((p) => p.item_tier === 2 && componentsOf(items, main).has(p.class_name));
  const bonus = items.find((i) => draftable(i) && i.item_tier === 2 && i.id !== part?.id && !i.is_active_item);
  assert.ok(part && bonus);
  const others = LOGGED[2].cards.slice(1);
  const base: Reads = { ...LOGGED[1], rerolls: 0, round: 5, owned: [], ownedEnhanced: [], cards: [{ name: main.name, enhanced: false }, ...others] };
  const t = madeTable(base, [0.3, 0, 0]);
  [part.id, bonus.id].forEach((id, k) => t.itemAt.set(id, 3 + k));
  t.hero.set(base.hero, [0.3, 0, 0, 0.12, 0.05]);
  t.itemRound = new Array<number>(25).fill(0);
  t.enhanced = new Array<number>(5).fill(0);
  const plain = callFor(side.input, side.grades, base, { win: t }).plates[0];
  assert.equal(plain.score, 0.3);
  const owned: Reads = { ...base, owned: [part.id], cards: [{ name: main.name, enhanced: false, bonus: [{ name: bonus.name, active: false }] }, ...others] };
  const net = callFor(side.input, side.grades, owned, { win: t }).plates[0];
  assert.equal(net.score, 0.23);
  assert.deepEqual(net.hover, ['Win value +0.23', 'On this hero +0.30', 'Rounds left 0.00', `Uses up ${part.name} −0.12`, `Bonus ${bonus.name} +0.05`]);
  const none = callFor(side.input, side.grades, { ...owned, cards: [{ name: main.name, enhanced: false, bonus: [] }, ...others] }, { win: t }).plates[0];
  assert.equal(none.score, 0.18);
  const unread = callFor(side.input, side.grades, { ...owned, cards: [{ name: main.name, enhanced: false }, ...others] }, { win: t }).plates[0];
  assert.ok((unread.score as number) > 0.18 && (unread.score as number) <= 0.23);
  assert.match(unread.hover[4], /^Bonus, average of \d+ tier 2 items \+0\.\d\d$/);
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
  for (const p of c.plates) assert.deepEqual([p.sign, p.grade, p.values], ['?', '?', []]);
});

test('with one card unread the call is the better of the two read cards by win value, the unread plate stays unscored and no re-roll is called', () => {
  const r = { ...LOGGED[1], rerolls: 1 };
  const cards = [{ name: 'No Such Card', enhanced: false }, ...r.cards.slice(1)];
  const c = callFor(side.input, side.grades, { ...r, cards }, { win: madeTable(r, [0.5, 0.1, 0.3]), fitted: withKeep(LOW) });
  assert.deepEqual([c.plates[0].score, c.plates[0].itemId, c.plates[0].sign, c.plates[0].look], [null, null, '?', 'other']);
  assert.deepEqual([c.take, c.reroll, c.gap, c.call], [3, false, null, `take ${r.cards[2].name}`]);
  assert.deepEqual(
    c.plates.map((p) => p.slot),
    [1, 2, 3],
  );
  assert.ok((c.plates[2].score as number) > (c.plates[1].score as number));
  assert.equal(c.plates[2].look, 'take');
});

test('a card the win table has no row for keeps its rule plate and the call is the better of the other two', () => {
  const r = LOGGED[1];
  const t = madeTable(r, [0.1, 0.3, 0.9]);
  t.itemAt.delete(idsOf(r)[2]);
  const c = callFor(side.input, side.grades, r, { win: t });
  assert.equal(c.take, 2);
  assert.deepEqual([c.plates[2].values, c.plates[2].sign], [[], '?']);
  assert.ok(c.plates[1].values.length);
});

test('with two cards unread the rule call stands', () => {
  const cards = [{ name: 'No Such Card', enhanced: false }, { name: 'Nor This', enhanced: false }, LOGGED[1].cards[2]];
  const c = callFor(side.input, side.grades, { ...LOGGED[1], cards }, { win });
  assert.equal(c.best, null);
  for (const p of c.plates) assert.deepEqual(p.values, []);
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
  assert.deepEqual(call.plates[1].hover, ['Win value −0.80', 'On this hero +0.20', 'Rounds left −1.00']);
});

const pickOrder = (r: Reads): number[] => {
  const cards = fitCardsOf(r, ruleCall(side.input, side.grades, r), infoFor(side.input));
  assert.ok(cards);
  const u = scoreSet(fitted, r.hero, cards).utility;
  return u.map((_, i) => i).sort((a, b) => u[b] - u[a]);
};

test('among cards inside the win-value band the take is the one with the highest pick utility, and its box shows the pick value', () => {
  const r = { ...LOGGED[1], rerolls: 0 };
  const [top, , last] = pickOrder(r);
  const values = [0, 0, 0];
  values[last] = 0.07;
  const c = callFor(side.input, side.grades, r, { win: madeTable(r, values), fitted: withKeep(LOW) });
  assert.equal(c.plates[last].score, 0.35);
  assert.deepEqual([c.take, c.tie], [top + 1, 0]);
  assert.equal(c.call, `take ${r.cards[top].name}`);
  assert.equal(c.plates[top].hover[3], 'Pick value 0.00');
  assert.match(c.plates[last].hover[3], /^Pick value −\d+\.\d\d$/);
  for (const p of c.plates) assert.ok(!p.hover.includes('Behind on win value'));
});

test('a card outside the band is not taken whatever its pick utility, and its box says it is behind on win value', () => {
  const r = { ...LOGGED[1], rerolls: 0 };
  const [top, , last] = pickOrder(r);
  const values = [0.08, 0.08, 0.08];
  values[top] = 0;
  values[last] += 0.001;
  const c = callFor(side.input, side.grades, r, { win: madeTable(r, values), fitted: withKeep(LOW) });
  assert.notEqual(c.take, top + 1);
  assert.deepEqual(
    c.plates.map((p) => p.hover.includes('Behind on win value')),
    [0, 1, 2].map((i) => i === top),
  );
  const late = callFor(side.input, side.grades, { ...r, round: 5 }, { win: madeTable(r, [0.08, 0, 0]), fitted: withKeep(LOW) });
  assert.deepEqual([late.take, late.plates[1].hover.includes('Behind on win value')], [1, true]);
  const inside = callFor(side.input, side.grades, { ...r, round: 5 }, { win: madeTable(r, [0.07, 0, 0]), fitted: withKeep(LOW) });
  assert.ok(inside.plates.every((p) => !p.hover.includes('Behind on win value')));
});

test("a second card is close when it is inside the band and its pick utility is within the round's set-1 keep value of the take's", () => {
  const r = { ...LOGGED[1], rerolls: 0 };
  const [top, second, last] = pickOrder(r);
  const flat = madeTable(r, [0, 0, 0]);
  const near = callFor(side.input, side.grades, r, { win: flat, fitted: withKeep(HIGH) });
  assert.deepEqual([near.take, near.tie], [top + 1, second + 1]);
  for (const p of near.plates.filter((x) => x.look === 'take')) assert.ok(p.lead.some((n) => n.startsWith('Close call with ')));
  assert.equal(callFor(side.input, side.grades, r, { win: flat, fitted: withKeep(LOW) }).tie, 0);
  const values = [0.08, 0.08, 0.08];
  values[second] = 0;
  const far = callFor(side.input, side.grades, r, { win: madeTable(r, values), fitted: withKeep(HIGH) });
  assert.deepEqual([far.take, far.tie], [top + 1, last + 1]);
  assert.equal(callFor(side.input, side.grades, r, { win: flat, fitted: { ...fitted, keep: undefined } }).tie, 0);
});

test('the deal estimate of a set is computed once and a redraw with a bonus name read uses it again', () => {
  const extras = { win, fitted };
  const r = { ...LOGGED[1], rerolls: 1 };
  const named = { ...r, cards: r.cards.map((c, i) => (i === 0 ? { ...c, bonus: [{ name: LOGGED[0].cards[0].name, active: false }] } : c)) };
  callFor(side.input, side.grades, LOGGED[0], extras);
  const before = estimates.made;
  const first = callFor(side.input, side.grades, r, extras);
  assert.equal(estimates.made, before + 1);
  assert.deepEqual(callFor(side.input, side.grades, r, extras), first);
  const redrawn = callFor(side.input, side.grades, named, extras);
  assert.equal(estimates.made, before + 1);
  assert.ok(first.deals !== null && first.deals > 500);
  callFor(side.input, side.grades, LOGGED[0], extras);
  assert.equal(estimates.made, before + 2);
  assert.deepEqual(callFor(side.input, side.grades, named, extras), redrawn);
  assert.equal(estimates.made, before + 3);
});
