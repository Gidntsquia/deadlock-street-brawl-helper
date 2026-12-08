// R12: prints (and writes into RESULT.md between the hooks markers) what the game's own draft files expose on a
// card panel and its ancestors: ids, classes, dialog variables, image sources, and every script file under panorama/.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { EXTRACTED, ROOT } from './lib.ts';

const P = join(EXTRACTED, 'panorama');
const read = (rel: string): string => readFileSync(join(P, rel), 'utf8').replace(/\r/g, '');
const uniq = (a: string[]): string[] => [...new Set(a)];
const all = (text: string, re: RegExp): string[] => uniq([...text.matchAll(re)].map((m) => m[1]));
const fence = (lang: string, body: string): string => '```' + lang + '\n' + body.trimEnd() + '\n```\n';

const CARD = 'layout/citadel_item_draft_option.xml';
const DRAFT = 'layout/citadel_item_draft_panel.xml';
const HUD = 'layout/hud.xml';
const CARD_CSS = 'styles/citadel_item_draft_option.css';
const DRAFT_CSS = 'styles/citadel_item_draft_panel.css';

interface Rule {
  selector: string;
  body: string;
}
function rules(css: string): Rule[] {
  return [...css.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim().replace(/\s+/g, ' '), body: m[2] }));
}
const lineOf = (text: string, needle: string): string => {
  const i = text.split('\n').findIndex((l) => l.includes(needle));
  return i < 0 ? '' : `${i + 1}: ${text.split('\n')[i].trim()}`;
};

export function hooks(): string {
  const card = read(CARD);
  const draft = read(DRAFT);
  const hud = read(HUD);
  const cardRules = rules(read(CARD_CSS));
  const draftRules = rules(read(DRAFT_CSS));
  const out: string[] = [];

  out.push(`### The card panel (\`panorama/${CARD}\`, whole file)\n`);
  out.push(
    fence(
      'xml',
      card
        .split('\n')
        .filter((l) => !l.startsWith('<!--'))
        .join('\n'),
    ),
  );

  out.push(`### Its ancestors\n`);
  out.push(`The cards are created by game code inside \`#OptionsContainer\`; no layout file places them. Chain from the card up, quoted with line numbers:\n`);
  const chain = [
    [DRAFT, '<Panel id="OptionsContainer"'],
    [DRAFT, '<Panel id="DraftPanelContents"'],
    [DRAFT, '<GlobalClassListener'],
    [DRAFT, '<CitadelItemDraftPanel>'],
    [HUD, '<CitadelItemDraftPanel'],
  ];
  out.push(fence('', chain.map(([f, n]) => `panorama/${f}:${lineOf(f === HUD ? hud : draft, n)}`).join('\n')));
  const hudLines = hud.split('\n');
  const at = hudLines.findIndex((l) => l.includes('<CitadelItemDraftPanel'));
  const parents: string[] = [];
  let depth = (hudLines[at].match(/^\t*/) ?? [''])[0].length;
  for (let i = at - 1; i >= 0 && depth > 0; i--) {
    const d = (hudLines[i].match(/^\t*/) ?? [''])[0].length;
    if (d < depth && /^\t*<[A-Za-z]/.test(hudLines[i])) {
      parents.push(`panorama/${HUD}:${i + 1}: ${hudLines[i].trim()}`);
      depth = d;
    }
  }
  out.push(`Above that, in the HUD layout:\n`);
  out.push(fence('', parents.join('\n')));

  const section = (title: string, file: string, layout: string, css: Rule[], cssFile: string): void => {
    const ids = all(layout, /\bid="([^"]+)"/g);
    const layoutClasses = uniq(
      all(layout, /\bclass(?:es)?="([^"]*)"/g)
        .flatMap((c) => c.split(/\s+/))
        .filter(Boolean),
    );
    const cssClasses = uniq(css.flatMap((r) => [...r.selector.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((m) => m[1])));
    const stateClasses = cssClasses.filter((c) => !layoutClasses.includes(c));
    const first = (c: string): string => css.find((r) => new RegExp(`\\.${c}(?![\\w-])`).test(r.selector))?.selector ?? '';
    out.push(`### ${title}\n`);
    out.push(`Ids in \`panorama/${file}\`: ${ids.map((i) => `\`${i}\``).join(', ')}\n`);
    out.push(`Classes written in the layout: ${layoutClasses.map((c) => `\`${c}\``).join(', ') || 'none'}\n`);
    out.push(`Classes only the stylesheet names (\`panorama/${cssFile}\`), so game code sets them at run time. Each with the first selector that uses it:\n`);
    out.push(fence('css', stateClasses.map((c) => `.${c}    /* ${first(c)} */`).join('\n') || '/* none */'));
    const vars = all(layout, /(\{[a-z]:[\w]+\})/g);
    const tokens = all(layout, /text="(#[\w:]+)"/g);
    out.push(`Dialog variables: ${vars.map((v) => `\`${v}\` (${lineOf(layout, v)})`).join('; ') || 'none'}\n`);
    out.push(`Text tokens: ${tokens.map((v) => `\`${v}\``).join(', ') || 'none'}\n`);
    const srcs = all(layout, /\bsrc="([^"]+)"/g).filter((s) => !/\.vcss|\.vjs|\.vts/.test(s));
    const images = [...layout.matchAll(/<(?:Image|DOTAItemImage|CitadelItemImage)[^>]*>/g)].map((m) => m[0]);
    out.push(
      `Image sources in the layout: ${srcs.map((s) => `\`${s}\``).join(', ') || 'none'}. Image panels: ${images.map((s) => `\`${s}\``).join(', ') || 'none'}${images.length && !srcs.length ? ' (no `src`: game code sets the picture)' : ''}\n`,
    );
    const urls = css.flatMap((r) => [...r.body.matchAll(/url\(\s*"([^"]+)"\s*\)/g)].map((m) => `${m[1]}    /* ${r.selector} */`));
    out.push(`Image sources in the stylesheet:\n`);
    out.push(fence('', uniq(urls).join('\n') || 'none'));
  };
  section('On the card', CARD, card, cardRules, CARD_CSS);
  section('On the draft panel (ancestor)', DRAFT, draft, draftRules, DRAFT_CSS);

  out.push(`### Events in the draft layout\n`);
  out.push(fence('', all(draft, /\b(on\w+="[^"]+")/g).join('\n') || 'none'));

  out.push(`### Script files under \`panorama/\`\n`);
  const scripts: string[] = [];
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(dir, e.name));
      else if (/\.(js|ts|vjs_c|vts_c)$/.test(e.name)) scripts.push(relative(EXTRACTED, join(dir, e.name)));
    }
  };
  walk(P);
  const rawDir = join(EXTRACTED, 'raw', 'panorama');
  const rawScripts: string[] = [];
  const walkRaw = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walkRaw(join(dir, e.name));
      else if (/\.(vjs_c|vts_c)$/.test(e.name)) rawScripts.push(relative(join(EXTRACTED, 'raw'), join(dir, e.name)));
    }
  };
  walkRaw(rawDir);
  out.push(`Decompiled (${scripts.length}):\n`);
  out.push(fence('', scripts.sort().join('\n') || 'none'));
  out.push(`As packed in the game's \`pak01_dir.vpk\` (${rawScripts.length}):\n`);
  out.push(fence('', rawScripts.sort().join('\n') || 'none'));
  const usedBy = uniq(
    readdirSync(join(P, 'layout'), { recursive: true })
      .map(String)
      .filter((f) => f.endsWith('.xml'))
      .flatMap((f) =>
        [...readFileSync(join(P, 'layout', f), 'utf8').matchAll(/<include src="([^"]+\.(?:vjs|vts|js|ts)[^"]*)"/g)].map(
          (m) => `panorama/layout/${f.replace(/\\/g, '/')}: ${m[1]}`,
        ),
      ),
  );
  out.push(`Layouts that include a script (${usedBy.length}); neither draft layout is among them:\n`);
  out.push(fence('', usedBy.sort().join('\n') || 'none'));
  return out.join('\n');
}

if (process.argv[1]?.endsWith('hooks.ts')) {
  const text = hooks();
  const file = join(ROOT, 'RESULT.md');
  const START = '<!-- hooks:start -->';
  const END = '<!-- hooks:end -->';
  if (existsSync(file)) {
    const md = readFileSync(file, 'utf8');
    const a = md.indexOf(START);
    const b = md.indexOf(END);
    if (a < 0 || b < a) throw new Error('RESULT.md has no hooks markers');
    writeFileSync(file, md.slice(0, a + START.length) + '\n\n' + text + '\n' + md.slice(b));
    console.log('RESULT.md hooks section rewritten');
  } else console.log(text);
}
