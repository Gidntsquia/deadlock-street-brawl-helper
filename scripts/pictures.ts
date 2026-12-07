// Side by side pictures, two per draft, cut from the OBS recording of the match:
//   report/pictures/draft-NN-mod.png  the recorded frame as the game showed it, with the mod's plates
//   report/pictures/draft-NN-app.png  the same frame with the app's plates drawn over it
// The app's plates come from the app's own engine on the logged reads, placed by the app's own
// `cardSquares` and `plateGeometry`. ffmpeg draws them: boxes for the plates and the veil (the app
// draws the veil and the take mark as circles).
//   npm run pictures -- [log] [--video "<file.mkv>"] [--offset <seconds>]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { plateGeometry } from '@app/src/brawl/draw';
import { cardSquares, rerollButtonRect } from '@app/src/brawl/recognise';
import { callFor, enhancedText, gradesOf, scoreText, type Call, type Reads } from '../src/draft/core.ts';
import { ROOT } from './lib.ts';
import { parseLog, type Line } from './report.ts';
import { fullData, fullInput, type FullData } from './slim.ts';

export const OBS_DIR = '/mnt/d/OBS Videos';
const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
const TEAL = '0x2ec4b6';
const BG = '0x101314';
const GREY = '0x8a9092';

/** Seconds since the year began for a log clock (`12/07 11:27:01`) or an OBS file name (`2026-12-07 11-06-31.mkv`). */
export function clock(text: string): number | null {
  const m = /(\d\d)[/-](\d\d) (\d\d)[:-](\d\d)[:-](\d\d)/.exec(text);
  if (!m) return null;
  const [mo, d, h, mi, s] = m.slice(1).map(Number);
  return Date.UTC(2001, mo - 1, d, h, mi, s) / 1000 - Date.UTC(2001, 0, 1) / 1000;
}

export interface Shot {
  n: number;
  /** Seconds into the recording. */
  t: number;
  reads: Reads;
}

/** One shot per draft (its last logged state), `offset` seconds after its log line. */
export function shots(lines: Line[], videoStart: number, offset: number): Shot[] {
  const by = new Map<string, Shot>();
  let load = 0;
  for (const l of lines) {
    if (l.kind === 'start') load++;
    if (l.kind !== 'draft' || !l.value) continue;
    const at = clock(l.at);
    if (at === null) continue;
    const v = l.value;
    const reads: Reads = { hero: v.hero, enemies: v.enemies ?? [], cards: v.cards ?? [], round: v.round, choice: v.choice, rerolls: v.rerolls ?? null, owned: v.owned ?? [] };
    const key = `${load}:${v.draft}`;
    const first = by.get(key);
    by.set(key, { n: 0, t: first ? first.t : at - videoStart + offset, reads });
  }
  return [...by.values()].filter((s) => s.t >= 0).map((s, i) => ({ ...s, n: i + 1 }));
}

const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, '').replace(/%/g, '\\%');

/** The ffmpeg filter that draws the app's plates for `call` on a `w`x`h` frame. */
export function appFilter(call: Call, w: number, h: number): string {
  const f: string[] = [];
  const text = (s: string, x: number, y: number, size: number, color: string): void =>
    void f.push(`drawtext=fontfile=${FONT}:text='${esc(s)}':x=${Math.round(x)}:y=${Math.round(y)}:fontsize=${size}:fontcolor=${color}`);
  cardSquares(w, h).forEach((sq, i) => {
    const p = call.plates[i];
    if (!p) return;
    const take = p.look === 'take';
    const label = scoreText(p.score) + (p.enhanced && p.score !== null ? ' ' + enhancedText(p.enhancedBonus) : '');
    const font = Math.max(14, Math.round(sq.edge * 0.2));
    const g = plateGeometry(sq.edge, sq.x + sq.edge / 2, sq.y, 1, 1, label.length * font * 0.62);
    if (p.look !== 'take' && p.look !== 'plain') f.push(`drawbox=x=${Math.round(sq.x)}:y=${Math.round(sq.y)}:w=${Math.round(sq.edge)}:h=${Math.round(sq.edge)}:color=black@0.35:t=fill`);
    f.push(`drawbox=x=${g.x}:y=${g.y}:w=${g.w}:h=${g.h}:color=${take ? TEAL : BG}:t=fill`);
    if (!take) f.push(`drawbox=x=${g.x}:y=${g.y}:w=${g.w}:h=${g.h}:color=${GREY}:t=1`);
    else f.push(`drawbox=x=${Math.round(sq.x) - 3}:y=${Math.round(sq.y) - 3}:w=${Math.round(sq.edge) + 6}:h=${Math.round(sq.edge) + 6}:color=${TEAL}:t=3`);
    const ty = g.y + (g.h - g.font) / 2;
    text(p.score === null ? '?' : p.grade, g.x + g.h * 0.3, ty, g.font, take ? BG : GREY);
    text(label, g.x + g.h + g.pad, ty, g.font, take ? BG : GREY);
  });
  if (call.reroll) {
    const b = rerollButtonRect(w, h);
    const r = { x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 };
    const sq = cardSquares(w, h)[1];
    const font = Math.max(14, Math.round(sq.edge * 0.2));
    const g = plateGeometry(sq.edge, r.x + r.w / 2, r.y, 1, 1, 'RE-ROLL'.length * font * 0.7 - font * 1.7);
    f.push(`drawbox=x=${Math.round(r.x) - 4}:y=${Math.round(r.y) - 4}:w=${Math.round(r.w) + 8}:h=${Math.round(r.h) + 8}:color=${TEAL}:t=4`);
    f.push(`drawbox=x=${g.x}:y=${g.y}:w=${g.w}:h=${g.h}:color=${TEAL}:t=fill`);
    text('RE-ROLL', g.x + g.pad, g.y + (g.h - g.font) / 2, g.font, BG);
  }
  return f.join(',') || 'null';
}

/** The newest recording that started before the first draft. */
export function findVideo(dir: string, firstDraft: number): string | null {
  if (!existsSync(dir)) return null;
  const ok = readdirSync(dir)
    .filter((f) => /\.(mkv|mp4)$/i.test(f) && clock(f) !== null && (clock(f) as number) <= firstDraft)
    .sort();
  return ok.length ? join(dir, ok[ok.length - 1]) : null;
}

let full: FullData | null = null;
export function appCall(reads: Reads): Call | null {
  full ??= fullData();
  const input = fullInput(full, reads.hero);
  return input ? callFor(input, gradesOf(full.tiers, input.items), reads) : null;
}

/** Writes the pictures; returns their paths. `call` is the app's engine. */
export function writePictures(logText: string, video: string, outDir: string, offset: number, call: (r: Reads) => Call | null = appCall): string[] {
  const start = clock(video.split('/').pop() as string);
  if (start === null) throw new Error(`the recording's name carries no start time: ${video}`);
  const size = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', video], { encoding: 'utf8' }).trim().split(',').map(Number);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const out: string[] = [];
  for (const s of shots(parseLog(logText), start, offset)) {
    const nn = String(s.n).padStart(2, '0');
    const grab = (file: string, vf: string): void => {
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', s.t.toFixed(2), '-i', video, '-frames:v', '1', '-vf', vf, file], { stdio: ['ignore', 'ignore', 'inherit'] });
      if (existsSync(file)) out.push(file);
    };
    grab(join(outDir, `draft-${nn}-mod.png`), 'null');
    const c = call(s.reads);
    grab(join(outDir, `draft-${nn}-app.png`), c ? appFilter(c, size[0], size[1]) : 'null');
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (name: string): string | undefined => {
    const i = args.indexOf(name);
    return i < 0 ? undefined : args.splice(i, 2)[1];
  };
  const video0 = flag('--video');
  const offset = Number(flag('--offset') ?? 1);
  const live = join(ROOT, 'logs', 'sbh-live.log');
  const kept = existsSync(join(ROOT, 'logs')) ? readdirSync(join(ROOT, 'logs')).filter((f) => /^console-.*\.log$/.test(f)).sort() : [];
  const log = args[0] ?? (existsSync(live) ? live : kept.length ? join(ROOT, 'logs', kept[kept.length - 1]) : '');
  if (!log || !existsSync(log)) {
    console.log('No log to read. Run npm run report first, or name a log.');
    process.exit(1);
  }
  const text = readFileSync(log, 'utf8');
  const first = parseLog(text).find((l) => l.kind === 'draft');
  const at = first ? clock(first.at) : null;
  if (at === null) {
    console.log(`No draft lines in ${log}: no pictures.`);
    process.exit(1);
  }
  const video = video0 ?? findVideo(OBS_DIR, at);
  if (!video || !existsSync(video)) {
    console.log(`No recording found that started before the first draft (looked in ${OBS_DIR}). Name it with --video.`);
    process.exit(1);
  }
  const files = writePictures(text, video, join(ROOT, 'report', 'pictures'), offset);
  console.log(`${files.length} pictures from ${video} in report/pictures/ (two per draft: -mod, -app)`);
}
