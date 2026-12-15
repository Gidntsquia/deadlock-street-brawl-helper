import ts from 'typescript';

interface Span {
  pos: number;
  end: number;
}

function scriptComments(text: string, file: string): Span[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found = new Map<number, Span>();
  const add = (ranges: ts.CommentRange[] | undefined): void => {
    for (const r of ranges ?? []) found.set(r.pos, { pos: r.pos, end: r.end });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isJSDoc(node)) return;
    const children = node.getChildren(source);
    if (children.length) return children.forEach(visit);
    add(ts.getLeadingCommentRanges(text, node.getFullStart()));
    add(ts.getTrailingCommentRanges(text, node.getEnd()));
  };
  visit(source);
  return [...found.values()].sort((a, b) => a.pos - b.pos);
}

function cssComments(text: string): Span[] {
  return [...text.matchAll(/\/\*[^]*?\*\//g)].map((m) => ({ pos: m.index, end: m.index + m[0].length }));
}

function pythonComments(text: string): Span[] {
  const out: Span[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '#') {
      const end = text.indexOf('\n', i);
      out.push({ pos: i, end: end < 0 ? text.length : end });
      i = end < 0 ? text.length : end;
    } else if (c === '"' || c === "'") {
      const quote = text.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
      i += quote.length;
      while (i < text.length && !text.startsWith(quote, i)) i += text[i] === '\\' ? 2 : 1;
      i += quote.length;
    } else i++;
  }
  return out;
}

export function commentsOf(text: string, file: string): Span[] {
  if (/\.(ts|js)$/.test(file)) return scriptComments(text, file);
  if (file.endsWith('.css')) return cssComments(text);
  if (file.endsWith('.py')) return pythonComments(text);
  return [];
}
