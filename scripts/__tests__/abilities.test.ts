// npm run abilities: how the orders are counted, which of two tied orders leads, the 30-match cut, and the
// file the mod carries.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { roundsOfOrder } from '../../src/draft/pips.ts';
import { ROOT } from '../lib.ts';
import { abilityOrders, fullData } from '../slim.ts';
import { ORDER_MIN, ORDERS, OrderTally, lowerSlotsFirst, roundsPlayed, setsOf } from '../train/abilities.ts';

function must<T>(x: T | null | undefined): T {
  assert.ok(x !== null && x !== undefined);
  return x;
}

const pill = (name: string): number => {
  const [slot, tier] = name.split('.').map(Number);
  return (slot - 1) * 3 + tier - 1;
};
const order = (s: string): number[] => s.split(' ').map(pill);
const A = '1.1 1.2 4.1 4.2 1.3 2.1 4.3 2.2 3.1 3.2 2.3 3.3';
const B = '1.1 1.2 3.1 3.2 1.3 2.1 3.3 2.2 4.1 4.2 2.3 4.3';
const add = (t: OrderTally, o: string, matches: number, wins: number): void => {
  for (let n = 0; n < matches; n++) t.add(order(o), n < wins);
};

test('orders are counted as five sets, and only from players with all 12 points', () => {
  const t = new OrderTally();
  add(t, A, 3, 1);
  // the same sets in another order inside the rounds
  t.add(order('4.1 4.2 1.1 1.2 2.1 1.3 4.3 3.2 3.1 2.2 3.3 2.3'), true);
  t.add(order(A).slice(0, 11), true);
  t.add([], true);
  assert.equal(t.full, 4);
  assert.deepEqual(
    t.ranked().map((c) => [c.matches, c.wins]),
    [[4, 2]],
  );
  assert.deepEqual(setsOf(t.ranked()[0].rounds), [['1.1', '4.1', '1.2', '4.2'], ['2.1', '1.3'], ['4.3'], ['3.1', '2.2', '3.2'], ['2.3', '3.3']]);
});

test('two orders with the same count: more wins leads, then the one with the lower slots first', () => {
  const wins = new OrderTally();
  add(wins, A, 40, 18);
  add(wins, B, 40, 19);
  assert.deepEqual(must(wins.lead()).rounds, roundsOfOrder(order(B)));
  const slots = new OrderTally();
  add(slots, A, 40, 20);
  add(slots, B, 40, 20);
  // B buys slot 3 in round 1 where A buys slot 4
  assert.ok(lowerSlotsFirst(must(roundsOfOrder(order(B))), must(roundsOfOrder(order(A)))) < 0);
  assert.deepEqual(must(slots.lead()).rounds, roundsOfOrder(order(B)));
  // the count comes before either
  const count = new OrderTally();
  add(count, A, 41, 0);
  add(count, B, 40, 40);
  assert.deepEqual(must(count.lead()).rounds, roundsOfOrder(order(A)));
});

test('the cut: a leading order with 30 matches ships, with 29 the hero keeps the model marking', () => {
  assert.equal(ORDER_MIN, 30);
  const under = new OrderTally();
  add(under, A, 29, 29);
  add(under, B, 28, 0);
  assert.equal(under.lead(), null);
  under.add(order(A), false);
  assert.equal(must(under.lead()).matches, 30);
  assert.equal(new OrderTally().lead(), null);
});

test('rounds as played, for the agreement figure: a round counts once a later round was started or every point spent', () => {
  const whole = roundsPlayed(order(A));
  assert.equal(whole.closed, 5);
  assert.deepEqual(
    whole.sets.map((s) => s.length),
    [4, 2, 1, 3, 2],
  );
  // six points spent: round 1 is not closed until a round-2 point is bought
  assert.equal(roundsPlayed(order(A).slice(0, 4)).closed, 0);
  assert.equal(roundsPlayed(order(A).slice(0, 5)).closed, 1);
  assert.equal(roundsPlayed(order(A).slice(0, 11)).closed, 4);
  assert.equal(roundsPlayed([]).closed, 0);
});

test("the file the mod carries: Solomon's five sets, every hero with an order or named as on the model's marking", { skip: !existsSync(ORDERS) }, () => {
  const f = JSON.parse(readFileSync(ORDERS, 'utf8'));
  const full = fullData();
  const solomon = (full.heroes as { id: number; name: string }[]).find((h) => h.name === 'Solomon');
  assert.ok(solomon);
  // the plan's names for Solomon's four slots
  const names = ['Bishop', 'Knight', 'Rook', 'Queen'];
  const named = (f.heroes[String(solomon.id)].sets as string[][]).map((s) => s.map((p) => `${names[Number(p[0]) - 1]}${p[2]}`).join(' '));
  assert.deepEqual(named, ['Bishop1 Queen1 Bishop2 Queen2', 'Knight1 Bishop3', 'Queen3', 'Rook1 Knight2 Rook2', 'Knight3 Rook3']);
  const carried = abilityOrders();
  for (const h of full.heroes) {
    const o = f.heroes[String(h.id)];
    assert.equal(!!o, !f.model.includes(h.name), h.name);
    if (!o) continue;
    assert.ok(o.matches >= ORDER_MIN && o.matches <= o.full && o.wins <= o.matches, h.name);
    assert.deepEqual(carried[String(h.id)], o.rounds);
    assert.equal(o.rounds.length, 12);
    assert.deepEqual(setsOf(o.rounds), o.sets);
  }
  assert.equal(Object.keys(f.heroes).length + f.model.length, full.heroes.length);
  // both shares on the later matches' rounds
  const a = f.agreement;
  assert.ok(a.rounds > 50000 && a.matches > 20000);
  for (const s of [a.model, a.order]) assert.ok(s.share > 0 && s.share < 1 && Math.abs(s.hits / a.rounds - s.share) < 0.0001);
  assert.equal(
    a.byRound.reduce((n: number, r: { rounds: number }) => n + r.rounds, 0),
    a.rounds,
  );
  assert.ok(existsSync(join(ROOT, 'data', 'ability-orders.json')));
});
