// The built draft script, run against a HUD in the shape the probe confirmed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callFor, candidatesOf, gradesOf, imbueStats, pillsFor, suggestImbue, type Reads } from '../../src/draft/core.ts';
import { inputFor, tierData } from '../../src/draft/data.ts';
import { draftScript, imbueScript, namesScript } from '../draft-build.ts';
import { slimData } from '../slim.ts';
import { P, World, deal as dealHidden, makeHud, reveal, setIcon, type Hud } from './mock-panorama.ts';

/** A set dealt and shown at once; the plates then come 400 ms later. */
function deal(h: Hud, names: string[], enhanced: boolean[] = []): void {
  dealHidden(h, names, enhanced);
  reveal(h);
}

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
/** A kind's lines as objects, without `t` (ms since the script loaded, on every line). */
const json = (w: World, kind: string): any[] =>
  w.values(kind).map((v) => {
    const o = JSON.parse(v);
    if (o && typeof o === 'object') delete o.t;
    return o;
  });
const platesOn = (h: Hud): boolean[] => [1, 2, 3].map((i) => on(h, 'SbhSlot' + i));
function all(p: P, out: P[] = []): P[] {
  out.push(p);
  for (const c of p.children) all(c, out);
  return out;
}

test('three plates appear together within 100 ms of the third card gaining reveal, never earlier', () => {
  const { w, h } = start();
  assert.match(w.values('start')[0], /"version":"0\.4\.0"/);
  assert.deepEqual(platesOn(h), [false, false, false]);
  dealHidden(h, TAKE);
  // the names are up but the cards are not: no plate, however long
  w.step(1000);
  assert.deepEqual(platesOn(h), [false, false, false]);
  reveal(h, 2);
  w.step(600);
  assert.deepEqual(platesOn(h), [false, false, false], 'two cards shown: still no plate');
  reveal(h);
  const at = w.clock;
  let first = 0;
  for (let t = 0; t < 600 && !first; t += 10) {
    w.step(10);
    const p = platesOn(h);
    assert.ok(p.every((x) => x === p[0]), 'never a partial set of plates');
    if (p[0]) first = w.clock - at;
  }
  assert.ok(first > 0 && first <= 100, `plates ${first} ms after the third reveal`);
  const want = callFor(input, grades, reads(TAKE));
  const d = json(w, 'draft')[0];
  assert.ok(d.revealMs >= 0 && d.revealMs <= 100, `revealMs ${d.revealMs}`);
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
  assert.deepEqual([slot.style.marginLeft, slot.style.marginTop, slot.style.width], ['747px', '208px', '426px']);
  const ring = h.draft.FindChildTraverse('SbhRing2')!;
  assert.deepEqual([ring.style.marginLeft, ring.style.marginTop, ring.style.width], ['782px', '251px', '356px']);
});

test('nothing is added to a card and no game event is listened to', () => {
  const { w, h } = start();
  deal(h, TAKE);
  w.step(500);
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
  w.step(500);
  assert.deepEqual(platesOn(h), [true, true, true]);
  assert.equal(txt(h, 'SbhTier2'), '?');
  assert.equal(txt(h, 'SbhScore2'), '?');
  assert.equal(h.draft.FindChildTraverse('SbhPlate2')!.BHasClass('SbhTake'), false);
  assert.equal(on(h, 'SbhRerollSlot'), false);
});

test('plates go when a card is selected or dismissed, the pick is logged, and the old names are not advised again', () => {
  const { w, h } = start();
  deal(h, TAKE, [false, true, false]);
  w.step(500);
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
  w.step(600);
  assert.deepEqual(platesOn(h), [true, true, true]);
  for (const c of h.cards) for (const s of ['selected', 'dismiss']) c.classes.delete(s);
  w.step(500);
  assert.deepEqual(platesOn(h), [true, true, true]);
  const d = json(w, 'draft');
  assert.equal(d.length, 2);
  assert.equal(d[1].choice, 2);
  assert.equal(json(w, 'pick').length, 1);
});

test('a re-roll call draws the RE-ROLL plate and greys every card, only while a re-roll is left', () => {
  const { w, h } = start();
  deal(h, REROLL);
  w.step(500);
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
  w.step(500);
  assert.equal(json(w, 'draft').filter((x) => !x.redraw).length, 2);
  assert.equal(txt(h, 'SbhScore1'), `Score: ${callFor(input, grades, reads(TAKE, { rerolls: 0 })).plates[0].score!.toFixed(2)}`);
});

test('no hero id: the line Hero not read and no plates', () => {
  const hud = makeHud(HERO, ENEMIES);
  hud.local.classes.delete('LocalPlayer');
  const { w, h } = start(hud);
  deal(h, TAKE);
  w.step(500);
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
  w.step(500);
  // an owned slot with no name does not stop the advice (15:00 match, rounds 3 to 5): plates and the line both show
  assert.deepEqual(platesOn(h), [true, true, true]);
  assert.equal(json(w, 'draft')[0].call, callFor(input, grades, reads(TAKE, { owned: [single.id] })).call);
  assert.match(json(w, 'draft')[0].note, /^Owned item not identified/);
  assert.equal(on(h, 'SbhLine'), true);
  assert.equal(txt(h, 'SbhLine'), `Owned item not identified: ${group.map((c) => nameOf(c.id)).join(' or ')}. Hover it in the item grid`);
  let slots = json(w, 'slot');
  assert.deepEqual([slots[0].slot, slots[0].route, slots[0].name, slots[0].enhanced, slots[0].cls], [0, 'class', nameOf(single.id), true, single.cls]);
  assert.equal(slots[1].route, 'none');
  // the tooltip script stores the name the player hovers
  const tip = new P('CitadelTooltipModDetails', 'Tip').add(new P('Label', 'ModName', [], nameOf(group[1].id)));
  h.root.add(tip);
  w.run(namesScript(), tip);
  w.step(400);
  assert.equal(on(h, 'SbhLine'), true, 'a tooltip that is not showing stores nothing');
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
  b.w.step(500);
  assert.deepEqual(platesOn(b.h), [true, true, true]);
  assert.deepEqual([json(b.w, 'slot')[0].route, json(b.w, 'draft')[0].owned], ['localize', [group[0].id]]);
});

const pipTag = (p: { ability: number; tier: number }): string => `${p.ability + 1}:${p.tier}`;
const costLabel = (box: P): P => all(box).find((p) => p.BHasClass('abilityUpgradeCostLabel'))!;

test('this round\'s pills are filled teal on the game\'s own panel, restored when bought or when the round changes', () => {
  const { w, h } = start();
  deal(h, TAKE);
  w.step(700);
  const want = pillsFor(slim.stats[String(HERO)].pills, 1);
  assert.ok(want.length > 0);
  const marked = (): string[] => h.pips.flatMap((three, a) => three.flatMap((box, t) => (box.style.backgroundColor === '#2ec4b6' ? [`${a + 1}:${t + 1}`] : [])));
  assert.deepEqual(marked().sort(), want.map(pipTag).sort());
  const line = json(w, 'pips')[0];
  assert.deepEqual(line.outlined, want.map((p) => ({ pip: pipTag(p), how: 'style' })));
  assert.deepEqual(line.missing, []);
  const first = h.pips[want[0].ability][want[0].tier - 1];
  assert.equal(costLabel(first).style.color, '#101314');
  // nothing was created on a game panel, and the pip-less slots of the same ids were passed over
  for (const three of h.pips) for (const box of three) assert.equal(all(box).length, 5);
  assert.equal(all(h.root.FindChildTraverse('AbilitiesContainer')!).some((p) => p.style.backgroundColor), false);
  first.classes.add('hasAbilityUpgrade');
  w.step(100);
  assert.equal(marked().length, want.length - 1);
  assert.ok(!first.style.backgroundColor && !costLabel(first).style.color, 'the bought pill has its own look back');
  h.round.text = 'ROUND 2';
  w.step(100);
  assert.deepEqual(marked(), []);
  assert.ok(json(w, 'pips').some((l) => l.why === 'round label changed'));
});

test('a pip whose style call throws, or whose panel is gone, gets the mod\'s own teal pill over its place', () => {
  const hud = makeHud(HERO, ENEMIES);
  const want = pillsFor(slim.stats[String(HERO)].pills, 1);
  assert.ok(want.length >= 3);
  const [thrower, gone, lost] = want;
  const tb = hud.pips[thrower.ability][thrower.tier - 1];
  tb.style = new Proxy({}, { set: () => { throw new Error('style refused'); } }) as Record<string, string>;
  // one pill panel is not there, and one whole ability has no pip column at all
  const gb = hud.pips[gone.ability][gone.tier - 1];
  gb.parent!.children = gb.parent!.children.filter((c) => c !== gb);
  const others = want.filter((p) => p.ability === lost.ability && p !== thrower && p !== gone);
  const column = hud.pips[lost.ability][0].parent!;
  const sameColumn = lost.ability === thrower.ability || lost.ability === gone.ability;
  if (!sameColumn) column.parent!.children = [];
  const { w, h } = start(hud);
  deal(h, TAKE);
  w.step(700);
  const line = json(w, 'pips')[0];
  const how = (p: { ability: number; tier: number }): string | undefined => line.outlined.find((o: { pip: string }) => o.pip === pipTag(p))?.how;
  assert.equal(how(thrower), 'overlay');
  assert.equal(how(gone), 'overlay');
  if (!sameColumn) for (const p of others) assert.deepEqual(line.missing.find((m: { pip: string }) => m.pip === pipTag(p)), { pip: pipTag(p), why: 'lookup' });
  const over = all(h.draft.FindChildTraverse('SbhRoot')!).filter((p) => /^SbhPip\d+$/.test(p.id) && p.BHasClass('SbhOn'));
  assert.equal(over.length, 2);
  assert.equal(over[0].FindChildTraverse('SbhPipCost0')!.text, String([1, 2, 5][thrower.tier - 1]));
  // drawn over the pill: abilities at 700,900, the slot 70 px per ability, pills 32 px high stacked upward
  assert.deepEqual([over[0].style.marginLeft, over[0].style.marginTop, over[0].style.width, over[0].style.height], [`${700 + thrower.ability * 70}px`, `${900 + (3 - thrower.tier) * 35}px`, '60px', '32px']);
  // it follows the pill
  h.root.FindChildTraverse('abilities')!.actualxoffset = 710;
  w.step(100);
  assert.equal(over[0].style.marginLeft, `${710 + thrower.ability * 70}px`);
  // and goes when the pill is bought
  tb.classes.add('hasAbilityUpgrade');
  w.step(100);
  assert.equal(over[0].BHasClass('SbhOn'), false);
  for (const c of h.cards) assert.equal(c.children.length, 2);
});

test('an imbue card\'s plate ends with the ability to imbue; the short form when plates would touch; the picker is told', () => {
  const { w, h } = start();
  const flat = slim.imbue[String(HERO)];
  const item = (slim.items as { id: number; name: string; class_name: string }[]).find((i) => slim.imbueItems.includes(i.id) && flat[String(i.id)])!;
  const bar = suggestImbue(imbueStats(flat[String(item.id)]), slim.imbueNonUlt.includes(item.id));
  const hero = slim.heroes.find((x) => x.id === HERO)!;
  const ability = (slim.abilities as { class_name: string; name: string }[]).find((a) => a.class_name === hero.abilities[bar - 1])!.name;
  deal(h, [TAKE[0], item.name, TAKE[2]]);
  w.step(500);
  assert.deepEqual(platesOn(h), [true, true, true]);
  assert.equal(txt(h, 'SbhImb2'), `Imbue: ${bar} ${ability}`);
  assert.deepEqual([on(h, 'SbhImb1'), on(h, 'SbhImb2'), on(h, 'SbhImb3')], [false, true, false]);
  assert.deepEqual(json(w, 'imbue'), [{ draft: 1, slot: 2, item: item.name, bar, ability, picker: false }]);
  assert.ok(h.root.GetAttributeString('sbh_imbue', '').split('|').includes(`${item.name}=${bar}`));
  // the engine saw the same inputs: the call equals the app's
  assert.equal(json(w, 'draft')[0].call, callFor(input, grades, reads([TAKE[0], item.name, TAKE[2]])).call);
  // cards side by side on one row, 150 px apart: the plates would touch
  const b = start();
  b.h.cards.forEach((c, i) => c.at(600 + i * 150, 475, 400, 400));
  deal(b.h, [TAKE[0], item.name, TAKE[2]]);
  b.w.step(500);
  assert.equal(txt(b.h, 'SbhImb2'), `Imbue: ${bar}`);
});

test('a rejoin: the script loads again past round 1 with saved names, logs SBH resume and draws plates', () => {
  const type = { weapon: 'isWeapon', vitality: 'isArmor', spirit: 'isTech' } as Record<string, string>;
  const shared = slim.classes.find((c) => candidatesOf(slim.classes, { i: 0, cls: c.cls, type: c.type, tier: c.tier, active: c.active, enhanced: false, localized: '' }).length >= 2)!;
  const group = candidatesOf(slim.classes, { i: 0, cls: shared.cls, type: shared.type, tier: shared.tier, active: shared.active, enhanced: false, localized: '' });
  const name = (slim.items as { id: number; name: string }[]).find((i) => i.id === group[0].id)!.name;
  const hud = makeHud(HERO, ENEMIES);
  // before the restart: a match from round 1, an owned item only its tooltip names
  const before = start(hud);
  deal(hud, TAKE);
  before.w.step(500);
  assert.equal(json(before.w, 'resume').length, 0, 'round 1 is not a resume');
  // the game comes back in round 3 with the item in the grid; the name is saved again by a hover
  hud.round.text = 'ROUND 3';
  hud.count.text = 'CHOICE 1 OF 3';
  setIcon(hud.icons[0], { cls: shared.cls, type: type[shared.type], tier: shared.tier, active: shared.active });
  hud.root.SetAttributeString('sbh_names', name);
  const again = new World();
  again.run(js, hud.draft);
  again.step(100);
  deal(hud, [TAKE[2], TAKE[0], TAKE[1]]);
  again.step(500);
  assert.deepEqual(json(again, 'resume'), [{ round: 3, named: 1, slots: 1, saved: 1 }]);
  assert.deepEqual(platesOn(hud), [true, true, true]);
  assert.deepEqual(json(again, 'draft')[0].owned, [group[0].id]);
  // only the first draft after the load says it
  deal(hud, TAKE);
  again.step(500);
  assert.equal(json(again, 'resume').length, 1);
  // with no saved name the slot is not named: the line shows, and the resume is still logged
  const cold = makeHud(HERO, ENEMIES);
  cold.round.text = 'ROUND 2';
  setIcon(cold.icons[0], { cls: shared.cls, type: type[shared.type], tier: shared.tier, active: shared.active });
  const c = start(cold);
  deal(cold, TAKE);
  c.w.step(500);
  assert.deepEqual(json(c.w, 'resume'), [{ round: 2, named: 0, slots: 1, saved: 0 }]);
  assert.match(txt(cold, 'SbhLine'), /^Owned item not identified/);
});

test('hovering a plate shows the breakdown rows, and the hover is logged', () => {
  const { w, h } = start();
  deal(h, TAKE);
  w.step(500);
  h.draft.FindChildTraverse('SbhPlate1')!.fire('onmouseover');
  assert.equal(on(h, 'SbhTip'), true);
  const p = callFor(input, grades, reads(TAKE)).plates[0];
  assert.equal(txt(h, 'SbhTipRow0'), `${p.name}  Score: ${p.score!.toFixed(2)}`);
  p.rows.forEach((r, k) => assert.equal(txt(h, 'SbhTipRow' + (k + 1)), r));
  assert.deepEqual(json(w, 'hover'), [{ draft: 1, slot: 1, name: p.name, rows: p.rows.length + 1, via: 'event', tip: true }]);
  h.draft.FindChildTraverse('SbhPlate1')!.fire('onmouseout');
  assert.equal(on(h, 'SbhTip'), false);
});

test('the picker script fills the suggested ability\'s option teal and logs it, and clears it when the popup closes', () => {
  const { w, h } = start();
  const flat = slim.imbue[String(HERO)];
  const item = (slim.items as { id: number; name: string }[]).find((i) => slim.imbueItems.includes(i.id) && flat[String(i.id)])!;
  const bar = suggestImbue(imbueStats(flat[String(item.id)]), slim.imbueNonUlt.includes(item.id));
  deal(h, [TAKE[0], item.name, TAKE[2]]);
  w.step(500);
  const options = [1, 2, 3, 4].map(() => new P('AbilitySlotIcon', '').add(new P('CitadelModIcon', 'ModIcon'), new P('CitadelAbilityIcon', 'AbilityIcon')));
  const label = new P('Label', 'modNameToPurchase', [], '');
  const popup = new P('PopupActivatedAbilitiesSelection', '', ['PopupPanel', 'Hidden']).add(
    label,
    new P('AbilitySlotMenu', 'ActiveSlotMenu').add(new P('Panel', 'abilitiesContainer').add(new P('AbilitySlotIcon', ''))),
    new P('AbilitySlotMenu', 'SignatureSlotMenu').add(new P('Panel', 'abilitiesContainer').add(...options)),
  );
  h.root.add(popup);
  w.run(imbueScript(), popup);
  w.step(300);
  assert.equal(json(w, 'imbue').filter((l) => l.picker).length, 0, 'hidden popup: nothing');
  label.text = item.name;
  popup.classes.delete('Hidden');
  w.step(300);
  assert.deepEqual(options.map((o) => o.style.backgroundColor === '#2ec4b6'), [1, 2, 3, 4].map((n) => n === bar));
  assert.deepEqual(json(w, 'imbue').filter((l) => l.picker), [{ item: item.name, bar, picker: true, filled: true }]);
  assert.equal(popup.events.size + options.reduce((n, o) => n + o.events.size + o.children.length - 2, 0), 0, 'no listener, no new panel');
  // an item with no suggestion: no fill
  label.text = TAKE[0];
  w.step(300);
  assert.ok(options.every((o) => !o.style.backgroundColor));
  label.text = item.name;
  w.step(300);
  popup.classes.add('Hidden');
  w.step(300);
  assert.ok(options.every((o) => !o.style.backgroundColor));
  assert.equal(json(w, 'imbue').filter((l) => l.picker).length, 2);
});

test('the game\'s own deal: cards land one after another and each keeps reveal about 300 ms, plates come within 100 ms of the third', () => {
  // match of 2026-12-07 13:46 ET: the three cards never carried `reveal` together, and every revealMs was null
  const { w, h } = start();
  dealHidden(h, TAKE);
  w.step(500);
  let third = 0;
  let first = 0;
  for (let t = 0; t <= 1600 && !first; t += 10) {
    h.cards.forEach((c, i) => {
      if (t === i * 350) {
        c.classes.delete('hidden');
        c.classes.add('reveal');
        if (i === 2) third = w.clock;
      }
      if (t === i * 350 + 300) c.classes.delete('reveal');
    });
    assert.equal(h.cards.every((c) => c.classes.has('reveal')), false, 'never all three with reveal');
    w.step(10);
    if (platesOn(h)[0]) first = w.clock - third;
    else assert.deepEqual(platesOn(h), [false, false, false]);
  }
  assert.ok(first > 0 && first <= 100, `plates ${first} ms after the third card landed`);
  const d = json(w, 'draft')[0];
  assert.ok(d.revealMs >= 0 && d.revealMs <= 100, `revealMs ${d.revealMs}`);
  // the pip search runs after the plates are drawn, never in the tick that draws them
  assert.equal(json(w, 'pips').length, 0);
  w.step(300);
  assert.equal(json(w, 'pips').length, 1);
});

test('a second panel with id abilities and no pips ahead of the real one does not hide the pips', () => {
  const hud = makeHud(HERO, ENEMIES);
  const decoy = new P('Panel', 'abilities').add(new P('Panel', 'AbilitiesContainer').add(new P('CitadelAbilityIcon', 'slot_signature_1')));
  decoy.parent = hud.root;
  hud.root.children.unshift(decoy);
  const { w, h } = start(hud);
  deal(h, TAKE);
  w.step(700);
  const line = json(w, 'pips')[0];
  assert.deepEqual(line.missing, []);
  assert.equal(line.outlined.length, pillsFor(slim.stats[String(HERO)].pills, 1).length);
  assert.deepEqual([line.walk.roots, line.walk.slots], [2, 4]);
});

test('after a re-roll the new cards never go hidden: plates still wait 400 to 500 ms from the new names', () => {
  // match of 2026-12-07 13:46 ET: draft 7 came 107 ms after the re-roll
  const { w, h } = start();
  deal(h, TAKE);
  reveal(h);
  w.step(600);
  assert.deepEqual(platesOn(h), [true, true, true]);
  h.cards.forEach((c, i) => (c.FindChildTraverse('ItemName')!.text = REROLL[i]));
  const at = w.clock;
  let first = 0;
  for (let t = 0; t < 1000 && !first; t += 10) {
    w.step(10);
    if (platesOn(h).every(Boolean) && json(w, 'draft').length > 1) first = w.clock - at;
  }
  assert.ok(first >= 400 && first <= 520, `plates ${first} ms after the re-roll`);
});

test('the three plate slots never lie over each other, so each plate gets its own hover', () => {
  const { w, h } = start();
  deal(h, TAKE);
  reveal(h);
  w.step(600);
  const box = [1, 2, 3].map((i) => {
    const st = h.draft.FindChildTraverse('SbhSlot' + i)!.style;
    return [parseInt(st.marginLeft), parseInt(st.width)];
  });
  assert.ok(box[0][0] + box[0][1] <= box[1][0], JSON.stringify(box));
  assert.ok(box[1][0] + box[1][1] <= box[2][0], JSON.stringify(box));
});

test('a plate whose mouse events never fire still shows its tip: by its hover style, or by the mouse position', () => {
  const { w, h } = start();
  deal(h, TAKE);
  w.step(500);
  const plate = h.draft.FindChildTraverse('SbhPlate2')!;
  plate.hover = true;
  w.step(100);
  assert.equal(on(h, 'SbhTip'), true, 'hover style seen on a tick');
  assert.equal(json(w, 'hover')[0].via, 'style');
  plate.hover = false;
  w.step(100);
  assert.equal(on(h, 'SbhTip'), false);

  const hud = makeHud(HERO, ENEMIES);
  const w2 = new World();
  const mouse = [-5, -5];
  w2.run(js, hud.draft, w2.dollar(hud.draft), { GameUI: { GetCursorPosition: () => mouse } });
  w2.step(100);
  deal(hud, TAKE);
  w2.step(900);
  const line = json(w2, 'plate')[0];
  assert.equal(line.draft, 1);
  assert.deepEqual(line.cursor, [-5, -5]);
  assert.equal(line.plates.length, 3);
  // the stand-in does not lay panels out: put each slot where its margins say, as the game does
  for (const i of [1, 2, 3]) {
    const slot = hud.draft.FindChildTraverse('SbhSlot' + i)!;
    slot.at(parseInt(slot.style.marginLeft), parseInt(slot.style.marginTop), parseInt(slot.style.width), parseInt(slot.style.height));
  }
  const third = hud.draft.FindChildTraverse('SbhSlot3')!;
  mouse[0] = third.actualxoffset + 10;
  mouse[1] = third.actualyoffset + 10;
  w2.step(100);
  assert.equal(on(hud, 'SbhTip'), true, 'mouse inside the third plate');
  assert.deepEqual([json(w2, 'hover')[0].via, json(w2, 'hover')[0].slot], ['cursor', 3]);
  mouse[0] = -5;
  w2.step(100);
  assert.equal(on(hud, 'SbhTip'), false);
});

test('one match logs the script API, each change of names, each card class change, plate places and the tick cost', () => {
  const { w, h } = start();
  const api = json(w, 'api')[0];
  assert.ok(api.dollar.includes('Schedule') && api.panel.includes('FindChildTraverse'));
  assert.equal(api.hoverCall, true);
  assert.equal(json(w, 'state')[0].round, 'ROUND 1');
  dealHidden(h, TAKE);
  w.step(100);
  reveal(h);
  w.step(500);
  const set = json(w, 'set').at(-1);
  assert.deepEqual([set.from, set.to, set.platesUp], [[], TAKE, false]);
  const cards = json(w, 'card').filter((c) => c.slot === 1);
  assert.deepEqual(cards.map((c) => c.cls), ['hidden', 'reveal']);
  assert.ok(cards[1].ms >= 0 && cards[1].ms <= 160, `reveal ${cards[1].ms} ms after the names`);
  assert.equal(json(w, 'draft')[0].landed.length, 3);
  h.rerolls.text = '0 Re-Rolls Remaining';
  h.cards.forEach((c, i) => (c.FindChildTraverse('ItemName')!.text = REROLL[i]));
  w.step(100);
  const again = json(w, 'set').at(-1);
  assert.deepEqual([again.from, again.to, again.platesUp, again.rerolls], [TAKE, REROLL, true, '0 Re-Rolls Remaining']);
  h.round.text = 'ROUND 2';
  w.step(200);
  const perf = json(w, 'perf')[0];
  assert.equal(perf.round, 'ROUND 1');
  assert.ok(perf.steps > 5);
});

test('a pip that is not found says how far the search got, dumps the ability panels and is tried again', () => {
  const hud = makeHud(HERO, ENEMIES);
  // the bar is not built yet: the pip columns are missing when the draft opens
  const cols = hud.pips.map((three) => three[0].parent!);
  const homes = cols.map((c) => c.parent!);
  cols.forEach((c, i) => (homes[i].children = homes[i].children.filter((k) => k !== c)));
  const { w, h } = start(hud);
  deal(h, TAKE);
  w.step(700);
  const first = json(w, 'pips')[0];
  assert.ok(first.missing.length > 0);
  assert.deepEqual(Object.keys(first.diag[0]), ['pip', 'slot', 'column', 'pill', 'spare', 'anchorAt', 'rootAt']);
  assert.equal(first.diag[0].column, false);
  const dump = json(w, 'pipdump')[0];
  assert.ok(dump.hits.some((x: string) => /#abilities</.test(x)) && dump.hits.some((x: string) => /#slot_signature_1<hud_abilities/.test(x)), dump.hits.join('; '));
  // the bar arrives: the next try marks the pills
  cols.forEach((c, i) => homes[i].add(c));
  w.step(1200);
  const second = json(w, 'pips').find((l) => l.retry === 1);
  assert.ok(second, 'a retry line');
  assert.deepEqual(second.missing, []);
  assert.equal(second.outlined.length, first.want.length);
  assert.ok(second.where.every((x: any) => x.fill === '#2ec4b6'));
  const lines = json(w, 'pips').length;
  w.step(9000);
  assert.equal(json(w, 'pips').filter((l) => l.retry).length, 1, 'no more tries once all are marked');
  assert.ok(json(w, 'pips').length >= lines);
});

test('the tip, the line and the re-roll ring have a rule that shows them: an id rule alone kept them collapsed', async () => {
  // 15:00 match: four hovers were logged with the tip on, and no tip was on the recording
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../../src/layout/sb_helper.css', import.meta.url), 'utf8');
  for (const id of ['SbhTip', 'SbhLine', 'SbhRerollRing']) {
    assert.match(css, new RegExp(`#${id}[^{]*\\{[^}]*visibility: collapse`), `${id} starts collapsed`);
    assert.match(css, new RegExp(`#${id}\\.SbhOn[^{]*\\{[^}]*visibility: visible`), `${id} has its own visible rule`);
  }
});

test('a marked pill is drawn larger than the game pill, with an edge and a glow, and all of it is taken back when bought', () => {
  const { w, h } = start();
  deal(h, TAKE);
  w.step(700);
  const want = pillsFor(slim.stats[String(HERO)].pills, 1);
  const box = h.pips[want[0].ability][want[0].tier - 1];
  assert.equal(box.style.backgroundColor, '#2ec4b6');
  assert.ok(Number(box.style.preTransformScale2d) > 1.2, `scale ${box.style.preTransformScale2d}`);
  assert.match(String(box.style.border), /solid/);
  assert.match(String(box.style.boxShadow), /#2ec4b6/);
  box.classes.add('hasAbilityUpgrade');
  w.step(200);
  for (const k of ['backgroundColor', 'preTransformScale2d', 'border', 'boxShadow', 'zIndex']) assert.ok(!box.style[k], `${k} cleared`);
});
