// npm run report [-- <console.log> [<out.md>]]: reads the game's console.log and writes PROBE2.md, one section per
// test group, every value the probe printed, `not seen` for a test that left no line.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CITADEL, ROOT, VERSION } from './lib.ts';
import { EVENTS, GROUPS, groupOf, matches } from './probe-tests.ts';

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
  const drafts = entries.filter((e) => e.test === 'draft');
  out.push(`${entries.length} probe values, ${new Set(entries.map((e) => e.test)).size} tests, ${drafts.length} drafts, first at ${entries[0].at || 'no clock'}, last at ${entries[entries.length - 1].at || 'no clock'}.`, '');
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
  out.push('## dump_panorama_events (console lines that name one of the 11 events)', '');
  if (dump.length) out.push('```', ...dump.slice(0, 200), '```');
  else out.push('not seen (the command was not run, or its output names none of the 11 events)');
  out.push('', CARRIED);
  return out.join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const log = process.argv[2] ?? process.env.SBP2_LOG ?? join(CITADEL, 'console.log');
  const dst = process.argv[3] ?? join(ROOT, 'PROBE2.md');
  const text = existsSync(log) ? readFileSync(log, 'utf8') : null;
  const md = report(text, log);
  writeFileSync(dst, md);
  const n = text === null ? 0 : parseLog(text).entries.length;
  console.log(text === null ? `${log} not found; ${dst} written: ${NO_LINES}` : n ? `${dst} written: ${n} probe values` : `${dst} written: ${NO_LINES}`);
}
