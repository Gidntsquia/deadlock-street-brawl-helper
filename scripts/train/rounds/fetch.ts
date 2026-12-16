import { spawnSync } from 'node:child_process';
import { createWriteStream, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { createGzip } from 'node:zlib';
import { fullData } from '../../build/bundle-data.ts';
import { gameFactsOf, PATCH } from '../sets.ts';
import { buildMatch, type Drop, type LakeMatch } from './build.ts';
import { eachLine, MATCHES, ROUNDS_DIR, windowOf, type Window } from './read.ts';

const LAKE_MATCHES = join(ROUNDS_DIR, 'lake-matches.jsonl.gz');
const LAKE_PY = fileURLToPath(new URL('./lake.py', import.meta.url));

function pull(): void {
  const run = spawnSync('uv', ['run', '--with', 'duckdb', 'python', LAKE_PY, ROUNDS_DIR, String(PATCH)], { stdio: 'inherit' });
  if (run.status !== 0) throw new Error(`the lake read stopped with exit ${run.status}`);
}

async function build(): Promise<void> {
  const g = gameFactsOf(fullData());
  const drops: Record<Drop, number> = { mode: 0, players: 0, rounds: 0, left: 0, windows: 0 };
  const kept: Record<Window, number> = { fit: 0, tune: 0, held: 0 };
  let rounds = 0;
  const tmp = `${MATCHES}.part`;
  const gz = createGzip();
  const done = new Promise<void>((resolve, reject) => gz.pipe(createWriteStream(tmp)).on('finish', resolve).on('error', reject));
  await eachLine<LakeMatch>(LAKE_MATCHES, async (row) => {
    const win = windowOf(row);
    if (!win) return;
    const d = buildMatch(row, g);
    if (typeof d === 'string') {
      drops[d]++;
      return;
    }
    kept[win]++;
    rounds += d.w.length;
    if (!gz.write(JSON.stringify(d) + '\n')) await once(gz, 'drain');
  });
  gz.end();
  await done;
  renameSync(tmp, MATCHES);
  const total = kept.fit + kept.tune + kept.held;
  console.log(`rounds: ${total} matches (${rounds} rounds) in ${MATCHES}: Fit ${kept.fit}, Tune ${kept.tune}, Held-out ${kept.held}`);
  console.log(
    `left out: ${drops.mode} not Unranked, ${drops.players} not 4 against 4, ${drops.rounds} without a full round list, ${drops.left} with a leaver, ${drops.windows} with buys that do not split into the rounds`,
  );
}

async function main(args: string[]): Promise<void> {
  mkdirSync(ROUNDS_DIR, { recursive: true });
  if (!args.includes('--no-pull')) pull();
  await build();
}
main(process.argv.slice(2)).catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
