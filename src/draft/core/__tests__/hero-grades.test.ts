import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftGroupOf, HERO_INPUTS, heroTiersOf } from '../hero-grades.ts';
import { PAIRED_FIT_INPUTS } from '../fit-table.ts';
import { draftable } from '../items.ts';
import { ROW_KEYS } from '../types.ts';
import { sideOf, table } from './fixtures.ts';

const m = table();

test("a hero's letters split the ranked items one tenth S, two A, four B, two C, one D, best value first", () => {
  for (const hero of [13, 85]) {
    const { input } = sideOf(hero);
    const ranked = [...heroTiersOf(input, m).values()].filter((t) => t.grade !== '-').sort((a, b) => b.h - a.h);
    const n = ranked.length;
    assert.ok(n > 100, String(n));
    const count = (g: string): number => ranked.filter((t) => t.grade === g).length;
    assert.deepEqual(
      ['S', 'A', 'B', 'C', 'D'].map(count),
      [1, 3, 7, 9, 10].map((t, k, all) => Math.round((t * n) / 10) - (k ? Math.round((all[k - 1] * n) / 10) : 0)),
    );
    assert.equal(
      ranked.map((t) => t.grade).join(''),
      ranked
        .map((t) => t.grade)
        .sort((a, b) => 'SABCD'.indexOf(a) - 'SABCD'.indexOf(b))
        .join(''),
    );
  }
});

test('every draftable item has a value, the letters differ between heroes, and a second read is the same map', () => {
  const a = sideOf(13).input;
  const b = sideOf(85).input;
  const ta = heroTiersOf(a, m);
  const tb = heroTiersOf(b, m);
  for (const it of a.items.filter(draftable)) assert.ok(Number.isFinite(ta.get(it.id)?.h));
  assert.ok([...ta].some(([id, t]) => t.grade !== '-' && tb.get(id)?.grade !== t.grade));
  assert.equal(heroTiersOf(a, m), ta);
});

test('every input of the table falls in one group, and the hero value reads five of the rule rows', () => {
  assert.deepEqual(
    HERO_INPUTS.map((j) => ROW_KEYS[j]),
    ['winLift', 'pop', 'kit', 'tier', 'unbacked'],
  );
  const groups = new Set(Array.from({ length: PAIRED_FIT_INPUTS }, (_, j) => draftGroupOf(j)));
  assert.deepEqual([...groups].sort(), ['enemy', 'enh', 'fit', 'items', 'other', 'round']);
});
