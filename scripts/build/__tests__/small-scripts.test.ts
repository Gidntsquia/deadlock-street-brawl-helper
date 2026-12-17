import assert from 'node:assert/strict';
import { test } from 'node:test';
import { imbueScript, namesScript } from '../bundle-mod.ts';
import { fakeGame, FakePanel } from './fake-panorama.ts';

const TICKS = 10;
function under(root: FakePanel, depth: number): FakePanel {
  let panel = root;
  for (let i = 1; i < depth; i++) panel = panel.add(`Level${i}`);
  return panel;
}

async function namesTicks(script: Promise<string>): Promise<{ calls: Record<string, number>; root: FakePanel; lines: string[] }> {
  const calls: Record<string, number> = {};
  const root = new FakePanel('Hud', calls);
  const tip = under(root, 4).add('Tooltip', { paneltype: 'CitadelTooltipModDetails', classes: ['TooltipVisible'] });
  tip.add('ModName', { text: 'Toxic Bullets' });
  const game = fakeGame(tip);
  game.load(await script);
  game.run(1000);
  for (const name of Object.keys(calls)) calls[name] = 0;
  root.attributes.set('sbh_ask', '1');
  game.run(TICKS * 30);
  return { calls, root, lines: game.lines };
}

async function imbueTicks(script: Promise<string>): Promise<{ calls: Record<string, number>; options: FakePanel[]; lines: string[] }> {
  const calls: Record<string, number> = {};
  const root = new FakePanel('Hud', calls);
  root.attributes.set('sbh_imbue', 'Mercurial Magnum=2|Echo Shard=4');
  const popup = under(root, 4).add('Popup');
  popup.add('modNameToPurchase', { text: 'Echo Shard' });
  const box = popup.add('SignatureSlotMenu').add('abilitiesContainer');
  const options = [1, 2, 3, 4].map((n) => box.add(`Option${n}`));
  const game = fakeGame(popup);
  game.load(await script);
  game.run(1000);
  for (const name of Object.keys(calls)) calls[name] = 0;
  game.run(TICKS * 100);
  return { calls, options, lines: game.lines };
}

test('the names script makes no GetParent call on an unchanged tick (5 a tick before the panels were kept)', async () => {
  const { calls, root, lines } = await namesTicks(namesScript(false));
  assert.equal(calls.GetParent ?? 0, 0);
  assert.equal(calls.FindChildTraverse ?? 0, 0);
  assert.equal(root.attributes.get('sbh_names'), 'Toxic Bullets');
  assert.equal(root.attributes.get('sbh_tip'), 'Toxic Bullets');
  assert.deepEqual(
    lines.filter((line) => line.startsWith('SBH name')),
    ['SBH name 1/1: {"name":"Toxic Bullets","from":"CitadelTooltipModDetails","top":"Hud"}'],
  );
});

test('the names script hides the tooltip while the draft asks and shows it after', async () => {
  const calls: Record<string, number> = {};
  const root = new FakePanel('Hud', calls);
  const tip = under(root, 4).add('Tooltip', { paneltype: 'CitadelTooltipModDetails', classes: ['TooltipVisible'] });
  const label = tip.add('ModName', { text: 'Toxic Bullets' });
  const game = fakeGame(tip);
  game.load(await namesScript(false));
  root.attributes.set('sbh_ask', '1');
  game.run(40);
  assert.equal(tip.style.opacity, '0');
  label.text = 'Echo Shard';
  root.attributes.set('sbh_ask', '');
  game.run(40);
  assert.equal(tip.style.opacity, null);
  assert.equal(root.attributes.get('sbh_tip'), 'Echo Shard');
  assert.equal(root.attributes.get('sbh_names'), 'Toxic Bullets|Echo Shard');
  assert.deepEqual([...new Set(game.schedules)], [0.03]);
});

test('after an ask the names script keeps the asked tooltip hidden until it has been closed for 0.3 s', async () => {
  const root = new FakePanel('Hud', {});
  const tip = under(root, 4).add('Tooltip', { paneltype: 'CitadelTooltipModDetails', classes: ['TooltipVisible'] });
  tip.add('ModName', { text: 'Toxic Bullets' });
  const game = fakeGame(tip);
  game.load(await namesScript(false));
  root.attributes.set('sbh_ask', '1');
  game.run(40);
  root.attributes.set('sbh_ask', '');
  game.run(600);
  assert.equal(tip.style.opacity, '0');
  tip.classes.delete('TooltipVisible');
  game.run(240);
  assert.equal(tip.style.opacity, '0');
  game.run(120);
  assert.equal(tip.style.opacity, null);
  tip.classes.add('TooltipVisible');
  game.run(60);
  assert.equal(tip.style.opacity, null);
});

test('the imbue script makes no FindChildTraverse call on an unchanged tick (3 a tick before the panels were kept)', async () => {
  const { calls, options, lines } = await imbueTicks(imbueScript(false));
  assert.equal(calls.FindChildTraverse ?? 0, 0);
  assert.equal(calls.GetParent ?? 0, 0);
  assert.deepEqual(
    options.map((option) => option.style.backgroundColor ?? null),
    [null, null, null, '#d8b8ff'],
  );
  assert.deepEqual(lines, [
    'SBH picker 1/1: {"item":"Echo Shard","bar":4,"options":4,"menu":true,"filled":true}',
    'SBH imbue 1/1: {"item":"Echo Shard","bar":4,"picker":true,"filled":true}',
  ]);
});

test('the imbue script reads the suggested bars again at each open', async () => {
  const calls: Record<string, number> = {};
  const root = new FakePanel('Hud', calls);
  const popup = root.add('Popup', { classes: ['Hidden'] });
  popup.add('modNameToPurchase', { text: 'Echo Shard' });
  const box = popup.add('SignatureSlotMenu').add('abilitiesContainer');
  const options = [1, 2, 3, 4].map((n) => box.add(`Option${n}`));
  const game = fakeGame(popup);
  game.load(await imbueScript(false));
  root.attributes.set('sbh_imbue', 'Echo Shard=1');
  popup.classes.delete('Hidden');
  game.run(200);
  assert.equal(options[0].style.backgroundColor, '#d8b8ff');
  popup.classes.add('Hidden');
  game.run(200);
  assert.equal(options[0].style.backgroundColor, null);
  root.attributes.set('sbh_imbue', 'Echo Shard=3');
  popup.classes.delete('Hidden');
  game.run(200);
  assert.equal(options[2].style.backgroundColor, '#d8b8ff');
  assert.deepEqual([...new Set(game.schedules)], [0.1]);
});
