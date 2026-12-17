import assert from 'node:assert/strict';
import { test } from 'node:test';
import { estimates } from '../../../src/draft/core/call.ts';
import { LOGGED } from '../../../src/draft/core/__tests__/fixtures.ts';
import { gameCalls } from '../call-time.ts';

test("on the game's path two calls of one set with a re-roll left make one deal estimate, and the next set makes one more", () => {
  const callOf = gameCalls();
  const before = estimates.made;
  const first = callOf(LOGGED[0]);
  const second = callOf(LOGGED[0]);
  assert.ok(first && first.deals !== null);
  assert.deepEqual(second, first);
  assert.equal(estimates.made - before, 1);
  callOf(LOGGED[1]);
  assert.equal(estimates.made - before, 2);
});
