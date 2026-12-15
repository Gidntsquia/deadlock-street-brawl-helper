import assert from 'node:assert/strict';
import { test } from 'node:test';
import { imbueStats, suggestImbue } from '../imbue.ts';

test('the packed rows read as bar, matches, wins', () => {
  assert.deepEqual(imbueStats([1, 199, 199, 2, 200, 100]), [
    { bar: 1, matches: 199, wins: 199 },
    { bar: 2, matches: 200, wins: 100 },
  ]);
  assert.deepEqual(imbueStats(null), []);
  assert.deepEqual(imbueStats([1, 2]), []);
});

test('win rate decides among bars with 200 matches; a non-ultimate imbue leaves bar 4 out', () => {
  const rows = imbueStats([1, 199, 199, 2, 200, 100, 3, 5000, 2400, 4, 300, 180]);
  assert.equal(suggestImbue(rows, false), 4);
  assert.equal(suggestImbue(rows, true), 2);
});

test('with no bar at 200 matches the most played bar is suggested, and no rows is no suggestion', () => {
  assert.equal(suggestImbue(imbueStats([1, 10, 9, 2, 150, 30, 3, 199, 1]), false), 3);
  assert.equal(suggestImbue([], false), 0);
  assert.equal(suggestImbue(imbueStats([5, 900, 800, 0, 900, 800]), false), 0);
});
