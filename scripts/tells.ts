// Counts the tells of unreviewed AI code that a script can find in src/ and scripts/ (tests included) and exits 1 when
// any count is above 0. The tells a reader has to judge (what a comment says, one-use helpers) go to the judge loop.
//   npx tsx scripts/tells.ts [--list]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { ROOT } from './lib.ts';

const DIRS = ['src', 'scripts'];
/** A file whose comment lines pass this share of its code lines reads as narrated. */
const COMMENT_SHARE = 0.25;
/** Test lines per line of the code under test above which the tests outweigh what they cover. */
const TEST_SHARE = 1.5;
/** Lines in a repeated block: shorter runs are mostly imports and closing braces. */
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
const isComment = (l: string): boolean => /^\s*(\/\/|\/\*|\*)/.test(l);
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version as string;

function grepLines(test: (line: string, file: string) => boolean, only: (f: string) => boolean = () => true): Hit[] {
  return files
    .filter(only)
    .flatMap((f) => (text.get(f) as string).split('\n').flatMap((l, i) => (test(l, f) ? [{ file: rel(f), line: i + 1, text: l.trim() }] : [])));
}

const versionComment = (l: string): boolean => isComment(l) && /\b0\.\d+\.\d+\b|\b0\.5\d*\b|\brules \d+\b|\(R\d+\)|\bR\d+:/.test(l);
const versionString = (l: string): boolean => [...l.matchAll(/['"`]v?(\d+\.\d+\.\d+)['"`]/g)].some((m) => m[1] !== VERSION);
/** Names that carry a version or rule-set number: `call058`, `cardsOf10`, `SCORING_057`, `rules8`. */
const NUMBERED = /\b(?:[A-Za-z_]\w*?(?:0[45]\d+|_0\d+)|[a-z]\w*(?:Of|As|rules|Rules|For)(?:[5-9]|1[0-4])|v0\d+)\b/;
const PROBES = /\b(bonusProbe|ATTR_TRY|VAR_TRY|iconTree|census|pipDump)\b|say\('api'/;
const BANNER = /^\s*\/\/\s*([=*#~-])\1{3,}|\p{Extended_Pictographic}/u;

function numberedFiles(): Hit[] {
  return files.filter((f) => /\d{2,}|\bv0\d/.test(basename(f))).map((f) => ({ file: rel(f), line: 0, text: basename(f) }));
}

function commentHeavy(): Hit[] {
  return files
    .filter((f) => !isTest(f))
    .flatMap((f) => {
      const lines = (text.get(f) as string).split('\n').filter((l) => l.trim());
      const comments = lines.filter(isComment).length;
      const share = comments / Math.max(1, lines.length - comments);
      return share > COMMENT_SHARE ? [{ file: rel(f), line: 0, text: `${comments} comment lines, ${(share * 100).toFixed(0)}% of code` }] : [];
    });
}

/** Exports no other file names. A file that names its own export elsewhere in its body still counts it as used. */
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

/** Scripts nothing imports, runs from package.json or names in AGENTS.md. */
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

/** Runs of DUP_LINES non-blank code lines that occur twice, compared with whitespace collapsed. */
function duplicateBlocks(): Hit[] {
  const seen = new Map<string, Hit>();
  const out: Hit[] = [];
  for (const f of files.filter((g) => !isTest(g))) {
    const lines = (text.get(f) as string).split('\n').map((l, i) => ({ l: l.trim().replace(/\s+/g, ' '), i }));
    const code = lines.filter((x) => x.l && !isComment(x.l) && x.l.length > 3);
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

const TELLS: [string, () => Hit[]][] = [
  ['comment share over 25% of code (2)', commentHeavy],
  ['version, rules or plan-tag comments (3)', () => grepLines(versionComment)],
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
  ['numbered names (13)', () => [...grepLines((l) => !isComment(l) && NUMBERED.test(l.replace(/(['"`]).*?\1/g, ''))), ...numberedFiles()]],
  ['test lines over 1.5x code (21)', testWeight],
  ['banners and emoji (24)', () => grepLines((l) => BANNER.test(l))],
];

let total = 0;
for (const [name, find] of TELLS) {
  const hits = find();
  total += hits.length;
  console.log(`${String(hits.length).padStart(5)}  ${name}`);
  if (process.argv.includes('--list')) for (const h of hits) console.log(`         ${h.file}:${h.line} ${h.text}`);
}
if (total) process.exitCode = 1;
