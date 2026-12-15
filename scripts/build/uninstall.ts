import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { ADDONS, BUILD, INSTALL_NAME, s2v, sha256 } from '../paths.ts';
import { addonState, onlyOursChanged } from './install.ts';

const dst = join(ADDONS, INSTALL_NAME);
const before = addonState();
if (!existsSync(dst)) {
  console.log(
    `${INSTALL_NAME} is not in the addons folder: nothing to remove. A copy added through the Mod Manager is removed there (Mods Library, the mod's Remove button).`,
  );
} else {
  const built = join(BUILD, INSTALL_NAME);
  const ours = (existsSync(built) && sha256(built) === sha256(dst)) || s2v(['-i', dst, '-l']).match(/panorama\/scripts\/sb_pro(of|be)\.vjs_c/) !== null;
  if (!ours) throw new Error(`${dst} is not this mod's file. Nothing was removed.`);
  rmSync(dst);
  onlyOursChanged(before);
}
