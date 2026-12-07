// The built draft script, run against a HUD in the shape the probe confirmed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callFor, candidatesOf, gradesOf, pillsFor, type Reads } from '../../src/draft/core.ts';
import { inputFor, tierData } from '../../src/draft/data.ts';
import { draftScript, namesScript } from '../draft-build.ts';
import { slimData } from '../slim.ts';
import { P, World, deal, makeHud, setIcon, type Hud } from './mock-panorama.ts';

const js = await draftScript();
const slim = slimData();
const HERO = 1;
const input = inputFor(slim, HERO)!;
const grades = gradesOf(tierData(slim), input.items);
const ENEMIES = [2, 3, 4, 6];
const reads = (names: string[], over: Partial<Reads> = {}): Reads => ({ hero: HERO, enemies: ENEMIES, cards: names.map((name) => ({ name, enhanced: false })), round: 1, choice: 1, rerolls: 1, owned: [], ...over });
const pool = (input.items as { name: string; item_tier: number; disabled?: boolean; shopable?: boolean }[]).filter((i) => !i.disabled && i.item_tier === 1 && i.shopable !== false).map((i) => i.name);
/** The first set of tier 1 items the engine takes a card from, and the first it re-rolls. */
function findSet(want: 'take' | 'reroll'): string[] {
  for (let a = 0; a < pool.length - 2; a++) {
    for (let b = a + 1; b < pool.length - 1; b++) {
      const names = [pool[a], pool[b], pool[b + 1]];
      const c = callFor(input, grades, reads(names));
      if (want === 'reroll' ? c.reroll : c.take > 0 && !c.reroll) return names;
    }
  }
  throw new Error(`no ${want} set among tier 1 items`);
}
const TAKE = findSet('take');
const REROLL = findSet('reroll');

function start(hud: Hud = makeHud(HERO, ENEMIES)): { w: World; h: Hud } {
  const w = new World();
  w.run(js, hud.draft);
  w.step(100);
  return { w, h: hud };
}
const on = (h: Hud, id: string): boolean => h.draft.FindChildTraverse(id)!.BHasClass('SbhOn');
const txt = (h: Hud, id: string): string => h.draft.FindChildTraverse(id)!.text;
const json = (w: World, kind: string): any[] => w.values(kind).map((v) => JSON.parse(v));
const platesOn = (h: Hud): boolean[] => [1, 2, 3].map((i) => on(h, 'SbhSlot' + i));
function all(p: P, out: P[] = []): P[] {
  out.push(p);
  for (const c of p.children) all(c, out);
  return out;
}

test('three plates appear together within 400 ms of the names, with the app\'s call', () => {
  const { w, h } = start();
  assert.match(w.values('start')[0], /"version":"0\.3\.0"/);
  assert.deepEqual(platesOn(h), [false, false, false]);
  deal(h, TAKE);
  w.step(40);
  const early = platesOn(h);
  assert.ok(early.every((x) => x === early[0]), 'never a partial set of plates');
  w.step(360);
  assert.deepEqual(platesOn(h), [true, true, true]);
  const want = callFor(input, grades, reads(TAKE));
  const d = json(w, 'draft')[0];
  assert.ok(d.ms <= 400, `plates after ${d.ms} ms`);
  assert.equal(d.call, want.call);
  assert.deepEqual(d.enemies, ENEMIES);
  assert.deepEqual([d.hero, d.round, d.choice, d.rerolls], [HERO, 1, 1, 1]);
  want.plates.forEach((p, i) => {
    assert.equal(txt(h, 'SbhTier' + (i + 1)), p.grade);
    assert.equal(txt(h, 'SbhScore' + (i + 1)), `Score: ${p.score!.toFixed(2)}`);
    const plate = h.draft.FindChildTraverse('SbhPlate' + (i + 1))!;
    assert.equal(plate.BHasClass('SbhTake'), p.slot === want.take);
    assert.equal(plate.BHasClass('SbhDim'), p.slot !== want.take);
    assert.equal(on(h, 'SbhVeil' + (i + 1)), p.slot !== want.take);
    assert.equal(on(h, 'SbhRing' + (i + 1)), p.slot === want.take);
  });
  assert.equal(on(h, 'SbhRerollSlot'), false);
  // the plate sits above its card's circle, the ring on the circle
  const slot = h.draft.FindChildTraverse('SbhSlot2')!;
  assert.deepEqual([slot.style.marginLeft, slot.style.marginTop, slot.style.width], ['760px', '208px', '400px']);
  const ring = h.draft.FindChildTraverse('SbhRing2')!;
  assert.deepEqual([ring.style.marginLeft, ring.style.marginTop, ring.style.width], ['782px', '251px', '356px']);
});

test('nothing is added to a card and no game event is listened to', () => {
  const { w, h } = start();
  deal(h, TAKE);
  w.step(300);
  for (const c of h.cards) {
    assert.equal(c.children.length, 2);
    for (const p of all(c)) assert.equal(p.events.size, 0);
  }
  assert.equal(w.unhandled.size, 0);
  assert.equal(w.handlers.length, 0);
  const withEvents = all(h.root).filter((p) => p.events.size).map((p) => p.id);
  assert.deepEqual(withEvents, ['SbhPlate1', 'SbhPlate2', 'SbhPlate3']);
  assert.deepEqual(all(h.draft.FindChildTraverse('SbhRoot')!).filter((p) => p.hittest).map((p) => p.id), ['SbhPlate1', 'SbhPlate2', 'SbhPlate3']);
  for (const bad of ['CitadelPurchaseModItem', 'CitadelShopModIconClickedInPurchasePanel', 'SetFocus']) assert.ok(!js.includes(bad), bad);
});

test('a name that matches no item gets a grey ? plate and no re-roll call', () => {
  const { w, h } = start();
  deal(h, [TAKE[0], 'Not An Item', TAKE[2]]);
  w.step(200);
  assert.deepEqual(platesOn(h), [true, true, true]);
  assert.equal(txt(h, 'SbhTier2'), '?');
  assert.equal(txt(h, 'SbhScore2'), '?');
  assert.equal(h.draft.FindChildTraverse('SbhPlate2')!.BHasClass('SbhTake'), false);
  assert.equal(on(h, 'SbhRerollSlot'), false);
});

test('plates go when a card is selected or dismissed, the pick is logged, and the old names are not advised again', () => {
  const { w, h } = start();
  deal(h, TAKE, [false, true, false]);
  w.step(200);
  assert.match(txt(h, 'SbhEnh2'), /^Enhanced \+\d+\.\d\d$/);
  assert.equal(on(h, 'SbhEnh2'), true);
  assert.equal(on(h, 'SbhEnh1'), false);
  h.cards[1].classes.add('selected');
  h.cards[0].classes.add('dismiss');
  h.cards[2].classes.add('dismiss');
  w.step(60);
  assert.deepEqual(platesOn(h), [false, false, false]);
  assert.deepEqual(json(w, 'pick'), [{ draft: 1, name: TAKE[1], slot: 2, enhanced: true, round: 1, choice: 1 }]);
  // the next choice's label comes up over the old names for about a second
  h.count.text = 'CHOICE 2 OF 3';
  w.step(1000);
  assert.deepEqual(platesOn(h), [false, false, false]);
  assert.equal(json(w, 'draft').length, 1);
  // the new names land while the old selected and dismiss classes are still on the cards
  const next = [TAKE[2], TAKE[0], pool[pool.length - 1]];
  h.cards.forEach((c, i) => (c.FindChildTraverse('ItemName')!.text = next[i]));
  w.step(200);
  assert.deepEqual(platesOn(h), [true, true, true]);
  for (const c of h.cards) for (const s of ['selected', 'dismiss']) c.classes.delete(s);
  w.step(200);
  assert.deepEqual(platesOn(h), [true, true, true]);
  const d = json(w, 'draft');
  assert.equal(d.length, 2);
  assert.equal(d[1].choice, 2);
  assert.equal(json(w, 'pick').length, 1);
});

test('a re-roll call draws the RE-ROLL plate and greys every card, only while a re-roll is left', () => {
  const { w, h } = start();
  deal(h, REROLL);
  w.step(200);
  assert.equal(on(h, 'SbhRerollSlot'), true);
  assert.equal(on(h, 'SbhRerollRing'), true);
  const ring = h.draft.FindChildTraverse('SbhRerollRing')!;
  assert.deepEqual([ring.style.marginLeft, ring.style.marginTop, ring.style.width, ring.style.height], ['856px', '916px', '208px', '68px']);
  for (const i of [1, 2, 3]) {
    assert.equal(h.draft.FindChildTraverse('SbhPlate' + i)!.BHasClass('SbhDim'), true);
    assert.equal(on(h, 'SbhVeil' + i), true);
    assert.equal(on(h, 'SbhRing' + i), false);
  }
  assert.equal(json(w, 'reroll')[0].plate, true);
  // the count text changes: the plates are worked out again
  h.rerolls.text = '0 Re-Rolls Remaining';
  h.rerollPanel.classes.add('depleted');
  w.step(100);
  assert.equal(on(h, 'SbhRerollSlot'), false);
  assert.deepEqual(platesOn(h), [true, true, true]);
  const d = json(w, 'draft');
  assert.equal(d[1].redraw, true);
  assert.equal(d[1].rerolls, 0);
  assert.equal(d[1].call, callFor(input, grades, reads(REROLL, { rerolls: 0 })).call);
  // a card name changes (the re-roll): a new draft
  deal(h, TAKE);
  w.step(200);
  assert.equal(json(w, 'draft').filter((x) => !x.redraw).length, 2);
  assert.equal(txt(h, 'SbhScore1'), `Score: ${callFor(input, grades, reads(TAKE, { rerolls: 0 })).plates[0].score!.toFixed(2)}`);
});

test('no hero id: the line Hero not read and no plates', () => {
  const hud = makeHud(HERO, ENEMIES);
  hud.local.classes.delete('LocalPlayer');
  const { w, h } = start(hud);
  deal(h, TAKE);
  w.step(300);
  assert.deepEqual(platesOn(h), [false, false, false]);
  assert.equal(on(h, 'SbhLine'), true);
  assert.equal(txt(h, 'SbhLine'), 'Hero not read');
  assert.match(json(w, 'draft')[0].call, /Hero not read/);
});

test('owned items are named from the grid: by class, by the icon\'s own name, by a hovered tooltip', () => {
  const type = { weapon: 'isWeapon', vitality: 'isArmor', spirit: 'isTech' } as Record<string, string>;
  const single = slim.classes.find((c) => c.cls && slim.classes.filter((d) => d.cls === c.cls).length === 1)!;
  const shared = slim.classes.find((c) => candidatesOf(slim.classes, { i: 0, cls: c.cls, type: c.type, tier: c.tier, active: c.active, enhanced: false, localized: '' }).length >= 2)!;
  const group = candidatesOf(slim.classes, { i: 0, cls: shared.cls, type: shared.type, tier: shared.tier, active: shared.active, enhanced: false, localized: '' });
  const nameOf = (id: number): string => (slim.items as { id: number; name: string }[]).find((i) => i.id === id)!.name;
  const { w, h } = start();
  setIcon(h.icons[0], { cls: single.cls, type: type[single.type], tier: single.tier, active: single.active, enhanced: true });
  setIcon(h.icons[3], { cls: shared.cls, type: type[shared.type], tier: shared.tier, active: shared.active });
  deal(h, TAKE);
  w.step(300);
  assert.deepEqual(platesOn(h), [false, false, false]);
  assert.equal(txt(h, 'SbhLine'), `Owned item not identified: ${group.map((c) => nameOf(c.id)).join(' or ')}. Hover it in the item grid`);
  let slots = json(w, 'slot');
  assert.deepEqual([slots[0].slot, slots[0].route, slots[0].name, slots[0].enhanced, slots[0].cls], [0, 'class', nameOf(single.id), true, single.cls]);
  assert.equal(slots[1].route, 'none');
  // the tooltip script stores the name the player hovers
  const tip = new P('CitadelTooltipModDetails', 'Tip').add(new P('Label', 'ModName', [], nameOf(group[1].id)));
  h.root.add(tip);
  w.run(namesScript(), tip);
  w.step(400);
  assert.deepEqual(platesOn(h), [false, false, false], 'a tooltip that is not showing stores nothing');
  tip.classes.add('TooltipVisible');
  w.step(600);
  assert.deepEqual(platesOn(h), [true, true, true]);
  assert.equal(on(h, 'SbhLine'), false);
  assert.equal(json(w, 'name')[0].name, nameOf(group[1].id));
  slots = json(w, 'slot');
  assert.deepEqual([slots[slots.length - 1].route, slots[slots.length - 1].name], ['tooltip', nameOf(group[1].id)]);
  const d = json(w, 'draft');
  assert.deepEqual(d[d.length - 1].owned, [single.id, group[1].id]);
  // the icon's own name, when the game gives one
  const b = start();
  setIcon(b.h.icons[7], { cls: shared.cls, type: type[shared.type], tier: shared.tier, active: shared.active, modname: nameOf(group[0].id) });
  deal(b.h, TAKE);
  b.w.step(300);
  assert.deepEqual(platesOn(b.h), [true, true, true]);
  assert.deepEqual([json(b.w, 'slot')[0].route, json(b.w, 'draft')[0].owned], ['localize', [group[0].id]]);
});

test('this round\'s pills get a 2 px teal outline, gone when bought or when the round changes', () => {
  const { w, h } = start();
  deal(h, TAKE);
  w.step(300);
  const want = pillsFor(slim.stats[String(HERO)].pills, 1);
  assert.ok(want.length > 0);
  const marked = (): string[] => h.pips.flatMap((three, a) => three.flatMap((box, t) => (box.children.some((c) => c.id === 'SbhPip') ? [`${a}:${t + 1}`] : [])));
  assert.deepEqual(marked().sort(), want.map((p) => `${p.ability}:${p.tier}`).sort());
  const first = h.pips[want[0].ability][want[0].tier - 1];
  const mark = first.children.find((c) => c.id === 'SbhPip')!;
  assert.equal(mark.style.border, '2px solid #2ec4b6');
  assert.equal(mark.hittest, false);
  first.children[0].classes.add('hasAbilityUpgrade');
  w.step(100);
  assert.equal(marked().length, want.length - 1);
  h.round.text = 'ROUND 2';
  w.step(100);
  assert.deepEqual(marked(), []);
});

test('hovering a plate shows the breakdown rows, and the hover is logged', () => {
  const { w, h } = start();
  deal(h, TAKE);
  w.step(300);
  h.draft.FindChildTraverse('SbhPlate1')!.fire('onmouseover');
  assert.equal(on(h, 'SbhTip'), true);
  const p = callFor(input, grades, reads(TAKE)).plates[0];
  assert.equal(txt(h, 'SbhTipRow0'), `${p.name}  Score: ${p.score!.toFixed(2)}`);
  p.rows.forEach((r, k) => assert.equal(txt(h, 'SbhTipRow' + (k + 1)), r));
  assert.deepEqual(json(w, 'hover'), [{ draft: 1, slot: 1, name: p.name, rows: p.rows.length + 1 }]);
  h.draft.FindChildTraverse('SbhPlate1')!.fire('onmouseout');
  assert.equal(on(h, 'SbhTip'), false);
});
