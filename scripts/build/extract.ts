import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { drawRules } from './deal-rules.ts';
import { parseKv3 } from './vdata-text.ts';
import { APP, CITADEL, EXTRACTED, ROOT, s2v } from '../paths.ts';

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
rmSync(join(EXTRACTED, 'raw'), { recursive: true, force: true });
s2v(['-i', join(CITADEL, 'pak01_dir.vpk'), '-f', 'panorama/layout/', '-e', 'vxml_c', '-o', join(EXTRACTED, 'raw') + '/', '-q']);
s2v(['-i', join(CITADEL, 'pak01_dir.vpk'), '-f', 'panorama/scripts/', '-e', 'vts_c,vjs_c', '-o', join(EXTRACTED, 'raw') + '/', '-q']);
rmSync(join(EXTRACTED, 'vdata'), { recursive: true, force: true });
s2v(['-i', join(CITADEL, 'pak01_dir.vpk'), '-f', 'scripts/abilities.vdata_c', '-o', join(EXTRACTED, 'vdata') + '/', '-d', '-q']);
for (const f of ['generic_data', 'heroes'])
  s2v(['-i', join(CITADEL, 'pak01_dir.vpk'), '-f', `scripts/${f}.vdata_c`, '-o', join(EXTRACTED, 'vdata') + '/', '-d', '-q']);
const vdata = (f: string) => parseKv3(readFileSync(join(EXTRACTED, 'vdata', 'scripts', `${f}.vdata`), 'utf8'));
const items = JSON.parse(readFileSync(join(APP, 'public', 'data', 'items.json'), 'utf8'));
const rules = drawRules(vdata('generic_data'), vdata('heroes'), items);
writeFileSync(join(ROOT, 'data', 'draw-rules.json'), JSON.stringify(rules) + '\n');
console.log(`data/draw-rules.json: ${rules.rounds.length} rounds, ${Object.keys(rules.good).length} heroes with Good items`);
console.log(out.trim().split('\n').slice(-1)[0]);
