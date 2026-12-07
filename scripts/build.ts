// Builds the proof mod: adds our nodes to copies of the user's own extracted compiled layouts, wraps our stylesheet
// and script in the same container, checks the result by decompiling it, and packs build/pak06_dir.vpk and dist/sb-proof-<version>.zip.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileScript, compileStyle, minifyCss, patchLayoutFile } from './compile.ts';
import { BUILD, DIST, EXTRACTED, INSTALL_NAME, ROOT, VERSION, s2v, sha256 } from './lib.ts';
import { patchLayout, stripBanner } from './patch.ts';
import { zipOne } from './zip.ts';

const STYLE = 's2r://panorama/styles/sb_proof.vcss_c';
const SCRIPT = 's2r://panorama/scripts/sb_proof.vjs_c';
const layoutDir = join(EXTRACTED, 'panorama', 'layout');
if (!existsSync(layoutDir)) throw new Error('extracted/panorama is missing: run npm run extract');

function layouts(): string[] {
  return readdirSync(layoutDir).filter((f) => f.endsWith('.xml'));
}
function read(name: string): string {
  return readFileSync(join(layoutDir, name), 'utf8');
}
function snippet(name: string): string {
  return readFileSync(join(ROOT, 'src', 'snippets', name), 'utf8').replaceAll('{VERSION}', VERSION);
}
function only(what: string, names: string[]): string {
  if (names.length !== 1) throw new Error(`${what}: expected one layout, found ${names.length} (${names.join(', ')})`);
  return names[0];
}

// The main menu is the layout that defines the Play button. The draft is the layout whose text contains "reroll"
// (hud_hero_testing.xml has a re-roll cheat button too, so the draft is the one whose top panel is the draft panel).
const menu = only('main menu', layouts().filter((f) => /id="matchmakePartyPlay"/.test(read(f))));
const draft = only('draft', layouts().filter((f) => /reroll/i.test(read(f)) && /<CitadelItemDraftPanel>/.test(read(f))));
const option = only('draft card', layouts().filter((f) => /<CitadelItemDraftOption>/.test(read(f))));
const rootTag = (name: string): string => {
  const m = /<\/([A-Za-z_]+)>\s*<\/root>\s*$/.exec(read(name));
  if (!m) throw new Error(`${name}: top panel not found`);
  return m[1];
};

const patched: Record<string, string> = {
  [menu]: patchLayout(stripBanner(read(menu)), { rootTag: rootTag(menu), style: STYLE, snippet: snippet('menu.xml') }),
  [draft]: patchLayout(stripBanner(read(draft)), { rootTag: rootTag(draft), style: STYLE, script: SCRIPT, snippet: snippet('draft.xml') }),
  [option]: patchLayout(stripBanner(read(option)), { rootTag: rootTag(option), style: STYLE, snippet: snippet('option.xml') }),
};

// R3: the CSDK resource compiler could not be run on this machine (see RESULT.md), so the compiled files are written
// by this repo: our nodes go into the layout tree of a copy of the game's own compiled layout.
const rawDir = join(EXTRACTED, 'raw', 'panorama');
const raw = (rel: string): Buffer => {
  const p = join(rawDir, rel);
  if (!existsSync(p)) throw new Error(`${p} is missing: run npm run extract`);
  return readFileSync(p);
};
const res = (name: string): string => name.replace('s2r://', '');
const outDir = join(BUILD, 'compiled');
rmSync(BUILD, { recursive: true, force: true });
const emit = (rel: string, data: Buffer): void => {
  mkdirSync(join(outDir, rel, '..'), { recursive: true });
  writeFileSync(join(outDir, rel), data);
};
const snippets: Record<string, [string, boolean]> = { [menu]: ['menu.xml', false], [draft]: ['draft.xml', true], [option]: ['option.xml', false] };
for (const [name, [snip, withScript]] of Object.entries(snippets)) {
  const rel = `layout/${name.replace(/\.xml$/, '.vxml_c')}`;
  emit(`panorama/${rel}`, patchLayoutFile(raw(rel), { style: res(STYLE), script: withScript ? res(SCRIPT) : undefined, snippet: snippet(snip) }));
}
const css = readFileSync(join(ROOT, 'src', 'styles', 'sb_proof.css'), 'utf8');
const js = readFileSync(join(ROOT, 'src', 'scripts', 'sb_proof.js'), 'utf8');
emit('panorama/styles/sb_proof.vcss_c', compileStyle(css, 'sb_proof', raw(`layout/${menu.replace(/\.xml$/, '.vxml_c')}`)));
emit('panorama/scripts/sb_proof.vjs_c', compileScript(js, 'sb_proof', raw('scripts/async.vts_c')));
const game = outDir;

const want = [
  ...Object.keys(patched).map((n) => `panorama/layout/${n.replace(/\.xml$/, '.vxml_c')}`),
  'panorama/styles/sb_proof.vcss_c',
  'panorama/scripts/sb_proof.vjs_c',
];

// Pack only the five files, and check the result by decompiling it again.
const stage = join(BUILD, 'vpk');
for (const f of want) cpSync(join(game, f), join(stage, f));
const vpk = join(BUILD, INSTALL_NAME);
s2v(['-i', stage, '--vpk_create', vpk, '-q']);
const listed = s2v(['-i', vpk, '-l'])
  .split('\n')
  .map((l) => l.split(' ')[0])
  .filter((l) => l.startsWith('panorama/'))
  .sort();
if (JSON.stringify(listed) !== JSON.stringify([...want].sort())) throw new Error(`vpk holds ${listed.join(', ')}`);
const back = join(BUILD, 'decompiled');
s2v(['-i', vpk, '-o', back + '/', '-d', '-q']);
for (const [name, xml] of Object.entries(patched)) {
  const got = stripBanner(readFileSync(join(back, 'panorama', 'layout', name), 'utf8'));
  const norm = (s: string) => s.replace(/\r/g, '').replace(/\s+/g, ' ').trim();
  if (norm(got) !== norm(xml)) {
    writeFileSync(join(BUILD, name + '.want'), xml);
    throw new Error(`${name}: the compiled layout does not decompile to the patched source (build/${name}.want vs build/decompiled)`);
  }
}

const cssBack = readFileSync(join(back, 'panorama', 'styles', 'sb_proof.css'), 'utf8');
const jsBack = readFileSync(join(back, 'panorama', 'scripts', 'sb_proof.js'), 'utf8');
const squash = (t: string): string => t.replace(/\/\*[^]*?\*\//g, '').replace(/\s+/g, '');
if (squash(cssBack) !== squash(minifyCss(css))) throw new Error('the packed stylesheet does not decompile to the source');
if (jsBack.replace(/\r/g, '') !== js.replace(/\r/g, '')) throw new Error('the packed script does not decompile to the source');

mkdirSync(DIST, { recursive: true });
const zip = join(DIST, `sb-proof-${VERSION}.zip`);
writeFileSync(zip, zipOne(INSTALL_NAME, readFileSync(vpk)));
console.log(`menu layout ${menu}, draft layout ${draft}, card layout ${option}`);
console.log(`build/${INSTALL_NAME} ${sha256(vpk).slice(0, 16)}; dist/sb-proof-${VERSION}.zip`);
