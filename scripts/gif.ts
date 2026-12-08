// The README GIF, made from the OBS recording of a 0.4.0 match (no 0.5.0 match was recorded yet):
//   npx tsx scripts/gif.ts
// Part one is the recording as the cards land, before 0.4.0 drew anything, with the first card's 0.5.0 plate fading in.
// Part two holds a frame after all three landed, with 0.4.0's plates covered by the 0.5.0 plates at the same places
// and 0.4.0's teal circle turned into the take card's category colour. The scores are the 0.5.0 engine's.
// Every number below is measured on this one recording (1280 x 720); another recording needs new ones.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bonusText, enhancedText, scoreText } from '../src/draft/core.ts';
import { BUILD, CITADEL, ROOT } from './lib.ts';
import { appCall, shots, slotsOf, clock } from './pictures.ts';
import { parseLog } from './report.ts';

const VIDEO = '/mnt/d/OBS Videos/2026-12-07 16-06-59.mkv';
const LOG = join(ROOT, 'logs', 'console-2026-12-07-1620.log');
const DRAFT = 5;
/** Part one: from, to (s into the recording), and when the first card's plate shows. */
const LAND = { from: 71.3, to: 72.75, plate1: 72.35 };
/** Part two: the held frame, and how long it is held. */
const HOLD = { at: 74.6, s: 3 };
/** 0.4.0's plates in the held frame, card order (left, top, right): x, y, w, h. */
const PLATES = [
  { x: 306, y: 302, w: 100, h: 26 },
  { x: 591, y: 139, w: 99, h: 25 },
  { x: 877, y: 302, w: 95, h: 24 },
];
/** The right card's circle, where 0.4.0 drew its teal ring: x, y, size. */
const RING = { x: 790, y: 300, s: 310 };

const OFF_BLACK = '0x10130D';
const OFF_WHITE = '0xFFEFD7';
const CATEGORY: Record<string, string> = { weapon: '0xEC9719', vitality: '0x7BBA1D', armor: '0x7BBA1D', spirit: '0xCE90FF', tech: '0xCE90FF' };
const ORACLE = join(CITADEL, 'panorama', 'fonts', 'valveoracle-semibold.ttf');
const FONT = existsSync(ORACLE) ? ORACLE : '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/:/g, '\\:').replace(/%/g, '\\%');

const lines = parseLog(readFileSync(LOG, 'utf8'));
const shot = shots(lines, clock(VIDEO.split('/').pop() as string)!, 1).find((s) => s.n === DRAFT);
if (!shot) throw new Error(`no draft ${DRAFT} in ${LOG}`);
const call = appCall(shot.reads);
if (!call) throw new Error('no call for that draft');
const slots = slotsOf(shot.reads);

/** The 0.5.0 plate for card i over 0.4.0's plate, and the dim veil of a card not taken. */
function plate(i: number, enable: string): string[] {
  const p = call!.plates[i];
  const r = PLATES[i];
  if (!p) return [];
  const take = p.look === 'take';
  const col = CATEGORY[slots[i]] ?? OFF_WHITE;
  const label =
    scoreText(p.score) +
    (p.enhanced && p.score !== null ? ' ' + enhancedText(p.enhancedBonus) : '') +
    (p.bonus !== null && p.score !== null ? ' ' + bonusText(p.bonus, p.bonusCounted) : '');
  const fs = 15;
  const w = Math.max(r.w + 8, Math.round(label.length * fs * 0.62 + 34));
  const x = Math.round(r.x + r.w / 2 - w / 2);
  const y = r.y - 3;
  const h = r.h + 6;
  const ty = y + Math.round((h - fs) / 2);
  const e = `:enable='${enable}'`;
  return [
    `drawbox=x=${x}:y=${y}:w=${w}:h=${h}:color=${OFF_BLACK}@0.97:t=fill${e}`,
    `drawbox=x=${x}:y=${y}:w=${w}:h=${h}:color=${take ? col : OFF_WHITE + '@0.25'}:t=1${e}`,
    `drawtext=fontfile=${FONT}:text='${esc(p.score === null ? '?' : p.grade)}':x=${x + 8}:y=${ty}:fontsize=${fs}:fontcolor=${take ? col : OFF_WHITE + '@0.67'}${e}`,
    `drawtext=fontfile=${FONT}:text='${esc(label.toUpperCase())}':x=${x + 26}:y=${ty}:fontsize=${fs}:fontcolor=${take ? OFF_WHITE : OFF_WHITE + '@0.67'}${e}`,
  ];
}

const take = call.plates.findIndex((p) => p?.look === 'take');
const takeCol = CATEGORY[slots[take]] ?? OFF_WHITE;
const fps = 12;
const landN = Math.round((LAND.to - LAND.from) * fps);
const t1 = (LAND.plate1 - LAND.from).toFixed(2);
// part one: the landing, first plate from t1
const partA = `[0:v]fps=${fps},trim=end_frame=${landN},setpts=PTS-STARTPTS,${plate(0, `gte(t,${t1})`).join(',')}[a]`;
// part two: the held frame, teal ring keyed out over the category colour, all three plates
const partB =
  `[1:v]split[h][r];[r]crop=${RING.s}:${RING.s}:${RING.x}:${RING.y},format=rgba,colorkey=0x2EC4B6:0.22:0.08[k];` +
  `color=c=${takeCol}:s=${RING.s}x${RING.s},format=rgba[c];[c][k]overlay=shortest=1:format=rgb[ring];[h][ring]overlay=${RING.x}:${RING.y},` +
  `${[0, 1, 2].flatMap((i) => plate(i, '1')).join(',')},loop=loop=${HOLD.s * fps}:size=1,fps=${fps},setpts=N/${fps}/TB[b]`;
const out = join(ROOT, 'docs', 'mod-draft.gif');
// the held frame as a picture first, so the ring swap works on one still
const held = join(BUILD, 'gif-held.png');
execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(HOLD.at), '-i', VIDEO, '-frames:v', '1', held], { stdio: 'inherit' });
execFileSync(
  'ffmpeg',
  [
    ...['-v', 'error', '-y', '-ss', String(LAND.from), '-t', (LAND.to - LAND.from + 0.2).toFixed(2), '-i', VIDEO],
    ...['-i', held, '-filter_complex'],
    `${partA};${partB};[a][b]concat=n=2:v=1,scale=720:-1:flags=lanczos,split[x][y];[x]palettegen[p];[y][p]paletteuse`,
    ...['-loop', '0', out],
  ],
  { stdio: 'inherit' },
);
console.log(`${out}: draft ${DRAFT}, plates ${call.plates.map((p) => p && `${p.grade} ${scoreText(p.score)}`).join(' / ')}`);
