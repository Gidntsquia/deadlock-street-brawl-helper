import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileScript, compileStyle, minifyCss, patchLayoutFile } from './compile.ts';
import { draftScript, imbueScript, namesScript } from './bundle-mod.ts';
import { ADDON, BUILD, DIST, EXTRACTED, INSTALL_NAME, ROOT, STAMP, VERSION, s2v, sha256 } from '../paths.ts';
import { badUiStrings, patchLayout, stripBanner } from './patch.ts';
import { zipOne } from './zip.ts';

const STYLE = `s2r://panorama/styles/${ADDON}.vcss_c`;
const script = (name: string): string => `s2r://panorama/scripts/${name}.vjs_c`;
const DRAFT = `${ADDON}_draft`;
const NAMES = `${ADDON}_names`;
const IMBUE = `${ADDON}_imbue`;
const layoutDir = join(EXTRACTED, 'panorama', 'layout');
if (!existsSync(layoutDir)) throw new Error('extracted/panorama is missing: run npm run extract');

function layouts(): string[] {
  return readdirSync(layoutDir).filter((f) => f.endsWith('.xml'));
}
function read(name: string): string {
  const p = join(layoutDir, name);
  if (!existsSync(p)) throw new Error(`${p} is missing: run npm run extract`);
  return readFileSync(p, 'utf8');
}
function snippet(name: string): string {
  return readFileSync(join(ROOT, 'src', 'layout', name), 'utf8').replaceAll('{VERSION}', VERSION);
}
function only(what: string, names: string[]): string {
  if (names.length !== 1) throw new Error(`${what}: expected one layout, found ${names.length} (${names.join(', ')})`);
  return names[0];
}

const menu = only(
  'main menu',
  layouts().filter((f) => /id="matchmakePartyPlay"/.test(read(f))),
);
const draft = only(
  'draft',
  layouts().filter((f) => /reroll/i.test(read(f)) && /<CitadelItemDraftPanel>/.test(read(f))),
);
const nameLayouts = ['tooltips/citadel_tooltip_mod_details.xml', 'popups/popup_sell_max_items.xml', 'hud_quickbuy_entry.xml'];
for (const n of nameLayouts) if (!/id="(ModName|modNameToPurchase)"/.test(read(n))) throw new Error(`${n}: no item name label`);
const picker = 'popups/popup_activated_ability_selection.xml';
if (!/id="SignatureSlotMenu"/.test(read(picker)) || !/id="modNameToPurchase"/.test(read(picker)))
  throw new Error(`${picker}: no SignatureSlotMenu or item name label`);
const rootTag = (name: string): string => {
  const m = /<\/([A-Za-z_]+)>\s*<\/root>\s*$/.exec(read(name));
  if (!m) throw new Error(`${name}: top panel not found`);
  return m[1];
};

interface Patch {
  style?: string;
  scripts: string[];
  snippet?: string;
}
const patches: Record<string, Patch> = {
  [menu]: { style: STYLE, scripts: [], snippet: snippet('menu.xml') },
  [draft]: { style: STYLE, scripts: [DRAFT], snippet: snippet('draft.xml') },
};
for (const n of nameLayouts) patches[n] = { scripts: [NAMES] };
patches[picker] = { scripts: [IMBUE] };

type Scripts = Record<string, string>;
const scriptsOf = async (minify: boolean): Promise<Scripts> => ({
  [DRAFT]: await draftScript(minify),
  [NAMES]: await namesScript(minify),
  [IMBUE]: await imbueScript(minify),
});
const css = readFileSync(join(ROOT, 'src', 'layout', `${ADDON}.css`), 'utf8');
// Listening to either purchase event, or calling SetFocus, crashed the game, so no shipped script may
// even name them.
const CRASHED_THE_GAME = ['CitadelPurchaseModItem', 'CitadelShopModIconClickedInPurchasePanel', 'SetFocus'];
function refuse(scripts: Scripts): void {
  for (const [name, text] of [['stylesheet', css], ...Object.entries(scripts)]) {
    for (const bad of CRASHED_THE_GAME) if (text.includes(bad)) throw new Error(`${name} mentions ${bad}`);
    if (/2ec4b6/i.test(text)) throw new Error(`${name} still holds the 0.4.0 teal #2ec4b6`);
  }
}
const strings = [
  ...Object.values(patches).map((p) => p.snippet ?? ''),
  ...readdirSync(join(ROOT, 'src', 'draft'), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.ts') && !f.includes('__tests__'))
    .map((f) => readFileSync(join(ROOT, 'src', 'draft', f), 'utf8')),
];
for (const s of strings) {
  const bad = badUiStrings(s);
  if (bad.length) throw new Error(`UI strings with a forbidden character: ${bad.join(' / ')}`);
}

const patched: Record<string, string> = {};
for (const [name, p] of Object.entries(patches)) {
  patched[name] = patchLayout(stripBanner(read(name)), { rootTag: rootTag(name), style: p.style, scripts: p.scripts.map(script), snippet: p.snippet });
}

const rawDir = join(EXTRACTED, 'raw', 'panorama');
const raw = (rel: string): Buffer => {
  const p = join(rawDir, rel);
  if (!existsSync(p)) throw new Error(`${p} is missing: run npm run extract`);
  return readFileSync(p);
};
const res = (name: string): string => name.replace('s2r://', '');

function compiled(scripts: Scripts): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  for (const [name, p] of Object.entries(patches)) {
    const rel = `layout/${name.replace(/\.xml$/, '.vxml_c')}`;
    out.set(
      `panorama/${rel}`,
      patchLayoutFile(raw(rel), { style: p.style ? res(p.style) : undefined, scripts: p.scripts.map((s) => res(script(s))), snippet: p.snippet }),
    );
  }
  out.set(`panorama/styles/${ADDON}.vcss_c`, compileStyle(css, ADDON, raw(`layout/${menu.replace(/\.xml$/, '.vxml_c')}`)));
  for (const [name, js] of Object.entries(scripts)) out.set(`panorama/scripts/${name}.vjs_c`, compileScript(js, name, raw('scripts/async.vts_c')));
  return out;
}

function decompilesBack(vpk: string, dir: string, scripts: Scripts): void {
  const back = join(dir, 'decompiled');
  s2v(['-i', vpk, '-o', back + '/', '-d', '-q']);
  const norm = (s: string): string => s.replace(/\r/g, '').replace(/\s+/g, ' ').trim();
  for (const [name, xml] of Object.entries(patched)) {
    const got = stripBanner(readFileSync(join(back, 'panorama', 'layout', name), 'utf8'));
    if (norm(got) === norm(xml)) continue;
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name + '.want'), xml);
    throw new Error(`${name}: the compiled layout does not decompile to the patched source (${dir}/${name}.want vs ${back})`);
  }
  const cssBack = readFileSync(join(back, 'panorama', 'styles', `${ADDON}.css`), 'utf8');
  const squash = (t: string): string => t.replace(/\/\*[^]*?\*\//g, '').replace(/\s+/g, '');
  if (squash(cssBack) !== squash(minifyCss(css))) throw new Error('the packed stylesheet does not decompile to the source');
  for (const [name, js] of Object.entries(scripts)) {
    const jsBack = readFileSync(join(back, 'panorama', 'scripts', `${name}.js`), 'utf8');
    if (jsBack.replace(/\r/g, '') !== js.replace(/\r/g, '')) throw new Error(`the packed script ${name} does not decompile to the source`);
    writeFileSync(join(dir, `${name}.js`), js);
  }
  for (const mark of ['adviseDraft', 'unknownCeiling', 'breakdownRows'])
    if (!scripts[DRAFT].includes(mark)) throw new Error(`the packed draft script has no ${mark}`);
}

function packVpk(dir: string, scripts: Scripts, cap: number): string {
  refuse(scripts);
  for (const d of ['vpk', 'decompiled']) rmSync(join(dir, d), { recursive: true, force: true });
  const stage = join(dir, 'vpk');
  const files = compiled(scripts);
  for (const [rel, data] of files) {
    mkdirSync(join(stage, rel, '..'), { recursive: true });
    writeFileSync(join(stage, rel), data);
  }
  const vpk = join(dir, INSTALL_NAME);
  rmSync(vpk, { force: true });
  s2v(['-i', stage, '--vpk_create', vpk, '-q']);
  const listed = s2v(['-i', vpk, '-l'])
    .split('\n')
    .map((l) => l.split(' ')[0])
    .filter((l) => l.startsWith('panorama/') || l.startsWith('resource/'))
    .sort();
  if (JSON.stringify(listed) !== JSON.stringify([...files.keys()].sort())) throw new Error(`vpk holds ${listed.join(', ')}`);
  const size = statSync(vpk).size;
  if (size > cap) throw new Error(`${vpk} is ${size} bytes, over its cap of ${cap}`);
  decompilesBack(vpk, dir, scripts);
  return vpk;
}

{
  const gameCss = readdirSync(join(EXTRACTED, 'panorama', 'styles'))
    .filter((f) => f.endsWith('.css'))
    .map((f) => readFileSync(join(EXTRACTED, 'panorama', 'styles', f), 'utf8'))
    .join('\n')
    .toLowerCase();
  const foreign = [...new Set([...css.matchAll(/#([0-9a-f]{6})(?:[0-9a-f]{2})?\b/gi)].map((m) => m[1].toLowerCase()))].filter(
    (c) => !gameCss.includes(`#${c}`),
  );
  if (foreign.length) throw new Error(`the stylesheet uses colours the game does not: ${foreign.join(', ')}`);
}

const PLAIN_CAP = 6508610 + 1024 * 1024;
const MINIFIED_CAP = 6055488;
const PLAIN_DIR = join(BUILD, 'plain');
const scripts = await scriptsOf(true);
const plainScripts = await scriptsOf(false);
const vpk = packVpk(BUILD, scripts, MINIFIED_CAP);
const plainVpk = packVpk(PLAIN_DIR, plainScripts, PLAIN_CAP);
console.log(`vpk ${statSync(vpk).size} bytes (cap ${MINIFIED_CAP}); plain vpk ${statSync(plainVpk).size} bytes (cap ${PLAIN_CAP})`);

mkdirSync(DIST, { recursive: true });
const zip = join(DIST, `sb-helper-${VERSION}.zip`);
writeFileSync(zip, zipOne(INSTALL_NAME, readFileSync(vpk)));
writeFileSync(join(DIST, `sb-helper-${VERSION}-plain.zip`), zipOne(INSTALL_NAME, readFileSync(plainVpk)));
const gb = join(DIST, 'gamebanana');
rmSync(gb, { recursive: true, force: true });
mkdirSync(gb, { recursive: true });
writeFileSync(join(gb, `sb-helper-${VERSION}.zip`), readFileSync(zip));
for (const f of ['thumbnail.png', 'screenshot-1-draft.png', 'screenshot-2-reroll.png']) cpSync(join(ROOT, 'media', f), join(gb, f));
cpSync(join(ROOT, 'docs', 'mod-draft.gif'), join(gb, 'mod-draft.gif'));
console.log(`menu layout ${menu}, draft layout ${draft}, name layouts ${nameLayouts.join(', ')}, imbue picker ${picker}`);
for (const [name, js] of Object.entries(scripts)) console.log(`script ${name}: ${Buffer.byteLength(js)} bytes`);
console.log(
  `build/${INSTALL_NAME} ${sha256(vpk).slice(0, 16)}; dist/sb-helper-${VERSION}.zip and dist/sb-helper-${VERSION}-plain.zip (the same build, not minified); build stamp ${STAMP}`,
);
