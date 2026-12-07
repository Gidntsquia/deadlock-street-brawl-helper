// npm run log:watch [-- <console.log> [<out.log>]]: follows the game's console.log while the game runs and appends
// every probe line to logs/sbp2-live.log. The game writes console.log afresh at each start; the copy here is not lost.
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CITADEL, ROOT, etStamp } from './lib.ts';
import { EVENTS } from './probe-tests.ts';

export const LIVE_LOG = join(ROOT, 'logs', 'sbp2-live.log');
const HEAD_BYTES = 64;
const CHUNK = 4 * 1024 * 1024;

/** A line the watcher keeps: a probe line, any Panorama script line, or a line naming one of the 11 events. */
export function keeps(line: string): boolean {
  return line.includes('SBP2 ') || line.includes('[PanoramaScript]') || EVENTS.some((e) => line.includes(e));
}

interface State {
  /** Bytes of the source already handled (always the end of a whole line). */
  offset: number;
  /** The first bytes of the source, hex: a different start means the game wrote a new file. */
  head: string;
}

/** Follows one file by polling. Each `poll` copies the new whole lines worth keeping; a file that was cut short or replaced starts a new section. */
export class LogFollower {
  private state: State | null = null;
  /** Lines kept since this follower was made. */
  kept = 0;
  sections = 0;
  private readonly src: string;
  private readonly dst: string;
  private readonly statePath: string;
  /** Every line of the source, kept or not: after a crash the game's last lines are here even once the game has started again. */
  readonly raw: string;
  private readonly now: () => Date;

  constructor(src: string, dst: string, now: () => Date = () => new Date()) {
    this.src = src;
    this.dst = dst;
    this.statePath = dst.replace(/\.log$/, '') + '.state.json';
    this.now = now;
    this.raw = dst.replace(/\.log$/, '') + '-raw.log';
    mkdirSync(dirname(dst), { recursive: true });
    try {
      const s = JSON.parse(readFileSync(this.statePath, 'utf8')) as State;
      if (typeof s.offset === 'number' && typeof s.head === 'string' && existsSync(dst)) this.state = s;
    } catch {
      /* first run: no state */
    }
  }

  private header(why: string): void {
    this.sections++;
    const line = `==== ${etStamp(this.now())} ET: ${why} (${this.src}) ====\n`;
    appendFileSync(this.dst, line);
    appendFileSync(this.raw, line);
  }

  /** Copies what is new. Returns the number of lines kept by this call. */
  poll(): number {
    let size: number;
    try {
      size = statSync(this.src).size;
    } catch {
      return 0; // the game is not running yet, or the drive is not there: try again next time
    }
    let fd: number;
    try {
      fd = openSync(this.src, 'r');
    } catch {
      return 0;
    }
    try {
      const headBuf = Buffer.alloc(Math.min(HEAD_BYTES, size));
      readSync(fd, headBuf, 0, headBuf.length, 0);
      const head = headBuf.toString('hex');
      if (!this.state) {
        this.state = { offset: 0, head };
        this.header('watching started');
      } else if (size < this.state.offset || !head.startsWith(this.state.head.slice(0, head.length)) || (this.state.head.length > head.length && size >= HEAD_BYTES)) {
        this.state = { offset: 0, head };
        this.header('new section, console.log was cut short or written afresh (the game started again)');
      } else if (head.length > this.state.head.length) this.state.head = head;
      let added = 0;
      while (this.state.offset < size) {
        const buf = Buffer.alloc(Math.min(CHUNK, size - this.state.offset));
        const got = readSync(fd, buf, 0, buf.length, this.state.offset);
        if (got <= 0) break;
        const end = buf.lastIndexOf(0x0a, got - 1);
        if (end < 0) {
          if (got < CHUNK) break; // half a line: wait for the rest
          this.state.offset += got; // one line longer than a chunk: not a probe line
          continue;
        }
        const all = buf
          .subarray(0, end)
          .toString('utf8')
          .split('\n')
          .map((l) => l.replace(/\r$/, '').replace(/^﻿/, ''));
        appendFileSync(this.raw, all.join('\n') + '\n');
        const lines = all.filter(keeps);
        if (lines.length) appendFileSync(this.dst, lines.join('\n') + '\n');
        added += lines.length;
        this.state.offset += end + 1;
      }
      this.kept += added;
      writeFileSync(this.statePath, JSON.stringify(this.state));
      return added;
    } finally {
      closeSync(fd);
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const src = process.argv[2] ?? process.env.SBP2_LOG ?? join(CITADEL, 'console.log');
  const dst = process.argv[3] ?? LIVE_LOG;
  const f = new LogFollower(src, dst);
  const clock = (): string => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date());
  console.log(`watching ${src}`);
  console.log(`probe lines go to ${dst}, every line to ${f.raw}; checked once a second; Ctrl+C stops`);
  let told = -1;
  let toldAt = 0;
  const once = (): void => {
    const sections = f.sections;
    try {
      f.poll();
    } catch (e) {
      console.log(`${clock()} ET: could not read (${e instanceof Error ? e.message : String(e)}); trying again`);
    }
    if (f.sections !== sections && sections > 0) console.log(`${clock()} ET: console.log was written afresh, new section`);
    if (f.kept !== told && Date.now() - toldAt >= 10_000) {
      told = f.kept;
      toldAt = Date.now();
      console.log(`${clock()} ET: ${f.kept} lines kept`);
    }
  };
  once();
  const timer = setInterval(once, 1000);
  process.on('SIGINT', () => {
    clearInterval(timer);
    once();
    console.log(`\nstopped: ${f.kept} lines kept in ${dst}`);
    process.exit(0);
  });
}
