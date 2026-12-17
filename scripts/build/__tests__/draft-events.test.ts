import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { LOGGED } from '../../../src/draft/core/__tests__/fixtures.ts';
import { fullData, slimData } from '../bundle-data.ts';
import { draftScript } from '../bundle-mod.ts';
import { fakeGame, FakePanel } from './fake-panorama.ts';

const OPEN = 'CitadelOpenItemDraft';
const OWN = ['SbhRoot', 'SbhRerollSlot', 'SbhRerollPlate', 'SbhRerollGlow', 'SbhLine', 'SbhTip'];
const numbered = (id: string, from: number, count: number): string[] => Array.from({ length: count }, (_, i) => `${id}${from + i}`);
const PLATES = ['SbhSlot', 'SbhPlate', 'SbhTier', 'SbhScore', 'SbhEnh', 'SbhVeil', 'SbhGlow'].flatMap((id) => numbered(id, 1, 3));
const ROWS = [...numbered('SbhPip', 0, 12), ...numbered('SbhPipCost', 0, 12), ...numbered('SbhTipRow', 0, 15)];

function draftHud(shown: boolean): { screen: FakePanel; calls: Record<string, number> } {
  const calls: Record<string, number> = {};
  const root = new FakePanel('Hud', calls);
  const bar = root.add('TopBar');
  bar.add('StretBrawlContainer').add('RoundLabel', { text: 'ROUND 1', classes: ['roundTitle'] });
  const friendly = bar.add('TeamFriendly').add('PlayersContainer');
  friendly.add('Player0', { classes: ['LocalPlayer'] }).add('HeroBadge', { heroid: LOGGED[0].hero });
  bar.add('TeamEnemy').add('PlayersContainer').add('Player1').add('HeroBadge', { heroid: LOGGED[0].enemies[0] });
  const screen = root.add('ItemDraft', { visible: shown });
  for (const id of [...OWN, ...PLATES, ...ROWS]) screen.add(id);
  screen.add('CountLabel', { text: '1 OF 3' });
  screen.add('ReRollPanel').add('ReRollCount', { text: '1' });
  const options = screen.add('OptionsContainer');
  LOGGED[0].cards.forEach((card, i) => options.add(`DraftOption${i + 1}`).add('ItemName', { text: card.name }));
  return { screen, calls };
}
let script = '';
before(async () => {
  script = await draftScript(false, slimData(fullData(), ''), 'slim-test.json');
});

test('no timer waits for a draft, an open event starts the tick, and once the screen hides only the pip timer runs', () => {
  const { screen, calls } = draftHud(false);
  const game = fakeGame(screen, { msPerRead: 1 });
  game.load(script);
  assert.deepEqual(game.said('start')[0].events, [OPEN, 'CitadelItemDraftEnterState', 'CitadelExitItemDraft']);
  assert.equal(game.scheduled(), 0);
  game.fire('CitadelExitItemDraft', 0);
  assert.equal(game.scheduled(), 0);
  game.fire(OPEN, 7);
  const [exit, open] = game.said('event');
  assert.deepEqual([exit.name, exit.visible], ['CitadelExitItemDraft', false]);
  assert.deepEqual([open.name, open.argument, open.visible], [OPEN, 7, false]);
  assert.equal(game.scheduled(), 1);
  screen.visible = true;
  game.run(20000);
  const [draft] = game.said('draft');
  assert.equal(draft.openedBy, OPEN);
  assert.ok(Number(draft.aheadMs) > Number(draft.engineMs), `ahead ${draft.aheadMs} engine ${draft.engineMs}`);
  assert.ok(Number(draft.wallMs) >= Number(draft.engineMs) && Number(draft.engineMs) > 0, `wall ${draft.wallMs} engine ${draft.engineMs}`);
  assert.deepEqual(
    draft.cards,
    LOGGED[0].cards.map((card) => ({ name: card.name, enhanced: false })),
  );
  for (const name of Object.keys(calls)) calls[name] = 0;
  game.run(1000);
  assert.deepEqual(
    Object.keys(calls).filter((name) => calls[name] > 0 && /^find (DraftOption|ItemName|OptionsContainer|CountLabel|ReRoll|HeroBadge)/.test(name)),
    [],
  );
  screen.parent?.SetAttributeString('sbh_names', 'A name the tooltip showed');
  game.run(1000);
  assert.equal(game.said('draft').length, 1);
  screen.visible = false;
  game.schedules.length = 0;
  game.run(20000);
  assert.equal(game.scheduled(), 1);
  assert.equal(game.schedules.length, 80);
  assert.deepEqual([...new Set(game.schedules)], [0.25]);
});

test('the tick stops after 2 s without a visible read', () => {
  const { screen } = draftHud(false);
  const game = fakeGame(screen);
  game.load(script);
  game.fire(OPEN);
  game.run(1900);
  assert.equal(game.scheduled(), 1);
  game.run(300);
  assert.equal(game.scheduled(), 0);
  assert.equal(game.said('draft').length, 0);
});

test('a draft open at load is advised with openedBy load', () => {
  const { screen } = draftHud(true);
  const game = fakeGame(screen, { msPerRead: 1 });
  game.load(script);
  game.run(20000);
  assert.equal(game.said('draft')[0].openedBy, 'load');
});

test('a refused event is logged once and nothing is polled or drawn', () => {
  const { screen } = draftHud(true);
  const game = fakeGame(screen, { refuse: 'CitadelItemDraftEnterState' });
  game.load(script);
  game.fire(OPEN);
  game.run(5000);
  assert.deepEqual(
    game.said('event').filter((line) => line.refused),
    [{ t: 0, name: 'CitadelItemDraftEnterState', refused: true }],
  );
  assert.deepEqual(game.said('start')[0].events, [OPEN, 'CitadelExitItemDraft']);
  assert.equal(game.schedules.length, 0);
  assert.equal(game.said('draft').length, 0);
});
