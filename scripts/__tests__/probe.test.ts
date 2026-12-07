// The built scripts run against a stand-in for the game's HUD: a match with picks, a re-roll and a second round,
// then a HUD where every call is missing or throws.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { APP, ROOT, VERSION } from '../lib.ts';
import { BIG_BYTES, bigScript, engineScript, iconClassesOf, probeScript, rowLabels, tokenFile, type ClassLists } from '../probe-build.ts';
import { GROUPS, ROWS, groupOf, matches, snapOf } from '../probe-tests.ts';
import { CARRIED, NO_LINES, parseLog, report, rightCardRounds } from '../report.ts';
import { P, World, deal, makeHud } from './mock-panorama.ts';

const LISTS: ClassLists = {
  iconClasses: ['clipSize', 'titanicMagazine', 'baseWeaponry'],
  classes: { icon: ['unowned', 'isEnhanced'], grid: [], player: ['LocalPlayer'], card: ['DraftOption', 'reveal', 'selected'], pip: ['hasAbilityUpgrade', 'abilityLevelPip'] },
};
const read = (rel: string): string => readFileSync(join(ROOT, 'src', 'scripts', rel), 'utf8');
const hasApp = existsSync(join(APP, 'src', 'brawl', 'engine.ts'));

/** One match on the stand-in HUD. Returns the world after round 2's first draft. */
async function playMatch(): Promise<{ w: World; h: ReturnType<typeof makeHud> }> {
  const w = new World();
  const h = makeHud(ROWS);
  w.refuse.add('CitadelQuickbuyItemsChanged');
  const lazyJs = read('sb_probe_lazy.js');
  // What the game would do on BLoadLayoutAsync: the first path is refused, the second builds the layout and runs its script.
  const onLoad = (path: string, panel: P): boolean => {
    if (!path.endsWith('.vxml')) return false;
    panel.add(new P('Label', 'SbProbeLazyLabel', [], 'lazy layout loaded, its script did not run'));
    w.run(lazyJs, panel);
    return true;
  };
  const dollar = w.dollar(h.draft);
  const create = dollar.CreatePanel as (t: string, p: P, id: string) => P;
  dollar.CreatePanel = (t: string, p: P, id: string) => Object.assign(create(t, p, id), { onLoad });
  deal(h, ['Extended Magazine', 'Close Quarters', 'Headshot Booster']);
  if (hasApp) w.run(await engineScript(), h.draft);
  w.run(probeScript(LISTS), h.draft, dollar);
  w.step(4000);
  // Round 1 choice 1: mouse over and click the cover over the right card, then the game marks the card picked.
  h.cover.fire('onmouseover');
  h.cover.fire('onactivate');
  w.handlers.filter((x) => x.panel === h.cards[2]).forEach((x) => x.fn());
  w.step(100);
  h.cards[2].classes.add('selected');
  h.grid.FindChildTraverse('ModIconsContainer')!.add(new P('Panel', '', ['ModIconColumn']).add(new P('CitadelModIcon', '', ['baseWeaponry'])));
  // The pick also shows in the player's own top-bar entry (own.change, own.pick).
  h.root.FindChildTraverse('TeamFriendly')!.FindChildTraverse('PlayersContainer')!.GetChild(1)!.FindChildTraverse('ModIconsContainer')!.add(new P('CitadelModIcon', '', ['baseWeaponry']));
  w.step(1500);
  w.emitUnhandled('CitadelItemDraftEnterState', 2, 'reveal');
  // Choice 2, then a re-roll of it.
  h.count.text = 'CHOICE 2 OF 3';
  deal(h, ['Monster Rounds', 'Rapid Rounds', 'Restorative Shot']);
  w.step(2000);
  h.rerolls.text = '0 Remaining';
  deal(h, ['Extra Health', 'Extra Regen', 'Extra Stamina']);
  w.step(2000);
  // A point is spent on the second ability pip (pipwatch).
  h.root.FindChildTraverse('AbilityUnlock2')!.classes.add('hasAbilityUpgrade');
  // Round 2: nothing may sit on the right card any more.
  h.round.text = 'ROUND 2';
  h.count.text = 'CHOICE 1 OF 3';
  h.rerolls.text = '1 Remaining';
  deal(h, ['Mystic Burst', 'Extra Charge', 'Extra Spirit']);
  w.step(3000);
  h.cover.fire('onmouseover');
  h.cards[2].fire('onactivate');
  h.cards[2].classes.add('selected');
  w.step(6000);
  return { w, h };
}

const match = playMatch();

test('every line is SBP2 <test> <n>/<of>: <value> and at most 500 characters', async () => {
  const { w } = await match;
  assert.ok(w.lines.length > 60, `${w.lines.length} lines`);
  for (const l of w.lines) {
    assert.match(l, /^SBP2 \S+ \d+\/\d+: ./, l.slice(0, 80));
    assert.ok(l.length <= 500, `${l.length} chars: ${l.slice(0, 60)}`);
  }
  assert.ok(w.lines.some((l) => / [2-9]\/[2-9]: /.test(l)), 'a long value was split');
  assert.deepEqual(w.lines.filter((l) => l.startsWith('SBP2 error.')), []);
});

test('every test of every group prints in a match', async () => {
  const { w } = await match;
  const seen = new Set(w.lines.map((l) => l.split(' ')[1]));
  // Printed by the dashboard's scripts, which this HUD does not load.
  const elsewhere = ['size.t0', 'size.first', 'size.last', 'error.*', 'click.place' /* only when the card moves: probe2.test.ts */, ...(hasApp ? [] : ['engine.load', 'engine.run'])];
  for (const g of GROUPS) {
    for (const t of g.tests) {
      if (elsewhere.includes(t)) continue;
      assert.ok([...seen].some((s) => matches(t, s)), `${g.title}: ${t} printed nothing`);
    }
  }
  for (const s of seen) assert.ok(groupOf(s) || snapOf(s), `${s} is in no group`);
});

test('the reads carry what the HUD holds', async () => {
  const { w } = await match;
  const last = (t: string): string => w.values(t).at(-1) ?? '';
  assert.match(last('owned.grid.self'), /3 icons .*itemname=str upgrade_clip_size/);
  assert.match(last('owned.grid.tree'), /panels \| 0:CitadelModsPurchasedPanel#ModPurchasedPanelUniversal.*2:Panel.*3:CitadelModIcon.*itemname=str upgrade_clip_size/);
  assert.match(last('owned.classes.self'), /\[0\] self: clipSize \| \[1\] modIconContainer: titanicMagazine \| \[2\] self: baseWeaponry/);
  assert.match(w.values('owned.grid.count').join('\n'), /2 icons[^]*3 icons at .* ms after the pick of "Headshot Booster"/);
  assert.match(last('owned.shop'), /2 CitadelShopMod panels, 1 with class owned: Extended Magazine/);
  assert.match(last('owned.recent'), /1 label texts: Extended Magazine/);
  assert.match(last('hero.local'), /friendly entry 1 of 2: 1 \(heroid (str|int) on CitadelHeroBadge#HeroBadge\)/);
  assert.match(last('hero.enemy.0'), /hero=65 /);
  assert.match(last('hero.shopheader'), /Infernus's Recommended Mods/);
  assert.match(last('hero.levelimage'), /: 1 \(heroid/);
  assert.match(last('owned.grid.top.F1'), /2 icons/);
  assert.match(last('id.card1'), /"Mystic Burst"; CitadelItemDraftOption#DraftOption1\.DraftOption\.reveal; itemname=- .*tier=ModTier2 rarity=plain/);
  assert.match(last('id.localize.game'), /"Extended Magazine", .*label text "Extended Magazine"/);
  assert.match(last('draw.card3'), /in draft panel=1260,280 300x500/);
  assert.match(last('draw.plate'), /label text set by script and read back/);
  assert.match(last('pips.count'), /3 AbilityUnlock containers, 3 outside the top bar/);
  assert.match(last('pips.0'), /AbilityUnlock1\.hasAbilityUpgrade pip\.abilityLevelPip cost "1"/);
  assert.match(last('mem.top'), /top-level counter 4 at draft 4/);
  assert.match(last('mem.hud'), /was 3, set ok, reads 4/);
  assert.match(last('lazy.create'), /CreatePanel ok/);
  assert.match(last('lazy.load'), /vxml_c returned false; .*\.vxml returned true; layout loaded/);
  assert.deepEqual(w.values('lazy'), ['ran']);
  assert.match(last('engine.typeof'), /Map:function Set:function JSON:object Promise:function .*\| \$: Msg:function/);
  assert.match(last('event.CitadelQuickbuyItemsChanged'), /^CitadelQuickbuyItemsChanged: cannot register$/);
  assert.match(w.values('event.CitadelItemDraftEnterState').join('\n'), /registered, handle[^]*fired \+\d+ ms, .*args \(2, reveal\)/);
  assert.match(last('miss'), /^every lookup returned a panel$|ids never returned a panel|no id stayed unfound/);
});

test('picks, tags and state times are logged per draft', async () => {
  const { w } = await match;
  assert.equal(w.values('draft').length, 4);
  assert.match(w.values('draft')[2], /#3 .*ROUND 1; CHOICE 2 OF 3; 0 Remaining; re-rolled; cards Extra Health/);
  const picks = w.values('pick');
  assert.equal(picks.length, 2);
  assert.match(picks[0], /^slot 3 "Headshot Booster" \+\d+ ms after reveal; round=1 choice=1 d1/);
  assert.match(w.values('tag.set')[0], /slot 1 set and read back d1s1/);
  assert.match(w.values('tag.reroll')[0], /d3 after a re-roll: slot 1 kept d2s1, slot 2 kept d2s2, slot 3 kept d2s3/);
  assert.match(w.values('time.card3').join('\n'), /reveal on d0 \(first look\)[^]*selected on d1[^]*selected off/);
});

test('the cover and the listener touch only the right card, only in round 1', async () => {
  const { w, h } = await match;
  assert.match(w.values('click.setup')[0], /round=1 choice=1 d1 at 1260,280 300x500; cover=sibling mouseover ok, activate ok; listener=\$\.RegisterEventHandler Activated/);
  assert.match(w.values('click.setup')[1], /round=1 choice=2 d2 cover=child/);
  assert.equal(w.values('click.over').length, 1);
  assert.equal(w.values('click.activate').length, 1);
  assert.equal(w.values('click.listener').length, 1);
  assert.match(w.values('click.result')[0], /right card picked; sibling cover saw the click \d+ ms before and the pick went through/);
  assert.match(w.values('click.removed').at(-1) ?? '', /the round label reads 2/);
  const { entries } = parseLog(w.lines.join('\n'));
  assert.deepEqual(rightCardRounds(entries).outside, []);
  // After round 1: no cover, no child cover, no handler, and nothing was ever put on the other two cards.
  assert.equal(h.cover.classes.has('SbProbeCoverOn'), false);
  assert.equal(h.cover.events.size, 0);
  // (events.alt keeps one handler on the draft panel for the event the stand-in refuses; it is not a click handler.)
  assert.equal(w.handlers.filter((x) => x.event === 'Activated').length, 0);
  assert.deepEqual(w.handlers.filter((x) => x.panel !== h.draft), []);
  for (const c of h.cards) assert.equal(c.FindChildTraverse('SbProbeCoverChild'), null);
  for (const c of h.cards.slice(0, 2)) assert.equal(c.events.size, 0);
  assert.equal(h.cards[2].events.size, 0);
});

test('a cover that swallows the click is taken off after one second', async () => {
  const w = new World();
  const h = makeHud(ROWS);
  deal(h, ['A', 'B', 'C']);
  w.run(probeScript(LISTS), h.draft);
  w.step(1000);
  h.cover.fire('onactivate');
  w.step(1500);
  assert.match(w.values('click.result')[0], /cover saw the click and no pick followed in 1 s: the cover blocks the card/);
  assert.equal(h.cover.classes.has('SbProbeCoverOn'), false);
  assert.equal(w.handlers.length, 1, 'the listener stays for the rest of round 1');
});

test('with no round label nothing is put on the right card', () => {
  const w = new World();
  const h = makeHud(ROWS);
  h.round.text = '';
  deal(h, ['A', 'B', 'C']);
  w.run(probeScript(LISTS), h.draft);
  w.step(2000);
  assert.deepEqual(w.values('click.setup'), ['d1 not set up: the round label did not read a round ("")']);
  assert.equal(h.cover.events.size + h.cards[2].events.size + w.handlers.length, 0);
  assert.equal(rightCardRounds(parseLog(w.lines.join('\n')).entries).lines, 0);
});

test('the panel shows one group per page, 4 s a page, in rows of at most 38 characters', async () => {
  const { w, h } = await match;
  const titles = new Set<string>();
  for (let i = 0; i < GROUPS.length + 2; i++) {
    w.step(4000);
    const head = h.rows[0].text;
    assert.match(head, new RegExp(`^d4 \\d\\d:\\d\\d:\\d\\d \\d+/${GROUPS.length} `));
    titles.add(head.split(' ').slice(3).join(' '));
    for (const r of h.rows) assert.ok(r.text.length <= 38, r.text);
    assert.ok(h.rows[1].text.length > 0, `page ${head} is empty`);
  }
  assert.deepEqual([...titles].sort(), GROUPS.map((g) => g.title).sort());
  assert.equal((rowLabels().match(/<Label /g) ?? []).length, ROWS - 1);
});

test('a HUD where calls are missing or throw still prints, and nothing escapes', () => {
  const w = new World();
  const bare = { GetContextPanel: () => ({}), Msg: (s: unknown) => void w.lines.push(String(s)), Schedule: (s: number, fn: () => void) => void w.timers.push({ at: w.clock + s * 1000, fn }) };
  w.run(probeScript(LISTS), new P('Panel'), bare);
  w.step(3000);
  assert.match(w.values('script')[0], /^ran, SB probe/);
  for (const e of ['CitadelItemDraftReroll', 'CitadelHeroSelected']) assert.deepEqual(w.values('event.' + e), [`${e}: cannot register`]);

  const w2 = new World();
  const boom = new Proxy({}, { get: () => () => { throw new Error('nope'); } });
  w2.run(probeScript(LISTS), new P('Panel'), { ...bare, Msg: (s: unknown) => void w2.lines.push(String(s)), GetContextPanel: () => boom, Schedule: (s: number, fn: () => void) => void w2.timers.push({ at: w2.clock + s * 1000, fn }) });
  w2.step(3000);
  assert.match(w2.values('script')[0], /^ran, SB probe/);

  // Cards up, and none of the calls the round 1 test and the lazy test need.
  const w3 = new World();
  const h = makeHud(ROWS);
  deal(h, ['A', 'B', 'C']);
  const d = w3.dollar(h.draft);
  for (const k of ['CreatePanel', 'RegisterEventHandler', 'RegisterForUnhandledEvent', 'Localize']) delete d[k];
  h.count.text = 'CHOICE 2 OF 3';
  w3.run(probeScript(LISTS), h.draft, d);
  w3.step(4000);
  assert.deepEqual(w3.lines.filter((l) => l.startsWith('SBP2 error.')), []);
  assert.deepEqual(w3.values('lazy'), ['not run: $.CreatePanel missing']);
  assert.match(w3.values('lazy.create')[0], /\$\.CreatePanel missing/);
  assert.match(w3.values('click.setup')[0], /\$\.CreatePanel missing; at 1260,280 300x500; cover=sibling .*\$\.RegisterEventHandler missing; listener=SetPanelEvent onactivate ok/);
  assert.match(w3.values('id.localize.mod')[0], /\$\.Localize missing/);
});

test('the engine script gives the app\'s own call for the fixed input', { skip: !hasApp }, async () => {
  const { w } = await match;
  assert.equal(w.values('engine.run').length, 4);
  assert.match(w.values('engine.run')[0], /^d1: \d+ ms, best Disarming Hex\+ \(score 3\.58\), re-roll no; fixed input Infernus round 3: Disarming Hex\+, Superior Duration, Spirit Rend$/);
  assert.match(w.values('engine.load')[0], /engine script ran, \d+ ms/);
  const cli = execFileSync('npm', ['run', '-s', 'brawl', '--', '--hero', '1', '--round', '3', '--set', 'Disarming Hex+,Superior Duration,Spirit Rend'], { cwd: APP, encoding: 'utf8' });
  assert.match(cli, /Disarming Hex\+/);
  assert.match(cli, /3\.58/);
});

test('the 15 MB script is 15 MB, runs, and prints its first and last line', { skip: !hasApp }, () => {
  const js = bigScript();
  assert.equal(Buffer.byteLength(js), BIG_BYTES);
  const w = new World();
  const menu = new P('Panel', 'Dashboard').add(new P('Label', 'SbProbeMenu', [], `SB probe ${VERSION} loaded`), new P('Label', 'SbProbeT0'));
  w.run(read('sb_probe_pre.js'), menu);
  w.clock += 120;
  w.run(js, menu);
  assert.match(w.values('size.t0')[0], /small script before the big one ran/);
  assert.equal(w.values('size.first')[0], 'first line ran, 120 ms after the small script before it');
  assert.match(w.values('size.last')[0], /^last line ran 0 ms after the first, 15728640 bytes, \d+ heroes of data, \d+ entries$/);
  assert.match(menu.FindChildTraverse('SbProbeMenu')!.text, /loaded, build \d{4}-\d\d-\d\d \d\d:\d\d ET, 15 MB script ran in 0 ms/);
});

test('icon classes come from the rules that set a picture; the token file is in the game\'s format', () => {
  const css = '.clipSize .mod_icon,.clipSize .ability_icon,.clipSize.AdjustedStatAbility\n{\n\tbackground-image: url("x");\n}\n.mod_icon { width: 1px; }\n.titanicMagazine .mod_icon { background-image: url("y"); }';
  assert.deepEqual(iconClassesOf(css), ['clipSize', 'titanicMagazine']);
  const t = tokenFile();
  assert.deepEqual([...t.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.match(t.toString('utf8'), /"Tokens"\r\n\t\{\r\n\t\t"SBP2_Token"\t\t"SB probe token read"/);
});

test('npm run report: a sample log gives every group its rows, an empty log gives the one line', async () => {
  const { w } = await match;
  const dir = mkdtempSync(join(tmpdir(), 'sbp2-'));
  const sample = join(dir, 'console.log');
  const lines = w.lines.map((l, i) => `12/06 21:${String(27 + Math.floor(i / 600)).padStart(2, '0')}:${String(Math.floor(i / 10) % 60).padStart(2, '0')} [PanoramaScript] ${l}`);
  lines.splice(5, 0, '12/06 21:27:00 [Console] CitadelItemDraftReroll  (1 handlers)', '12/06 21:27:00 [Client] unrelated line');
  writeFileSync(sample, '\uFEFF' + lines.join('\r\n') + '\r\n');
  const run = (log: string, out: string): string => execFileSync('npm', ['run', '-s', 'report', '--', log, out], { cwd: ROOT, encoding: 'utf8' });

  const out = join(dir, 'PROBE2.md');
  assert.match(run(sample, out), /PROBE2\.md written: \d+ probe values/);
  const md = readFileSync(out, 'utf8');
  for (const g of GROUPS) assert.ok(md.includes(`## ${g.title} (${g.req})`), g.title);
  assert.match(md, /4 drafts/);
  assert.match(md, /Right card \(R11\): \d+ lines, all in round 1\./);
  assert.match(md, /\| `pick` \| 12\/06 21:27:\d\d \| slot 3 "Headshot Booster"/);
  assert.match(md, /\| `owned\.grid\.self` \| .* 3 icons/);
  assert.match(md, /\| `size\.first` \|  \| not seen \|/);
  assert.match(md, /\| `error\.\*` \|  \| not seen \|/);
  assert.match(md, /\[Console\] CitadelItemDraftReroll {2}\(1 handlers\)/);
  assert.ok(!md.includes('unrelated line'));
  assert.ok(md.trimEnd().endsWith(CARRIED.trimEnd()), 'the carried answers close the file');
  // A value split over several lines comes back whole.
  const long = parseLog(readFileSync(sample, 'utf8')).entries.find((e) => e.test === 'engine.typeof');
  assert.ok(long && long.whole && long.value.includes('| $: Msg:function'));

  const empty = join(dir, 'empty.log');
  writeFileSync(empty, '12/06 21:27:01 [Client] nothing from the probe\r\n');
  const out2 = join(dir, 'EMPTY.md');
  assert.match(run(empty, out2), /no probe lines in console\.log; read the recording/);
  const md2 = readFileSync(out2, 'utf8');
  assert.ok(md2.split('\n').includes(NO_LINES));
  assert.ok(md2.trimEnd().endsWith(CARRIED.trimEnd()));
  assert.equal(report(null, 'x').split('\n').includes(NO_LINES), true);
  assert.equal(report('', 'x').split('\n').includes(NO_LINES), true);
});

test('a right-card line outside round 1 is called out', () => {
  const { entries } = parseLog('SBP2 click.over 1/1: round=1 choice=1 d1 mouse over\nSBP2 click.activate 1/1: round=2 choice=1 d4 activate\n');
  assert.equal(rightCardRounds(entries).outside.length, 1);
  assert.match(report('SBP2 click.activate 1/1: round=2 choice=1 d4 activate', 'x'), /1 NOT in round 1/);
});
