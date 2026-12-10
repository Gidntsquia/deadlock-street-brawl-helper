// Pictures cut from the OBS recording of the match:
//   report/pictures/draft-NN-mod.png  the recorded frame as the game showed it, with the mod's plates
//   report/pictures/draft-NN-app.png  the same frame with the app's plates drawn over it
//     one pair for every draft row the report counts (a draft's later redraws are rows too)
//   report/pictures/bar-round-N.png   the ability bar after round N's last draft: of the 40 seconds after it, the
//     frame with the most teal there (the pips show while Tab is held)
//   report/pictures/draft-NN-compare.png  the same frame twice, side by side: left the 0.4.0 look (teal plates and
//     ring), right the current look (game colours and font, the card to take ringed and its plate filled in the card's colour, the others dimmed)
//   report/pictures/imbue-NN-<item>.png  the frame of each imbue suggestion; -picker when the picker logged it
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
import { bonusText, callFor, enhancedText, gradesOf, scoreText, unpackFit, type Call, type Reads } from '../src/draft/core.ts';
import { CITADEL, ROOT, VERSION } from './lib.ts';
import { chooseLog, parseLog, type Line } from './report.ts';
import { fullData, fullInput, slimData, type FullData } from './slim.ts';

export const OBS_DIR = '/mnt/d/OBS Videos';
const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
const TEAL = '0x2ec4b6';
const BG = '0x101314';
const GREY = '0x8a9092';
/** 0.5.0: the game's colours (citadel_base_styles.css) and its oracle font from the install. */
const OFF_BLACK = '0x10130D';
const OFF_WHITE = '0xFFEFD7';
const GOLD = '0xFFD277';
const CATEGORY: Record<string, string> = { weapon: '0xEC9719', vitality: '0x7BBA1D', spirit: '0xCE90FF' };
const ORACLE = join(CITADEL, 'panorama', 'fonts', 'valveoracle-semibold.ttf');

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

/** One shot per draft line, the redraws too (every row the report counts), `offset` seconds after its log line. */
export function shots(lines: Line[], videoStart: number, offset: number): Shot[] {
  const out: Shot[] = [];
  for (const l of lines) {
    if (l.kind !== 'draft' || !l.value || typeof l.value !== 'object') continue;
    const at = clock(l.at);
    const v = l.value;
    const reads: Reads = {
      hero: v.hero,
      enemies: v.enemies ?? [],
      cards: v.cards ?? [],
      round: v.round,
      choice: v.choice,
      rerolls: v.rerolls ?? null,
      owned: v.owned ?? [],
    };
    // a line with no clock, or from before the recording, still gets its pair: the recording's first frame
    out.push({ n: out.length + 1, t: at === null ? 0 : Math.max(0, at - videoStart + offset), reads });
  }
  return out;
}

/** Seconds into the recording of each round's last draft line. */
export function roundEnds(lines: Line[], videoStart: number): { round: number; t: number }[] {
  const by = new Map<number, number>();
  for (const l of lines) {
    if ((l.kind !== 'draft' && l.kind !== 'pick') || !l.value || !(l.value.round >= 1)) continue;
    const at = clock(l.at);
    if (at !== null) by.set(l.value.round, Math.max(0, at - videoStart));
  }
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([round, t]) => ({ round, t }));
}

export interface ImbueShot {
  n: number;
  t: number;
  item: string;
  picker: boolean;
}
/** One shot per imbue suggestion line, and one per picker line. */
export function imbueShots(lines: Line[], videoStart: number, offset: number): ImbueShot[] {
  const out: ImbueShot[] = [];
  for (const l of lines) {
    if (l.kind !== 'imbue' || !l.value || !l.value.item) continue;
    const at = clock(l.at);
    out.push({ n: out.length + 1, t: at === null ? 0 : Math.max(0, at - videoStart + offset), item: String(l.value.item), picker: !!l.value.picker });
  }
  return out;
}

/** The ability bar's part of the frame: the lower middle, where the pips show while Tab is held. */
export const barCrop = (w: number, h: number): { x: number; y: number; w: number; h: number } => ({
  x: Math.round(w * 0.25),
  y: Math.round(h * 0.5),
  w: Math.round(w * 0.5),
  h: Math.round(h * 0.5),
});
const BAR_SCAN_S = 40;
/** Teal (#2ec4b6, within 45 per channel) pixels in each second's bar crop from `t` on; [] when ffmpeg gives nothing. */
export function tealPerSecond(video: string, t: number, w: number, h: number): number[] {
  const c = barCrop(w, h);
  const sw = 160;
  const sh = Math.max(2, Math.round((sw * c.h) / c.w / 2) * 2);
  let raw: Buffer;
  try {
    raw = execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-ss',
        t.toFixed(2),
        '-t',
        String(BAR_SCAN_S),
        '-i',
        video,
        '-vf',
        `fps=1,crop=${c.w}:${c.h}:${c.x}:${c.y},scale=${sw}:${sh}`,
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-',
      ],
      { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] },
    );
  } catch (e) {
    return [];
  }
  const size = sw * sh * 3;
  const out: number[] = [];
  for (let f = 0; (f + 1) * size <= raw.length; f++) {
    let n = 0;
    for (let i = f * size; i < (f + 1) * size; i += 3)
      if (Math.abs(raw[i] - 0x2e) < 45 && Math.abs(raw[i + 1] - 0xc4) < 45 && Math.abs(raw[i + 2] - 0xb6) < 45) n++;
    out.push(n);
  }
  return out;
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
    const label =
      scoreText(p.score) +
      (p.enhanced && p.score !== null ? ' ' + enhancedText(p.enhancedBonus) : '') +
      (p.bonus !== null && p.score !== null ? ' ' + bonusText(p.bonus, p.bonusCounted) : '');
    const font = Math.max(14, Math.round(sq.edge * 0.2));
    const g = plateGeometry(sq.edge, sq.x + sq.edge / 2, sq.y, 1, 1, label.length * font * 0.62);
    if (p.look !== 'take' && p.look !== 'plain')
      f.push(`drawbox=x=${Math.round(sq.x)}:y=${Math.round(sq.y)}:w=${Math.round(sq.edge)}:h=${Math.round(sq.edge)}:color=black@0.35:t=fill`);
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

/** The ffmpeg filter that draws the 0.5.0 look for `call`: `slots` gives each card's category (weapon, vitality, spirit). */
/** `at`: seconds into the clip each card's drawing starts, for the README GIF (fades in over 0.3 s like the mod). */
export function newFilter(call: Call, w: number, h: number, slots: string[], at?: number[]): string {
  const all: string[] = [];
  let f: string[] = [];
  const font = existsSync(ORACLE) ? ORACLE : FONT;
  const text = (s: string, x: number, y: number, size: number, color: string): void =>
    void f.push(`drawtext=fontfile=${font}:text='${esc(s.toUpperCase())}':x=${Math.round(x)}:y=${Math.round(y)}:fontsize=${size}:fontcolor=${color}`);
  cardSquares(w, h).forEach((sq, i) => {
    const p = call.plates[i];
    if (!p) return;
    f = [];
    const take = p.look === 'take';
    const col = CATEGORY[slots[i]] ?? OFF_WHITE;
    const label =
      scoreText(p.score) +
      (p.enhanced && p.score !== null ? ' ' + enhancedText(p.enhancedBonus) : '') +
      (p.bonus !== null && p.score !== null ? ' ' + bonusText(p.bonus, p.bonusCounted) : '');
    const fs = Math.max(14, Math.round(sq.edge * 0.2));
    const g = plateGeometry(sq.edge, sq.x + sq.edge / 2, sq.y, 1, 1, label.length * fs * 0.62);
    const x = Math.round(sq.x);
    const y = Math.round(sq.y);
    const e = Math.round(sq.edge);
    if (p.look === 'other') f.push(`drawbox=x=${x}:y=${y}:w=${e}:h=${e}:color=${OFF_BLACK}@0.7:t=fill`);
    // the glow: rings of the card's colour fading outwards, no hard ring
    if (take)
      for (let k = 1; k <= 6; k++)
        f.push(`drawbox=x=${x - 4 * k}:y=${y - 4 * k}:w=${e + 8 * k}:h=${e + 8 * k}:color=${col}@${(0.5 - k * 0.07).toFixed(2)}:t=4`);
    // 0.5.2: a solid ring inside the light, and the advised plate filled with the card's colour
    if (take) f.push(`drawbox=x=${x - 5}:y=${y - 5}:w=${e + 10}:h=${e + 10}:color=${col}:t=5`);
    const gx = g.x;
    f.push(`drawbox=x=${gx}:y=${g.y}:w=${g.w}:h=${g.h}:color=${take ? col : OFF_BLACK + '@0.9'}:t=fill`);
    f.push(`drawbox=x=${gx}:y=${g.y}:w=${g.w}:h=${g.h}:color=${take ? OFF_WHITE : OFF_WHITE + '@0.2'}:t=${take ? 2 : 1}`);
    const ty = g.y + (g.h - g.font) / 2;
    const ink = take ? OFF_BLACK : `${OFF_WHITE}@${p.look === 'other' ? '0.45' : '0.67'}`;
    text(p.score === null ? '?' : p.grade, gx + g.h * 0.3, ty, g.font, ink);
    text(label, gx + g.h + g.pad, ty, g.font, ink);
    all.push(...(at ? f.map((d) => `${d}:enable='gte(t,${at[i].toFixed(2)})'`) : f));
  });
  f = all;
  if (call.reroll) {
    const b = rerollButtonRect(w, h);
    const r = { x: Math.round(b.x0), y: Math.round(b.y0), w: Math.round(b.x1 - b.x0), h: Math.round(b.y1 - b.y0) };
    const sq = cardSquares(w, h)[1];
    const fs = Math.max(14, Math.round(sq.edge * 0.2));
    // 0.5.2: a thick gold frame on the button and a filled gold plate half as tall again
    const big = Math.round(fs * 1.5);
    const g = plateGeometry(sq.edge, r.x + r.w / 2, r.y, 1, 1, 'RE-ROLL THIS SET'.length * big * 0.7 - fs * 1.7);
    const gh = Math.round(g.h * 1.3);
    const gy = g.y - (gh - g.h) - 4;
    for (let k = 1; k <= 5; k++)
      f.push(`drawbox=x=${r.x - 5 - 3 * k}:y=${r.y - 5 - 3 * k}:w=${r.w + 10 + 6 * k}:h=${r.h + 10 + 6 * k}:color=${GOLD}@${(0.6 - k * 0.1).toFixed(2)}:t=3`);
    f.push(`drawbox=x=${r.x - 5}:y=${r.y - 5}:w=${r.w + 10}:h=${r.h + 10}:color=${GOLD}:t=5`);
    f.push(`drawbox=x=${g.x}:y=${gy}:w=${g.w}:h=${gh}:color=${GOLD}:t=fill`);
    f.push(`drawbox=x=${g.x}:y=${gy}:w=${g.w}:h=${gh}:color=${OFF_WHITE}:t=2`);
    text('RE-ROLL THIS SET', g.x + g.pad, gy + (gh - Math.round(g.font * 1.3)) / 2, Math.round(g.font * 1.3), OFF_BLACK);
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
let slim: ReturnType<typeof slimData> | null = null;
export function appCall(reads: Reads): Call | null {
  full ??= fullData();
  const input = fullInput(full, reads.hero);
  // as the game runs it: with the build-fit model and the item pictures
  slim ??= slimData(full);
  return input
    ? callFor(input, gradesOf(full.tiers, input.items), reads, { model: slim.model, images: slim.images, fitted: slim.fitted ? unpackFit(slim.fitted) : null })
    : null;
}
/** Each card's category for the glow colour, from the item's slot type. */
export function slotsOf(reads: Reads): string[] {
  full ??= fullData();
  return reads.cards.map((c) => String((full!.items.find((i) => i.name === c.name) as any)?.item_slot_type ?? ''));
}

/** Writes the pictures; returns their paths. `call` is the app's engine. */
export function writePictures(logText: string, video: string, outDir: string, offset: number, call: (r: Reads) => Call | null = appCall): string[] {
  const start = clock(video.split('/').pop() as string);
  if (start === null) throw new Error(`the recording's name carries no start time: ${video}`);
  const size = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', video], {
    encoding: 'utf8',
  })
    .trim()
    .split(',')
    .map(Number);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const length =
    Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video], { encoding: 'utf8' }).trim()) || 0;
  const out: string[] = [];
  const lines = parseLog(logText);
  const grab = (t: number, file: string, vf: string): void => {
    // a time past the end of the recording gives its last frame
    const at = length ? Math.min(t, Math.max(0, length - 0.2)) : t;
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', at.toFixed(2), '-i', video, '-frames:v', '1', '-vf', vf, file], {
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    if (existsSync(file)) out.push(file);
  };
  for (const s of shots(lines, start, offset)) {
    const nn = String(s.n).padStart(2, '0');
    grab(s.t, join(outDir, `draft-${nn}-mod.png`), 'null');
    const c = call(s.reads);
    grab(s.t, join(outDir, `draft-${nn}-app.png`), c ? appFilter(c, size[0], size[1]) : 'null');
    if (c)
      grab(
        s.t,
        join(outDir, `draft-${nn}-compare.png`),
        `split[a][b];[a]${appFilter(c, size[0], size[1])},drawtext=fontfile=${FONT}:text='0.4.0':x=20:y=20:fontsize=48:fontcolor=white[l];[b]${newFilter(c, size[0], size[1], slotsOf(s.reads))},drawtext=fontfile=${FONT}:text='${VERSION}':x=20:y=20:fontsize=48:fontcolor=white[r];[l][r]hstack`,
      );
  }
  const bar = barCrop(size[0], size[1]);
  for (const r of roundEnds(lines, start)) {
    const teal = tealPerSecond(video, r.t, size[0], size[1]);
    const best = teal.reduce((k, n, i) => (n > teal[k] ? i : k), 0);
    // no teal anywhere: three seconds after the round's last draft line
    const t = teal.length && teal[best] > 0 ? r.t + best : r.t + 3;
    grab(t, join(outDir, `bar-round-${r.round}.png`), `crop=${bar.w}:${bar.h}:${bar.x}:${bar.y}`);
  }
  for (const s of imbueShots(lines, start, offset)) {
    const slug = s.item
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    grab(s.t, join(outDir, `imbue-${String(s.n).padStart(2, '0')}-${slug}${s.picker ? '-picker' : ''}.png`), 'null');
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
  const kept = existsSync(join(ROOT, 'logs'))
    ? readdirSync(join(ROOT, 'logs'))
        .filter((f) => /^console-.*\.log$/.test(f))
        .sort()
    : [];
  // the same log npm run report reads
  const game = join(CITADEL, 'console.log');
  const base = existsSync(game) ? game : kept.length ? join(ROOT, 'logs', kept[kept.length - 1]) : '';
  const log = args[0] ?? (base ? chooseLog(base, live) : existsSync(live) ? live : '');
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
  const n = (re: RegExp): number => files.filter((f) => re.test(f)).length;
  console.log(
    `${files.length} pictures from ${video} in report/pictures/: ${n(/draft-\d+-mod/)} draft pairs (-mod, -app), ${n(/bar-round/)} ability bar, ${n(/imbue-/)} imbue`,
  );
}
