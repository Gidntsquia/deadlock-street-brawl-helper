import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rerollLines, tipLines } from '../../src/draft/core/plate-text.ts';
import type { Call, Reads } from '../../src/draft/core/types.ts';
import { ROOT, VERSION } from '../paths.ts';
import { namedResults, namedScore, type NamedResult } from '../train/named.ts';
import { esc, page, plateHtml, tipHtml } from './boxes-html.ts';
import { draftLists, factsOf, FRESH_EACH, marginOf, type Shown } from './judged-drafts.ts';
import { replayCall } from './replay.ts';

const LOOP = join(ROOT, 'plans', 'loop');
const OUT = join(ROOT, 'report', 'loop-end-0518.md');
const FRESH = join(ROOT, 'report', 'fresh-0518');
const BEFORE = join(ROOT, 'data', 'fresh-calls-before.json');

interface Before {
  version: string;
  calls: { key: string; call: string }[];
}
interface Row {
  round: string;
  cand: string;
  commit: string;
  score: string;
  verdict: string;
  fault: string;
  change: string;
}

export const setKey = (r: Reads): string => [r.hero, r.round, r.choice, r.rerolls, ...r.cards.map((c) => c.name + (c.enhanced ? '+' : ''))].join('|');

function rowsOf(): Row[] {
  const file = join(LOOP, 'results.tsv');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim() && !/^round\t/i.test(l))
    .map((l) => l.split('\t'))
    .map((c) => ({ round: c[0], cand: c[1], commit: c[2], score: c[3], verdict: c[4], fault: c[c.length - 2] ?? '', change: c[c.length - 1] ?? '' }));
}

function loopText(rows: Row[]): string[] {
  if (!rows.length) return ['The judged loop has no results yet.', ''];
  const out: string[] = [];
  for (const round of [...new Set(rows.map((r) => r.round))]) {
    out.push(`### Round ${round}`, '');
    for (const r of rows.filter((x) => x.round === round)) {
      const what = r.verdict === 'keep' ? 'kept' : r.verdict === 'discard' ? 'reverted' : r.verdict;
      out.push(
        `- Candidate ${r.cand} (${r.commit}), score ${r.score}, ${what}: ${r.change || 'the first attempt'}${r.fault ? `. Fault worked on: ${r.fault}` : ''}`,
      );
    }
    out.push('');
  }
  return out;
}

function reportText(named: NamedResult[]): string {
  const faults = join(LOOP, 'faults.md');
  const status = join(LOOP, 'status.txt');
  return [
    `# Named calls: ${namedScore(named)}`,
    '',
    ...named.map((r) => `- ${r.line}`),
    '',
    `Each named call is replayed under 10 seeds of the re-roll deals and passes only when every seed gives an accepted call. Version ${VERSION}.`,
    '',
    '## The judged loop, round by round',
    '',
    ...(existsSync(status) ? [readFileSync(status, 'utf8').trim(), ''] : []),
    ...loopText(rowsOf()),
    '## Faults left on the kept best',
    '',
    existsSync(faults) ? readFileSync(faults, 'utf8').trim() || 'None.' : 'None recorded.',
    '',
  ].join('\n');
}

function draftHtml(s: Shown, call: Call, was: string, title: string): string {
  const changed = was !== call.call;
  const cards = call.plates
    .map((p, k) => `<div class="card"><div class="name">${esc(p.name)}${p.enhanced ? ', enhanced' : ''}</div>${plateHtml(p, k)} ${tipHtml(tipLines(p))}</div>`)
    .join('');
  const box = rerollLines(call);
  const reroll = call.reroll
    ? `<div class="card"><div class="plate reroll"><b>RE-ROLL THIS SET</b></div> ${tipHtml(box)}</div>`
    : box.length
      ? `<div class="card">${tipHtml(box)}</div>`
      : '';
  return `<h2>${esc(title)}${changed ? ' (call changed)' : ''}</h2>
<p class="small">${esc(s.source)}. Re-rolls left: ${s.reads.rerolls ?? 'not known'}.</p>
<p>Call now: ${esc(call.call)}. Call of 0.5.17: ${esc(was)}. ${changed ? 'Changed.' : 'Same.'} Margin: ${esc(marginOf(call))}. What was done, ${esc(s.did)}.</p>
${cards}${reroll}`;
}

function freshPage(): void {
  const f = factsOf();
  const lists = draftLists(f.g);
  const hero = (id: number): string => f.full.heroes.find((h) => h.id === id)?.name ?? `hero ${id}`;
  const before = JSON.parse(readFileSync(BEFORE, 'utf8')) as Before;
  const was = new Map(before.calls.map((c) => [c.key, c.call]));
  const drawn = lists.fresh(FRESH_EACH).map((s) => {
    const call = replayCall(s.reads);
    const old = was.get(setKey(s.reads));
    if (!call || old === undefined) throw new Error(`no call or no ${before.version} call for ${setKey(s.reads)}`);
    return { s, call, old };
  });
  const ordered = [...drawn.filter((d) => d.old !== d.call.call), ...drawn.filter((d) => d.old === d.call.call)];
  const changed = drawn.filter((d) => d.old !== d.call.call).length;
  const body = `<h1>${VERSION} on ${drawn.length} drafts no judge saw</h1>
<p>The next ${FRESH_EACH} Infernus drafts of your logs and the next ${FRESH_EACH} Kelvin sets of high-elo replays after the ones the judges were shown. ${changed} of ${drawn.length} calls differ from 0.5.17 and come first.</p>
${ordered.map((d, k) => draftHtml(d.s, d.call, d.old, `${k + 1}. ${hero(d.s.reads.hero)}, round ${d.s.reads.round}, set ${d.s.reads.choice} of 3`)).join('\n')}`;
  mkdirSync(FRESH, { recursive: true });
  writeFileSync(join(FRESH, 'index.html'), page(`${VERSION} on fresh drafts`, body));
  console.log(`report/fresh-0518/index.html: ${drawn.length} drafts, ${changed} with a call that differs from ${before.version}`);
}

function main(): void {
  const named = namedResults();
  mkdirSync(join(ROOT, 'report'), { recursive: true });
  writeFileSync(OUT, reportText(named));
  console.log(`report/loop-end-0518.md: named calls ${namedScore(named)}`);
  if (named.every((r) => r.passed)) freshPage();
  else console.log('no fresh page: a named call is missed');
}

main();
