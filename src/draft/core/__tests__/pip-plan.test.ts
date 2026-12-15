import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AP_SUMS, orderPlan, type PipState, pipPlan, roundsOfOrder } from '../pip-plan.ts';

const ORDER = [1, 2, 5, 1, 3, 6, 2, 4, 7, 8, 9, 10];
const state = (bought: string[], buyable: string[]): PipState[] =>
  Array.from({ length: 12 }, (_, i) => {
    const k = `${Math.floor(i / 3) + 1}:${(i % 3) + 1}`;
    return { bought: bought.includes(k), buyable: buyable.includes(k) };
  });
const keys = (w: { ability: number; tier: number }[]): string[] => w.map((x) => `${x.ability + 1}:${x.tier}`);
const AP = [2, 3];

test('the marks are everything the points of the round buy, not only the next purchase', () => {
  assert.deepEqual(keys(pipPlan(ORDER, 2, state([], ['1:1', '2:1', '3:1', '4:1']), null, AP).marks), ['1:1', '2:1', '1:2', '3:1']);
  assert.deepEqual(keys(pipPlan(ORDER, 2, state(['4:1'], ['1:1', '2:1', '3:1']), null, AP).marks), ['1:1', '2:1', '1:2']);
  assert.deepEqual(keys(pipPlan(ORDER, 2, state(['1:1', '2:1', '3:1'], ['1:2', '2:2']), null, AP).marks), ['1:2']);
  assert.deepEqual(pipPlan(ORDER, 1, state(['1:1', '2:1'], []), null, AP).marks, []);
  assert.deepEqual(keys(pipPlan(ORDER, 1, state(['1:1', '2:1'], ['3:1']), null, AP).marks), ['3:1']);
  assert.deepEqual(pipPlan(ORDER, 2, null).marks, []);
});

test('a rating goes before the order, and is asked again after each planned pill', () => {
  const asked: number[] = [];
  const rate = (a: number, _t: number, planned: { ability: number; tier: number }[]): number => {
    asked.push(planned.length);
    return a === 2 ? 1 : 0;
  };
  assert.deepEqual(keys(pipPlan(ORDER, 1, state([], ['1:1', '2:1', '3:1']), rate, AP).marks), ['3:1', '1:1']);
  assert.deepEqual(keys(pipPlan(ORDER, 2, state([], []), rate, AP).marks), ['3:1', '3:2', '1:1', '2:1']);
  assert.ok(asked.includes(0) && asked.includes(1) && asked.includes(3), String(asked));
});

test('the plan counts points owed, spent and left', () => {
  const plan = pipPlan(ORDER, 2, state(['1:1', '2:1'], []), null, AP);
  assert.deepEqual([plan.owed, plan.spent, plan.budget], [5, 2, 3]);
  assert.deepEqual(
    plan.marks.map((x) => x.cost),
    [2, 1],
  );
});

test('a 12-point order becomes the round each pill is bought in', () => {
  const order = [0, 3, 6, 9, 1, 4, 7, 10, 2, 5, 8, 11];
  const rounds = roundsOfOrder(order);
  assert.ok(rounds);
  assert.equal(rounds[0], 1);
  assert.ok(rounds.every((r) => r >= 1 && r <= AP_SUMS.length));
  for (let a = 0; a < 4; a++) assert.ok(rounds[a * 3] <= rounds[a * 3 + 1] && rounds[a * 3 + 1] <= rounds[a * 3 + 2]);
  assert.equal(roundsOfOrder(order.slice(1)), null);
  assert.equal(roundsOfOrder([0, 0, ...order.slice(2)]), null);
});

test("the order's plan marks the pills of the rounds reached, cheapest first, and stops at one it cannot afford", () => {
  const rounds = [1, 2, 3, 1, 2, 3, 2, 3, 3, 2, 3, 3];
  assert.deepEqual(keys(orderPlan(rounds, 1, state([], []), AP).marks), ['1:1', '2:1']);
  assert.deepEqual(keys(orderPlan(rounds, 2, state(['1:1', '2:1'], []), AP).marks), ['3:1', '4:1']);
  assert.deepEqual(orderPlan(rounds, 2, null, AP).marks, []);
  assert.deepEqual(orderPlan(rounds.slice(1), 2, state([], []), AP).marks, []);
});
