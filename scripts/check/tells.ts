import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../paths.ts';
import { LIMIT, overLimit } from './comments.ts';

const DIRS = ['src', 'scripts'];

const hits = execFileSync('git', ['ls-files', ...DIRS], { cwd: ROOT, encoding: 'utf8' })
  .split('\n')
  .filter(Boolean)
  .flatMap((file) => overLimit(readFileSync(join(ROOT, file), 'utf8'), file));

console.log(`${String(hits.length).padStart(5)}  files or comments over the limit (${LIMIT}) in src/ and scripts/`);
for (const h of hits) console.log(`         ${h}`);
if (hits.length) process.exitCode = 1;
