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

function commentsOf(text: string, file: string): Span[] {
  if (/\.(ts|js)$/.test(file)) return scriptComments(text, file);
  if (file.endsWith('.css')) return cssComments(text);
  if (file.endsWith('.py')) return pythonComments(text);
  return [];
}

const MAX_BLOCKS = 1;
const MAX_LINES = 2;
export const LIMIT = `${MAX_BLOCKS} comment a file, ${MAX_LINES} lines`;

export function overLimit(text: string, file: string): string[] {
  const lineOf = (pos: number): number => text.slice(0, pos).split('\n').length;
  const blocks: { line: number; last: number }[] = [];
  for (const c of commentsOf(text, file)) {
    const first = lineOf(c.pos);
    const open = blocks[blocks.length - 1];
    if (open && first <= open.last + 1) open.last = lineOf(c.end);
    else blocks.push({ line: first, last: lineOf(c.end) });
  }
  const long = blocks.filter((b) => b.last - b.line >= MAX_LINES).map((b) => `${file}:${b.line} a comment of ${b.last - b.line + 1} lines`);
  return blocks.length > MAX_BLOCKS ? [...long, `${file}: ${blocks.length} comments`] : long;
}
