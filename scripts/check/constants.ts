import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { ROOT } from '../paths.ts';

const FILES = ['call.ts', 'card-value.ts', 'win-table.ts', 'win-se.ts', 'card-deal.ts'];
const SOURCES = join(ROOT, 'data', 'constant-sources.json');
const KINDS = ['data count', 'derivation', 'game rule', 'display only', 'computing limit'];
const PLAIN = ['0', '1'];

interface Source {
  kind: string;
  from: string;
}
interface Found {
  key: string;
  line: number;
}

function ownerOf(node: ts.Node): string {
  let owner = '';
  for (let at: ts.Node | undefined = node; at && !ts.isSourceFile(at); at = at.parent) {
    if (
      (ts.isVariableDeclaration(at) || ts.isFunctionDeclaration(at) || ts.isInterfaceDeclaration(at) || ts.isClassDeclaration(at)) &&
      at.name &&
      ts.isIdentifier(at.name)
    )
      owner = at.name.text;
  }
  return owner;
}

export function numbersIn(file: string, text: string): Found[] {
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const out: Found[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isNumericLiteral(node) && !PLAIN.includes(node.getText(src)))
      out.push({ key: `${file}:${ownerOf(node)}:${node.getText(src)}`, line: src.getLineAndCharacterOfPosition(node.getStart(src)).line + 1 });
    ts.forEachChild(node, visit);
  };
  visit(src);
  return out;
}

export function unsourced(found: Found[], sources: Record<string, Source>): string[] {
  const bad = found.filter((f) => !sources[f.key] || !KINDS.includes(sources[f.key].kind)).map((f) => `${f.key} (line ${f.line})`);
  const keys = new Set(found.map((f) => f.key));
  return [
    ...bad,
    ...Object.keys(sources)
      .filter((k) => !keys.has(k))
      .map((k) => `${k} (listed, not in the code)`),
  ];
}

function main(): void {
  const sources = JSON.parse(readFileSync(SOURCES, 'utf8')) as Record<string, Source>;
  const found = FILES.flatMap((f) => numbersIn(f, readFileSync(join(ROOT, 'src', 'draft', 'core', f), 'utf8')));
  for (const key of [...new Set(found.map((f) => f.key))]) if (sources[key]) console.log(`${key}  [${sources[key].kind}]  ${sources[key].from}`);
  const bad = unsourced(found, sources);
  for (const b of bad) console.log(`no source: ${b}`);
  console.log(
    `constants: ${new Set(found.map((f) => f.key)).size} numbers other than 0 and 1 in ${FILES.join(', ')}; ${bad.length} without one of the sources ${KINDS.join(', ')}`,
  );
  process.exit(bad.length ? 1 : 0);
}

if (process.argv[1]?.endsWith('constants.ts')) main();
