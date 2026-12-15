// Downloads Source2Viewer-CLI (Linux x64) into the gitignored tools/ folder.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, S2V } from './lib.ts';

const TAG = process.env.S2V_TAG ?? '21.2';
const url = `https://github.com/ValveResourceFormat/ValveResourceFormat/releases/download/${TAG}/cli-linux-x64.zip`;
const tools = join(ROOT, 'tools');
if (existsSync(S2V)) {
  console.log(`tools/Source2Viewer-CLI already present`);
} else {
  mkdirSync(tools, { recursive: true });
  const zip = join(tools, 'cli.zip');
  execFileSync('curl', ['-sfL', '-o', zip, url], { stdio: 'inherit' });
  execFileSync('unzip', ['-oq', zip, '-d', tools], { stdio: 'inherit' });
  rmSync(zip);
  chmodSync(S2V, 0o755);
  console.log(`Source2Viewer-CLI ${TAG} -> tools/`);
}
