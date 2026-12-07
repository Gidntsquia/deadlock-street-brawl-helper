// The report, fed a log the built draft script wrote in the mock HUD, and an empty one.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { draftScript, imbueScript } from '../draft-build.ts';
import { MAX_SCREENS, MAX_WORDS, NO_LINES, analyse, parseLog, plateDelay, screens, writeReport } from '../report.ts';
import { candidatesOf } from '../../src/draft/core.ts';
import { slimData } from '../slim.ts';
import { P, World, deal, makeHud, reveal, setIcon } from './mock-panorama.ts';

const js = await draftScript();
const slim = slimData();
const TYPE: Record<string, string> = { weapon: 'isWeapon', vitality: 'isArmor', spirit: 'isTech' };
/** An icon two or more items share. */
const shared = slim.classes.find((c) => candidatesOf(slim.classes, { i: 0, cls: c.cls, type: c.type, tier: c.tier, active: c.active, enhanced: false, localized: '' }).length >= 2)!;
const stamp = (lines: string[]): string => lines.map((l) => `12/07 12:00:01 [PanoramaScript] ${l}`).join('\r\n');

/** One game start: `sets` dealt one after the other, the first card picked each time. */
function play(sets: string[][], round: number, opts: { hover?: boolean; unnamed?: boolean; picker?: string } = {}): string[] {
  const h = makeHud(1, [2, 3, 4, 6]);
  h.round.text = 'ROUND ' + round;
  setIcon(h.icons[0], { cls: 'clipSize', type: 'isWeapon', tier: 1 });
  if (opts.unnamed) setIcon(h.icons[1], { cls: shared.cls, type: TYPE[shared.type], tier: shared.tier, active: shared.active });
  const w = new World();
  w.run(js, h.draft);
  sets.forEach((names, i) => {
    h.count.text = `CHOICE ${i + 1} OF 3`;
    deal(h, names);
    reveal(h);
    w.step(500);
    if (opts.hover && i === 0) h.draft.FindChildTraverse('SbhPlate2')!.fire('onmouseover');
    h.cards[0].classes.add('selected');
    w.step(100);
  });
  if (opts.picker) {
    // the imbue picker opens for the item just taken
    const popup = new P('PopupActivatedAbilitiesSelection', '').add(
      new P('Label', 'modNameToPurchase', [], opts.picker),
      new P('AbilitySlotMenu', 'SignatureSlotMenu').add(new P('Panel', 'abilitiesContainer').add(...[1, 2, 3, 4].map(() => new P('AbilitySlotIcon', '')))),
    );
    h.root.add(popup);
    w.run(imbueScript(), popup);
    w.step(300);
  }
  return w.lines;
}
const SETS = [
  ['Extended Magazine', 'Close Quarters', 'Extra Health'],
  ['Headshot Booster', 'Extra Regen', 'Mystic Burst'],
  ['Extra Stamina', 'Sprint Boots', 'Rebuttal'],
];

test('a sample log: every draft the same as the app, screens inside the limits', () => {
  const lines = [...play(SETS, 1, { hover: true }), ...play(SETS.slice(0, 2), 3)];
  const a = analyse(parseLog(stamp(lines)));
  assert.equal(a.drafts.length, 5);
  assert.ok(a.drafts.every((d) => d.same), JSON.stringify(a.drafts.filter((d) => !d.same)));
  assert.equal(a.picks.length, 5);
  assert.deepEqual([a.seen.hover, a.seen.restart, a.seen.pips], [true, true, true]);
  const dir = mkdtempSync(join(tmpdir(), 'sbh-report-'));
  const shots: string[] = [];
  const { pngs } = writeReport(stamp(lines), 'sample.log', join(dir, 'report'), join(dir, 'REPORT.md'), (base, html) => void shots.push(readFileSync(html, 'utf8') && base));
  const sc = screens(a);
  assert.equal(sc[0][0], 'Drafts: 5 of 5 same as app');
  assert.match(sc[0][1], /^Slowest: \d+ ms$/);
  assert.match(sc[0][2], /^Plate delay: 4\d\d-4\d\d ms$/);
  assert.ok(a.drafts.every((d) => d.revealMs !== null && d.revealMs >= 400 && d.revealMs <= 500));
  assert.equal(sc[0][3], 'Owned: 2 of 2 slots named');
  assert.equal(sc.length, 3);
  assert.deepEqual(sc[1], ['By class: 2', 'By icon name: 0', 'By tooltip: 0', 'Not named: 0']);
  assert.deepEqual(sc[2], [`Re-roll: ${a.drafts.some((d) => d.mod === 're-roll') ? 'seen' : 'not seen'}`, 'Pip mark: seen', 'Imbue suggestion: not seen', 'Imbue picker: not seen', 'Restart: seen', 'Hover: seen']);
  assert.equal(parseLog(stamp(lines)).filter((l) => l.kind === 'resume').length, 1, 'the second start, in round 3, logged a resume');
  assert.equal(pngs.length, 3);
  assert.equal(shots.length, 3);
  for (const s of sc) {
    assert.ok(s.join(' ').split(/\s+/).length <= MAX_WORDS);
    for (const l of s) {
      assert.match(l, /^[A-Z][A-Za-z -]*: /, 'label line');
      assert.doesNotMatch(l, /[!\u2014\u2192\u2190\u00b7\u2022]/);
    }
  }
  const md = readFileSync(join(dir, 'REPORT.md'), 'utf8');
  assert.equal(md.split('\n').filter((l) => /^\| [12] \| \d/.test(l)).length, 5, 'every draft is in REPORT.md');
  assert.match(md, /Extended Magazine, Close Quarters, Extra Health/);
  assert.equal(readdirSync(join(dir, 'report')).filter((f) => f.endsWith('.html')).length, 3);
});

test('a mod call that differs from the app gets its own screen, at most 10 screens in all', () => {
  const lines = play(SETS, 1, { unnamed: true });
  const parsed = parseLog(stamp(lines));
  // the unnamed slot: the mod drew no plates, so no draft is the same as the app
  let a = analyse(parsed);
  assert.equal(a.drafts.filter((d) => d.same).length, 0);
  assert.match(a.drafts[0].mod, /^none \(Owned item not identified/);
  let sc = screens(a);
  assert.equal(sc[0][0], 'Drafts: 0 of 3 same as app');
  assert.match(sc[1][0], /^Draft: 1, round 1 choice 1$/);
  assert.match(sc[sc.length - 2][3], /^Not named: 1$/);
  // twelve drafts, each one off the app's call
  const many = Array.from({ length: 4 }, () => play(SETS, 1)).flat();
  a = analyse(parseLog(stamp(many)), () => ({ call: 'take Something Else', scores: [1, 2, 3] }));
  sc = screens(a);
  assert.equal(sc.length, MAX_SCREENS);
  assert.equal(sc[0][0], 'Drafts: 0 of 12 same as app');
  assert.match(sc[7].join('\n'), /More differing drafts: 5 in REPORT\.md/);
  for (const s of sc) assert.ok(s.join(' ').split(/\s+/).length <= MAX_WORDS);
});

test('an empty log gives the one line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sbh-report-'));
  for (const text of ['', '12/07 12:00:01 [Client] nothing of ours\n', null]) {
    const { a, pngs } = writeReport(text, 'console.log', join(dir, 'report'), join(dir, 'REPORT.md'), () => {});
    assert.equal(a.lines, 0);
    assert.deepEqual(screens(a), [[NO_LINES]]);
    assert.equal(pngs.length, 1);
    assert.match(readFileSync(join(dir, 'report', 'screen-01.html'), 'utf8'), /No mod lines in console\.log/);
    assert.match(readFileSync(join(dir, 'REPORT.md'), 'utf8'), /No mod lines in console\.log/);
  }
});

test('imbue: one screen per suggestion with each ability\'s matches and win rate; the picker line; a 0.3.0 log has no plate delay', () => {
  const imb = (slim.items as { id: number; name: string }[]).filter((i) => slim.imbueItems.includes(i.id) && slim.imbue['1'][String(i.id)]).map((i) => i.name);
  assert.ok(imb.length >= 2);
  const sets = [
    [imb[0], 'Close Quarters', 'Extra Health'],
    ['Headshot Booster', imb[1], 'Mystic Burst'],
  ];
  const lines = play(sets, 1, { picker: imb[0] });
  const a = analyse(parseLog(stamp(lines)));
  assert.deepEqual([a.seen.imbue, a.seen.picker, a.seen.restart], [true, true, false]);
  assert.deepEqual(a.imbue.map((r) => [r.item, r.picker]), [[imb[0], true], [imb[1], false]]);
  const sc = screens(a);
  assert.equal(sc.length, 5);
  const row = a.imbue[0];
  assert.equal(sc[1][0], `Imbue item: ${imb[0]}`);
  assert.equal(sc[1][1], `Suggested: ${row.bar} ${row.ability}`);
  assert.equal(sc[1].length, 2 + row.stats.length);
  assert.match(sc[1][2], /^Ability \d: .+, \d+ matches, \d+\.\d percent win rate$/);
  const best = row.stats.filter((x) => x.matches >= 200).sort((x, y) => y.wins / y.matches - x.wins / x.matches)[0];
  assert.equal(row.bar, best.bar, 'the suggested ability has the best win rate among those with 200 matches');
  assert.deepEqual(sc[4].slice(1, 5), ['Pip mark: seen', 'Imbue suggestion: seen', 'Imbue picker: seen', 'Restart: not seen']);
  for (const s of sc) {
    assert.ok(s.join(' ').split(/\s+/).length <= MAX_WORDS);
    for (const l of s) assert.match(l, /^[A-Z][A-Za-z0-9 -]*: /);
  }
  // many suggestions and many differing drafts still fit in 10 screens
  const many = analyse(parseLog(stamp(Array.from({ length: 4 }, () => play(SETS, 1)).flat())), () => ({ call: 'take Something Else', scores: [1, 2, 3] }));
  many.imbue = Array.from({ length: 9 }, (_, i) => ({ ...row, item: `Item ${i}` }));
  const big = screens(many);
  assert.equal(big.length, MAX_SCREENS);
  assert.match(big[7].join('\n'), /More imbue suggestions: 5 in REPORT\.md/);
  // a log from 0.3.0 carries no revealMs
  const old = analyse(parseLog(stamp(['SBH draft 1/1: {"draft":1,"hero":1,"enemies":[],"cards":[],"round":1,"choice":1,"rerolls":1,"owned":[],"call":"none (x)","scores":[],"ms":50}'])));
  assert.equal(plateDelay(old), 'not logged');
});

test("the watcher's file from an earlier match is never read in place of console.log", async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { chooseLog } = await import('../report.ts');
  const dir = mkdtempSync(join(tmpdir(), 'sbh-log-'));
  const line = (at: string, n: number): string => `${at} [PanoramaScript] SBH pick 1/1: {"draft":${n}}`;
  const game = join(dir, 'console.log');
  const live = join(dir, 'sbh-live.log');
  writeFileSync(game, [line('12/07 13:55:30', 1), line('12/07 13:56:30', 2)].join('\r\n'));
  writeFileSync(live, [1, 2, 3].map((n) => line(`12/07 12:5${n}:00`, n)).join('\r\n'));
  assert.equal(chooseLog(game, live), game);
  // the same sitting, with lines from before a restart: the watcher's file
  writeFileSync(live, [line('12/07 13:50:00', 1), line('12/07 13:55:30', 2), line('12/07 13:56:30', 3)].join('\r\n'));
  assert.equal(chooseLog(game, live), live);
});
