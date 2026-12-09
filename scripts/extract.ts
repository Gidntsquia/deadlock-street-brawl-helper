// Extracts the game's panorama/ tree (decompiled layouts, styles, scripts) into the gitignored extracted/ folder,
// and writes data/draw-rules.json (the item draft's draw, numbers and ids only) from generic_data and heroes.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { drawRules } from './draw-rules.ts';
import { parseKv3 } from './kv3text.ts';
import { APP, CITADEL, EXTRACTED, ROOT, s2v } from './lib.ts';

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
// The draft's draw (R13, R14): rare and enhanced chances, buckets and thresholds, item and counter weights.
for (const f of ['generic_data', 'heroes'])
  s2v(['-i', join(CITADEL, 'pak01_dir.vpk'), '-f', `scripts/${f}.vdata_c`, '-o', join(EXTRACTED, 'vdata') + '/', '-d', '-q']);
const vdata = (f: string) => parseKv3(readFileSync(join(EXTRACTED, 'vdata', 'scripts', `${f}.vdata`), 'utf8'));
const items = JSON.parse(readFileSync(join(APP, 'public', 'data', 'items.json'), 'utf8'));
const rules = drawRules(vdata('generic_data'), vdata('heroes'), items);
writeFileSync(join(ROOT, 'data', 'draw-rules.json'), JSON.stringify(rules) + '\n');
console.log(`data/draw-rules.json: ${rules.rounds.length} rounds, ${Object.keys(rules.good).length} heroes with Good items`);
console.log(out.trim().split('\n').slice(-1)[0]);
