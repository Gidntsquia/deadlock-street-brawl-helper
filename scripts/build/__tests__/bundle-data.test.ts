import assert from 'node:assert/strict';
import { test } from 'node:test';
import { enhancedFactor, kitProfile, statValue } from '@app/src/brawl/kit';
import type { Ability, Hero, Item } from '@app/src/types';
import { fullData, slimData } from '../bundle-data.ts';

const full = fullData();
const slim = slimData(full, '');
const packedHeroes = slim.heroes as unknown as Hero[];
const packedItems = slim.items as unknown as Item[];
const packedAbilities = slim.abilities as unknown as Ability[];

test('the packed heroes have the kit profile of the full data', () => {
  assert.equal(packedHeroes.length, full.heroes.length);
  full.heroes.forEach((hero, i) => assert.deepEqual(kitProfile(packedHeroes[i], packedAbilities), kitProfile(hero, full.abilities), hero.name));
});

test('the packed items are worth what the full items are, plain and enhanced, on every hero', () => {
  assert.equal(packedItems.length, full.items.length);
  full.items.forEach((item, i) => {
    assert.equal(statValue(packedItems[i], {}), statValue(item, {}), item.name);
    for (const hero of full.heroes) assert.deepEqual(enhancedFactor(hero, packedItems[i]), enhancedFactor(hero, item), `${item.name} on ${hero.name}`);
  });
});

test('the packed data holds no ability text and only priced item stats', () => {
  assert.ok(Math.max(...packedAbilities.map((a) => a.description.length)) <= 'fire rate'.length);
  const keys = new Set(packedItems.flatMap((i) => Object.keys(i.properties)));
  assert.ok(keys.has('WeaponPower') && keys.has('TechPower'));
  assert.ok(keys.size <= 32, `${keys.size} keys`);
});
