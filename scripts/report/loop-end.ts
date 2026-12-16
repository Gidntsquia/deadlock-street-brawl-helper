import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rerollLines, tipLines } from '../../src/draft/core/plate-text.ts';
import type { Call, Reads } from '../../src/draft/core/types.ts';
import { ROOT, VERSION } from '../paths.ts';
import { NAMED_CALLS, namedResults, namedScore, type NamedFile, type NamedResult } from '../train/named.ts';
import { esc, page, plateHtml, tipHtml } from './boxes-html.ts';
import { draftLists, factsOf, FRESH_EACH, type Facts, type Shown } from './judged-drafts.ts';
import { replayCall } from './replay.ts';

const TAG = VERSION.split('.').join('');
const LOOP = join(ROOT, 'plans', 'loop');
const HELD = join(LOOP, 'held.txt');
const PROOF = join(ROOT, 'report', 'calls-proof.md');
const OUT = `loop-end-${TAG}.md`;
const FRESH = `fresh-${TAG}`;
const SHOWN_SETS = join(ROOT, 'data', 'shown-sets.json');
const HERE = `the ${VERSION} fresh page`;

interface ShownSet {
  on: string;
  source: string;
  hero: number;
  round: number;
  set: number;
  cards: string[];
}
interface Drawn {
  s: Shown;
  call: Call;
}

const sourceOf = (s: Shown): string => /console-\S+ draft \d+|match \d+/.exec(s.source)?.[0] ?? s.source;
const sameCards = (e: { hero: number; round: number; set: number; cards: string[] }, r: Reads): boolean =>
  e.hero === r.hero && e.round === r.round && e.set === r.choice && e.cards.join('|') === r.cards.map((c) => c.name).join('|');
const setOf = (s: Shown): ShownSet => ({
  on: HERE,
  source: sourceOf(s),
  hero: s.reads.hero,
  round: s.reads.round,
  set: s.reads.choice,
  cards: s.reads.cards.map((c) => c.name),
});

function tableOf(file: string): Record<string, string>[] {
  if (!existsSync(file)) return [];
  const [head, ...rows] = readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => l.split('\t'));
  return rows.map((c) => Object.fromEntries(head.map((h, k) => [h, c[k] ?? ''])));
}

function loopText(rows: Record<string, string>[]): string[] {
  if (!rows.length) return ['The loop has no results yet.', ''];
  const out: string[] = [];
  for (const round of [...new Set(rows.map((r) => r.round))]) {
    out.push(round === '0' ? '### The first attempt' : `### Round ${round}`, '');
    for (const r of rows.filter((x) => x.round === round)) {
      const what = r.verdict === 'keep' ? 'kept' : r.verdict === 'discard' ? 'reverted' : r.verdict;
      const change = r.change && r.change !== '-' ? r.change : r.fault;
      out.push(`- ${round === '0' ? 'Baseline' : `Candidate ${r.cand}`} (${r.commit}), misses ${r.score}, ${what}: ${change}`);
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

function reportText(named: NamedResult[]): string {
  return [
    ...heldText(),
    'The held-out calls were left out of every run of the loop and scored once, after it ended.',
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
    '## The calls before and after',
    '',
    ...proofText(),
  ].join('\n');
}

function draftHtml(d: Drawn, n: number, f: Facts): string {
  const { reads } = d.s;
  const { call } = d;
  const hero = (id: number): string => f.full.heroes.find((h) => h.id === id)?.name ?? `hero ${id}`;
  const owned = reads.owned.map((id) => `${f.g.name(id) ?? `item ${id}`}${(reads.ownedEnhanced ?? []).includes(id) ? ' (enhanced)' : ''}`);
  const cards = call.plates
    .map((p, k) => {
      const bonus = (reads.cards[k]?.bonus ?? []).map((b) => b.name).filter((x) => x);
      const name = `${esc(p.name)}${p.enhanced ? ', enhanced' : ''}${bonus.length ? `, comes with the bonus item ${esc(bonus.join(', '))}` : ''}`;
      return `<div class="card"><div class="name">${name}</div>${plateHtml(p, k)} ${tipHtml(tipLines(p))}</div>`;
    })
    .join('');
  const box = rerollLines(call);
  const reroll = call.reroll
    ? `<div class="card"><div class="plate reroll"><b>RE-ROLL THIS SET</b></div> ${tipHtml(box)}</div>`
    : box.length
      ? `<div class="card">${tipHtml(box)}</div>`
      : '';
  const close = call.tie ? `, close call with ${esc(call.plates[call.tie - 1].name)}` : '';
  return `<h2>${n}. ${esc(hero(reads.hero))}, round ${reads.round}, set ${reads.choice} of 3</h2>
<p class="small">${esc(d.s.source)}. Re-rolls left: ${reads.rerolls ?? 'not known'}.</p>
<p>Owned items: ${esc(owned.join(', ') || 'none')}.</p>
<p>Enemies: ${esc(reads.enemies.map(hero).join(', ') || 'not known')}.</p>
<p><b>Call: ${esc(call.call)}${close}.</b></p>
${cards}${reroll}`;
}

function freshPage(): void {
  const f = factsOf();
  const { rest } = draftLists(f.g);
  const named = (JSON.parse(readFileSync(NAMED_CALLS, 'utf8')) as NamedFile).calls.map((c) => c.reads);
  const earlier = (JSON.parse(readFileSync(SHOWN_SETS, 'utf8')) as { sets: ShownSet[] }).sets.filter((e) => e.on !== HERE);
  const shown = (s: Shown): boolean =>
    earlier.some((e) => (e.source === sourceOf(s) && e.round === s.reads.round && e.set === s.reads.choice) || sameCards(e, s.reads)) ||
    named.some((r) => sameCards({ hero: r.hero, round: r.round, set: r.choice, cards: r.cards.map((c) => c.name) }, s.reads));
  const left = [rest.logged, rest.replayed].map((list) =>
    list
      .filter((s) => !shown(s))
      .flatMap((s): Drawn[] => {
        const call = replayCall(s.reads);
        return call ? [{ s, call }] : [];
      }),
  );
  const drawn = left.flatMap((list) => list.slice(0, FRESH_EACH));
  const short = left.filter((list) => list.length < FRESH_EACH).map((list) => `Only ${list.length} unseen drafts of this kind are left`);
  const body = `<h1>${VERSION} on ${drawn.length} drafts shown on no earlier page</h1>
<p>${Math.min(FRESH_EACH, left[0].length)} Infernus drafts of your logs, then ${Math.min(FRESH_EACH, left[1].length)} Kelvin sets dealt to high-elo players. None is a named call and none was on an earlier page or in a capture the judges read. ${esc(short.join('. '))}</p>
<p class="small">Win value: the gain in round-win chance over the rounds left. Pick value: how strongly strong players keep the card, against the most kept card of the set. The take is the card with the highest pick value among those not behind on win value.</p>
${drawn.map((d, k) => draftHtml(d, k + 1, f)).join('\n')}`;
  mkdirSync(join(ROOT, 'report', FRESH), { recursive: true });
  writeFileSync(join(ROOT, 'report', FRESH, 'index.html'), page(`${VERSION} on fresh drafts`, body));
  writeFileSync(SHOWN_SETS, `${JSON.stringify({ sets: [...earlier, ...drawn.map((d) => setOf(d.s))] }, null, 1)}\n`);
  console.log(`report/${FRESH}/index.html: ${drawn.length} drafts; unseen left: ${left[0].length} logged, ${left[1].length} replayed`);
}

function main(): void {
  const named = namedResults();
  mkdirSync(join(ROOT, 'report'), { recursive: true });
  writeFileSync(join(ROOT, 'report', OUT), reportText(named));
  console.log(`report/${OUT}: visible named calls ${namedScore(named)}`);
  freshPage();
}

main();
