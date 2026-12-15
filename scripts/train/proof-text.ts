import { callText, type OldCall } from '../report/choices.ts';
import { sharesIn, sharesUnder, type FitFacts } from './fit-tables.ts';
import type { Agreement, CalRow, Packed } from './proof-stats.ts';
import type { Scored } from './yardstick-full.ts';

export interface Before {
  made: string;
  code: string;
  hash: string;
  calls: (Packed | null)[];
  logged: Record<string, { call: string; tie?: string; version: string; did: string } | undefined>;
}
export interface WindowRates {
  window: string;
  slice: string;
  before: Scored;
  after: Scored;
}
export interface LoggedDraft {
  log: string;
  version: string;
  draft: number;
  cards: string;
  did: string;
  before: OldCall;
  after: OldCall;
  followedBefore: boolean;
  followedAfter: boolean;
}
export interface LogReplay {
  logs: number;
  drafts: number;
  withOdds: number;
  takeBelowExpected: string[];
  close: number;
  closeNotTied: string[];
  example: { at: string; cards: string; call: string } | null;
}
export interface Proof {
  made: string;
  tie: number;
  beforeCode: string;
  facts: FitFacts | null;
  windows: WindowRates[];
  calibration: { before: CalRow[]; after: CalRow[] };
  rerolls: { before: Agreement; after: Agreement };
  logged: LoggedDraft[];
  replay: LogReplay;
}

const ALL = 'All sets';
const HELD_OUT = ['Frozen Test', 'Fresh Test'];
const CAL_SES = 2;
const f2 = (x: number): string => x.toFixed(2);
const f1 = (x: number): string => x.toFixed(1);
const table = (head: string[], rows: (string | number)[][]): string[] => [
  `| ${head.join(' | ')} |`,
  `| ${head.map(() => '---').join(' | ')} |`,
  ...rows.map((r) => `| ${r.join(' | ')} |`),
  '',
];
const misses = (ds: LoggedDraft[], key: 'followedBefore' | 'followedAfter'): number => ds.filter((d) => !d[key]).length;
const versionOrder = (a: string, b: string): number => Number(a.split('.')[2]) - Number(b.split('.')[2]);

function fitLines(p: Proof, failed: string[]): string[] {
  const x = p.facts;
  if (!x) {
    failed.push('data/fit-table.json carries no fit facts: run npm run qualifying');
    return ['## The fit', '', 'The shipped table carries no fit facts.', ''];
  }
  if (x.tie !== p.tie) failed.push(`the call ties under ${p.tie} and the Fit holdout gives ${x.tie}`);
  const inBin = sharesIn(x.margins);
  const under = sharesUnder(x.margins);
  return [
    '## The fit',
    '',
    `- New matches after Dec 10: ${x.newMatches}. ${x.withNew ? `300 or more arrived, so Fit is the matches from Nov 30 10:23 AM ET on with the older 80% of the new ones, and the newest ${x.newTestMatches} are New Test.` : `Fewer than 300 arrived, so Fit is the existing Fit matches from Nov 30 10:23 AM ET on${x.newMatches ? `, and all ${x.newTestMatches} new matches are New Test` : ''}.`}`,
    `- Fit: ${x.fitSets} sets of ${x.fitMatches} matches. Holdout: the newest ${x.holdSets} of those sets.`,
    `- L2 ${x.l2}, the best holdout Y1 of ${x.l2Tried.map((t) => `${t.l2}: ${f2(t.y1)}`).join(', ')}.`,
    `- Pair scale ${x.pairScale}, the smallest within 0.1 point of the best of ${x.scalesTried.map((t) => `${t.scale}: ${f2(t.y1)}`).join(', ')}.`,
    `- Fresh Test Y1 on ${x.freshSets} sets: refit ${f2(x.freshY1.refit)}, table of ${p.beforeCode} ${f2(x.freshY1.shipped)}. Shipped: ${x.shipped === 'refit' ? 'the refit' : `the table of ${p.beforeCode} with pair scale ${x.pairScale}, because the refit is lower`}.`,
    '',
    '## The tie margin',
    '',
    `T = ${x.tie}: the widest margin of 0.1 to 0.5 at which the top card's share is within 2 SE of 50% on the Fit holdout. The share is how often the kept card is the top one when it is one of the top two.`,
    '',
    ...table(
      ['Margin', 'Sets', 'Top card share', 'SE', 'Within 2 SE of 50%', 'Share under this margin'],
      inBin.map((b, i) => [
        `${f1(b.under - 0.1)} to ${f1(b.under)}`,
        b.sets,
        `${f1(b.share)}%`,
        f1(b.se),
        Math.abs(b.share - 50) <= 2 * b.se ? 'yes' : 'no',
        `${f1(under[i].share)}% of ${under[i].sets}`,
      ]),
    ),
  ];
}

function tieLines(p: Proof, failed: string[]): string[] {
  const r = p.replay;
  if (r.closeNotTied.length) failed.push(`${r.closeNotTied.length} logged sets under the tie margin replay without a tie (${r.closeNotTied[0]})`);
  if (!r.example) failed.push('no logged set under the tie margin to replay');
  return [
    `Logged sets with the top two under ${p.tie} apart and no re-roll call: ${r.close}, of which ${r.close - r.closeNotTied.length} replay as a tie.`,
    ...(r.example ? [`Example: ${r.example.at} (${r.example.cards}) replays as "${r.example.call}".`] : []),
    '',
  ];
}

function testLines(p: Proof, failed: string[]): string[] {
  const row = (w: WindowRates): (string | number)[] => [
    w.slice === ALL ? w.window : w.slice,
    w.after.sets,
    w.after.matches,
    f2(w.before.y1.value),
    f2(w.after.y1.value),
    f2(w.after.y1.se),
    f2(w.before.either.value),
    f2(w.after.either.value),
  ];
  const head = ['Sets', 'Matches', 'Y1 before', 'Y1 after', 'SE', 'Either card before', 'Either card after'];
  for (const w of p.windows.filter((x) => x.slice === ALL && HELD_OUT.includes(x.window))) {
    if (w.after.y1.value < w.before.y1.value - w.before.y1.se)
      failed.push(`${w.window} Y1 ${f2(w.after.y1.value)} is more than 1 SE under ${f2(w.before.y1.value)}`);
    if (w.after.either.value <= w.before.either.value)
      failed.push(`${w.window} either-card rate ${f2(w.after.either.value)} is not above ${f2(w.before.either.value)}`);
  }
  const windows = [...new Set(p.windows.map((w) => w.window))];
  return [
    '## Test sets, before and after',
    '',
    `Before is the call of ${p.beforeCode}; after is this build. Y1 is how often the first card is the one the high-elo player kept; either card counts the tie card too. SE is over matches.`,
    '',
    ...table(['Window', ...head], p.windows.filter((w) => w.slice === ALL).map(row)),
    ...windows.flatMap((name) => {
      const slices = p.windows.filter((w) => w.window === name && w.slice !== ALL);
      return slices.some((w) => w.after.sets) ? [`Slices of ${name}:`, '', ...table(['Slice', ...head], slices.map(row))] : [];
    }),
  ];
}

function calibrationLines(p: Proof): string[] {
  const was = new Map(p.calibration.before.map((c) => [c.group, c]));
  const off = p.calibration.after.filter((c) => Math.abs(c.predicted - c.kept) > CAL_SES * c.se);
  return [
    '## Calibration',
    '',
    `Frozen and fresh Test together, one row per group of offered cards: the share the model gives the card against the share that was kept. ${off.length ? `Beyond 2 SE: ${off.map((c) => c.group).join(', ')}.` : 'Every group is within 2 SE.'}`,
    '',
    ...table(
      ['Group', 'Offers', 'Predicted before', 'Predicted after', 'Kept', 'SE', 'Within 2 SE'],
      p.calibration.after.map((c) => [
        c.group,
        c.offers,
        `${f1(was.get(c.group)?.predicted ?? 0)}%`,
        `${f1(c.predicted)}%`,
        `${f1(c.kept)}%`,
        f1(c.se),
        Math.abs(c.predicted - c.kept) <= CAL_SES * c.se ? 'yes' : 'no',
      ]),
    ),
  ];
}

function rerollLines(p: Proof): string[] {
  const { before, after } = p.rerolls;
  const pct = (n: number, of: number): string => `${f1(of ? (100 * n) / of : 0)}%`;
  const se = (a: number, n: number): string => f1(n ? 100 * Math.sqrt(((a / n) * (1 - a / n)) / n) : 0);
  return [
    '## Re-roll agreement',
    '',
    `${after.sets} frozen and fresh Test sets with a re-roll left, drawn by seed. The players re-rolled ${pct(after.rerolled, after.sets)} of them.`,
    '',
    ...table(
      ['Call', 'Says re-roll', 'Agrees with the player', 'SE'],
      [
        [`Before (${p.beforeCode})`, pct(before.called, before.sets), pct(before.agree, before.sets), se(before.agree, before.sets)],
        ['After', pct(after.called, after.sets), pct(after.agree, after.sets), se(after.agree, after.sets)],
        ['Never re-roll', '0.0%', pct(after.sets - after.rerolled, after.sets), se(after.sets - after.rerolled, after.sets)],
      ],
    ),
  ];
}

function loggedLines(p: Proof, failed: string[]): string[] {
  const ds = p.logged;
  const [was, now] = [misses(ds, 'followedBefore'), misses(ds, 'followedAfter')];
  if (now >= was) failed.push(`${now} of his ${ds.length} logged drafts are missed, not fewer than ${was}`);
  const versions = [...new Set(ds.map((d) => d.version))].sort(versionOrder);
  const changed = ds
    .filter((d) => d.followedBefore !== d.followedAfter)
    .sort((a, b) => versionOrder(a.version, b.version) || a.log.localeCompare(b.log) || a.draft - b.draft);
  const rerollMisses = ds.filter((d) => d.before.call === 're-roll' && d.did !== 're-roll');
  const day = (log: string): string => log.replace(/^console-\d+-(\d+)-(\d+)-(\d\d)(\d\d)\.log$/, '$1/$2 $3:$4');
  const line = (d: LoggedDraft): (string | number)[] => [
    d.version,
    day(d.log),
    d.draft,
    d.cards,
    d.did,
    callText(d.before),
    callText(d.after),
    d.followedAfter ? 'now followed' : 'no longer followed',
  ];
  return [
    '## His logged drafts',
    '',
    `${ds.length} drafts on his own builds. Missed before: ${was}. Missed after: ${now}. ${changed.filter((d) => d.followedAfter).length} misses became follows and ${changed.filter((d) => !d.followedAfter).length} follows became misses.`,
    '',
    `Re-roll was called and he took a card in ${rerollMisses.length} drafts before; ${rerollMisses.filter((d) => d.followedAfter).length} of them are follows now (${rerollMisses.map((d) => `${d.version} D${d.draft}${d.followedAfter ? ' followed' : ''}`).join(', ')}).`,
    '',
    ...table(
      ['Build', 'Drafts', 'Missed before', 'Missed after'],
      versions.map((v) => {
        const of = ds.filter((d) => d.version === v);
        return [v, of.length, misses(of, 'followedBefore'), misses(of, 'followedAfter')];
      }),
    ),
    'Each draft whose follow changed:',
    '',
    ...table(['Build', 'Log', 'Draft', 'Cards', 'He did', 'Call before', 'Call after', 'Result'], changed.map(line)),
  ];
}

function replayLines(p: Proof, failed: string[]): string[] {
  const r = p.replay;
  if (r.takeBelowExpected.length) failed.push(`${r.takeBelowExpected.length} logged drafts call take with the re-roll worth more (${r.takeBelowExpected[0]})`);
  return [
    '## Take against the re-roll box',
    '',
    `All ${r.logs} logs replayed: ${r.drafts} drafts with a fitted call, ${r.withOdds} of them with a re-roll left. Drafts that call take while the box's expected best is above the best card now: ${r.takeBelowExpected.length}.`,
    '',
  ];
}

export function proofText(p: Proof): { text: string; failed: string[] } {
  const failed: string[] = [];
  const body = [
    ...fitLines(p, failed),
    ...tieLines(p, failed),
    ...testLines(p, failed),
    ...calibrationLines(p),
    ...rerollLines(p),
    ...loggedLines(p, failed),
    ...replayLines(p, failed),
  ];
  const all = p.windows.filter((w) => w.slice === ALL);
  const head = [
    '# Proof of the calls',
    '',
    `Made ${p.made} ET by \`npm run calls:proof\`.`,
    '',
    `- His logged drafts: ${misses(p.logged, 'followedAfter')} of ${p.logged.length} missed, against ${misses(p.logged, 'followedBefore')} before.`,
    ...all.map(
      (w) =>
        `- ${w.window}: Y1 ${f2(w.before.y1.value)} before and ${f2(w.after.y1.value)} after (SE ${f2(w.after.y1.se)}); either card ${f2(w.before.either.value)} before and ${f2(w.after.either.value)} after.`,
    ),
    `- ${failed.length ? `Not met: ${failed.join('; ')}.` : 'Every check of this page is met.'}`,
    '',
  ];
  return { text: [...head, ...body].join('\n'), failed };
}
