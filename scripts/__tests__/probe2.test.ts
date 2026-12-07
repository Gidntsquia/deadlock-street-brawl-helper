// Probe mod 2, second build: the dated log copy, the watcher, the per-draft snapshot, the clock row and the wider reads.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, STAMP, etStamp } from '../lib.ts';
import { probeScript, type ClassLists } from '../probe-build.ts';
import { EVENTS, GROUPS, ROWS, snapOf } from '../probe-tests.ts';
import { draftTables, keepCopy, parseLog, report } from '../report.ts';
import { LogFollower, keeps } from '../watch.ts';
import { P, World, deal, makeHud, type Hud } from './mock-panorama.ts';

const LISTS: ClassLists = {
  iconClasses: ['clipSize', 'titanicMagazine', 'baseWeaponry'],
  classes: { icon: ['unowned', 'isEnhanced'], grid: [], player: ['LocalPlayer'], card: ['DraftOption', 'reveal', 'selected'], pip: ['hasAbilityUpgrade', 'abilityLevelPip'] },
};
const FIXTURE = join(ROOT, 'scripts', '__tests__', 'fixtures', 'sbp2-2026-12-07-0014.log');
const two = (n: number): string => String(n).padStart(2, '0');
const hms = (t: number): string => {
  const d = new Date(t);
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
};
const asLog = (lines: string[]): string => lines.map((l, i) => `12/07 01:${two(Math.floor(i / 600))}:${two(Math.floor(i / 10) % 60)} [PanoramaScript] ${l}`).join('\r\n') + '\r\n';

/** Two drafts; the second changes the cards and nothing else. */
function twoDrafts(prep?: (h: Hud, w: World) => void): { w: World; h: Hud } {
  const w = new World();
  const h = makeHud(ROWS);
  prep?.(h, w);
  deal(h, ['Extended Magazine', 'Close Quarters', 'Headshot Booster']);
  w.run(probeScript(LISTS), h.draft);
  w.step(12000);
  h.count.text = 'CHOICE 2 OF 3';
  deal(h, ['Monster Rounds', 'Rapid Rounds', 'Restorative Shot']);
  w.step(12000);
  return { w, h };
}
const plain = twoDrafts();
const last = (w: World, t: string): string => w.values(t).at(-1) ?? '';

test('each draft prints a snapshot of every test, in the line format, and the report has a table per draft', () => {
  const { w } = plain;
  for (const l of w.lines) {
    assert.match(l, /^SBP2 \S+ \d+\/\d+: ./, l.slice(0, 80));
    assert.ok(l.length <= 500, `${l.length} chars`);
  }
  assert.deepEqual(w.lines.filter((l) => l.startsWith('SBP2 error.')), []);
  const names = (d: number): string[] => [...new Set(w.lines.map((l) => snapOf(l.split(' ')[1])).filter((s) => s && s.draft === d && s.test).map((s) => s!.test))];
  const d1 = names(1);
  const d2 = names(2);
  for (const t of ['script', 'sync', 'draft', 'hero.local', 'hero.route.spectator', 'owned.grid.self', 'id.card3', 'draw.card3', 'pips.count', 'mem.top', 'miss', 'walk.types']) {
    assert.ok(d1.includes(t), `snap.d1.${t} missing`);
    assert.ok(d2.includes(t), `snap.d2.${t} missing`);
  }
  // Every test that had printed by the snapshot is in it.
  const before = new Set<string>();
  for (const l of w.lines) {
    const t = l.split(' ')[1];
    if (t === 'snap.d2') break;
    // alive and job are printed only (crash breadcrumbs): they are not values and not in a snapshot.
    if (!snapOf(t) && t !== 'alive' && t !== 'job') before.add(t);
  }
  assert.deepEqual([...before].filter((t) => !d2.includes(t)), []);
  assert.match(w.values('snap.d1')[0], /^\d+ tests at \d\d:\d\d:\d\d, \+\d+ ms after the draft line$/);
  assert.match(w.values('snap.d2.owned.grid.self')[0], /2 icons/);
  assert.match(w.values('snap.d2.draft')[0], /^2 lines so far; last: #2 /);
  // A value that did not change is still printed for the second draft.
  assert.equal(w.values('snap.d2.hero.local')[0], w.values('snap.d1.hero.local')[0]);

  const { entries } = parseLog(asLog(w.lines));
  const tables = draftTables(entries);
  assert.deepEqual(tables.map((t) => [t.draft, t.from]), [[1, 'snapshot'], [2, 'snapshot']]);
  assert.ok(tables[0].rows.every((r) => r.mark === 'new'));
  const row = (t: string) => tables[1].rows.find((r) => r.test === t)!;
  assert.equal(row('hero.local').mark, 'same');
  assert.equal(row('id.card1').mark, 'changed');
  assert.match(row('id.card1').value, /"Monster Rounds"/);
  const md = report(asLog(w.lines), 'x');
  assert.match(md, /## per draft\n\n### draft 1 at 12\/07 01:00:\d\d\n/);
  assert.match(md, /### draft 2 at /);
  assert.match(md, /Snapshot printed by the probe: \d+ tests at \d\d:\d\d:\d\d/);
  assert.match(md, /\| `id\.card1` \| \*\*changed\*\* \| .*Monster Rounds/);
  assert.match(md, /\| `hero\.local` \| same \| friendly entry 1 of 2/);
  assert.match(md, /Per-draft snapshot lines: \d{3,}\./);
  // The group sections keep the plain lines only.
  assert.ok(!/^\| `snap\./m.test(md));
});

test('a draft that comes before the snapshot is printed closes the one before with what it had', () => {
  const w = new World();
  const h = makeHud(ROWS);
  deal(h, ['A', 'B', 'C']);
  w.run(probeScript(LISTS), h.draft);
  w.step(300);
  h.count.text = 'CHOICE 2 OF 3';
  deal(h, ['D', 'E', 'F']);
  w.step(12000);
  assert.match(w.values('snap.d1')[0], /printed early: the next draft came before the reads finished/);
  assert.match(w.values('snap.d1.draft')[0], /^1 lines so far; last: #1 /);
  assert.match(w.values('snap.d2')[0], /^\d+ tests at /);
  const at = (t: string): number => w.lines.findIndex((l) => l.startsWith(`SBP2 ${t} `));
  assert.ok(at('snap.d1') < w.lines.findIndex((l) => l.startsWith('SBP2 draft ') && l.includes(': #2 ')), 'draft 1 is closed before the draft 2 line');
});

test('a log with no snapshot lines gets its per-draft table from the plain lines', () => {
  const text = readFileSync(FIXTURE, 'utf8');
  const tables = draftTables(parseLog(text).entries);
  assert.equal(tables.length, 1);
  assert.equal(tables[0].from, 'rebuilt');
  assert.ok(tables[0].rows.length > 60, `${tables[0].rows.length} rows`);
  const md = report(text, 'saved log');
  assert.match(md, /Build: a build with no stamp\. Per-draft snapshot lines: 0\./);
  assert.match(md, /No snapshot lines for this draft: the table is rebuilt from the plain lines/);
  assert.match(md, /\| `hero\.shopheader` \| \*\*new\*\* \| .*Infernus/);
});

test('row 1 of the panel is the draft number and the clock, 38 characters or fewer, and sync prints the same once per draft', () => {
  const { w, h } = plain;
  const sync = w.values('sync');
  assert.equal(sync.length, 2);
  assert.match(sync[0], new RegExp(`^d1 \\d\\d:\\d\\d:\\d\\d 1/${GROUPS.length} ${GROUPS[0].title}$`));
  assert.match(sync[1], /^d2 \d\d:\d\d:\d\d \d+\/\d+ /);
  // The clock is the script's local time, the same clock the game stamps console.log with.
  const t0 = 1_000_000;
  assert.ok([0, 10, 20].some((d) => sync[0].startsWith(`d1 ${hms(t0 + d)} `)), sync[0]);
  // The row follows the clock every second without a page change.
  w.step(1000);
  const a = h.rows[0].text;
  w.step(1000);
  const b = h.rows[0].text;
  assert.match(a, /^d2 \d\d:\d\d:\d\d \d+\/\d+ /);
  assert.notEqual(a, b);
  assert.equal(b.slice(3, 11), hms(w.clock));
  // The widest row 1 a long match can show still fits, title whole.
  for (const g of GROUPS) assert.ok(`d99 00:00:00 ${GROUPS.length}/${GROUPS.length} ${g.title}`.length <= 38, g.title);
  for (const r of h.rows) assert.ok(r.text.length <= 38, r.text);
  assert.match(w.values('script')[0], new RegExp(`^ran, SB probe 0\\.2\\.0, build ${STAMP.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, script clock \\d\\d:\\d\\d:\\d\\d, context `));
  assert.match(STAMP, /^\d{4}-\d\d-\d\d \d\d:\d\d ET$/);
});

test('local hero: every route prints by name', () => {
  const { w } = plain;
  assert.match(last(w, 'hero.route.localclass'), /^class LocalPlayer on F1: 1 \(heroid .*\) "Hero 1"$/);
  assert.match(last(w, 'hero.route.spectator'), /^class SpectatorTarget on none of 4 top-bar entries/);
  assert.match(last(w, 'hero.route.classes'), /class names tried on 4 entries; on one entry only: LocalPlayer \(F1\) \| F0: none \| F1: LocalPlayer \| E0: none/);
  assert.match(last(w, 'hero.route.levelimage'), /^CitadelHeroImage#HeroImage in .*LevelAmount.*: 1 \(heroid .*own members: .*heroid=1/);
  assert.match(last(w, 'hero.route.abilities'), /^under Panel#AbilitiesContainer: \[0\] CitadelAbilityIcon#Ability1 no hero member; attributes abilityname=str ability_hero1_1; own members: .*\| \[1\] CitadelAbilityIcon#Ability2/);
  assert.match(last(w, 'hero.route.gridmatch'), /^own grid: 2 icons with a class \(.*\); the same list on none of 4 top-bar grids$/);
  assert.match(last(w, 'hero.route.shopheader'), /^the shop header names "Infernus"; no top-bar entry has that HeroName$/);
  assert.match(last(w, 'hero.route.props'), /CitadelHeroImage#HeroImage heroid=1 x1 in .*LevelAmount/);
  assert.match(last(w, 'hero.levelimage'), /^2 places hold a panel with id HeroImage, one sample each: .*LevelAmount.*: 1 \(heroid.*\| .*Message.*: not read/);
  assert.match(last(w, 'keys.heroimage'), /^CitadelHeroImage#HeroImage /);
  assert.ok(w.values('keys.abilityicon').length === 1);
});

test('a watched replay: no LocalPlayer, the hero comes from SpectatorTarget, the shop header and the grid', () => {
  const { w } = twoDrafts((h) => {
    const friendly = h.root.FindChildTraverse('TeamFriendly')!.FindChildTraverse('PlayersContainer')!.children;
    friendly[1].classes.delete('LocalPlayer');
    friendly[1].classes.add('SpectatorTarget');
    friendly[1].children[1].text = 'Infernus';
    // The watched player owns two items, the others one: only one top-bar grid equals the own grid.
    friendly[1].FindChildTraverse('ModIconsContainer')!.add(new P('CitadelModIcon', '').add(new P('Panel', 'modIconContainer', ['titanicMagazine'])));
  });
  assert.match(last(w, 'hero.local'), /^no entry with class LocalPlayer among 2 friendly entries; class SpectatorTarget on F1: 1 \(heroid .*\) "Infernus"; the other routes are in hero\.route\.\*$/);
  assert.match(last(w, 'hero.route.localclass'), /on none of 4/);
  assert.match(last(w, 'hero.route.classes'), /on one entry only: SpectatorTarget \(F1\)/);
  assert.match(last(w, 'hero.route.shopheader'), /names "Infernus"; top-bar entry with that HeroName: F1: 1 \(heroid/);
  assert.match(last(w, 'hero.route.gridmatch'), /the same list on one top-bar entry, F1: 1 \(heroid/);
});

test('cards: the whole tree of each card, own members, and the second token path', () => {
  const { w } = plain;
  assert.match(last(w, 'id.card1.tree'), /^d2 \d+ panels \| 0:CitadelItemDraftOption#DraftOption1\.DraftOption\.reveal \| 1:Label#ItemName "Monster Rounds" .*\| 1:Image#Item/);
  assert.ok(!last(w, 'id.card3.tree').includes('SbProbePlateScore'), 'the mod\'s own plate is left out');
  assert.equal(w.values('id.card2.tree').length, 2, 'one per draft: the second read once the cards are sized prints only what changed');
  assert.match(last(w, 'hero.route.abilityicons'), /^1 places hold a CitadelAbilityIcon, one sample each: .*CitadelAbilityIcon#Ability1 abilityname=str ability_hero1_1/);
  assert.match(last(w, 'id.card1'), /Item=no source read \(own members: .*\).*own members of the card: /);
  assert.match(last(w, 'id.localize.mod'), /sb_probe_english\.txt\): \$\.Localize "#SBP2_Token", .*label text "#SBP2_Token"$/);
  assert.match(last(w, 'id.localize.mod2'), /^#SBP2_Token2 \(file resource\/localization\/citadel_vdata\/econ_items\/econ_items_english\.txt.*\$\.Localize "#SBP2_Token2".*label text "SB probe token 2 read"$/);
});

test('every icon of a column is read, with the class that sits on modIconContainer', () => {
  const { w } = plain;
  assert.match(last(w, 'owned.grid.self'), /2 icons .*\[0\] .*itemname=str upgrade_clip_size.*\[1\] .*itemname=str upgrade_titanic_magazine/);
  assert.match(last(w, 'owned.classes.self'), /\[0\] self: clipSize \| \[1\] modIconContainer: titanicMagazine/);
  assert.match(last(w, 'keys.icon'), /^CitadelModIcon/);
});

test('an event that will not register gets its error text and a second way in', () => {
  const { w, h } = twoDrafts((_h, world) => void world.refuse.add('CitadelItemDraftReroll'));
  assert.deepEqual(w.values('event.CitadelItemDraftReroll'), ['CitadelItemDraftReroll: cannot register']);
  assert.match(last(w, 'events.alt'), /^CitadelItemDraftReroll: \$\.RegisterForUnhandledEvent threw .*unknown event; \$\.RegisterEventHandler on the draft panel ok, handle \d+$/);
  const alt = w.handlers.filter((x) => x.event === 'CitadelItemDraftReroll');
  assert.equal(alt.length, 1);
  assert.equal(alt[0].panel, h.draft, 'the second handler sits on the draft panel, never on a card');
  alt[0].fn();
  assert.match(last(w, 'event.CitadelItemDraftReroll'), /^fired \+\d+ ms, .*\(panel handler\)$/);
  assert.equal(last(plain.w, 'events.alt'), `all ${11} registered with $.RegisterForUnhandledEvent`);
});

test('miss tells an id that never resolved from one that resolved later', () => {
  let level: P | null = null;
  let parent: P | null = null;
  const w = new World();
  const h = makeHud(ROWS);
  level = h.root.FindChildTraverse('LevelAmount')!;
  parent = level.parent!;
  parent.children = [];
  h.draft.FindChildTraverse('SbProbeLocMod2')!.id = 'Gone';
  deal(h, ['A', 'B', 'C']);
  w.run(probeScript(LISTS), h.draft);
  w.step(12000);
  assert.match(last(w, 'miss'), /ids never returned a panel: .*LevelAmount \(\d+ lookups\).*SbProbeLocMod2 \(\d+ lookups\); none was found late$/);
  assert.match(last(w, 'hero.route.levelimage'), /^CitadelPlayerLevel#PlayerLevel has no HeroImage below it$/);
  parent.children = [level];
  h.count.text = 'CHOICE 2 OF 3';
  deal(h, ['D', 'E', 'F']);
  w.step(12000);
  assert.match(last(w, 'miss'), /1 ids never returned a panel: SbProbeLocMod2 \(\d+ lookups\); 1 returned nothing at first and a panel later: LevelAmount \(\d+ empty lookups first\)$/);
});

test('cards that get their size late: the draw read runs again, the cover waits and then follows the card', () => {
  const w = new World();
  const h = makeHud(ROWS);
  // What the first match showed at the draft line: cards 2 and 3 not laid out yet.
  for (const c of h.cards.slice(1)) c.at(3.4028234663852886e38, 3.4028234663852886e38, 0, 0);
  deal(h, ['A', 'B', 'C']);
  w.run(probeScript(LISTS), h.draft);
  w.step(600);
  assert.deepEqual(w.values('click.setup'), [], 'no cover is placed on a card with no size');
  assert.match(w.values('draw.when')[0], /^d1: first read \+\d+ ms after the draft line with 1 of 3 cards sized$/);
  h.cards[1].at(620, 0, 300, 500);
  h.cards[2].at(940, 0, 300, 500);
  w.step(1500);
  assert.match(last(w, 'draw.when'), /read again \+\d+ ms with 3 of 3 cards sized$/);
  assert.match(last(w, 'draw.card3'), /in draft panel=940,280 300x500/);
  assert.equal(w.values('draw.card3').length, 2);
  // The card read runs again with the draw read: a card that was hidden at the draft line is read once it shows.
  assert.equal(w.values('id.card3').length, 1);
  assert.match(w.values('click.setup')[0], /round=1 choice=1 d1 at 940,280 300x500; cover=sibling .*; set up \+\d+ ms after the draft line$/);
  assert.equal(h.cover.style.marginLeft, '940px');
  // The card slides: the cover goes with it, and only the right card is ever covered.
  h.cards[2].at(1260, 0, 300, 500);
  w.step(500);
  assert.match(last(w, 'click.place'), /^round=1 round=1 choice=1 d1 sibling cover moved with the card to 1260,280 300x500, \+\d+ ms after the draft line$/);
  assert.equal(h.cover.style.marginLeft, '1260px');
  for (const c of h.cards.slice(0, 2)) assert.equal(c.events.size, 0);
  assert.deepEqual(w.handlers.filter((x) => x.panel !== h.cards[2] && x.panel !== h.draft), []);

  // Cards that never get a size: the read is taken anyway after 2.5 s.
  const w2 = new World();
  const h2 = makeHud(ROWS);
  for (const c of h2.cards.slice(1)) c.at(3.4028234663852886e38, 3.4028234663852886e38, 0, 0);
  deal(h2, ['A', 'B', 'C']);
  w2.run(probeScript(LISTS), h2.draft);
  w2.step(4000);
  assert.match(last(w2, 'draw.when'), /read again \+\d+ ms with 1 of 3 cards sized \(gave up waiting\)$/);
  assert.match(last(w2, 'draw.card3'), /^width=0 height=0 .*in draft panel=not computed$/);
});

test('the raw log is copied under its ET time and an older copy is never written over', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sbp2-copy-'));
  const src = join(dir, 'console.log');
  const logs = join(dir, 'logs');
  writeFileSync(src, 'first run\n');
  const when = new Date('2026-12-07T05:14:30Z'); // 00:14 ET
  utimesSync(src, when, when);
  assert.equal(etStamp(when, true), '2026-12-07-0014');
  assert.equal(etStamp(new Date('2026-07-01T16:05:00Z')), '2026-07-01 12:05');
  const a = keepCopy(src, logs);
  assert.deepEqual([a.path, a.fresh], [join(logs, 'console-2026-12-07-0014.log'), true]);
  assert.deepEqual(keepCopy(src, logs), { path: a.path, fresh: false });
  // Another log with the same minute stamp goes beside the first.
  writeFileSync(src, 'second run\n');
  utimesSync(src, when, when);
  const b = keepCopy(src, logs);
  assert.deepEqual([b.path, b.fresh], [join(logs, 'console-2026-12-07-0014-2.log'), true]);
  assert.equal(readFileSync(a.path, 'utf8'), 'first run\n');
  assert.equal(readFileSync(b.path, 'utf8'), 'second run\n');
  assert.deepEqual(readdirSync(logs).sort(), ['console-2026-12-07-0014-2.log', 'console-2026-12-07-0014.log']);
});

test('npm run report copies the log first, reads the watcher\'s file when console.log has no probe line, and still takes a saved log', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sbp2-report-'));
  const src = join(dir, 'console.log');
  const logs = join(dir, 'logs');
  const out = join(dir, 'PROBE2.md');
  const env = { ...process.env, SBP2_LOG: src, SBP2_LOGS: logs, SBP2_OUT: out };
  const run = (...args: string[]): string => execFileSync('npm', ['run', '-s', 'report', ...(args.length ? ['--', ...args] : [])], { cwd: ROOT, encoding: 'utf8', env });
  const body = asLog(plain.w.lines);
  writeFileSync(src, body);
  const said = run();
  assert.match(said, /raw log copied to .*console-\d{4}-\d\d-\d\d-\d{4}\.log\n.*PROBE2\.md written: \d+ probe values/);
  const copies = readdirSync(logs).filter((f) => f.startsWith('console-'));
  assert.equal(copies.length, 1);
  assert.equal(readFileSync(join(logs, copies[0]), 'utf8'), body);
  assert.match(readFileSync(out, 'utf8'), /### draft 2/);
  assert.match(run(), /raw log already kept as /);
  assert.equal(readdirSync(logs).filter((f) => f.startsWith('console-')).length, 1);

  // The game started again: console.log is new and empty of probe lines, the watcher's file has the match.
  writeFileSync(join(logs, 'sbp2-live.log'), '==== 2026-12-07 01:00 ET: watching started (x) ====\n' + body.replace(/\r/g, ''));
  writeFileSync(src, '12/07 02:00:00 [Client] a new start, nothing from the probe\r\n');
  assert.match(run(), /console\.log has no probe line; reading the watcher's .*sbp2-live\.log\n.*written: \d+ probe values/);
  assert.match(readFileSync(out, 'utf8'), /Source: `.*sbp2-live\.log`[^]*### draft 2/);
  assert.equal(readdirSync(logs).filter((f) => f.startsWith('console-')).length, 2, 'the new console.log is kept too, beside the first');

  // A saved copy named on the command line is read as it is, and nothing is copied.
  const out2 = join(dir, 'SAVED.md');
  assert.match(run(join(logs, copies[0]), out2), /SAVED\.md written: \d+ probe values/);
  assert.match(readFileSync(out2, 'utf8'), /### draft 1/);
  assert.equal(readdirSync(logs).filter((f) => f.startsWith('console-')).length, 2);
});

test('the watcher keeps probe lines across a game restart and loses none', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sbp2-watch-'));
  const src = join(dir, 'console.log');
  const dst = join(dir, 'logs', 'sbp2-live.log');
  const when = new Date('2026-12-07T06:00:00Z');
  const f = new LogFollower(src, dst, () => when);
  assert.equal(f.poll(), 0, 'no console.log yet: nothing happens');
  const L = (s: string): string => `12/07 01:00:00 [PanoramaScript] SBP2 ${s}\r\n`;
  writeFileSync(src, '\uFEFF12/07 01:00:00 [Client] start of run one, some engine line to fill the head of the file\r\n' + L('script 1/1: ran') + '12/07 01:00:01 [Client] noise\r\n' + L('draft 1/1: #1 a').slice(0, 30));
  assert.equal(f.poll(), 1);
  appendFileSync(src, L('draft 1/1: #1 a').slice(30) + '12/07 01:00:02 [Console] CitadelItemDraftReroll  (1 handlers)\r\n' + '12/07 01:00:02 [PanoramaScript] another script said this\r\n');
  assert.equal(f.poll(), 3, 'the half line is kept once whole, with the event line and the other script line');
  assert.equal(f.poll(), 0);
  // The game starts again: console.log is written afresh, shorter.
  writeFileSync(src, '\uFEFF12/07 01:30:00 [Client] start of run two, some engine line to fill the head of the file\r\n' + L('script 1/1: ran again'));
  assert.equal(f.poll(), 1);
  // A second follower (the watcher was stopped and started) goes on where the first stopped.
  const g = new LogFollower(src, dst, () => when);
  assert.equal(g.poll(), 0);
  appendFileSync(src, L('draft 1/1: #1 b'));
  assert.equal(g.poll(), 1);
  // A new file that is longer than the old one is told by its first bytes.
  writeFileSync(src, '\uFEFF12/07 02:00:00 [Client] start of run three, a longer file than the one before it, with more text\r\n' + L('script 1/1: third') + L('draft 1/1: #1 c') + L('pick 1/1: x'));
  assert.equal(g.poll(), 3);
  // Every line, kept or not, is in the raw copy: after a crash the game's last lines survive the next start.
  const raw = readFileSync(g.raw, 'utf8');
  assert.match(g.raw, /sbp2-live-raw\.log$/);
  assert.match(raw, /\[Client\] noise\n/);
  assert.match(raw, /start of run one[^]*==== [^\n]*new section[^]*start of run two[^]*start of run three/);
  assert.equal(raw.split('\n').filter((l) => l.startsWith('====')).length, 3);
  const text = readFileSync(dst, 'utf8');
  const heads = text.split('\n').filter((l) => l.startsWith('===='));
  assert.equal(heads.length, 3);
  assert.match(heads[0], /^==== 2026-12-07 01:00 ET: watching started \(.*console\.log\) ====$/);
  assert.match(heads[1], /^==== 2026-12-07 01:00 ET: new section, console\.log was cut short or written afresh/);
  assert.ok(!text.includes('noise') && !text.includes('\r'));
  assert.deepEqual(parseLog(text).entries.map((e) => e.value), ['ran', '#1 a', 'ran again', '#1 b', 'third', '#1 c', 'x']);
  assert.ok(text.includes('CitadelItemDraftReroll  (1 handlers)') && text.includes('another script said this'));
  assert.equal(keeps('12/07 [Client] nothing'), false);
  assert.ok(existsSync(dst.replace(/\.log$/, '.state.json')));
  // The report reads the watcher's file whole: three runs, three script lines.
  assert.match(report(text, dst), /\| `script` \| 12\/07 01:00:00 \| ran \|[^]*ran again[^]*third/);
});

test('the shipped probe: no cover, one Activated listener per card set once, and no handler on the two events that crash the game', () => {
  const w = new World();
  w.clickTests = false;
  const h = makeHud(ROWS);
  deal(h, ['A', 'B', 'C']);
  w.run(probeScript(LISTS), h.draft);
  w.step(3000);
  assert.equal(w.values('draft').length, 1, 'the draft was seen in round 1');
  const acts = w.handlers.filter((x) => x.event === 'Activated');
  assert.deepEqual(acts.map((x) => x.panel), h.cards, 'one Activated handler on each card');
  for (const c of h.cards) assert.equal(c.events.has('onactivate'), false, 'no onactivate set on a card');
  assert.equal(w.values('click.setup').length, 3);
  assert.match(w.values('click.setup')[1], /^d1 card 2: no cover; Activated listener set once, handle \d+$/);
  for (const t of ['click.over', 'click.activate', 'click.result', 'click.removed', 'click.place']) assert.deepEqual(w.values(t), []);
  // A click on card 2 prints which card; the handler lets the game's own pick go on (returns false).
  assert.equal(acts[1].fn(), false);
  assert.match(last(w, 'click.listener'), /^round=1 choice=1 d1 card 2 "B" clicked, \+\d+ ms after reveal$/);
  // The game reuses the card panels: a later draft adds no second listener.
  w.step(8000);
  assert.equal(w.handlers.filter((x) => x.event === 'Activated').length, 3);
  // Every event has a handler except the two whose item argument the game cannot hand to a script
  // (crashes of 2026-12-07 00:52 and 01:15 ET) and the one name the game does not know.
  const crash = ['CitadelPurchaseModItem', 'CitadelShopModIconClickedInPurchasePanel'];
  for (const e of EVENTS) {
    const v = w.values(`event.${e}`)[0];
    if (crash.includes(e)) assert.match(v, /^never registered: the game cannot hand/, e);
    else assert.match(v, /^registered|cannot register/, e);
  }
  for (const e of crash) assert.equal(w.unhandled.has(e), false, e);
  assert.ok(w.unhandled.has('CitadelItemDraftReroll') && w.unhandled.has('CitadelItemDraftSkip') && w.unhandled.has('CitadelHeroSelected'));
});

test('the watch lines: state changes, a pick landing in the local entry by item name, a re-roll, a pip change, heartbeat and job lines', () => {
  const w = new World();
  w.clickTests = false;
  const h = makeHud(ROWS);
  deal(h, ['Extended Magazine', 'Close Quarters', 'Headshot Booster']);
  w.run(probeScript({ ...LISTS, iconItems: { clipSize: 'Extended Magazine', titanicMagazine: 'Titanic Magazine' } }), h.draft);
  w.step(12000);
  assert.match(last(w, 'state'), /ROUND 1; CHOICE 1 OF 3; 1 Remaining; .*Extended Magazine \(reveal\) \| Close Quarters/);
  assert.match(w.values('own.change').find((l) => l.startsWith('F1 (local)')) ?? '', /now 1 of 1 icons with a picture: Extended Magazine \[clipSize\]/);
  assert.equal(w.values('own.change').length, 4);
  // The player picks card 1 and the item shows up in the local top-bar entry; nothing changes for the others.
  h.cards[0].classes.add('selected');
  w.step(500);
  const local = h.root.FindChildTraverse('TeamFriendly')!.FindChildTraverse('PlayersContainer')!.GetChild(1)!;
  local.FindChildTraverse('ModIconsContainer')!.add(new P('CitadelModIcon', '').add(new P('Panel', 'modIconContainer', ['titanicMagazine'])), new P('CitadelModIcon', '').add(new P('Panel', 'modIconContainer', ['baseWeaponry'])));
  w.step(2000);
  assert.match(last(w, 'own.change'), /^F1 \(local\) .*added Titanic Magazine \[titanicMagazine\], \? \[baseWeaponry\]; now 3 of 3/);
  assert.match(last(w, 'own.pick'), /picked "Extended Magazine" \(slot 1\), \d+ ms later the entry gained .*the table does not name the picked item/);
  assert.equal(w.values('own.change').length, 5);
  // A re-roll: same choice label, new cards, the count drops.
  h.rerolls.text = '0 Remaining';
  deal(h, ['Monster Rounds', 'Rapid Rounds', 'Restorative Shot']);
  w.step(3000);
  assert.match(last(w, 'reroll'), /^d2 .*Extended Magazine, Close Quarters, Headshot Booster -> Monster Rounds, Rapid Rounds, Restorative Shot; re-roll label 0 Remaining/);
  // A point spent on the second pip.
  h.root.FindChildTraverse('AbilityUnlock2')!.classes.add('hasAbilityUpgrade');
  w.step(12000);
  assert.match(last(w, 'pipwatch'), /\[1\] AbilityUnlock2 in .*: \/abilityLevelPip -> hasAbilityUpgrade\/abilityLevelPip/);
  assert.ok(w.values('alive').length >= 2, 'heartbeat');
  assert.match(last(w, 'alive'), /jobs waiting, last job \w+/);
  assert.ok(w.values('job').some((l) => /^walk d1 starts/.test(l)));
  assert.equal(w.values('job').filter((l) => /^walk d1 /.test(l)).length, 1);
  assert.deepEqual(w.lines.filter((l) => l.startsWith('SBP2 error.')), []);
  // No cover on any game panel, and exactly one Activated listener per card however many ticks ran.
  assert.equal(w.handlers.filter((x) => h.cards.includes(x.panel)).length, 3);
  for (const c of h.cards) assert.equal(c.events.size, 0);
});
