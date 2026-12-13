// The report's texts: the phone screens (at most 10 of at most 60 words) and REPORT.md (every draft and every check).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Analysis, DIAG_KINDS } from './report-analyse.ts';
import { asPlayed, asPlayedMd, choicesOf, draftMd, savedChoices, withNamedLog, type CallAs } from './report-choices.ts';
import { MAX_HIGH_ELO_SCREENS, PLAN_DRAFTS, highEloScreens, screensMd, type AbilityOrdersFile, type Screen } from './report-drafts.ts';
import { callAs, fullDataOnce } from './report-engine.ts';
import { parseLog } from './report-log.ts';
import { gapMd, infernusTable, markExtraLines, modelLines } from './report-marks.ts';
import { ROOT, VERSION, etStamp } from './lib.ts';
import { readYardstick } from './train/yardstick.ts';

export const NO_LINES = 'No mod lines in console.log';
export const MAX_SCREENS = 10;
const MAX_WORDS = 60;

const words = (s: string): number => s.split(/\s+/).filter(Boolean).length;
const yes = (b: boolean): string => (b ? 'seen' : 'not seen');
const nums = (xs: (number | null)[]): string => (xs.length ? xs.map((x) => (x === null ? '?' : x.toFixed(2))).join(', ') : 'none');
const pct = (wins: number, matches: number): string => (matches ? `${((100 * wins) / matches).toFixed(1)} percent` : 'no');
const cell = (s: string): string => s.replace(/\|/g, '/').replace(/\n/g, ' ');
const logsDirOf = (): string => process.env.SBH_LOGS ?? join(ROOT, 'logs');

/** The match whose draft called enhanced Vampiric Burst over Witchmail (Solomon). */
const WITCHMAIL_DRAFT = { log: 'console-2026-12-08-2328.log', draft: 16 };
/** The same match's draft where a re-roll was called on Prism Blast. */
const PRISM_DRAFT = { log: 'console-2026-12-08-2328.log', draft: 15 };

/** `<min>-<max> ms` over the drafts' first draws (redraws left out). */
function plateDelay(a: Analysis): string {
  const ms = a.drafts.filter((d) => !d.redraw && d.revealMs !== null).map((d) => d.revealMs as number);
  return ms.length ? `${Math.min(...ms)}-${Math.max(...ms)} ms` : 'not logged';
}
/** Keeps a screen's label lines inside the word limit: the longest value is cut until they fit. */
function fit(lines: string[]): string[] {
  const out = [...lines];
  for (let guard = 0; guard < 200 && words(out.join(' ')) > MAX_WORDS; guard++) {
    let k = 0;
    out.forEach((l, i) => {
      if (words(l) > words(out[k])) k = i;
    });
    const w = out[k].split(/\s+/);
    out[k] = w.slice(0, Math.max(2, w.length - 2)).join(' ');
  }
  return out;
}

function summaryScreen(a: Analysis): string[] {
  const named = a.slots.filter((s) => s.route !== 'none').length;
  const same = a.drafts.filter((d) => d.same).length;
  const slowest = a.drafts.filter((d) => !d.redraw).reduce((m, d) => Math.max(m, d.ms), 0);
  return [
    `Drafts: ${same} of ${a.drafts.length} same as app`,
    `Slowest: ${slowest} ms`,
    `Plate delay: ${plateDelay(a)}`,
    `Owned: ${named} of ${a.slots.length} slots named`,
    `Advised points buyable: ${a.extra.buyable} of ${a.extra.marked}`,
  ];
}
function differScreens(differ: Analysis['drafts'], room: number): string[][] {
  return differ.slice(0, room).map((d, i) => {
    const s = [
      `Draft: ${d.n}, round ${d.round} choice ${d.choice}`,
      `Cards: ${d.cards.join(', ')}`,
      `Mod: ${d.mod}`,
      `App: ${d.app}`,
      `Mod scores: ${nums(d.modScores)}`,
      `App scores: ${nums(d.appScores)}`,
    ];
    if (i === room - 1 && differ.length > room) s.push(`More differing drafts: ${differ.length - room} in REPORT.md`);
    return s;
  });
}
function imbueScreens(imbue: Analysis['imbue'], room: number): string[][] {
  return imbue.slice(0, room).map((r, i) => {
    const s = [
      `Imbue item: ${r.item}`,
      `Suggested: ${r.bar} ${r.ability}`.trim(),
      ...r.stats.map((x) => `Ability ${x.bar}: ${x.ability}, ${x.matches} matches, ${pct(x.wins, x.matches)} win rate`),
    ];
    if (!r.stats.length) s.push('Abilities: no rows in data/imbue.json');
    if (i === room - 1 && imbue.length > room) s.push(`More imbue suggestions: ${imbue.length - room} in REPORT.md`);
    return s;
  });
}
function ownedScreen(a: Analysis): string[] {
  const by = (r: string): number => a.slots.filter((s) => s.route === r).length;
  const unnamed = a.slots.filter((s) => s.route === 'none');
  const owned = [`By class: ${by('class')}`, `By icon name: ${by('localize')}`, `By tooltip: ${by('tooltip')}`, `Not named: ${unnamed.length}`];
  if (unnamed.length) owned.push(`First not named: slot ${unnamed[0].slot}, ${unnamed[0].candidates.slice(0, 3).join(' or ') || 'no item fits'}`);
  return owned;
}

/** The phone screens, in the plan's order. Every line is `Label: value`. */
export function screens(a: Analysis): string[][] {
  if (!a.lines) return [[NO_LINES]];
  const differ = a.drafts.filter((d) => !d.same);
  // one screen per imbue suggestion (at most 4 when drafts differ too), the differing drafts in what is left
  const imbueRoom = Math.min(a.imbue.length, differ.length ? 4 : MAX_SCREENS - 3);
  const room = MAX_SCREENS - 3 - imbueRoom;
  const out = [summaryScreen(a), ...differScreens(differ, room), ...imbueScreens(a.imbue, imbueRoom), ownedScreen(a)];
  out.push([
    `Re-roll: ${yes(a.seen.reroll)}`,
    `Pip mark: ${yes(a.seen.pips)}`,
    `Imbue suggestion: ${yes(a.seen.imbue)}`,
    `Imbue picker: ${yes(a.seen.picker)}`,
    `Restart: ${yes(a.seen.restart)}`,
    `Hover: ${yes(a.seen.hover)}`,
  ]);
  return out.map(fit);
}

/** The picks where the player took another card than the one the mod called (or picked when it called a re-roll). */
function differed(a: Analysis) {
  const out = [];
  for (const p of a.picks) {
    const d = a.drafts.filter((x) => x.n === p.draft && !/^none/.test(x.mod)).pop();
    // a pick of either card of a close call follows the call
    if (!d || d.mod === `take ${p.name}` || d.modTie === p.name) continue;
    out.push({
      draft: d.n,
      cards: d.cards,
      scores: d.modScores,
      call: d.mod + (d.modTie ? ` or ${d.modTie}` : ''),
      took: p.name,
      now: d.now + (d.nowTie ? ` or ${d.nowTie}` : ''),
      nowScores: d.nowScores,
      back: d.now === `take ${p.name}` || d.nowTie === p.name,
    });
  }
  return out;
}
function differedMd(a: Analysis): string[] {
  const rows = differed(a);
  const called = a.picks.filter((p) => a.drafts.some((x) => x.n === p.draft && !/^none/.test(x.mod))).length;
  if (!called) return ['No pick with a call in this log.'];
  const back = rows.filter((r) => r.back).length;
  const out = [
    `${rows.length} of ${called} picks differed from the call. This build (${VERSION}) calls ${back} of those ${rows.length} the way they were played.`,
    '',
  ];
  if (!rows.length) return out;
  out.push('| draft | cards | scores in the log | call in the log | taken | scores now | call now |', '| --- | --- | --- | --- | --- | --- | --- |');
  for (const r of rows)
    out.push(`| ${r.draft} | ${cell(r.cards.join(', '))} | ${nums(r.scores)} | ${cell(r.call)} | ${cell(r.took)} | ${nums(r.nowScores)} | ${cell(r.now)} |`);
  return out;
}

/** The fields of a diagnostic line the verdicts read. */
interface Diag {
  via?: string;
  cursor?: unknown;
  hoverCall?: unknown;
  cls?: unknown;
  plates?: { plate?: unknown }[];
  want?: unknown;
  outlined?: unknown[];
  diag?: { slot?: unknown; column?: unknown; spare?: unknown; anchorAt?: unknown; rootAt?: unknown; pill?: unknown }[];
  walk?: { walked: number; roots: number; slots: number; outside: number; ms: number };
}
const parsed = (a: Analysis, kind: string): Diag[] =>
  a.diag
    .filter((d) => d.kind === kind)
    .map((d) => {
      try {
        return JSON.parse(d.text) as Diag;
      } catch {
        return {};
      }
    });
/** One line on why a plate did or did not answer the mouse, from the api, plate, card and hover lines. */
function hoverVerdict(a: Analysis): string {
  const hov = parsed(a, 'hover');
  if (hov.length) return `Hover: ${hov.length} tips shown, by ${[...new Set(hov.map((h) => h.via ?? 'event'))].join(', ')}.`;
  const api = parsed(a, 'api')[0];
  const plates = parsed(a, 'plate');
  if (!api && !plates.length) return 'Hover: no tip shown, and this build logged no api or plate line.';
  const cardHover = parsed(a, 'card').some((c) => String(c.cls).indexOf(':hover') >= 0);
  const placed = plates.filter((p) => (p.plates ?? []).some((x) => x.plate)).length;
  return `Hover: no tip shown. Mouse position call: ${api && api.cursor ? 'works' : 'not offered'}. Hover style call: ${api && api.hoverCall ? 'offered' : 'not offered'}. Plate lines: ${plates.length}, plates placed: ${placed}. A card showed hover: ${cardHover ? 'yes' : 'no'}.`;
}
/** The step where one pip search stopped. */
function pipStop(d: NonNullable<Diag['diag']>[number]): string {
  if (!d.slot) return 'no ability slot found';
  if (!d.column) return 'slot found, no pip column';
  if (!d.spare) return 'no spare panel';
  if (!d.anchorAt) return 'column found, not placed on screen';
  if (!d.rootAt) return 'the mod root is not placed';
  if (!d.pill) return 'pill not found, overlay failed';
  return 'style refused and overlay failed';
}
/** One line on the pip search: marked, or the step where the search stopped. */
function pipVerdict(a: Analysis): string {
  const pips = parsed(a, 'pips').filter((p) => Array.isArray(p.want));
  if (!pips.length) return 'Pips: no pip line.';
  const marked = pips.filter((p) => (p.outlined ?? []).length).length;
  const stops = new Map<string, number>();
  for (const p of pips)
    for (const d of p.diag ?? []) {
      const stop = pipStop(d);
      stops.set(stop, (stops.get(stop) ?? 0) + 1);
    }
  const walk = pips
    .map((p) => p.walk)
    .filter(Boolean)
    .at(-1);
  return `Pips: ${marked} of ${pips.length} pip lines marked a pill.${stops.size ? ` Search stopped at: ${[...stops].map(([k, n]) => `${k} (${n})`).join(', ')}.` : ''}${walk ? ` Last walk: ${walk.walked} panels, ${walk.roots} abilities panels, ${walk.slots} slots with pips, ${walk.outside} outside, ${walk.ms} ms.` : ''}`;
}

/**
 * The High-elo drafts screens and the date of the yardstick run they show. The log they name may be kept
 * only under plans/ (gitignored); its drafts 1 and 8 are read from there then.
 */
export function highElo(as: CallAs = callAs, logsDir = logsDirOf()): { screens: Screen[]; date: string } {
  const saved = savedChoices(logsDir, parseLog);
  const planLog = join(ROOT, 'plans', PLAN_DRAFTS.log);
  // the plan's log may also be kept in logs/ inside a longer copy of the same game session: its choices count once
  const withPlan =
    saved.some((c) => c.log === PLAN_DRAFTS.log) || !existsSync(planLog)
      ? saved
      : withNamedLog(saved, choicesOf(parseLog(readFileSync(planLog, 'utf8')), PLAN_DRAFTS.log));
  const y = readYardstick();
  const ordersFile = join(ROOT, 'data', 'ability-orders.json');
  const orders = existsSync(ordersFile) ? (JSON.parse(readFileSync(ordersFile, 'utf8')) as AbilityOrdersFile) : null;
  const shown = highEloScreens(y, withPlan, as, orders);
  if (shown.length > MAX_HIGH_ELO_SCREENS) throw new Error(`${shown.length} high-elo screens`);
  return { screens: shown, date: (y?.made ?? etStamp(new Date())).slice(0, 10) };
}

function draftsMd(a: Analysis): string[] {
  const out = [
    '## Drafts',
    '',
    '| start | draft | at | round | choice | cards | re-rolls | owned ids | mod call | app call | mod scores | app scores | same | ms | reveal ms |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const d of a.drafts) {
    out.push(
      `| ${d.load} | ${d.n}${d.redraw ? ' (redraw)' : ''} | ${d.at} | ${d.round} | ${d.choice} | ${cell(d.cards.join(', '))} | ${d.rerolls ?? 'unread'} | ${d.owned.join(' ') || 'none'} | ${cell(d.mod)} | ${cell(d.app)} | ${nums(d.modScores)} | ${nums(d.appScores)} | ${d.same ? 'yes' : '**no**'} | ${d.ms} | ${d.revealMs ?? 'none'} |`,
    );
  }
  return out;
}
function replayMd(as: CallAs, logsDir: string): string[] {
  const saved = savedChoices(logsDir, parseLog);
  const he = highElo(as, logsDir);
  return [
    ...screensMd(he.screens, he.date, 2),
    '',
    '## 0.5.8: calls as played, 0.5.7 and 0.5.8 side by side',
    '',
    ...asPlayedMd(asPlayed(saved, as, [7, 8])),
    '',
    `## 0.5.8: draft ${PRISM_DRAFT.draft} of ${PRISM_DRAFT.log}`,
    '',
    ...draftMd(saved, PRISM_DRAFT.log, PRISM_DRAFT.draft, as, [7, 8]),
    '',
    '## 0.5.7: calls as played, 0.5.6 and 0.5.7 side by side',
    '',
    ...asPlayedMd(asPlayed(saved, as)),
    '',
    `## 0.5.7: draft ${WITCHMAIL_DRAFT.draft} of ${WITCHMAIL_DRAFT.log}`,
    '',
    ...draftMd(saved, WITCHMAIL_DRAFT.log, WITCHMAIL_DRAFT.draft, as),
    '',
  ];
}
function marksMd(a: Analysis): string[] {
  const out = ['## 0.5.0', '', `Log written by: ${a.version || 'unknown'}`, '', ...markExtraLines(a.extra).map((l) => `- ${l}`), ''];
  if (a.extra.bonus.length) {
    out.push('| draft | card | bonus | item read |', '| --- | --- | --- | --- |');
    for (const b of a.extra.bonus) out.push(`| ${b.draft} | ${b.slot} | ${b.n} | ${cell(b.name)} |`);
    out.push('');
  }
  out.push(...modelLines().map((l) => `- ${l}`), '');
  const full = fullDataOnce();
  out.push(
    '## Infernus tier 4 at popularity weight 1.0 (0.4.0), 0.5 alone (0.5.0) and now (0.2 with unbacked popularity taken off, 0.5.2)',
    '',
    ...infernusTable(full),
    '',
  );
  out.push('## Gap list', '', ...gapMd(full));
  return out;
}
function tablesMd(a: Analysis): string[] {
  const out = ['', '## Picks', '', a.picks.length ? '| draft | card | slot | enhanced |\n| --- | --- | --- | --- |' : 'No pick line.'];
  for (const p of a.picks) out.push(`| ${p.draft} | ${cell(p.name)} | ${p.slot} | ${p.enhanced ? 'yes' : 'no'} |`);
  out.push(
    '',
    '## Imbue suggestions',
    '',
    a.imbue.length ? '| hero | item | suggested | picker | matches and win rate per ability |\n| --- | --- | --- | --- | --- |' : 'No imbue line.',
  );
  for (const r of a.imbue)
    out.push(
      `| ${r.hero} | ${cell(r.item)} | ${r.bar} ${cell(r.ability)} | ${r.picker ? 'seen' : 'not seen'} | ${cell(r.stats.map((x) => `${x.bar} ${x.ability}: ${x.matches}, ${pct(x.wins, x.matches)}`).join('; ')) || 'no rows'} |`,
    );
  out.push(
    '',
    '## Owned slots',
    '',
    a.slots.length ? '| slot | icon class | route | name | candidates when not named |\n| --- | --- | --- | --- | --- |' : 'No slot line.',
  );
  for (const s of a.slots) out.push(`| ${s.slot} | ${s.cls} | ${s.route} | ${cell(s.name)} | ${cell(s.candidates.join(', '))} |`);
  return out;
}
function diagnosticsMd(a: Analysis): string[] {
  const out = ['', '## Diagnostics', '', hoverVerdict(a), pipVerdict(a), ''];
  const kinds = DIAG_KINDS.filter((k) => a.diag.some((d) => d.kind === k));
  out.push(
    `Lines by kind: ${kinds.map((k) => `${k} ${a.diag.filter((d) => d.kind === k).length}`).join(', ') || 'none'}. \`t\` is ms since the script loaded.`,
    '',
    '| at | kind | line |',
    '| --- | --- | --- |',
  );
  for (const d of a.diag) out.push(`| ${d.at} | ${d.kind} | ${cell(d.text.length > 3000 ? d.text.slice(0, 3000) + ' (cut)' : d.text)} |`);
  if (a.errors.length) out.push('', '## Script errors', '', ...a.errors.map((e) => `- ${cell(e)}`));
  out.push('');
  return out;
}

/** REPORT.md: the verdict lines, then every draft. */
export function reportMd(a: Analysis, source: string, when: string, as: CallAs = callAs, logsDir = logsDirOf()): string {
  const out = [`# SB helper ${VERSION} report`, '', `Read from \`${source}\` at ${when}.`, ''];
  if (!a.lines) return out.concat([NO_LINES, '']).join('\n');
  const sc = screens(a);
  out.push(...sc[0].map((l) => `- ${l}`), ...sc[sc.length - 2].map((l) => `- ${l}`), ...sc[sc.length - 1].map((l) => `- ${l}`), '');
  out.push(...draftsMd(a), '', '## Picks that differed from the advice', '', ...differedMd(a), '');
  out.push(...replayMd(as, logsDir), ...marksMd(a), ...tablesMd(a), ...diagnosticsMd(a));
  return out.join('\n');
}
