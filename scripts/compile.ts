// Writes compiled Panorama files without Valve's compiler (R3's second route): the layout tree (LaCo block) of a
// copy of the game's own compiled layout gains our nodes; our stylesheet and script are wrapped in the same container.
import { T, get, obj, readKV3, remove, set, str, writeKV3, type Node } from './kv3.ts';
import { block, crc32, panoramaData, readResource, writeResource, type Resource } from './resource.ts';

export interface AstPatch {
  /** Resource name of the stylesheet to include, e.g. panorama/styles/sb_proof.vcss_c. */
  style?: string;
  script?: string;
  /** More scripts, included in this order after `script`. */
  scripts?: string[];
  /** XML appended as the last children of the layout's top panel. */
  snippet?: string;
}

interface XmlEl {
  tag: string;
  attrs: [string, string][];
  children: XmlEl[];
}

const unescape = (s: string): string =>
  s.replace(/&(lt|gt|quot|apos|amp);/g, (_, e: string) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[e] ?? '');

/** A parser for the small XML subset the snippets use: elements and double-quoted attributes. */
export function parseXml(xml: string): XmlEl[] {
  const top: XmlEl[] = [];
  const stack: XmlEl[] = [];
  const re = /<!--[^]*?-->|<\/([\w:]+)\s*>|<([\w:]+)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>|([^<]+)/g;
  let last = 0;
  for (const m of xml.matchAll(re)) {
    if (m.index !== last) throw new Error(`snippet: cannot parse at ${last}`);
    last = m.index + m[0].length;
    if (m[1]) {
      const open = stack.pop();
      if (!open || open.tag !== m[1]) throw new Error(`snippet: stray </${m[1]}>`);
    } else if (m[2]) {
      const el: XmlEl = { tag: m[2], attrs: [], children: [] };
      for (const a of (m[3] ?? '').matchAll(/([\w:-]+)="([^"]*)"/g)) el.attrs.push([a[1], unescape(a[2])]);
      (stack.length ? stack[stack.length - 1].children : top).push(el);
      if (!m[4]) stack.push(el);
    } else if (m[5] && m[5].trim()) throw new Error('snippet: text between tags is not handled');
  }
  if (last !== xml.length || stack.length) throw new Error('snippet: unclosed tag');
  return top;
}

const typeOf = (n: Node): string => String(get(n, 'eType')?.v ?? '');

function subNodes(n: Node): Node[] {
  const many = get(n, 'vecChildren');
  if (many) return many.items ?? [];
  const one = get(n, 'child');
  return one ? [one] : [];
}

function walk(n: Node, visit: (n: Node) => void): void {
  visit(n);
  for (const c of n.items ?? []) walk(c, visit);
}

/** Adds nodes to a layout tree in place. Array and line/column node shapes are cloned from the tree itself. */
export function patchAst(doc: Node, p: AstPatch): void {
  const root = get(get(doc, 'm_AST') ?? obj([]), 'm_pRoot');
  if (!root || typeOf(root) !== 'ROOT') throw new Error('layout: no m_AST.m_pRoot');
  let listShape: Node | undefined;
  let lineShape: Node | undefined;
  let maxLine = 0;
  walk(root, (n) => {
    if (n.t !== T.OBJECT) return;
    const list = get(n, 'vecChildren');
    const line = get(n, 'sourceLineColumn');
    if (list && !listShape) listShape = list;
    if (line?.items?.length === 2 && line.sub) {
      lineShape ??= line;
      maxLine = Math.max(maxLine, Number(line.items?.[0]?.v ?? 0));
    }
  });
  if (!listShape || !lineShape) throw new Error('layout: no child list or line marker to copy the shape of');
  const lines = lineShape;
  const lists = listShape;
  const lineCol = (col: number): Node => ({
    t: lines.t,
    flag: lines.flag,
    sub: lines.sub,
    items: [maxLine++ + 1, col].map((v) => ({ t: lines.sub!.t, flag: 0, v })),
  });
  const add = (parent: Node, child: Node, at?: number): void => {
    const many = get(parent, 'vecChildren');
    if (many) {
      many.items!.splice(at ?? many.items!.length, 0, child);
      return;
    }
    const one = get(parent, 'child');
    if (!one) {
      set(parent, 'child', child, 'sourceLineColumn');
      return;
    }
    const items = at === 0 ? [child, one] : [one, child];
    set(parent, 'vecChildren', { t: lists.t, flag: lists.flag, sub: lists.sub, items }, 'child');
    remove(parent, 'child');
  };
  const include = (name: string): Node =>
    obj([
      ['eType', str('INCLUDE')],
      [
        'child',
        obj([
          ['eType', str('REFERENCE_COMPILED')],
          ['name', str(name)],
        ]),
      ],
      ['sourceLineColumn', lineCol(4)],
    ]);
  const panel = (el: XmlEl, depth: number): Node => {
    const subs: Node[] = [
      ...el.attrs.map(([name, value]) =>
        obj([
          ['eType', str('PANEL_ATTRIBUTE')],
          ['name', str(name)],
          [
            'child',
            obj([
              ['eType', str('PANEL_ATTRIBUTE_VALUE')],
              ['name', str(value)],
            ]),
          ],
        ]),
      ),
    ];
    const members: [string, Node][] = [
      ['eType', str('PANEL')],
      ['name', str(el.tag)],
    ];
    const line = lineCol(3 + depth);
    for (const c of el.children) subs.push(panel(c, depth + 1));
    if (subs.length === 1) members.push(['child', subs[0]]);
    else if (subs.length > 1) members.push(['vecChildren', { t: lists.t, flag: lists.flag, sub: lists.sub, items: subs }]);
    members.push(['sourceLineColumn', line]);
    return obj(members);
  };

  const top = subNodes(root);
  const styles = top.find((n) => typeOf(n) === 'STYLES');
  if (!styles) throw new Error('layout: no styles node');
  if (p.style) {
    if (subNodes(styles).some((n) => get(get(n, 'child') ?? obj([]), 'name')?.v === p.style)) throw new Error('layout is already patched');
    add(styles, include(p.style));
  }
  for (const script of [...(p.script ? [p.script] : []), ...(p.scripts ?? [])]) {
    const scripts = subNodes(root).find((n) => typeOf(n) === 'SCRIPTS');
    if (scripts) add(scripts, include(script));
    else {
      const node = obj([
        ['eType', str('SCRIPTS')],
        ['child', include(script)],
        ['sourceLineColumn', lineCol(3)],
      ]);
      add(root, node, subNodes(root).indexOf(styles) + 1);
    }
  }
  const panels = subNodes(root).filter((n) => typeOf(n) === 'PANEL');
  if (panels.length !== 1) throw new Error(`layout: expected one top panel, found ${panels.length}`);
  for (const el of parseXml((p.snippet ?? '').trim())) add(panels[0], panel(el, 1));
}

export interface NewLayout {
  /** File name without extension, e.g. sb_probe_lazy. */
  name: string;
  /** The layout's source text (only its CRC is stored). */
  source: string;
  style: string;
  scripts: string[];
  /** Children of the top `<Panel hittest="false">`. */
  snippet: string;
}

/**
 * A new compiled layout made from a small compiled game layout with one style include and one top panel
 * (hud_screen_effects_muted): its include is renamed, its top panel's child panels are dropped, ours are added.
 */
export function newLayoutFile(template: Buffer, n: NewLayout): Buffer {
  const res = readResource(template);
  const laco = res.blocks.find((b) => b.type === 'LaCo');
  const red2 = res.blocks.find((b) => b.type === 'RED2');
  if (!laco || !red2) throw new Error('template layout: no LaCo or RED2 block');
  const { doc } = readKV3(laco.data);
  const root = get(get(doc.root, 'm_AST') ?? obj([]), 'm_pRoot');
  if (!root) throw new Error('template layout: no m_AST.m_pRoot');
  const styles = subNodes(root).find((x) => typeOf(x) === 'STYLES');
  const includes = styles ? subNodes(styles) : [];
  const name = includes.length === 1 ? get(get(includes[0], 'child') ?? obj([]), 'name') : undefined;
  if (!name) throw new Error('template layout: expected one style include');
  name.v = n.style;
  const tops = subNodes(root).filter((x) => typeOf(x) === 'PANEL');
  if (tops.length !== 1) throw new Error('template layout: expected one top panel');
  const list = get(tops[0], 'vecChildren');
  if (!list?.items) throw new Error('template layout: the top panel has no child list');
  list.items = list.items.filter((x) => typeOf(x) !== 'PANEL');
  patchAst(doc.root, { scripts: n.scripts, snippet: n.snippet });
  laco.data = writeKV3(doc);
  red2.data = dependencies(red2.data, {
    source: `panorama/layout/${n.name}.xml`,
    resource: `panorama/layout/${n.name}.vxml`,
    sourceCrc: crc32(Buffer.from(n.source, 'utf8')),
  });
  return writeResource(res);
}

/** A copy of a compiled layout with the patch applied to its layout tree. The other blocks stay as they were. */
export function patchLayoutFile(compiled: Buffer, p: AstPatch): Buffer {
  const res = readResource(compiled);
  const laco = res.blocks.find((b) => b.type === 'LaCo');
  if (!laco) throw new Error('layout: no LaCo block (an older layout format)');
  const { doc } = readKV3(laco.data);
  patchAst(doc.root, p);
  laco.data = writeKV3(doc);
  return writeResource(res);
}

/** Stylesheet text as the game's compiled stylesheets carry it: no comments, `selector{name: value;}`. */
export function minifyCss(css: string): string {
  const text = css.replace(/\/\*[^]*?\*\//g, '');
  let out = '';
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = m[1]
      .split(',')
      .map((s) => s.trim().replace(/\s+/g, ' '))
      .join(',');
    if (selector.startsWith('@')) throw new Error('stylesheet: at-rules are not handled');
    const decls = m[2]
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const i = d.indexOf(':');
        if (i < 0) throw new Error(`stylesheet: bad declaration "${d}"`);
        return `${d.slice(0, i).trim()}: ${d
          .slice(i + 1)
          .trim()
          .replace(/\s+/g, ' ')};`;
      });
    out += `${selector}{${decls.join('')}}`;
  }
  return out;
}

interface DepNames {
  /** Source file name, e.g. panorama/styles/sb_proof.css. */
  source: string;
  /** Resource name without _c, e.g. panorama/styles/sb_proof.vcss. */
  resource: string;
  sourceCrc: number;
  /** Old name of the compiler-version entry, and what it becomes. */
  rename?: [from: string, to: string, fingerprint: number];
  compiler?: [from: string, to: string];
}

/** The dependency block (RED2) of one of the game's files, renamed to describe one of ours. */
function dependencies(templateRed2: Buffer, d: DepNames): Buffer {
  const { doc } = readKV3(templateRed2);
  const inputs = get(doc.root, 'm_InputDependencies');
  const specials = get(doc.root, 'm_SpecialDependencies');
  if (!inputs?.items || inputs.items.length !== 2 || !specials?.items) throw new Error('template: unexpected dependency block');
  const byExists = (want: number): Node => {
    const n = inputs.items!.find((x) => get(x, 'm_bFileExists')?.t === want);
    if (!n) throw new Error('template: input dependency not found');
    return n;
  };
  const src = byExists(T.TRUE);
  const opt = byExists(T.FALSE);
  set(src, 'm_RelativeFilename', str(d.source));
  set(opt, 'm_RelativeFilename', str(d.resource));
  const crc = get(src, 'm_nFileCRC');
  if (!crc || crc.v === undefined) throw new Error('template: no file CRC');
  crc.v = typeof crc.v === 'bigint' ? BigInt(d.sourceCrc) : d.sourceCrc;
  inputs.items.sort((a, b) => (String(get(a, 'm_RelativeFilename')?.v) < String(get(b, 'm_RelativeFilename')?.v) ? -1 : 1));
  let renamed = !d.rename;
  for (const s of specials.items) {
    const name = get(s, 'm_String');
    if (d.rename && name?.v === d.rename[0]) {
      name.v = d.rename[1];
      const fp = get(s, 'm_nFingerprint');
      if (!fp) throw new Error('template: no fingerprint');
      const want = d.rename[2];
      if (fp.v === undefined) throw new Error('template: fingerprint has no stored value');
      fp.v = typeof fp.v === 'bigint' ? BigInt(want) : want;
      renamed = true;
    }
    const id = get(s, 'm_CompilerIdentifier');
    if (d.compiler && id?.v === d.compiler[0]) id.v = d.compiler[1];
  }
  if (!renamed) throw new Error(`template: no "${d.rename?.[0]}" entry`);
  specials.items.sort((a, b) => (String(get(a, 'm_String')?.v) < String(get(b, 'm_String')?.v) ? -1 : 1));
  const weak = get(doc.root, 'm_WeakReferenceList');
  const none = get(doc.root, 'm_ChildResourceList');
  if (weak && weak.items?.length && none && !none.items?.length) set(doc.root, 'm_WeakReferenceList', structuredClone(none));
  return writeKV3(doc);
}

/** A compiled stylesheet (PanoramaStyle, version 3). The template is any compiled game layout. */
export function compileStyle(css: string, name: string, templateLayout: Buffer): Buffer {
  const t = readResource(templateLayout);
  const source = Buffer.from(css, 'utf8');
  const res: Resource = {
    headerVersion: t.headerVersion,
    version: 3,
    blocks: [
      {
        type: 'RED2',
        data: dependencies(block(t, 'RED2'), {
          source: `panorama/styles/${name}.css`,
          resource: `panorama/styles/${name}.vcss`,
          sourceCrc: crc32(source),
          rename: ['Panorama Layout Compiler Version', 'Panorama Style Compiler Version', 11],
        }),
      },
      { type: 'DATA', data: panoramaData(Buffer.from(minifyCss(css), 'utf8')) },
    ],
  };
  return writeResource(res);
}

/** A compiled script (PanoramaScript, version 4: the data block is the script text). Template: a compiled game script. */
export function compileScript(js: string, name: string, templateScript: Buffer): Buffer {
  const t = readResource(templateScript);
  const source = Buffer.from(js, 'utf8');
  const res: Resource = {
    headerVersion: t.headerVersion,
    version: 4,
    blocks: [
      {
        type: 'RED2',
        data: dependencies(block(t, 'RED2'), {
          source: `panorama/scripts/${name}.js`,
          resource: `panorama/scripts/${name}.vjs`,
          sourceCrc: crc32(source),
          rename: ['TypeScript Compiler Version', 'JavaScript Compiler Version', 4],
          compiler: ['CompileTypeScript', 'CompileJavaScript'],
        }),
      },
      { type: 'DATA', data: source },
    ],
  };
  return writeResource(res);
}
