import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PackedWin } from '../../../src/draft/core/win-table.ts';
import { fullData, WIN_TABLE } from '../../build/bundle-data.ts';
import { ROOT, etStamp } from '../../paths.ts';
import { callText, cardNames, readsOf as loggedReads, type OldCall } from '../../report/choices.ts';
import { parseLog } from '../../report/log.ts';
import { replayCall } from '../../report/replay.ts';
import { gameFactsOf, readWindows as readDraftWindows, readsOf, rng, rowsOf } from '../sets.ts';
import { axesOf, readWindows } from './data.ts';
import { draftMatchIds, optsOf, readVector, STATE, vectorOf, type FitState, type WinFacts } from './fit.ts';
import { layoutOf, scoreOf } from './model.ts';
import { calibration, meanLoss, pairedGap, slopeOf, type Bin, type Gap } from './stats.ts';
import { table } from '../proof-text.ts';

const OUT = join(ROOT, 'report', 'win-model.md');
const BEFORE = join(ROOT, 'data', 'calls-before.json');
const LOGS = join(ROOT, 'logs');
const RESAMPLES = 400;
const MIN_OFFERS = 30;
const COIN = Math.log(2);

interface Held {
  full: number;
  heroOnly: number;
  gap: Gap;
  rounds: number;
  bins: Bin[];
}
async function heldOut(state: FitState): Promise<Held> {
  const ax = axesOf();
  const w = await readWindows(ax, draftMatchIds());
  if (w.accounts !== state.accounts) throw new Error('the rounds file changed since the fit: run npm run rounds:fit');
  const at = layoutOf(ax, w.accounts, 0);
  const full = scoreOf({ ax, at: layoutOf(ax, w.accounts, state.rank), opts: optsOf(state) }, w.sets.held, readVector(vectorOf(state)));
  const hero = scoreOf({ ax, at, opts: optsOf(state, false) }, w.sets.held, readVector('hero-only'));
  return { full: meanLoss(full), heroOnly: meanLoss(hero), gap: pairedGap(hero, full), rounds: full.p.length, bins: calibration(full) };
}

interface Offer {
  match: number;
  item: number;
  gain: number;
  won: number;
}
interface ItemSum {
  offers: number;
  wins: number;
  gain: number;
}
interface MatchSum {
  sets: number;
  wins: number;
  items: Map<number, ItemSum>;
}
function offersOf(): { byMatch: MatchSum[]; sets: number } {
  const full = fullData();
  const g = gameFactsOf(full);
  const w = readDraftWindows();
  const byMatch = new Map<number, MatchSum>();
  let sets = 0;
  for (const d of [...w.fit, ...w.frozen, ...w.fresh, ...w.newTest])
    for (const row of rowsOf(d, g)) {
      const reads = readsOf(row, g);
      const call = reads && row.cards.length >= 2 ? replayCall({ ...reads, rerolls: 0 }) : null;
      if (!call || call.plates.some((p) => p.box === null)) continue;
      const u = call.plates.map((p) => p.score as number);
      let sum = byMatch.get(row.m);
      if (!sum) byMatch.set(row.m, (sum = { sets: 0, wins: 0, items: new Map() }));
      sets++;
      sum.sets++;
      sum.wins += row.won ? 1 : 0;
      for (const offer of row.cards.map((c, i): Offer => ({
        match: row.m,
        item: c.id,
        gain: Math.max(...u) - Math.max(...u.filter((_, k) => k !== i)),
        won: row.won ? 1 : 0,
      }))) {
        let it = sum.items.get(offer.item);
        if (!it) sum.items.set(offer.item, (it = { offers: 0, wins: 0, gain: 0 }));
        it.offers++;
        it.wins += offer.won;
        it.gain += offer.gain;
      }
    }
  return { byMatch: [...byMatch.values()], sets };
}

function gapSlope(matches: MatchSum[], weight: (k: number) => number): { slope: number; items: number } {
  const items = new Map<number, ItemSum>();
  let sets = 0;
  let wins = 0;
  matches.forEach((m, k) => {
    const w = weight(k);
    if (!w) return;
    sets += w * m.sets;
    wins += w * m.wins;
    for (const [id, s] of m.items) {
      let it = items.get(id);
      if (!it) items.set(id, (it = { offers: 0, wins: 0, gain: 0 }));
      it.offers += w * s.offers;
      it.wins += w * s.wins;
      it.gain += w * s.gain;
    }
  });
  const points = [...items.values()]
    .filter((s) => s.offers >= MIN_OFFERS && sets > s.offers)
    .map((s) => ({ x: s.gain / s.offers, y: s.wins / s.offers - (wins - s.wins) / (sets - s.offers), w: s.offers }));
  return { slope: slopeOf(points), items: points.length };
}

function poisson(next: () => number): number {
  const stop = Math.exp(-1);
  let k = 0;
  for (let p = next(); p > stop; p *= next()) k++;
  return k;
}

interface Slope {
  slope: number;
  se: number;
  items: number;
  sets: number;
  matches: number;
}
function offerSlope(): Slope {
  const { byMatch, sets } = offersOf();
  const all = gapSlope(byMatch, () => 1);
  const runs: number[] = [];
  for (let b = 0; b < RESAMPLES; b++) {
    const next = rng(b + 1);
    const weights = byMatch.map(() => poisson(next));
    runs.push(gapSlope(byMatch, (k) => weights[k]).slope);
  }
  const mean = runs.reduce((a, v) => a + v, 0) / runs.length;
  const se = Math.sqrt(runs.reduce((a, v) => a + (v - mean) ** 2, 0) / (runs.length - 1));
  return { slope: all.slope, se, items: all.items, sets, matches: byMatch.length };
}

interface Differing {
  log: string;
  draft: number;
  hero: string;
  round: number;
  rerolls: number | null;
  cards: string;
  before: OldCall;
  after: OldCall;
}
function differing(): { rows: Differing[]; drafts: number; code: string } {
  const before = JSON.parse(readFileSync(BEFORE, 'utf8')) as { code: string; drafts: Record<string, OldCall | undefined> };
  const names = new Map(fullData().heroes.map((h: { id: number; name: string }) => [h.id, h.name]));
  const rows: Differing[] = [];
  const seen = new Set<string>();
  let drafts = 0;
  for (const f of readdirSync(LOGS).sort()) {
    if (!/^console-.*\.log$/.test(f)) continue;
    for (const l of parseLog(readFileSync(join(LOGS, f), 'utf8'))) {
      if (l.kind !== 'draft' || !l.value || !Array.isArray(l.value.cards)) continue;
      const reads = loggedReads(l.value);
      const now = replayCall(reads);
      const key = [f, l.value.draft, reads.round, reads.choice, reads.rerolls, cardNames(reads)].join('|');
      const was = before.drafts[key];
      if (!now || !was || seen.has(key)) continue;
      seen.add(key);
      drafts++;
      const after: OldCall = { call: now.call, scores: now.plates.map((p) => p.score), tie: now.tie ? now.plates[now.tie - 1].name : undefined };
      if (after.call !== was.call)
        rows.push({
          log: f.replace(/^console-|\.log$/g, ''),
          draft: l.value.draft,
          hero: names.get(reads.hero) ?? String(reads.hero),
          round: reads.round,
          rerolls: reads.rerolls,
          cards: cardNames(reads),
          before: was,
          after,
        });
    }
  }
  return { rows, drafts, code: before.code };
}

const f5 = (x: number): string => x.toFixed(5);
const pct = (x: number): string => `${(100 * x).toFixed(1)}%`;
const nums = (c: OldCall, digits: number): string => c.scores.map((x) => (x === null ? '?' : x.toFixed(digits))).join(', ');

function modelLines(x: WinFacts, t: PackedWin, bytes: number): string[] {
  return [
    '## Windows',
    '',
    ...table(
      ['Window', 'Matches', 'Use'],
      [
        ['Fit', x.fitMatches, `the table is fitted on these; ${x.leftOut} replay-draft matches are left out`],
        ['Tune', x.tuneMatches, 'L2 and the rank-8 question are settled here'],
        ['Held-out', x.heldMatches, 'read by this report only'],
      ],
    ),
    `L2 by Tune log-loss: ${x.tuneLoss.map((l) => `${l.l2}: ${f5(l.loss)}`).join(', ')}. Chosen: ${x.l2}. Player L2 by Tune log-loss, at item L2 ${Math.max(...x.tuneLoss.map((l) => l.l2))}: ${x.playerTuneLoss.map((l) => `${l.l2}: ${f5(l.loss)}`).join(', ')}. Chosen: ${x.playerL2}. Duel weight ${x.duelWeight}.`,
    '',
    `Rank-${x.rank.size} factorization of hero against enemy item: Tune log-loss lower by ${x.rank.tuneGain.toFixed(6)} with paired SE ${x.rank.se.toFixed(6)}; ${x.rank.kept ? 'kept' : 'not kept, because the gain is under 2 paired SE'}.`,
    '',
    `Shipped table: ${bytes} bytes, values in steps of 1/${t.step}. Tie margin ${x.tie}, the median bootstrap SE of the card scores over ${x.bootstraps} refits of Fit.`,
    '',
  ];
}

function heldLines(h: Held): string[] {
  return [
    '## Held-out round prediction',
    '',
    `Held-out log-loss: ${f5(h.full)} a round for the win model against ${f5(h.heroOnly)} for the hero-only model, on ${h.rounds} rounds. The win model is lower by ${h.gap.mean.toFixed(6)} (paired SE ${h.gap.se.toFixed(6)} over matches). A coin flip scores ${f5(COIN)}.`,
    '',
    'Calibration on Held-out, ten bins of equal size by predicted chance that the first team wins the round:',
    '',
    ...table(
      ['Bin', 'Predicted from', 'to', 'Rounds', 'Mean predicted', 'Won'],
      h.bins.map((b, i) => [i + 1, pct(b.from), pct(b.to), b.rounds, pct(b.predicted), pct(b.won)]),
    ),
  ];
}

function slopeLines(s: Slope): string[] {
  return [
    '## Predicted gain against the win gap on the replay drafts',
    '',
    `${s.sets} offered sets of ${s.matches} replay-draft matches, none of them in Fit. For each of ${s.items} items offered at least ${MIN_OFFERS} times: the predicted gain is the mean, over the sets that offered it, of how far the card lifts the best win value of its set; the win gap is the match win share of the players offered it less that of the players not offered it.`,
    '',
    `Slope of win gap on predicted gain: ${s.slope.toFixed(3)} (SE ${s.se.toFixed(3)} from ${RESAMPLES} resamples of matches), weighted by offers.`,
    '',
  ];
}

function differingLines(d: ReturnType<typeof differing>): string[] {
  const head = [`## Logged drafts where the call differs from ${d.code}`, '', `${d.drafts} logged drafts replayed with both builds, each set once.`, ''];
  if (!d.rows.length) return [...head, 'none', ''];
  return [
    ...head,
    `${d.rows.length} differ. Scores of ${d.code} are its model scores; scores now are win values.`,
    '',
    ...table(
      ['Log', 'Draft', 'Hero', 'Round', 'Re-rolls left', 'Cards', `Call of ${d.code}`, `Scores of ${d.code}`, 'Call now', 'Scores now'],
      d.rows.map((r) => [
        r.log,
        r.draft,
        r.hero,
        r.round,
        r.rerolls ?? '',
        r.cards,
        callText(r.before),
        nums(r.before, 2),
        callText(r.after),
        nums(r.after, 3),
      ]),
    ),
  ];
}

async function main(): Promise<void> {
  const file = JSON.parse(readFileSync(WIN_TABLE, 'utf8')) as { made: string; facts: WinFacts; table: PackedWin };
  const state = JSON.parse(readFileSync(STATE, 'utf8')) as FitState;
  const held = await heldOut(state);
  const slope = offerSlope();
  const diff = differing();
  const text = [
    '# The win model',
    '',
    `Made ${etStamp(new Date())} ET by \`npm run win:report\` from the table of ${file.made}. No number here stops the build.`,
    '',
    `- Held-out log-loss ${f5(held.full)} a round, hero-only model ${f5(held.heroOnly)}.`,
    `- Slope of the win gap on predicted gain on the replay drafts: ${slope.slope.toFixed(3)} (SE ${slope.se.toFixed(3)}).`,
    `- Logged drafts whose call differs from ${diff.code}: ${diff.rows.length} of ${diff.drafts}.`,
    '',
    ...modelLines(file.facts, file.table, readFileSync(WIN_TABLE).length),
    ...heldLines(held),
    ...slopeLines(slope),
    ...differingLines(diff),
  ].join('\n');
  mkdirSync(join(ROOT, 'report'), { recursive: true });
  writeFileSync(OUT, text);
  console.log(
    `${OUT} written: Held-out log-loss ${f5(held.full)} against ${f5(held.heroOnly)} hero-only; slope ${slope.slope.toFixed(3)} (SE ${slope.se.toFixed(3)}); ${diff.rows.length} of ${diff.drafts} logged drafts differ`,
  );
}
main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
