import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GOOD_SIGNS } from '../../src/draft/core/win-table.ts';
import { ROOT, VERSION } from '../paths.ts';
import { namedResults, namedScore, type NamedResult } from '../train/named.ts';
import { savedChoices } from './choices.ts';
import { freshPage } from './fresh-page.ts';
import { parseLog } from './log.ts';
import { replayCall } from './replay.ts';

const LOOP = join(ROOT, 'plans', 'loop');
const HELD = join(LOOP, 'held.txt');
const PROOF = join(ROOT, 'report', 'calls-proof.md');
const LOGS = join(ROOT, 'logs');
const OUT = `loop-end-${VERSION.split('.').join('')}.md`;
const AGREEMENT = '## Re-roll agreement';
const INTRO =
  'Win value: the gain in round-win chance over the rounds left. Pick value: how strongly strong players keep the card, against the most kept card of the set. The take is the card with the highest pick value among those not behind on win value. The call is a re-roll when a fresh set is expected to bring a more kept card by more than the keep value, never when the best card is ++ or +++, and on any gain above 0 when no card is ++ or +++.';

function tableOf(file: string): Record<string, string>[] {
  if (!existsSync(file)) return [];
  const [head, ...rows] = readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => l.split('\t'));
  return rows.map((c) => Object.fromEntries(head.map((h, k) => [h, c[k] ?? ''])));
}

function missedAt(commit: string): string[] {
  const file = join(LOOP, 'tries', `${commit}.txt`);
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.startsWith('miss  '))
    .map((l) => l.slice('miss  '.length).split(':')[0]);
}

function loopText(rows: Record<string, string>[]): string[] {
  if (!rows.length) return ['The loop has no results yet.', ''];
  const out: string[] = [];
  for (const round of [...new Set(rows.map((r) => r.round))]) {
    out.push(round === '0' ? '### The first attempt' : `### Round ${round}`, '');
    for (const r of rows.filter((x) => x.round === round)) {
      const what = r.verdict === 'keep' ? 'kept' : r.verdict === 'discard' ? 'reverted' : r.verdict;
      const change = r.change && r.change !== '-' ? r.change : r.fault;
      const missed = missedAt(r.commit);
      out.push(
        `- ${round === '0' ? 'Baseline' : `Candidate ${r.cand}`} (${r.commit}), misses ${r.score}, ${what}: ${change}${missed.length ? `. Missed: ${missed.join('; ')}` : ''}`,
      );
    }
    out.push('');
  }
  return out;
}

function heldText(): string[] {
  if (!existsSync(HELD)) return ['# Held out: not scored', '', 'Run `npm run named -- --held > plans/loop/held.txt` once, when the loop has ended.', ''];
  const lines = readFileSync(HELD, 'utf8')
    .split('\n')
    .filter((l) => /^(pass|miss) {2}/.test(l));
  const passed = lines.filter((l) => l.startsWith('pass')).length;
  return [`# Held out: ${passed} of ${lines.length}`, '', ...lines.map((l) => `- ${l}`), ''];
}

function proofText(): string[] {
  if (!existsSync(PROOF)) return ['`npm run calls:proof` has not been run.', ''];
  const lines = readFileSync(PROOF, 'utf8').split('\n');
  const first = lines.findIndex((l) => l.startsWith('- '));
  const end = lines.findIndex((l, k) => k > first && !l.startsWith('- '));
  return [lines.find((l) => l.startsWith('Made ')) ?? '', '', ...lines.slice(first, end), ''];
}

function loggedText(): string[] {
  const calls = savedChoices(LOGS, parseLog).flatMap((c) => {
    const call = replayCall(c.reads);
    return call && call.gap !== null ? [{ call, did: c.did }] : [];
  });
  const rerolls = calls.filter((x) => x.call.reroll);
  const past = rerolls.filter((x) => x.call.plates.some((p) => GOOD_SIGNS.includes(p.sign)));
  const agreed = calls.filter((x) => x.call.reroll === (x.did === 're-roll'));
  const pct = (n: number): string => `${((100 * n) / Math.max(1, calls.length)).toFixed(1)}%`;
  return [
    `- Re-roll rate on the logged drafts: ${rerolls.length} of ${calls.length} drafts with a re-roll left (${pct(rerolls.length)}). The user re-rolled ${calls.filter((x) => x.did === 're-roll').length} of them, and the call agrees with what he did on ${pct(agreed.length)}.`,
    `- Re-roll calls on logged sets holding a \`++\` or \`+++\` card: ${past.length}.`,
  ];
}

function agreementText(): string[] {
  if (!existsSync(PROOF)) return ['- Re-roll agreement with players: `npm run calls:proof` has not been run.'];
  const lines = readFileSync(PROOF, 'utf8').split('\n');
  const first = lines.indexOf(AGREEMENT);
  const end = lines.findIndex((l, k) => k > first && l.startsWith('## '));
  return ['- Re-roll agreement with players, from `report/calls-proof.md`:', '', ...lines.slice(first + 1, end)];
}

function reportText(named: NamedResult[], passed: boolean): string {
  const top = passed
    ? [...heldText(), 'The held-out calls were left out of every run of the loop and scored once, after it ended.']
    : ['# No pass', '', 'The loop ended with stored calls still missed. No page, zip or tag was made, and the held-out calls were not read.'];
  return [
    ...top,
    '',
    `## Visible named calls: ${namedScore(named)}`,
    '',
    ...named.map((r) => `- ${r.line}`),
    '',
    `Each named call is replayed under 10 seeds of the re-roll deals and passes only when every seed gives an accepted call. Version ${VERSION}.`,
    '',
    '## The loop, round by round',
    '',
    ...loopText(tableOf(join(LOOP, 'results.tsv'))),
    '## Reported and not enforced',
    '',
    ...loggedText(),
    ...agreementText(),
    '## The calls before and after',
    '',
    ...proofText(),
  ].join('\n');
}

function main(): void {
  const named = namedResults();
  const passed = named.every((r) => r.passed);
  mkdirSync(join(ROOT, 'report'), { recursive: true });
  writeFileSync(join(ROOT, 'report', OUT), reportText(named, passed));
  console.log(`report/${OUT}: visible named calls ${namedScore(named)}${passed ? '' : ', no pass, no page written'}`);
  if (passed) freshPage(INTRO);
}

main();
