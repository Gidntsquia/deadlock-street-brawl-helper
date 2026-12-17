import assert from 'node:assert/strict';
import { test } from 'node:test';
import { itemByName } from '../items.ts';
import { nameSlots, type SlotRead, unnamedLine } from '../slot-names.ts';
import { full } from './fixtures.ts';

const id = (n: string): number => {
  const it = itemByName(full.items, n);
  assert.ok(it, n);
  return it.id;
};
const TABLE = [
  { id: id('Extended Magazine'), cls: 'clipSize', type: 'weapon', tier: 1, active: false },
  { id: id('Weapon Shielding'), cls: 'bulletShield', type: 'vitality', tier: 2, active: false },
  { id: id('Spirit Shielding'), cls: 'bulletShield', type: 'vitality', tier: 2, active: false },
  { id: id('Battle Vest'), cls: 'bulletShield', type: 'vitality', tier: 2, active: false },
  { id: id('Express Shot'), cls: '', type: 'weapon', tier: 3, active: false },
];
const nameOf = (i: number): string => full.items.find((x) => x.id === i)?.name ?? '';
const slot = (i: number, cls: string, type: string, tier: number, localized = ''): SlotRead => ({
  index: i,
  cls,
  type,
  tier,
  active: false,
  enhanced: i === 0,
  localized,
});
const SHIELD = slot(1, 'bulletShield', 'vitality', 2);
const named = (slots: SlotRead[], seen: string[] = [], picked: string[] = []) => nameSlots(TABLE, nameOf, slots, seen, picked);

test('a slot whose class fits one item is named by class; one that fits three is left out and the line says which three', () => {
  const out = named([slot(0, 'clipSize', 'weapon', 1), SHIELD, slot(2, '', 'weapon', 3)]);
  assert.deepEqual(
    out.map((s) => [s.name, s.route]),
    [
      ['Extended Magazine', 'class'],
      ['', 'none'],
      ['Express Shot', 'class'],
    ],
  );
  assert.equal(out[0].enhanced, true);
  assert.deepEqual(out[1].candidates, ['Weapon Shielding', 'Spirit Shielding', 'Battle Vest']);
  assert.equal(
    unnamedLine(out),
    'One owned item is not identified (it is Weapon Shielding or Spirit Shielding or Battle Vest), so advice leaves it out. Hover it in your item grid to fix this',
  );
  assert.match(unnamedLine(named([slot(3, 'unknown', 'spirit', 4)])), /no item fits its icon/);
});

test("among several items of a class, the icon's own name decides, and only a name of that class", () => {
  const out = named([{ ...SHIELD, localized: 'Spirit Shielding' }]);
  assert.deepEqual([out[0].name, out[0].route], ['Spirit Shielding', 'localize']);
  assert.equal(named([{ ...SHIELD, localized: 'Extended Magazine' }])[0].route, 'none');
});

test('a name seen in a tooltip names the slot when it settles the whole group; a picked card goes before it', () => {
  let out = named([SHIELD], ['Monster Rounds', 'battle vest']);
  assert.deepEqual([out[0].name, out[0].route, unnamedLine(out)], ['Battle Vest', 'tooltip', '']);
  out = named([SHIELD, { ...SHIELD, index: 2 }], ['Battle Vest', 'Weapon Shielding']);
  assert.deepEqual(out.map((s) => s.name).sort(), ['Battle Vest', 'Weapon Shielding']);
  assert.ok(named([SHIELD, { ...SHIELD, index: 2 }], ['Battle Vest']).every((s) => s.route === 'none'));
  out = named([SHIELD], ['Battle Vest'], ['Weapon Shielding']);
  assert.deepEqual([out[0].name, out[0].route], ['Weapon Shielding', 'pick']);
});
