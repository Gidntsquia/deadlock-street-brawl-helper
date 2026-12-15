// Writes the draft script's modules for the code judge: `src/draft/*.ts` into `$LOOP_OUT`, one folder per module
// named after the file, each line numbered so a judge can cite `file:line`. The judge reads at most 60,000
// characters of a file and drops the rest without a word, so a longer file stops the capture.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const LIMIT = 60_000;
const out = process.env.LOOP_OUT;
if (!out) throw new Error('LOOP_OUT is not set: the judge loop names the folder to write into');
const dir = 'src/draft';
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.ts'))
  .sort();
for (const f of files) {
  const lines = readFileSync(join(dir, f), 'utf8').replace(/\n$/, '').split('\n');
  const width = String(lines.length).length;
  const body = lines.map((l, i) => `${String(i + 1).padStart(width)}  ${l}`).join('\n') + '\n';
  if (body.length > LIMIT) throw new Error(`${f}: ${body.length} characters numbered, over the judge's ${LIMIT}`);
  const piece = join(out, f.replace(/(\.d)?\.ts$/, ''));
  mkdirSync(piece, { recursive: true });
  writeFileSync(join(piece, f), body);
}
console.log(`${files.length} modules into ${out}`);
