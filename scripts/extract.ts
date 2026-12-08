// Extracts the game's panorama/ tree (decompiled layouts, styles, scripts) into the gitignored extracted/ folder.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { CITADEL, EXTRACTED, s2v } from './lib.ts';

rmSync(join(EXTRACTED, 'panorama'), { recursive: true, force: true });
const out = s2v([
  '-i',
  join(CITADEL, 'pak01_dir.vpk'),
  '-f',
  'panorama/',
  '-e',
  'vxml_c,vcss_c,vjs_c,vts_c,cfg',
  '-o',
  EXTRACTED + '/',
  '-d',
  '-q',
  '--threads',
  '8',
]);
// Compiled copies of the layouts and the game's own scripts: the build rewrites copies of these.
rmSync(join(EXTRACTED, 'raw'), { recursive: true, force: true });
s2v(['-i', join(CITADEL, 'pak01_dir.vpk'), '-f', 'panorama/layout/', '-e', 'vxml_c', '-o', join(EXTRACTED, 'raw') + '/', '-q']);
s2v(['-i', join(CITADEL, 'pak01_dir.vpk'), '-f', 'panorama/scripts/', '-e', 'vts_c,vjs_c', '-o', join(EXTRACTED, 'raw') + '/', '-q']);
// The item table: each item's icon class, type, tier and whether it is an active (R7).
rmSync(join(EXTRACTED, 'vdata'), { recursive: true, force: true });
s2v(['-i', join(CITADEL, 'pak01_dir.vpk'), '-f', 'scripts/abilities.vdata_c', '-o', join(EXTRACTED, 'vdata') + '/', '-d', '-q']);
console.log(out.trim().split('\n').slice(-1)[0]);
