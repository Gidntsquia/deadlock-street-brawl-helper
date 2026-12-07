// Fills the probe script's GEN blocks and makes the generated scripts (engine bundle, 15 MB dummy).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { APP, ROOT, STAMP, VERSION } from './lib.ts';
import { EVENTS, GROUPS, LOG_TESTS, ROWS } from './probe-tests.ts';

export interface ClassLists {
  /** Class names that pick an icon picture in the game's ability_icons.css. */
  iconClasses: string[];
  /** Candidate class names per kind of panel (BHasClass is the only class read there is). */
  classes: Record<'icon' | 'grid' | 'player' | 'card' | 'pip', string[]>;
  /** Icon class -> item name, matched on the picture's file name (`warp_stone`). Classes with no match are left out. */
  iconItems?: Record<string, string>;
}

const uniq = (a: string[]): string[] => [...new Set(a)].sort();
const classNames = (css: string): string[] => uniq([...css.replace(/\/\*[^]*?\*\//g, '').replace(/\{[^{}]*\}/g, '{}').matchAll(/\.([A-Za-z_][\w-]*)/g)].map((m) => m[1]));

/** The first class of every selector that sets an icon picture (`.clipSize .mod_icon{background-image}`). */
export function iconClassesOf(css: string): string[] {
  const out: string[] = [];
  for (const m of css.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/background-image/.test(m[2])) continue;
    for (const sel of m[1].split(',')) {
      const first = /^\s*\.([A-Za-z_][\w-]*)/.exec(sel);
      if (first && !['mod_icon', 'ability_icon'].includes(first[1])) out.push(first[1]);
    }
  }
  return uniq(out);
}

/** Icon class -> item name: the class's picture file in the game's stylesheet against the picture file of each item in the app's data. */
export function iconItemsOf(css: string, items: { name: string; class_name?: string; remote_shop_image?: string; disabled?: boolean }[]): Record<string, string> {
  const byFile = new Map<string, string>();
  for (const i of items) {
    const m = /([^/]+)\.\w+$/.exec(i.remote_shop_image ?? '');
    if (m && i.name !== i.class_name && !/^[a-z0-9_]+$/.test(i.name) && (!byFile.has(m[1]) || !i.disabled)) byFile.set(m[1], i.name);
  }
  const out: Record<string, string> = {};
  for (const m of css.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const file = /background-image:[^;]*\/([^/"]+?)_psd\.vtex/.exec(m[2]);
    if (!file) continue;
    const name = byFile.get(file[1]);
    if (!name) continue;
    for (const sel of m[1].split(',')) {
      const first = /^\s*\.([A-Za-z_][\w-]*)/.exec(sel);
      if (first && !['mod_icon', 'ability_icon'].includes(first[1])) out[first[1]] = name;
    }
  }
  return out;
}

/** Lists made from the user's own extracted stylesheets (nothing of the game's is stored in the repo). */
export function classLists(stylesDir: string): ClassLists {
  const css = (...names: string[]): string => names.map((n) => readFileSync(join(stylesDir, n + '.css'), 'utf8')).join('\n');
  return {
    iconClasses: iconClassesOf(css('ability_icons')),
    iconItems: iconItemsOf(css('ability_icons'), JSON.parse(readFileSync(join(APP, 'public', 'data', 'items.json'), 'utf8'))),
    classes: {
      icon: classNames(css('citadel_shop_mod_icon', 'citadel_mods_purchased_panel')),
      grid: classNames(css('citadel_mods_purchased_panel')),
      player: classNames(css('citadel_hud_top_bar')),
      card: classNames(css('citadel_item_draft_option', 'citadel_item_draft_panel')),
      pip: classNames(css('citadel_hud_ability_upgrade_pips')),
    },
  };
}

export function probeScript(lists: ClassLists): string {
  const gen: Record<string, unknown> = {
    GROUPS: GROUPS.map((g) => ({ title: g.title, tests: g.tests })),
    LOG_TESTS,
    EVENTS,
    ICON_CLASSES: lists.iconClasses,
    ICON_ITEMS: lists.iconItems ?? {},
    CLASSES: lists.classes,
    ROWS,
  };
  const src = readFileSync(join(ROOT, 'src', 'scripts', 'sb_probe.js'), 'utf8').replaceAll('{VERSION}', VERSION).replaceAll('{STAMP}', STAMP);
  const seen = new Set<string>();
  const out = src.replace(/\/\*GEN:(\w+)\*\/[^]*?\/\*END\*\//g, (_, name: string) => {
    if (!(name in gen)) throw new Error(`probe script: unknown block ${name}`);
    seen.add(name);
    return JSON.stringify(gen[name]);
  });
  for (const name of Object.keys(gen)) if (!seen.has(name)) throw new Error(`probe script: block ${name} is missing`);
  return out;
}

/** The label rows of the probe panel (row 0 is in the snippet). */
export function rowLabels(): string {
  return Array.from({ length: ROWS - 1 }, (_, i) => `\t<Label id="SbProbeRow${i + 1}" hittest="false" text="" />`).join('\n');
}

/** R9: the app's engine and Infernus's data as one script. The engine source is bundled as it is in the app repo. */
export async function engineScript(): Promise<string> {
  const { build } = await import('esbuild');
  const r = await build({
    entryPoints: [join(ROOT, 'src', 'engine', 'entry.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'SBP2_ENGINE',
    target: 'es2017',
    platform: 'neutral',
    charset: 'ascii',
    alias: { '@app': APP },
    banner: { js: 'var SBP2_ENGINE_T0 = Date.now();' },
    logLevel: 'silent',
  });
  return r.outputFiles[0].text;
}

export const BIG_BYTES = 15 * 1024 * 1024;

/** R8: a script of exactly 15 MB of real data (the app's hero analytics) that prints the time at its first and last line. */
export function bigScript(): string {
  const dir = join(APP, 'public', 'data', 'analytics', 'brawl');
  const head =
    'var SBP2_BIG_T0 = Date.now();\n' +
    '(function () {\n' +
    "  var pre = '';\n" +
    "  try { pre = String($.GetContextPanel().FindChildTraverse('SbProbeT0').text || ''); } catch (e) { pre = ''; }\n" +
    "  var after = /^[0-9]+$/.test(pre) ? (SBP2_BIG_T0 - Number(pre)) + ' ms after the small script before it' : 'the small script left no time';\n" +
    "  try { $.Msg('SBP2 size.first 1/1: first line ran, ' + after); } catch (e2) { /* no console */ }\n" +
    '})();\n' +
    'var SBP2_BIG_DATA = [\n';
  const tail = (heroes: number): string =>
    '];\n' +
    'var SBP2_BIG_MS = Date.now() - SBP2_BIG_T0;\n' +
    '(function () {\n' +
    `  var line = 'last line ran ' + SBP2_BIG_MS + ' ms after the first, ${BIG_BYTES} bytes, ${heroes} heroes of data, ' + SBP2_BIG_DATA.length + ' entries';\n` +
    "  try { $.Msg('SBP2 size.last 1/1: ' + line); } catch (e) { /* no console */ }\n" +
    "  try { $.GetContextPanel().FindChildTraverse('SbProbeMenu').text = 'SB probe " +
    VERSION +
    ' loaded, build ' +
    STAMP +
    ", 15 MB script ran in ' + SBP2_BIG_MS + ' ms'; } catch (e2) { /* the line is in the log */ }\n" +
    '})();\n';
  const files = readdirSync(dir)
    .filter((f) => /^\d+\.json$/.test(f))
    .sort((a, b) => parseInt(a) - parseInt(b));
  let body = '';
  let heroes = 0;
  const size = (s: string): number => Buffer.byteLength(s, 'utf8');
  const room = (): number => BIG_BYTES - size(head) - size(body) - size(tail(99));
  for (let pass = 0; pass < 4 && room() > 1024; pass++) {
    for (const f of files) {
      const json = JSON.stringify(JSON.parse(readFileSync(join(dir, f), 'utf8')));
      if (/[\u2028\u2029]/.test(json) || size(json) + 2 > room()) continue;
      body += json + ',\n';
      if (pass === 0) heroes++;
    }
  }
  // The rest is one string of padding, so the file is 15 MB to the byte.
  const t = tail(heroes);
  const pad = BIG_BYTES - size(head) - size(body) - size(t) - 3;
  if (pad < 0) throw new Error('big script: over 15 MB before padding');
  const out = head + body + '"' + 'x'.repeat(pad) + '"\n' + t;
  if (size(out) !== BIG_BYTES) throw new Error(`big script: ${size(out)} bytes, wanted ${BIG_BYTES}`);
  return out;
}

/** R7: one token shipped by the mod, in the game's own localization file format. */
export function tokenFile(token = 'SBP2_Token', value = 'SB probe token read'): Buffer {
  const text = `"lang"\r\n{\r\n\t"Language"\t\t"English"\r\n\t"Tokens"\r\n\t{\r\n\t\t"${token}"\t\t"${value}"\r\n\t}\r\n}\r\n`;
  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')]);
}
