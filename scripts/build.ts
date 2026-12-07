// Builds probe mod 2: adds our nodes to copies of the user's own extracted compiled layouts, wraps our stylesheet
// and scripts in the same container, checks the result by decompiling it, and packs build/pak06_dir.vpk and
// dist/sb-probe-<version>.zip.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileScript, compileStyle, minifyCss, newLayoutFile, patchLayoutFile } from './compile.ts';
import { ADDON, BUILD, DIST, EXTRACTED, INSTALL_NAME, ROOT, STAMP, VERSION, s2v, sha256 } from './lib.ts';
import { patchLayout, stripBanner } from './patch.ts';
import { bigScript, classLists, engineScript, probeScript, rowLabels, tokenFile } from './probe-build.ts';
import { zipOne } from './zip.ts';

const STYLE = `s2r://panorama/styles/${ADDON}.vcss_c`;
const script = (name: string): string => `s2r://panorama/scripts/${name}.vjs_c`;
const LAZY = `${ADDON}_lazy`;
const TOKENS = `resource/localization/${ADDON}/${ADDON}_english.txt`;
// A file the game asks for at every start and does not ship (console.log: ILocalize::AddFile() failed to load file ...):
// the second guess at where a mod's own tokens can live.
const TOKENS2 = 'resource/localization/citadel_vdata/econ_items/econ_items_english.txt';
const layoutDir = join(EXTRACTED, 'panorama', 'layout');
if (!existsSync(layoutDir)) throw new Error('extracted/panorama is missing: run npm run extract');

function layouts(): string[] {
  return readdirSync(layoutDir).filter((f) => f.endsWith('.xml'));
}
function read(name: string): string {
  return readFileSync(join(layoutDir, name), 'utf8');
}
function snippet(name: string): string {
  return readFileSync(join(ROOT, 'src', 'snippets', name), 'utf8').replaceAll('{VERSION}', VERSION).replaceAll('{STAMP}', STAMP).replace('{ROWS}', rowLabels());
}
function only(what: string, names: string[]): string {
  if (names.length !== 1) throw new Error(`${what}: expected one layout, found ${names.length} (${names.join(', ')})`);
  return names[0];
}

// The dashboard is the layout that defines the Play button. The draft is the layout whose text contains "reroll"
// (hud_hero_testing.xml has a re-roll cheat button too, so the draft is the one whose top panel is the draft panel).
const menu = only('main menu', layouts().filter((f) => /id="matchmakePartyPlay"/.test(read(f))));
const draft = only('draft', layouts().filter((f) => /reroll/i.test(read(f)) && /<CitadelItemDraftPanel>/.test(read(f))));
const option = only('draft card', layouts().filter((f) => /<CitadelItemDraftOption>/.test(read(f))));
const rootTag = (name: string): string => {
  const m = /<\/([A-Za-z_]+)>\s*<\/root>\s*$/.exec(read(name));
  if (!m) throw new Error(`${name}: top panel not found`);
  return m[1];
};

// Scripts: the 15 MB dummy (and the small one that times it) only in the dashboard; the engine and the probe in the draft.
const scripts: Record<string, string> = {
  [`${ADDON}_pre`]: readFileSync(join(ROOT, 'src', 'scripts', `${ADDON}_pre.js`), 'utf8'),
  [`${ADDON}_big`]: bigScript(),
  [`${ADDON}_engine`]: await engineScript(),
  [ADDON]: probeScript(classLists(join(EXTRACTED, 'panorama', 'styles'))),
  [LAZY]: readFileSync(join(ROOT, 'src', 'scripts', `${LAZY}.js`), 'utf8'),
};
const layoutScripts: Record<string, string[]> = { [menu]: [`${ADDON}_pre`, `${ADDON}_big`], [draft]: [`${ADDON}_engine`, ADDON], [option]: [] };
const snippets: Record<string, string> = { [menu]: 'menu.xml', [draft]: 'draft.xml', [option]: 'option.xml' };

const patched: Record<string, string> = {};
for (const name of Object.keys(snippets)) {
  patched[name] = patchLayout(stripBanner(read(name)), { rootTag: rootTag(name), style: STYLE, scripts: layoutScripts[name].map(script), snippet: snippet(snippets[name]) });
}
const lazyXml =
  `<root>\n\t<styles>\n\t\t<include src="${STYLE}" />\n\t</styles>\n\t<scripts>\n\t\t<include src="${script(LAZY)}" />\n\t</scripts>\n` +
  `\t<Panel hittest="false">\n\t\t${snippet('lazy.xml').trim()}\n\t</Panel>\n</root>\n`;
patched[`${LAZY}.xml`] = lazyXml;

// The CSDK resource compiler could not be run on this machine (see RESULT.md), so the compiled files are written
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
const want: string[] = [];
const emit = (rel: string, data: Buffer): void => {
  mkdirSync(join(outDir, rel, '..'), { recursive: true });
  writeFileSync(join(outDir, rel), data);
  want.push(rel);
};
for (const [name, snip] of Object.entries(snippets)) {
  const rel = `layout/${name.replace(/\.xml$/, '.vxml_c')}`;
  emit(`panorama/${rel}`, patchLayoutFile(raw(rel), { style: res(STYLE), scripts: layoutScripts[name].map((s) => res(script(s))), snippet: snippet(snip) }));
}
emit(
  `panorama/layout/${LAZY}.vxml_c`,
  newLayoutFile(raw('layout/hud_screen_effects_muted.vxml_c'), { name: LAZY, source: lazyXml, style: res(STYLE), scripts: [res(script(LAZY))], snippet: snippet('lazy.xml') }),
);
const css = readFileSync(join(ROOT, 'src', 'styles', `${ADDON}.css`), 'utf8');
emit(`panorama/styles/${ADDON}.vcss_c`, compileStyle(css, ADDON, raw(`layout/${menu.replace(/\.xml$/, '.vxml_c')}`)));
for (const [name, js] of Object.entries(scripts)) emit(`panorama/scripts/${name}.vjs_c`, compileScript(js, name, raw('scripts/async.vts_c')));
emit(TOKENS, tokenFile());
emit(TOKENS2, tokenFile('SBP2_Token2', 'SB probe token 2 read'));

// Pack only our files, and check the result by decompiling it again.
const stage = join(BUILD, 'vpk');
for (const f of want) cpSync(join(outDir, f), join(stage, f));
const vpk = join(BUILD, INSTALL_NAME);
s2v(['-i', stage, '--vpk_create', vpk, '-q']);
const listed = s2v(['-i', vpk, '-l'])
  .split('\n')
  .map((l) => l.split(' ')[0])
  .filter((l) => l.startsWith('panorama/') || l.startsWith('resource/'))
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
const cssBack = readFileSync(join(back, 'panorama', 'styles', `${ADDON}.css`), 'utf8');
const squash = (t: string): string => t.replace(/\/\*[^]*?\*\//g, '').replace(/\s+/g, '');
if (squash(cssBack) !== squash(minifyCss(css))) throw new Error('the packed stylesheet does not decompile to the source');
for (const [name, js] of Object.entries(scripts)) {
  const jsBack = readFileSync(join(back, 'panorama', 'scripts', `${name}.js`), 'utf8');
  if (jsBack.replace(/\r/g, '') !== js.replace(/\r/g, '')) throw new Error(`the packed script ${name} does not decompile to the source`);
  writeFileSync(join(BUILD, `${name}.js`), js);
}

mkdirSync(DIST, { recursive: true });
const zip = join(DIST, `sb-probe-${VERSION}.zip`);
writeFileSync(zip, zipOne(INSTALL_NAME, readFileSync(vpk)));
console.log(`menu layout ${menu}, draft layout ${draft}, card layout ${option}, new layout ${LAZY}.xml`);
for (const [name, js] of Object.entries(scripts)) console.log(`script ${name}: ${Buffer.byteLength(js)} bytes`);
console.log(`build/${INSTALL_NAME} ${sha256(vpk).slice(0, 16)}; dist/sb-probe-${VERSION}.zip; build stamp ${STAMP}`);
