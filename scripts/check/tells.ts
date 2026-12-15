import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../paths.ts';
import { commentsOf } from './comments.ts';

const DIRS = ['src', 'scripts'];

const hits = execFileSync('git', ['ls-files', ...DIRS], { cwd: ROOT, encoding: 'utf8' })
  .split('\n')
  .filter(Boolean)
  .flatMap((file) => {
    const source = readFileSync(join(ROOT, file), 'utf8');
    return commentsOf(source, file).map((c) => `${file}:${source.slice(0, c.pos).split('\n').length} ${source.slice(c.pos, c.end).split('\n')[0]}`);
  });

console.log(`${String(hits.length).padStart(5)}  comments in src/ and scripts/`);
for (const h of hits) console.log(`         ${h}`);
if (hits.length) process.exitCode = 1;
