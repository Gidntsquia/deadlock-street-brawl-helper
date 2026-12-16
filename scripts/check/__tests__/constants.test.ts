import assert from 'node:assert/strict';
import { test } from 'node:test';
import { numbersIn, unsourced } from '../constants.ts';

test('every number but 0 and 1 is found under the name that holds it', () => {
  const found = numbersIn('a.ts', 'const DEALS = 600;\nfunction f(x: number): number {\n  return x * 0 + 1 + 2.5;\n}\n');
  assert.deepEqual(
    found.map((f) => f.key),
    ['a.ts:DEALS:600', 'a.ts:f:2.5'],
  );
  assert.equal(found[1].line, 3);
});

test('a number with no source, a source of an unknown kind and a source for no number are all reported', () => {
  const found = numbersIn('a.ts', 'const A = 7;\nconst B = 9;\nconst C = 4;\n');
  const bad = unsourced(found, {
    'a.ts:A:7': { kind: 'data count', from: 'the Fit sets' },
    'a.ts:B:9': { kind: 'set by hand', from: 'a guess' },
    'a.ts:D:3': { kind: 'game rule', from: 'three cards a set' },
  });
  assert.deepEqual(bad, ['a.ts:B:9 (line 2)', 'a.ts:C:4 (line 3)', 'a.ts:D:3 (listed, not in the code)']);
});
