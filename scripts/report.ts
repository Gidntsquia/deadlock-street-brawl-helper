import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyse, type Analysis } from './report-analyse.ts';
import { highElo, NO_LINES, MAX_SCREENS, reportMd, screens } from './report-md.ts';
import { screensMd } from './report-drafts.ts';
import { type AppCall, type ImbueLookup } from './report-engine.ts';
import { parseLog, type Line } from './report-log.ts';
import { CITADEL, ROOT, etStamp } from './lib.ts';

export { callAs } from './report-engine.ts';
export { parseLog, type Line } from './report-log.ts';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function screenHtml(lines: string[], n: number, of: number): string {
  const rows = lines
    .map((l) => {
      const i = l.indexOf(': ');
      return i < 0 ? `<p class="one">${esc(l)}</p>` : `<p><span>${esc(l.slice(0, i))}</span>${esc(l.slice(i + 2))}</p>`;
    })
    .join('');
  return (
    '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>' +
    'html,body{margin:0;height:844px;overflow:hidden;background:#101314;color:#ece6da;font:22px/1.3 system-ui,sans-serif}' +
    'main{box-sizing:border-box;height:844px;padding:28px 22px}p{margin:0 0 20px}span{display:block;font-size:15px;color:#2ec4b6;text-transform:uppercase;letter-spacing:1px}' +
    '.one{font-size:26px}' +
    `</style></head><body><main data-screen="${n} of ${of}">${rows}</main></body></html>`
  );
}

function keepCopy(src: string, dir: string): { path: string; fresh: boolean } {
  mkdirSync(dir, { recursive: true });
  const data = readFileSync(src);
  const base = `console-${etStamp(statSync(src).mtime, true)}`;
  for (let i = 1; ; i++) {
    const path = join(dir, `${base}${i === 1 ? '' : `-${i}`}.log`);
    if (!existsSync(path)) {
      copyFileSync(src, path);
      return { path, fresh: true };
    }
    if (readFileSync(path).equals(data)) return { path, fresh: false };
  }
}

interface WriteOptions {
  text: string | null;
  source: string;
  outDir: string;
  mdPath: string;
  shoot: (base: string, html: string) => void;
  engine?: AppCall;
  lookup?: ImbueLookup;
}

function writeReport(o: WriteOptions): { a: Analysis; pngs: string[] } {
  const a = analyse(o.text === null ? [] : parseLog(o.text), o.engine, o.lookup);
  writeFileSync(o.mdPath, reportMd(a, o.source, `${etStamp(new Date())} ET`));
  mkdirSync(o.outDir, { recursive: true });
  const he = highElo();
  writeFileSync(join(o.outDir, 'high-elo-drafts.md'), screensMd(he.screens, he.date).join('\n'));
  for (const f of readdirSync(o.outDir)) if (/^screen-\d+/.test(f)) rmSync(join(o.outDir, f));
  const sc = screens(a);
  if (sc.length > MAX_SCREENS) throw new Error(`${sc.length} screens`);
  const pngs: string[] = [];
  sc.forEach((lines, i) => {
    const base = join(o.outDir, `screen-${String(i + 1).padStart(2, '0')}`);
    writeFileSync(`${base}.html`, screenHtml(lines, i + 1, sc.length));
    o.shoot(base, `${base}.html`);
    pngs.push(`${base}.png`);
  });
  return { a, pngs };
}

function phoneShot(base: string, html: string): void {
  const tool = join(homedir(), '.claude', 'local-tools', 'phone-shot.sh');
  execFileSync(tool, [base, 'html', html], { stdio: ['ignore', 'pipe', 'inherit'] });
  rmSync(`${base}.cuts.json`, { force: true });
}

export function chooseLog(log: string, live: string): string {
  const lines = (file: string): Line[] => (existsSync(file) ? parseLog(readFileSync(file, 'utf8')) : []);
  const a = lines(log);
  const b = lines(live);
  if (b.length <= a.length) return log;
  if (a.length && b[b.length - 1].at < a[0].at) return log;
  return live;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const given = process.argv[2];
  const logsDir = process.env.SBH_LOGS ?? join(ROOT, 'logs');
  const live = join(logsDir, 'sbh-live.log');
  let log = given ?? process.env.SBH_LOG ?? join(CITADEL, 'console.log');
  if (!given) {
    if (existsSync(log)) {
      const kept = keepCopy(log, logsDir);
      console.log(kept.fresh ? `raw log copied to ${kept.path}` : `raw log already kept as ${kept.path}`);
    }
    if (chooseLog(log, live) === live) {
      console.log(`reading the watcher's ${live}: it holds more mod lines than console.log (lines from before a restart)`);
      log = live;
    }
  }
  const text = existsSync(log) ? readFileSync(log, 'utf8') : null;
  const { a, pngs } = writeReport({
    text,
    source: log,
    outDir: process.env.SBH_REPORT_DIR ?? join(ROOT, 'report'),
    mdPath: process.env.SBH_OUT ?? join(ROOT, 'REPORT.md'),
    shoot: phoneShot,
  });
  console.log(a.lines ? screens(a)[0].join('; ') : NO_LINES);
  console.log(`REPORT.md written; ${pngs.length} screens: ${pngs.join(', ')}`);
}
