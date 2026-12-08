// Removes exactly the file the direct install added (addons\pak06_dir.vpk), and only when it is this mod's own build.
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { ADDONS, BUILD, INSTALL_NAME, s2v, sha256 } from './lib.ts';
import { diffStates, logHashes } from './hashes.ts';

const dst = join(ADDONS, INSTALL_NAME);
const before = logHashes('before-uninstall');
if (!existsSync(dst)) {
  console.log(
    `${INSTALL_NAME} is not in the addons folder: nothing to remove. A copy added through the Mod Manager is removed there (Mods Library, the mod's Remove button).`,
  );
} else {
  const built = join(BUILD, INSTALL_NAME);
  const ours = (existsSync(built) && sha256(built) === sha256(dst)) || s2v(['-i', dst, '-l']).match(/panorama\/scripts\/sb_pro(of|be)\.vjs_c/) !== null;
  if (!ours) throw new Error(`${dst} is not this mod's file. Nothing was removed.`);
  rmSync(dst);
  const after = logHashes('after-uninstall');
  const changed = diffStates(before, after);
  console.log(`changed: ${changed.join(', ') || 'nothing'}`);
  if (changed.some((n) => n !== INSTALL_NAME)) throw new Error('a file other than the installed one changed');
}
