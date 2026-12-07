/** Pure text edits on a decompiled Panorama layout. Nothing of Valve's is stored in the repo: the edits are applied to the user's own extracted copy at build time. */

export interface LayoutPatch {
  /** Tag of the layout's top panel, e.g. CitadelItemDraftPanel. */
  rootTag: string;
  /** s2r:// path of the stylesheet to add to <styles>. */
  style?: string;
  /** s2r:// path of a script to add (a <scripts> block is created when the layout has none). */
  script?: string;
  /** More scripts, included in this order after `script`. */
  scripts?: string[];
  /** XML placed as the last children of the top panel, so it draws over the rest. */
  snippet?: string;
}

function indentOf(xml: string, at: number): string {
  const lineStart = xml.lastIndexOf('\n', at - 1) + 1;
  return /^[\t ]*/.exec(xml.slice(lineStart, at))![0];
}

function reindent(snippet: string, indent: string): string {
  return snippet
    .trim()
    .split('\n')
    .map((l) => indent + l)
    .join('\n');
}

export function patchLayout(xml: string, p: LayoutPatch): string {
  const all = [...(p.style ? [p.style] : []), ...(p.script ? [p.script] : []), ...(p.scripts ?? [])];
  if (all.some((x) => xml.includes(x))) throw new Error('layout is already patched');
  const stylesEnd = xml.indexOf('</styles>');
  if (stylesEnd < 0) throw new Error('no <styles> block');
  const sIndent = indentOf(xml, stylesEnd);
  let out = p.style ? xml.slice(0, stylesEnd).trimEnd() + `\n${sIndent}\t<include src="${p.style}" />\n${sIndent}` + xml.slice(stylesEnd) : xml;

  for (const script of [...(p.script ? [p.script] : []), ...(p.scripts ?? [])]) {
    const scriptsEnd = out.indexOf('</scripts>');
    if (scriptsEnd >= 0) {
      const i = indentOf(out, scriptsEnd);
      out = out.slice(0, scriptsEnd).trimEnd() + `\n${i}\t<include src="${script}" />\n${i}` + out.slice(scriptsEnd);
    } else {
      const after = out.indexOf('</styles>') + '</styles>'.length;
      out = out.slice(0, after) + `\n${sIndent}<scripts>\n${sIndent}\t<include src="${script}" />\n${sIndent}</scripts>` + out.slice(after);
    }
  }

  if (!p.snippet || !p.snippet.trim()) return out;
  const close = `</${p.rootTag}>`;
  const closeAt = out.lastIndexOf(close);
  if (closeAt < 0 || out.indexOf(close) !== closeAt) throw new Error(`expected exactly one ${close}`);
  const cIndent = indentOf(out, closeAt);
  return out.slice(0, closeAt).trimEnd() + '\n' + reindent(p.snippet, cIndent + '\t') + `\n${cIndent}` + out.slice(closeAt);
}

/** Layout XML as the compiler wants it: no decompiler banner. */
export function stripBanner(xml: string): string {
  return xml.replace(/^\s*<!--[^]*?-->\s*/, '');
}

const FORBIDDEN = /[!\u2014\u2192\u2190\u00b7\u2022]|\p{Extended_Pictographic}/u;

/** UI strings must not carry an exclamation mark, emoji, em dash, arrow or middle dot. */
export function badUiStrings(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/text="([^"]*)"|'([^'\n]*)'/g)) {
    const s = m[1] ?? m[2];
    if (FORBIDDEN.test(s)) out.push(s);
  }
  return out;
}
