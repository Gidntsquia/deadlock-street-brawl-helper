// Builds the advice mod: adds our nodes and script includes to copies of the user's own extracted compiled layouts,
// wraps our stylesheet and scripts in the same container, checks the result by decompiling it, and packs
// build/pak06_dir.vpk and dist/sb-helper-<version>.zip.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileScript, compileStyle, minifyCss, patchLayoutFile } from './compile.ts';
import { draftScript, imbueScript, namesScript } from './draft-build.ts';
import { ADDON, BUILD, DIST, EXTRACTED, INSTALL_NAME, ROOT, STAMP, VERSION, s2v, sha256 } from './lib.ts';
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

// The queue screen is the layout that defines the Play button. The draft is the layout whose top panel is the draft panel.
const menu = only(
  'main menu',
  layouts().filter((f) => /id="matchmakePartyPlay"/.test(read(f))),
);
const draft = only(
  'draft',
  layouts().filter((f) => /reroll/i.test(read(f)) && /<CitadelItemDraftPanel>/.test(read(f))),
);
// R9: the layouts that print an item's name beside its icon.
const nameLayouts = ['tooltips/citadel_tooltip_mod_details.xml', 'popups/popup_sell_max_items.xml', 'hud_quickbuy_entry.xml'];
for (const n of nameLayouts) if (!/id="(ModName|modNameToPurchase)"/.test(read(n))) throw new Error(`${n}: no item name label`);
// The imbue picker: the popup with the four ability options.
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

const scripts: Record<string, string> = { [DRAFT]: await draftScript(), [NAMES]: namesScript(), [IMBUE]: imbueScript() };
const css = readFileSync(join(ROOT, 'src', 'layout', `${ADDON}.css`), 'utf8');
// Never part of this mod: a purchase listener, a focus call, a listener or panel on a card.
for (const [name, js] of Object.entries(scripts)) {
  for (const bad of ['CitadelPurchaseModItem', 'CitadelShopModIconClickedInPurchasePanel', 'SetFocus'])
    if (js.includes(bad)) throw new Error(`${name} mentions ${bad}`);
}
const strings = [
  ...Object.values(patches).map((p) => p.snippet ?? ''),
  readFileSync(join(ROOT, 'src', 'draft', 'main.ts'), 'utf8'),
  readFileSync(join(ROOT, 'src', 'draft', 'core.ts'), 'utf8'),
];
for (const s of strings) {
  const bad = badUiStrings(s);
  if (bad.length) throw new Error(`UI strings with a forbidden character: ${bad.join(' / ')}`);
}

const patched: Record<string, string> = {};
for (const [name, p] of Object.entries(patches)) {
  patched[name] = patchLayout(stripBanner(read(name)), { rootTag: rootTag(name), style: p.style, scripts: p.scripts.map(script), snippet: p.snippet });
}

// The CSDK resource compiler could not be run on this machine (see the wiki page Mod-How-It-Works), so the compiled files are written
// by this repo: our nodes go into the layout tree of a copy of the game's own compiled layout.
const rawDir = join(EXTRACTED, 'raw', 'panorama');
const raw = (rel: string): Buffer => {
  const p = join(rawDir, rel);
  if (!existsSync(p)) throw new Error(`${p} is missing: run npm run extract`);
  return readFileSync(p);
};
const res = (name: string): string => name.replace('s2r://', '');
const outDir = join(BUILD, 'compiled');
for (const d of ['compiled', 'vpk', 'decompiled']) rmSync(join(BUILD, d), { recursive: true, force: true });
const want: string[] = [];
const emit = (rel: string, data: Buffer): void => {
  mkdirSync(join(outDir, rel, '..'), { recursive: true });
  writeFileSync(join(outDir, rel), data);
  want.push(rel);
};
for (const [name, p] of Object.entries(patches)) {
  const rel = `layout/${name.replace(/\.xml$/, '.vxml_c')}`;
  emit(
    `panorama/${rel}`,
    patchLayoutFile(raw(rel), { style: p.style ? res(p.style) : undefined, scripts: p.scripts.map((s) => res(script(s))), snippet: p.snippet }),
  );
}
emit(`panorama/styles/${ADDON}.vcss_c`, compileStyle(css, ADDON, raw(`layout/${menu.replace(/\.xml$/, '.vxml_c')}`)));
for (const [name, js] of Object.entries(scripts)) emit(`panorama/scripts/${name}.vjs_c`, compileScript(js, name, raw('scripts/async.vts_c')));

// Pack only our files, and check the result by decompiling it again.
const stage = join(BUILD, 'vpk');
for (const f of want) cpSync(join(outDir, f), join(stage, f));
const vpk = join(BUILD, INSTALL_NAME);
rmSync(vpk, { force: true });
s2v(['-i', stage, '--vpk_create', vpk, '-q']);
const listed = s2v(['-i', vpk, '-l'])
  .split('\n')
  .map((l) => l.split(' ')[0])
  .filter((l) => l.startsWith('panorama/') || l.startsWith('resource/'))
  .sort();
if (JSON.stringify(listed) !== JSON.stringify([...want].sort())) throw new Error(`vpk holds ${listed.join(', ')}`);
// 0.5.0 (R9): the build model may add at most 1 MB to the 0.4.0 vpk (6,508,610 bytes).
const VPK_040_BYTES = 6508610;
const grew = statSync(vpk).size - VPK_040_BYTES;
if (grew > 1024 * 1024) throw new Error(`the vpk grew ${grew} bytes over 0.4.0, more than 1 MB`);
console.log(`vpk ${statSync(vpk).size} bytes, ${grew >= 0 ? '+' : ''}${grew} over 0.4.0`);
// 0.5.0 (R15): the game's colours only; the 0.4.0 teal nowhere.
for (const [name, text] of [['stylesheet', css], ...Object.entries(scripts)] as [string, string][])
  if (/2ec4b6/i.test(text)) throw new Error(`${name} still holds the 0.4.0 teal #2ec4b6`);
{
  // every colour the stylesheet uses is one the game's own stylesheets use (alpha aside)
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
const back = join(BUILD, 'decompiled');
s2v(['-i', vpk, '-o', back + '/', '-d', '-q']);
for (const [name, xml] of Object.entries(patched)) {
  const got = stripBanner(readFileSync(join(back, 'panorama', 'layout', name), 'utf8'));
  const norm = (s: string) => s.replace(/\r/g, '').replace(/\s+/g, ' ').trim();
  if (norm(got) !== norm(xml)) {
    mkdirSync(join(BUILD, name, '..'), { recursive: true });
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
// Done 1: the decompiled draft script holds the engine.
const draftBack = readFileSync(join(back, 'panorama', 'scripts', `${DRAFT}.js`), 'utf8');
for (const mark of ['adviseDraft', 'unknownCeiling', 'breakdownRows']) if (!draftBack.includes(mark)) throw new Error(`the packed draft script has no ${mark}`);

mkdirSync(DIST, { recursive: true });
const zip = join(DIST, `sb-helper-${VERSION}.zip`);
writeFileSync(zip, zipOne(INSTALL_NAME, readFileSync(vpk)));
// The GameBanana upload folder, complete for a hand upload. Nothing is uploaded from here.
const gb = join(DIST, 'gamebanana');
rmSync(gb, { recursive: true, force: true });
mkdirSync(gb, { recursive: true });
const gbSrc = join(ROOT, 'gamebanana');
writeFileSync(join(gb, `sb-helper-${VERSION}.zip`), readFileSync(zip));
for (const f of ['title.txt', 'description.txt', 'description.html', 'ai-usage.md', 'rules-checklist.md']) {
  writeFileSync(join(gb, f), readFileSync(join(gbSrc, f), 'utf8').replaceAll('{VERSION}', VERSION));
}
for (const f of ['thumbnail.png', 'screenshot-1-draft.png', 'screenshot-2-reroll.png']) cpSync(join(ROOT, 'media', f), join(gb, f));
cpSync(join(ROOT, 'docs', 'mod-draft.gif'), join(gb, 'mod-draft.gif'));
console.log(`menu layout ${menu}, draft layout ${draft}, name layouts ${nameLayouts.join(', ')}, imbue picker ${picker}`);
for (const [name, js] of Object.entries(scripts)) console.log(`script ${name}: ${Buffer.byteLength(js)} bytes`);
console.log(`build/${INSTALL_NAME} ${sha256(vpk).slice(0, 16)}; dist/sb-helper-${VERSION}.zip; build stamp ${STAMP}`);
