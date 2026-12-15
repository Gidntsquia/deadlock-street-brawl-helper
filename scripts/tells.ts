import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { commentsOf } from './comments.ts';
import { ROOT } from './lib.ts';

const DIRS = ['src', 'scripts'];
const TEST_SHARE = 1.5;
const DUP_LINES = 6;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (f === 'node_modules' || f === 'fixtures' || f === '__pycache__') return [];
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|js)$/.test(f) ? [p] : [];
  });
}

interface Hit {
  file: string;
  line: number;
  text: string;
}
const files = DIRS.flatMap((d) => walk(join(ROOT, d)));
const text = new Map(files.map((f) => [f, readFileSync(f, 'utf8')]));
const rel = (f: string): string => relative(ROOT, f);
const isTest = (f: string): boolean => f.includes('__tests__');
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version as string;

function grepLines(test: (line: string, file: string) => boolean, only: (f: string) => boolean = () => true): Hit[] {
  return files
    .filter(only)
    .flatMap((f) => (text.get(f) as string).split('\n').flatMap((l, i) => (test(l, f) ? [{ file: rel(f), line: i + 1, text: l.trim() }] : [])));
}

const versionString = (l: string): boolean => [...l.matchAll(/['"`]v?(\d+\.\d+\.\d+)['"`]/g)].some((m) => m[1] !== VERSION);
const NUMBERED = /\b(?:[A-Za-z_]\w*?(?:0[45]\d+|_0\d+)|[a-z]\w*(?:Of|As|rules|Rules|For)(?:[5-9]|1[0-4])|v0\d+)\b/;
const PROBES = /\b(bonusProbe|ATTR_TRY|VAR_TRY|iconTree|census|pipDump)\b|say\('api'/;
const EMOJI = /\p{Extended_Pictographic}/u;

function numberedFiles(): Hit[] {
  return files.filter((f) => /\d{2,}|\bv0\d/.test(basename(f))).map((f) => ({ file: rel(f), line: 0, text: basename(f) }));
}

function comments(): Hit[] {
  return execFileSync('git', ['ls-files', ...DIRS], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .flatMap((f) => {
      const source = readFileSync(join(ROOT, f), 'utf8');
      return commentsOf(source, f).map((c) => ({ file: f, line: source.slice(0, c.pos).split('\n').length, text: source.slice(c.pos, c.end).split('\n')[0] }));
    });
}

function unusedExports(): Hit[] {
  const out: Hit[] = [];
  for (const f of files) {
    const src = text.get(f) as string;
    for (const m of src.matchAll(/^export (?:async )?(?:function\*?|const|let|class|interface|type|enum) (\w+)/gm)) {
      const name = m[1];
      const word = new RegExp(`\\b${name}\\b`);
      const elsewhere = files.some((g) => g !== f && word.test(text.get(g) as string));
      if (!elsewhere) out.push({ file: rel(f), line: src.slice(0, m.index).split('\n').length, text: name });
    }
  }
  return out;
}

function unreachableFiles(): Hit[] {
  const pkg = readFileSync(join(ROOT, 'package.json'), 'utf8');
  const agents = readFileSync(join(ROOT, 'AGENTS.md'), 'utf8');
  const entry = (f: string): boolean => {
    const r = rel(f);
    return pkg.includes(r) || agents.includes(r) || isTest(f) || r === 'src/draft/main.ts' || r.endsWith('.d.ts');
  };
  return files
    .filter((f) => !entry(f))
    .filter((f) => {
      const stem = basename(f).replace(/\.(ts|js)$/, '');
      return !files.some((g) => g !== f && new RegExp(`['"/]${stem.replace(/[.-]/g, '\\$&')}(\\.ts|\\.js)?['"]`).test(text.get(g) as string));
    })
    .map((f) => ({ file: rel(f), line: 0, text: 'not imported or run' }));
}

function duplicateBlocks(): Hit[] {
  const seen = new Map<string, Hit>();
  const out: Hit[] = [];
  for (const f of files.filter((g) => !isTest(g))) {
    const lines = (text.get(f) as string).split('\n').map((l, i) => ({ l: l.trim().replace(/\s+/g, ' '), i }));
    const code = lines.filter((x) => x.l && x.l.length > 3);
    let skipTo = -1;
    for (let i = 0; i + DUP_LINES <= code.length; i++) {
      const key = code
        .slice(i, i + DUP_LINES)
        .map((x) => x.l)
        .join('\n');
      if (key.replace(/[\s{}();,]/g, '').length < 120) continue;
      const first = seen.get(key);
      if (!first) seen.set(key, { file: rel(f), line: code[i].i + 1, text: '' });
      else if (i > skipTo) {
        out.push({ file: rel(f), line: code[i].i + 1, text: `same as ${first.file}:${first.line}` });
        skipTo = i + DUP_LINES;
      }
    }
  }
  return out;
}

function testWeight(): Hit[] {
  const count = (fs: string[]): number => fs.reduce((a, f) => a + (text.get(f) as string).split('\n').length, 0);
  const tests = count(files.filter(isTest));
  const code = count(files.filter((f) => !isTest(f)));
  return tests / code > TEST_SHARE ? [{ file: 'tests', line: 0, text: `${tests} test lines for ${code} code lines` }] : [];
}

const COMMENTS = 'comments in src/ and scripts/';
const TELLS: [string, () => Hit[]][] = [
  [COMMENTS, comments],
  ['version strings other than package.json (4)', () => grepLines(versionString, (f) => !isTest(f))],
  [
    'probe scaffolding (5)',
    () =>
      grepLines(
        (l) => PROBES.test(l),
        (f) => !f.endsWith('tells.ts'),
      ),
  ],
  ['unused exports (6)', unusedExports],
  ['unreachable scripts (23)', unreachableFiles],
  ['duplicate blocks (11)', duplicateBlocks],
  ['numbered names (13)', () => [...grepLines((l) => NUMBERED.test(l.replace(/(['"`]).*?\1/g, ''))), ...numberedFiles()]],
  ['test lines over 1.5x code (21)', testWeight],
  ['emoji (24)', () => grepLines((l) => EMOJI.test(l))],
];

let total = 0;
for (const [name, find] of TELLS) {
  const hits = find();
  total += hits.length;
  console.log(`${String(hits.length).padStart(5)}  ${name}`);
  if (process.argv.includes('--list') || name === COMMENTS) for (const h of hits) console.log(`         ${h.file}:${h.line} ${h.text}`);
}
if (total) process.exitCode = 1;
