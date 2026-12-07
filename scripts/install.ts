// Direct install, for when the Mod Manager's Add Local Mod is not used: copies the built vpk to
// game\citadel\addons\pak06_dir.vpk. Adds that one file and touches nothing else.
import { copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ADDONS, BUILD, INSTALL_NAME, sha256 } from './lib.ts';
import { diffStates, logHashes } from './hashes.ts';

const src = join(BUILD, INSTALL_NAME);
const dst = join(ADDONS, INSTALL_NAME);
if (!existsSync(src)) throw new Error('build/pak06_dir.vpk is missing: run npm run build');
if (existsSync(dst) && sha256(dst) !== sha256(src)) {
  throw new Error(`${dst} exists and is not this mod's file. Nothing was changed.`);
}
const before = logHashes('before-install');
copyFileSync(src, dst);
const after = logHashes('after-install');
const changed = diffStates(before, after);
console.log(`changed: ${changed.join(', ') || 'nothing'}`);
if (changed.some((n) => n !== INSTALL_NAME)) throw new Error('a file other than the installed one changed');
