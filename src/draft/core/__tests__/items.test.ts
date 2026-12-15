import assert from 'node:assert/strict';
import { test } from 'node:test';
import { componentsOf, draftable, gradesOf, itemByName, norm } from '../items.ts';
import { full } from './fixtures.ts';

test('names compare without case, curly quotes or doubled spaces', () => {
  assert.equal(norm('  Enchanter’s   Emblem '), "enchanter's emblem");
  assert.equal(itemByName(full.items, 'ENCHANTER’S EMBLEM')?.name, "Enchanter's Emblem");
  assert.equal(itemByName(full.items, 'No Such Card'), null);
});

test('a name finds only an item that can be drafted', () => {
  const off = full.items.find((i) => !draftable(i) && !full.items.some((j) => draftable(j) && norm(j.name) === norm(i.name)));
  assert.ok(off);
  assert.equal(itemByName(full.items, off.name), null);
  for (const i of full.items.filter(draftable)) assert.ok(i.item_tier >= 1 && !i.disabled);
});

test('every drafted item of the tier list has a letter', () => {
  const grades = gradesOf(full.tiers, full.items);
  assert.ok(grades.size > 100, String(grades.size));
  for (const g of grades.values()) assert.match(g, /^[SABCDF]$/);
  assert.equal(gradesOf(full.tiers, full.items), grades);
});

test('the parts of an item are its components and theirs', () => {
  const top = full.items.find(
    (i) => draftable(i) && (i.component_items ?? []).some((c) => (full.items.find((x) => x.class_name === c)?.component_items ?? []).length),
  );
  assert.ok(top);
  const parts = componentsOf(full.items, top);
  for (const c of top.component_items ?? []) {
    assert.ok(parts.has(c));
    for (const k of full.items.find((x) => x.class_name === c)?.component_items ?? []) assert.ok(parts.has(k));
  }
  assert.ok(parts.size > (top.component_items ?? []).length);
});
