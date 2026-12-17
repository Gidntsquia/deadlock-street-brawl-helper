import assert from 'node:assert/strict';
import { test } from 'node:test';
import { overLimit } from '../comments.ts';

test('a file may hold one comment of at most two lines', () => {
  assert.deepEqual(overLimit('const a = 1;\n', 'a.ts'), []);
  assert.deepEqual(overLimit('// why\n// it is so\nconst a = 1;\n', 'a.ts'), []);
  assert.deepEqual(overLimit('const a = 1; // why\n', 'a.ts'), []);
  assert.deepEqual(overLimit('# why\nx = 1\n', 'a.py'), []);
});

test('a second comment or a third line is over the limit', () => {
  assert.deepEqual(overLimit('// one\nconst a = 1;\n// two\nconst b = 2;\n', 'a.ts'), ['a.ts: 2 comments']);
  assert.deepEqual(overLimit('// one\n// two\n// three\nconst a = 1;\n', 'a.ts'), ['a.ts:1 a comment of 3 lines']);
  assert.deepEqual(overLimit('/* one\n two\n three */\nconst a = 1;\n', 'a.ts'), ['a.ts:1 a comment of 3 lines']);
});
