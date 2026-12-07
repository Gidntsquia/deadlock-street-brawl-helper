// npm run report [-- <console.log> [<out.md>]]: keeps a dated copy of the game's console.log, then writes PROBE2.md
// from it: one section per test group, every value the probe printed, `not seen` for a test that left no line, and
// one table per draft. With no probe line in console.log it reads the watcher's logs/sbp2-live.log.
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CITADEL, ROOT, VERSION, etStamp } from './lib.ts';
import { EVENTS, GROUPS, LOG_TESTS, groupOf, matches, snapOf } from './probe-tests.ts';

export const NO_LINES = 'no probe lines in console.log; read the recording';

/** The answers the user gave for the advice mod, carried from the probe plan's Ask. Not built by the probe. */
export const CARRIED = `## Carried to the advice-mod plan (the user's answers, not built here)

- Scope: "Full draft advice mod"
- Hero: "OPtion 2; we should show an error if we can't read it, which is something I'd have to fix then."; reading confirmed: "Yes, error line, no plates"; "I don't believe that there is no way to read the player's hero; we can read the enemy and teammates heroes just fine."
- Plate: "Tier letter and Score", "Enhanced +n cell", "Grey veil on the others", "Score breakdown on hover"
- Proof: "Same call as the app's engine", "Side by side in a match", "My recorded video", "Plates within 400 ms"; "Side by side pictures"; reading confirmed: "Yes, two pictures per draft"
- Publishing: "Local, upload package ready"
`;

export interface Entry {
  test: string;
  /** Clock text of the log line (`12/06 21:27:01`), '' when the line has none. */
  at: string;
  value: string;
  /** False when a chunk of the value never arrived. */
  whole: boolean;
}

/** The probe's lines, long values joined back from their chunks. */
export function parseLog(text: string): { entries: Entry[]; dump: string[] } {
  const entries: Entry[] = [];
  const dump: string[] = [];
  const open = new Map<string, { at: string; of: number; parts: string[] }>();
  const close = (test: string): void => {
    const o = open.get(test);
    if (!o) return;
    open.delete(test);
    entries.push({ test, at: o.at, value: o.parts.join(''), whole: o.parts.length === o.of });
  };
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = /SBP2 (\S+) (\d+)\/(\d+): (.*)$/.exec(raw);
    if (!m) {
      if (!raw.includes('SBP2') && EVENTS.some((e) => raw.includes(e))) dump.push(raw.trim());
      continue;
    }
    const [, test, nText, ofText, value] = m;
    const n = Number(nText);
    const of = Number(ofText);
    const at = /^(\d\d\/\d\d \d\d:\d\d:\d\d)/.exec(raw)?.[1] ?? '';
    const o = open.get(test);
    if (n === 1 || !o || o.of !== of || o.parts.length !== n - 1) {
      close(test);
      open.set(test, { at, of, parts: n === 1 ? [value] : [] });
    } else o.parts.push(value);
    if (open.get(test)?.parts.length === of) close(test);
  }
  for (const test of [...open.keys()]) close(test);
  return { entries, dump };
}

/** Copies the raw log to `<dir>/console-<yyyy-mm-dd-hhmm>.log` (ET, the time the game last wrote it). An older copy is never written over. */
export function keepCopy(src: string, dir: string): { path: string; fresh: boolean } {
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

export interface DraftRow {
  test: string;
  value: string;
  mark: 'new' | 'changed' | 'same';
}
export interface DraftTable {
  /** Which load of the probe script (a new HUD loads it again and its draft count starts over). */
  load: number;
  draft: number;
  at: string;
  line: string;
  /** `snapshot`: the probe printed these values at the draft. `rebuilt`: worked out from the plain lines (a log with no snapshot). */
  from: 'snapshot' | 'rebuilt';
  note: string;
  rows: DraftRow[];
}

const isLogTest = (test: string): boolean => LOG_TESTS.some((p) => matches(p, test));
const groupIndex = (test: string): number => {
  const i = GROUPS.findIndex((g) => g.tests.some((t) => matches(t, test)));
  return i < 0 ? GROUPS.length : i;
};

/** One table per draft: every test's value at that draft, marked against the draft before. */
export function draftTables(entries: Entry[]): DraftTable[] {
  const out: DraftTable[] = [];
  let load = 0;
  let state = new Map<string, string>();
  let counts = new Map<string, number>();
  let open: { table: DraftTable; snap: Map<string, string> } | null = null;
  let before: Map<string, string> | null = null;
  const close = (): void => {
    if (!open) return;
    const values = open.snap.size ? open.snap : new Map(state);
    open.table.from = open.snap.size ? 'snapshot' : 'rebuilt';
    const names = [...values.keys()].map((t, i) => ({ t, i })).sort((a, b) => groupIndex(a.t) - groupIndex(b.t) || a.i - b.i);
    for (const { t } of names) {
      const value = values.get(t)!;
      const old = before?.get(t);
      open.table.rows.push({ test: t, value, mark: old === undefined ? 'new' : old === value ? 'same' : 'changed' });
    }
    before = values;
    out.push(open.table);
    open = null;
  };
  for (const e of entries) {
    const s = snapOf(e.test);
    if (s) {
      if (open && open.table.draft === s.draft) {
        if (s.test) open.snap.set(s.test, e.value);
        else open.table.note = e.value;
      }
      continue;
    }
    if (e.test === 'script') {
      close();
      load++;
      state = new Map();
      counts = new Map();
      before = null;
    }
    if (e.test === 'draft') {
      close();
      open = { table: { load: Math.max(1, load), draft: Number(/^#(\d+)/.exec(e.value)?.[1] ?? out.length + 1), at: e.at, line: e.value, from: 'rebuilt', note: '', rows: [] }, snap: new Map() };
    }
    counts.set(e.test, (counts.get(e.test) ?? 0) + 1);
    state.set(e.test, isLogTest(e.test) ? `${counts.get(e.test)} lines so far; last: ${e.value}` : e.value);
  }
  close();
  return out;
}

const SAME_MAX = 160;

const cell = (s: string): string => s.replace(/\|/g, '\\|').replace(/[<>]/g, (c) => (c === '<' ? '&lt;' : '&gt;'));

/** Whether every right-card line (R11) was printed while the round label read round 1. */
export function rightCardRounds(entries: Entry[]): { lines: number; outside: Entry[] } {
  const click = entries.filter((e) => /^click\.(over|activate|listener|setup|result)$/.test(e.test) && !e.value.includes('not set up'));
  return { lines: click.length, outside: click.filter((e) => !/\bround=1\b/.test(e.value)) };
}

export function report(logText: string | null, source: string): string {
  const head = `# SB probe ${VERSION}: what the match printed\n\nSource: \`${source}\`\n\n`;
  const parsed = logText === null ? { entries: [], dump: [] } : parseLog(logText);
  if (!parsed.entries.length) return `${head}${NO_LINES}\n\n${CARRIED}`;
  const { entries, dump } = parsed;
  const out: string[] = [head.trimEnd(), ''];
  const all = entries.length;
  const snapLines = entries.filter((e) => snapOf(e.test)).length;
  const tables = draftTables(entries);
  const plain = entries.filter((e) => !snapOf(e.test));
  const builds = [...new Set(plain.filter((e) => e.test === 'script').map((e) => /build ([^,]+),/.exec(e.value)?.[1] ?? 'a build with no stamp'))];
  return reportBody(out, plain, dump, tables, all, snapLines, builds);
}

function reportBody(out: string[], entries: Entry[], dump: string[], tables: DraftTable[], all: number, snapLines: number, builds: string[]): string {
  const drafts = entries.filter((e) => e.test === 'draft');
  out.push(`Build: ${builds.join('; ') || 'no script line'}. Per-draft snapshot lines: ${snapLines}.`, '');
  out.push(`${all - snapLines} probe values, ${new Set(entries.map((e) => e.test)).size} tests, ${drafts.length} drafts, first at ${entries[0].at || 'no clock'}, last at ${entries[entries.length - 1].at || 'no clock'}.`, '');
  const rc = rightCardRounds(entries);
  out.push(
    rc.lines
      ? `Right card (R11): ${rc.lines} lines, ${rc.outside.length === 0 ? 'all in round 1' : `${rc.outside.length} NOT in round 1`}.`
      : 'Right card (R11): no lines.',
    '',
  );
  for (const g of GROUPS) {
    out.push(`## ${g.title} (${g.req})`, '', '| test | at | value |', '| --- | --- | --- |');
    for (const pattern of g.tests) {
      const names = [...new Set(entries.filter((e) => matches(pattern, e.test)).map((e) => e.test))];
      if (!names.length) {
        out.push(`| \`${pattern}\` |  | not seen |`);
        continue;
      }
      for (const name of names) {
        for (const e of entries.filter((x) => x.test === name)) out.push(`| \`${name}\` | ${e.at} | ${cell(e.value)}${e.whole ? '' : ' (a part of this value is missing from the log)'} |`);
      }
    }
    out.push('');
  }
  const other = [...new Set(entries.filter((e) => !groupOf(e.test)).map((e) => e.test))];
  if (other.length) {
    out.push('## other lines', '', '| test | at | value |', '| --- | --- | --- |');
    for (const e of entries.filter((x) => other.includes(x.test))) out.push(`| \`${e.test}\` | ${e.at} | ${cell(e.value)} |`);
    out.push('');
  }
  out.push('## per draft', '');
  if (!tables.length) out.push('no draft line in the log', '');
  const loads = new Set(tables.map((t) => t.load)).size;
  for (const t of tables) {
    const n = (m: DraftRow['mark']): number => t.rows.filter((r) => r.mark === m).length;
    out.push(`### ${loads > 1 ? `load ${t.load}, ` : ''}draft ${t.draft}${t.at ? ` at ${t.at}` : ''}`, '');
    out.push(`\`${t.line.replace(/\`/g, "'")}\``, '');
    out.push(
      t.from === 'snapshot'
        ? `Snapshot printed by the probe: ${t.note || 'its closing line is missing, so the list may be cut short'}.`
        : 'No snapshot lines for this draft: the table is rebuilt from the plain lines printed up to the next draft.',
      `${t.rows.length} tests: ${n('new')} new, ${n('changed')} changed, ${n('same')} same as the draft before.`,
      '',
      '| test | change | value |',
      '| --- | --- | --- |',
    );
    for (const r of t.rows) {
      const v = r.mark === 'same' && r.value.length > SAME_MAX ? `${r.value.slice(0, SAME_MAX)} ... (${r.value.length} characters, same as the draft before)` : r.value;
      out.push(`| \`${r.test}\` | ${r.mark === 'same' ? 'same' : `**${r.mark}**`} | ${cell(v)} |`);
    }
    out.push('');
  }
  out.push('## dump_panorama_events (console lines that name one of the 11 events)', '');
  if (dump.length) out.push('```', ...dump.slice(0, 200), '```');
  else out.push('not seen (the command was not run, or its output names none of the 11 events)');
  out.push('', CARRIED);
  return out.join('\n');
}

const count = (file: string): number => (existsSync(file) ? parseLog(readFileSync(file, 'utf8')).entries.length : 0);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const given = process.argv[2];
  const dst = process.argv[3] ?? process.env.SBP2_OUT ?? join(ROOT, 'PROBE2.md');
  const logsDir = process.env.SBP2_LOGS ?? join(ROOT, 'logs');
  const live = join(logsDir, 'sbp2-live.log');
  let log = given ?? process.env.SBP2_LOG ?? join(CITADEL, 'console.log');
  const notes: string[] = [];
  if (!given) {
    // The raw log first: the game writes console.log afresh at its next start.
    if (existsSync(log)) {
      const kept = keepCopy(log, logsDir);
      notes.push(kept.fresh ? `raw log copied to ${kept.path}` : `raw log already kept as ${kept.path}`);
    }
    const inLog = count(log);
    const inLive = count(live);
    if (!inLog && inLive) {
      notes.push(`console.log has no probe line; reading the watcher's ${live}`);
      log = live;
    } else if (inLive > inLog) notes.push(`${live} holds ${inLive - inLog} more probe values (earlier game starts): npm run report -- "${live}" reads them`);
  }
  const text = existsSync(log) ? readFileSync(log, 'utf8') : null;
  const md = report(text, log);
  writeFileSync(dst, md);
  const n = text === null ? 0 : parseLog(text).entries.length;
  for (const l of notes) console.log(l);
  console.log(text === null ? `${log} not found; ${dst} written: ${NO_LINES}` : n ? `${dst} written: ${n} probe values` : `${dst} written: ${NO_LINES}`);
}
