// npm run report [-- <console.log>]: keeps a dated copy of the game's console.log, runs the app's engine on every
// draft the mod logged, and writes REPORT.md (every draft) and report/screen-NN.png (at most 10 phone screens of
// at most 60 words, label lines only). The watcher's logs/sbh-live.log is read too when it holds more mod lines:
// the game writes console.log afresh at each start, so lines from before a restart are only there.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  callFor,
  callOn,
  gradesOf,
  imbueStats,
  itemByName,
  rankCall,
  ruleCall,
  suggestImbue,
  unpackFit,
  withPopularity,
  withRules,
  type Call,
  type Extras,
  type Fitted,
  type Reads,
  type Rules,
} from '../src/draft/core.ts';
import type { ModelFile } from '../src/draft/model.ts';
import { MAX_HIGH_ELO_SCREENS, PLAN_DRAFTS, highEloScreens, screensMd, type AbilityOrdersFile, type Call059, type Screen } from './report-drafts.ts';
import { readYardstick } from './train/yardstick.ts';
import { softmax, utilities, xCards } from './train/fit-pairs.ts';
import { infoOf } from './train/fit.ts';
import { readPairedFit } from './train/qualifying.ts';
import { asPlayed, asPlayedMd, choicesOf, draftMd, savedChoices, withNamedLog, type CallAs } from './report-choices.ts';
import { beforeMarks, markExtras, markExtraLines, gapMd, infernusTable, modelLines, type MarkExtras } from './report-marks.ts';
import { CITADEL, ROOT, VERSION, etStamp } from './lib.ts';
import { PLAIN_FIT_FILE, fullData, fullInput, slimData, type FullData } from './slim.ts';

export const NO_LINES = 'No mod lines in console.log';
export const MAX_SCREENS = 10;
export const MAX_WORDS = 60;

export interface Line {
  kind: string;
  /** Clock text of the log line (`12/07 11:27:01`), '' when the line has none. */
  at: string;
  /** The line's JSON, null when it did not parse (a chunk missing). */
  value: any;
}

/** The mod's lines, long values joined back from their chunks. */
export function parseLog(text: string): Line[] {
  const out: Line[] = [];
  let open: { kind: string; at: string; of: number; parts: string[] } | null = null;
  const close = (): void => {
    if (!open) return;
    let value: any = null;
    try {
      value = JSON.parse(open.parts.join(''));
    } catch (e) {
      value = open.kind === 'error' ? open.parts.join('') : null;
    }
    out.push({ kind: open.kind, at: open.at, value });
    open = null;
  };
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = /SBH (\S+) (\d+)\/(\d+): (.*)$/.exec(raw);
    if (!m) continue;
    const at = /^(\d\d\/\d\d \d\d:\d\d:\d\d)/.exec(raw)?.[1] ?? '';
    if (m[2] === '1') {
      close();
      open = { kind: m[1], at, of: Number(m[3]), parts: [m[4]] };
    } else if (open && open.kind === m[1]) open.parts.push(m[4]);
    if (open && open.parts.length >= open.of) close();
  }
  close();
  return out;
}

/** What the app's engine says for a logged draft: its call and the three scores (2 decimals, null for an unread card). */
export type AppCall = (reads: Reads, version?: string) => { call: string; scores: (number | null)[]; tie?: string } | null;

let full: FullData | null = null;
let model: ModelFile | null | undefined;
/**
 * The engine as the build that wrote the log ran it: before 0.5.0 at popularity weight 1.0 with no build fit or bonus
 * picture; from 0.5.0 at 0.5 with the model the mod carries and the pictures. So old logs still compare like for like.
 */
export const appEngine: AppCall = (reads, version) => {
  full ??= fullData();
  const input = fullInput(full, reads.hero);
  if (!input) return null;
  const grades = gradesOf(full.tiers, input.items);
  let c;
  if (beforeMarks(version)) c = withPopularity(1.0, () => callFor(input, grades, { ...reads, seq: undefined }));
  else {
    if (model === undefined) model = existsSync(join(ROOT, 'data', 'model.json')) ? JSON.parse(readFileSync(join(ROOT, 'data', 'model.json'), 'utf8')) : null;
    slim ??= slimData(full);
    const v5 = /^0\.5\.(\d+)/.exec(String(version));
    // the enhanced win-rate rule came with 0.5.6; the win term under the hero's average, shrunk rates and ties with 0.5.7;
    // the rows weighed by the merged setting with 0.5.8; the cards ordered by the fitted table with 0.5.9, by 0.5.10's table from 0.5.10
    const minor = v5 ? Number(v5[1]) : 99;
    const call = () => callFor(input, grades, reads, { model, images: slim!.images, fitted: minor < 9 ? null : shipped(minor === 9 ? 9 : 10) });
    // 0.5.11 shows the same call as signs and model rows (rules 11): a 0.5.10 log is replayed under rules 10; 0.5.12 shows
    // the hero's letter and other hover rows (rules 12): a 0.5.11 log is replayed under rules 11; 0.5.13 shows three hover
    // rows (rules 13): a 0.5.12 log is replayed under rules 12; 0.5.14 puts the re-roll box on the cards' scale (rules 14):
    // a 0.5.13 log is replayed under rules 13
    const run = () =>
      minor < 14
        ? withRules(
            minor < 6 ? 5 : minor < 7 ? 6 : minor < 8 ? 7 : minor < 9 ? 8 : minor < 10 ? 9 : minor < 11 ? 10 : minor < 12 ? 11 : minor < 13 ? 12 : 13,
            call,
          )
        : call();
    // 0.5.0 halved the popularity weight; the unbacked-popularity rule came with 0.5.1; 0.5.2 has popularity 0.2, build fit 0.25
    const v = String(version);
    c = /^0\.5\.0\b/.test(v) ? withPopularity(0.5, run, 0, 0.5) : /^0\.5\.1\b/.test(v) ? withPopularity(0.5, run, 0.75, 0.5) : run();
  }
  return {
    call: c.call,
    scores: c.plates.map((p) => (p.score === null ? null : Math.round(p.score * 100) / 100)),
    tie: c.tie ? c.plates[c.tie - 1].name : undefined,
  };
};
let plainFit: Fitted | null | undefined;
let fitNow: Fitted | null | undefined;
/**
 * The fitted table a build carries: under rules 9 the 0.5.9 table (data/fit-059.json), from rules 10 the one this
 * checkout's mod carries (the slimmed data: data/fit-0510.json when it exists); null when there is none.
 */
function shipped(rules: Rules = 14): Fitted | null {
  if (rules === 9) {
    if (plainFit === undefined) plainFit = existsSync(PLAIN_FIT_FILE) ? unpackFit(JSON.parse(readFileSync(PLAIN_FIT_FILE, 'utf8')).table) : null;
    return plainFit;
  }
  if (fitNow === undefined) {
    slim ??= slimData((full ??= fullData()));
    fitNow = slim.fitted ? unpackFit(slim.fitted) : null;
  }
  return fitNow;
}
/** A draft under the rules of 0.5.6 to 0.5.14 (6 to 14), with this checkout's data, model, pictures and fitted table. */
export const callAs: CallAs = (reads: Reads, rules: Rules): Call | null => {
  const rule = withRules(rules, () => ruleAs(reads));
  return rule && callOnAs(reads, rules, rule);
};
function sideOf(reads: Reads): { input: NonNullable<ReturnType<typeof fullInput>>; grades: Map<number, string>; extras: Extras } | null {
  full ??= fullData();
  const input = fullInput(full, reads.hero);
  if (!input) return null;
  if (model === undefined) model = existsSync(join(ROOT, 'data', 'model.json')) ? JSON.parse(readFileSync(join(ROOT, 'data', 'model.json'), 'utf8')) : null;
  slim ??= slimData(full);
  return { input, grades: gradesOf(full.tiers, input.items), extras: { model, images: slim.images } };
}
/** The rule call of a draft (`ruleCall` in core.ts) with this checkout's data: under rules 8 and up it is one call. */
export function ruleAs(reads: Reads): Call | null {
  const s = sideOf(reads);
  return s && ruleCall(s.input, s.grades, reads, s.extras);
}
/** `callAs` from a rule call already worked out (`ruleAs`), so one set under several rules pays for the rule call once. */
export function callOnAs(reads: Reads, rules: Rules, rule: Call): Call | null {
  const s = sideOf(reads);
  return s && withRules(rules, () => callOn(s.input, s.grades, reads, { ...s.extras, fitted: rules >= 9 ? shipped(rules) : null }, rule));
}
/** 0.5.9's call as the mod makes it: the fitted table on 0.5.8's rows; null before npm run qualifying. */
export const callAs059: Call059 = (reads) => (shipped(9) ? callAs(reads, 9) : null);
/** The match the 0.5.7 plan started from: Solomon, where enhanced Vampiric Burst was called over Witchmail. */
export const WITCHMAIL_DRAFT = { log: 'console-2026-12-08-2328.log', draft: 16 };
/** The draft the 0.5.8 plan started from: the same match, where 0.5.7 called a re-roll on Prism Blast. */
export const PRISM_DRAFT = { log: 'console-2026-12-08-2328.log', draft: 15 };

/** One imbue suggestion the mod made: the item, the ability, and how the item did on each of the hero's abilities. */
export interface ImbueRow {
  hero: number;
  item: string;
  bar: number;
  ability: string;
  /** The picker showed the suggestion filled. */
  picker: boolean;
  stats: { bar: number; ability: string; matches: number; wins: number }[];
}
/** Matches and wins of `item` on each ability of `hero`, from data/imbue.json; [] when there are none. */
export type ImbueLookup = (hero: number, item: string) => ImbueRow['stats'];
let slim: ReturnType<typeof slimData> | null = null;
export const imbueLookup: ImbueLookup = (hero, item) => {
  full ??= fullData();
  slim ??= slimData(full);
  const it = itemByName(full.items, item);
  const h = full.heroes.find((x) => x.id === hero);
  if (!it || !h) return [];
  const name = (bar: number): string => full!.abilities.find((a) => a.class_name === h.abilities[bar - 1])?.name ?? '';
  return imbueStats(slim.imbue[String(hero)]?.[String(it.id)])
    .map((r) => ({ bar: r.bar, ability: name(r.bar), matches: r.matches, wins: r.wins }))
    .sort((x, y) => x.bar - y.bar);
};
export { suggestImbue };

export interface DraftRow {
  /** Game start the draft belongs to (1 = first `start` line). */
  load: number;
  n: number;
  at: string;
  redraw: boolean;
  round: number;
  choice: number;
  hero: number;
  cards: string[];
  rerolls: number | null;
  owned: number[];
  mod: string;
  /** The card the mod marked beside the one to take (0.5.7, a close call); '' when none. */
  modTie: string;
  nowTie: string;
  modScores: (number | null)[];
  app: string;
  appScores: (number | null)[];
  same: boolean;
  ms: number;
  /** Ms from the third card's reveal to the plates; null when the line carries none (0.3.0, or no reveal seen). */
  revealMs: number | null;
  /** What the build that runs this report calls for the same draft, and its scores. */
  now: string;
  nowScores: (number | null)[];
}
/** A version later than any gated one: the engine as this checkout has it. */
const CURRENT = '99.0.0';
export interface Analysis {
  lines: number;
  drafts: DraftRow[];
  picks: { draft: number; name: string; slot: number; enhanced: boolean }[];
  /** One entry per grid slot and icon seen: its last naming route. */
  slots: { slot: number; cls: string; route: string; name: string; candidates: string[] }[];
  seen: { reroll: boolean; pips: boolean; restart: boolean; hover: boolean; imbue: boolean; picker: boolean };
  imbue: ImbueRow[];
  errors: string[];
  /** Every diagnostic line (see DIAG_KINDS), in log order, as logged. */
  diag: { kind: string; at: string; text: string }[];
  /** The version of the last `start` line. */
  version: string;
  /** 0.5.0: bonus pictures, buyable points, cost outside drafts. */
  extra: MarkExtras;
}
/**
 * The picks where the player took another card than the one the mod called (or picked when it called a re-roll):
 * what the log's build scored, what was taken, and what this build calls for the same draft.
 */
export function differed(
  a: Analysis,
): { draft: number; cards: string[]; scores: (number | null)[]; call: string; took: string; now: string; nowScores: (number | null)[]; back: boolean }[] {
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
/** Lines REPORT.md prints whole under Diagnostics: what one match says about hover, pips, card timing and script cost. */
export const DIAG_KINDS = [
  'start',
  'api',
  'state',
  'set',
  'card',
  'plate',
  'hover',
  'reroll',
  'pips',
  'pipdump',
  'imbue',
  'picker',
  'resume',
  'perf',
  'ability',
  'bonusprobe',
  'bonuswide',
  'bonustip',
  'bonussweep',
  'bonussweepstart',
  'bonusask',
  'bonusaskstart',
];
/** Pictures and items for naming bonus pictures; lazy, since it needs the extracted vdata. */
export type ImageSource = () => { images: Record<string, number[]>; items: any[] };
const imageSource: ImageSource = () => {
  full ??= fullData();
  slim ??= slimData(full);
  return { images: slim.images, items: full.items };
};

const sameScores = (a: (number | null)[], b: (number | null)[]): boolean =>
  a.length === b.length && a.every((x, i) => (x === null || b[i] === null ? x === b[i] : Math.abs(x - (b[i] as number)) < 0.011));

export function analyse(lines: Line[], engine: AppCall = appEngine, lookup: ImbueLookup = imbueLookup, pictures: ImageSource = imageSource): Analysis {
  const a: Analysis = {
    lines: lines.length,
    drafts: [],
    picks: [],
    slots: [],
    seen: { reroll: false, pips: false, restart: false, hover: false, imbue: false, picker: false },
    imbue: [],
    errors: [],
    diag: [],
    version: '',
    extra: { bonus: [], marked: 0, buyable: 0, buyableBy: 'none marked', bought: 0, boughtMarked: 0, idle: null },
  };
  let hero = 0;
  let load = 0;
  let firstOfLoad = true;
  const slots = new Map<string, Analysis['slots'][number]>();
  for (const l of lines) {
    const v = l.value;
    if (DIAG_KINDS.indexOf(l.kind) >= 0) a.diag.push({ kind: l.kind, at: l.at, text: v === null ? 'line did not parse' : JSON.stringify(v) });
    if (l.kind === 'start') {
      a.version = v?.version ?? a.version;
      load++;
      firstOfLoad = true;
      continue;
    }
    if (l.kind === 'error') a.errors.push(String(v));
    if (!v || typeof v !== 'object') continue;
    if (l.kind === 'draft') {
      // The script started in the middle of a match: the game was restarted (console.log starts afresh, so the
      // lines from before are only in the watcher's copy).
      if (firstOfLoad && !v.redraw && (v.round > 1 || v.choice > 1 || a.drafts.length > 0)) a.seen.restart = true;
      firstOfLoad = false;
      if (v.hero) hero = v.hero;
      const reads: Reads = {
        hero: v.hero,
        enemies: v.enemies ?? [],
        cards: v.cards ?? [],
        round: v.round,
        choice: v.choice,
        rerolls: v.rerolls ?? null,
        owned: v.owned ?? [],
        ownedEnhanced: v.ownedEnhanced ?? [],
        seq: Array.isArray(v.seq) ? v.seq : undefined,
      };
      const modHasCall = !/^none/.test(String(v.call));
      const app = modHasCall || reads.hero ? engine(reads, a.version) : null;
      const cur = reads.hero ? engine(reads, CURRENT) : null;
      a.drafts.push({
        load: Math.max(1, load),
        n: v.draft,
        at: l.at,
        redraw: !!v.redraw,
        round: v.round,
        choice: v.choice,
        hero: v.hero,
        cards: reads.cards.map((c) => c.name + (c.enhanced ? ' (enhanced)' : '')),
        rerolls: reads.rerolls,
        owned: reads.owned,
        mod: String(v.call),
        modTie: typeof v.tie === 'string' ? v.tie : '',
        nowTie: cur?.tie ?? '',
        modScores: v.scores ?? [],
        app: app ? app.call : 'no call (no data for this hero)',
        appScores: app ? app.scores : [],
        same:
          !!app && modHasCall && app.call === v.call && (app.tie ?? '') === (typeof v.tie === 'string' ? v.tie : '') && sameScores(v.scores ?? [], app.scores),
        ms: Number(v.ms) || 0,
        revealMs: typeof v.revealMs === 'number' ? v.revealMs : null,
        now: cur ? cur.call : '',
        nowScores: cur ? cur.scores : [],
      });
    } else if (l.kind === 'pick') a.picks.push({ draft: v.draft, name: v.name, slot: v.slot, enhanced: !!v.enhanced });
    else if (l.kind === 'slot')
      slots.set(`${Math.max(1, load)}:${v.slot}:${v.cls}:${v.type}:${v.tier}`, {
        slot: v.slot,
        cls: v.cls,
        route: v.route,
        name: v.name ?? '',
        candidates: v.candidates ?? [],
      });
    else if (l.kind === 'reroll' && v.plate) a.seen.reroll = true;
    else if (l.kind === 'pips' && Array.isArray(v.outlined) && v.outlined.length) a.seen.pips = true;
    else if (l.kind === 'hover') a.seen.hover = true;
    else if (l.kind === 'resume') a.seen.restart = true;
    else if (l.kind === 'imbue' && v.item && v.bar) {
      let row = a.imbue.find((r) => r.hero === hero && r.item === v.item);
      if (!row) {
        row = { hero, item: String(v.item), bar: Number(v.bar), ability: String(v.ability ?? ''), picker: false, stats: lookup(hero, String(v.item)) };
        if (!row.ability) row.ability = row.stats.find((x) => x.bar === row!.bar)?.ability ?? '';
        a.imbue.push(row);
      }
      if (v.picker) {
        row.picker = true;
        a.seen.picker = true;
      } else a.seen.imbue = true;
    }
  }
  a.slots = [...slots.values()];
  if (lines.some((l) => l.kind === 'draft' || l.kind === 'pips' || l.kind === 'perf')) {
    const p = pictures();
    a.extra = markExtras(lines, p.images, p.items);
  }
  return a;
}

const words = (s: string): number => s.split(/\s+/).filter(Boolean).length;
const yes = (b: boolean): string => (b ? 'seen' : 'not seen');
const nums = (xs: (number | null)[]): string => (xs.length ? xs.map((x) => (x === null ? '?' : x.toFixed(2))).join(', ') : 'none');
const pct = (wins: number, matches: number): string => (matches ? `${((100 * wins) / matches).toFixed(1)} percent` : 'no');
/** `<min>-<max> ms` over the drafts' first draws (redraws left out). */
export function plateDelay(a: Analysis): string {
  const ms = a.drafts.filter((d) => !d.redraw && d.revealMs !== null).map((d) => d.revealMs as number);
  return ms.length ? `${Math.min(...ms)}-${Math.max(...ms)} ms` : 'not logged';
}
/** Keeps a screen's label lines inside the word limit: the longest value is cut until they fit. */
export function fit(lines: string[]): string[] {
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

/** The phone screens, in the plan's order. Every line is `Label: value`. */
export function screens(a: Analysis): string[][] {
  if (!a.lines) return [[NO_LINES]];
  const out: string[][] = [];
  const named = a.slots.filter((s) => s.route !== 'none').length;
  const same = a.drafts.filter((d) => d.same).length;
  const slowest = a.drafts.filter((d) => !d.redraw).reduce((m, d) => Math.max(m, d.ms), 0);
  out.push([
    `Drafts: ${same} of ${a.drafts.length} same as app`,
    `Slowest: ${slowest} ms`,
    `Plate delay: ${plateDelay(a)}`,
    `Owned: ${named} of ${a.slots.length} slots named`,
    `Advised points buyable: ${a.extra.buyable} of ${a.extra.marked}`,
  ]);
  const differ = a.drafts.filter((d) => !d.same);
  // one screen per imbue suggestion (at most 4 when drafts differ too), the differing drafts in what is left
  const imbueRoom = Math.min(a.imbue.length, differ.length ? 4 : MAX_SCREENS - 3);
  const room = MAX_SCREENS - 3 - imbueRoom;
  differ.slice(0, room).forEach((d, i) => {
    const s = [
      `Draft: ${d.n}, round ${d.round} choice ${d.choice}`,
      `Cards: ${d.cards.join(', ')}`,
      `Mod: ${d.mod}`,
      `App: ${d.app}`,
      `Mod scores: ${nums(d.modScores)}`,
      `App scores: ${nums(d.appScores)}`,
    ];
    if (i === room - 1 && differ.length > room) s.push(`More differing drafts: ${differ.length - room} in REPORT.md`);
    out.push(s);
  });
  a.imbue.slice(0, imbueRoom).forEach((r, i) => {
    const s = [
      `Imbue item: ${r.item}`,
      `Suggested: ${r.bar} ${r.ability}`.trim(),
      ...r.stats.map((x) => `Ability ${x.bar}: ${x.ability}, ${x.matches} matches, ${pct(x.wins, x.matches)} win rate`),
    ];
    if (!r.stats.length) s.push('Abilities: no rows in data/imbue.json');
    if (i === imbueRoom - 1 && a.imbue.length > imbueRoom) s.push(`More imbue suggestions: ${a.imbue.length - imbueRoom} in REPORT.md`);
    out.push(s);
  });
  const by = (r: string): number => a.slots.filter((s) => s.route === r).length;
  const unnamed = a.slots.filter((s) => s.route === 'none');
  const owned = [`By class: ${by('class')}`, `By icon name: ${by('localize')}`, `By tooltip: ${by('tooltip')}`, `Not named: ${unnamed.length}`];
  if (unnamed.length) owned.push(`First not named: slot ${unnamed[0].slot}, ${unnamed[0].candidates.slice(0, 3).join(' or ') || 'no item fits'}`);
  out.push(owned);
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

const parsed = (a: Analysis, kind: string): any[] =>
  a.diag
    .filter((d) => d.kind === kind)
    .map((d) => {
      try {
        return JSON.parse(d.text);
      } catch {
        return {};
      }
    });
/** One line on why a plate did or did not answer the mouse, from the api, plate, card and hover lines. */
export function hoverVerdict(a: Analysis): string {
  const hov = parsed(a, 'hover');
  if (hov.length) return `Hover: ${hov.length} tips shown, by ${[...new Set(hov.map((h) => h.via ?? 'event'))].join(', ')}.`;
  const api = parsed(a, 'api')[0];
  const plates = parsed(a, 'plate');
  if (!api && !plates.length) return 'Hover: no tip shown, and this build logged no api or plate line.';
  const cardHover = parsed(a, 'card').some((c) => String(c.cls).indexOf(':hover') >= 0);
  return `Hover: no tip shown. Mouse position call: ${api && api.cursor ? 'works' : 'not offered'}. Hover style call: ${api && api.hoverCall ? 'offered' : 'not offered'}. Plate lines: ${plates.length}, plates placed: ${plates.filter((p) => (p.plates ?? []).some((x: any) => x.plate)).length}. A card showed hover: ${cardHover ? 'yes' : 'no'}.`;
}
/** One line on the pip search: marked, or the step where the search stopped. */
export function pipVerdict(a: Analysis): string {
  const pips = parsed(a, 'pips').filter((p) => Array.isArray(p.want));
  if (!pips.length) return 'Pips: no pip line.';
  const marked = pips.filter((p) => (p.outlined ?? []).length).length;
  const stops = new Map<string, number>();
  for (const p of pips)
    for (const d of p.diag ?? []) {
      const stop = !d.slot
        ? 'no ability slot found'
        : !d.column
          ? 'slot found, no pip column'
          : !d.spare
            ? 'no spare panel'
            : !d.anchorAt
              ? 'column found, not placed on screen'
              : !d.rootAt
                ? 'the mod root is not placed'
                : !d.pill
                  ? 'pill not found, overlay failed'
                  : 'style refused and overlay failed';
      stops.set(stop, (stops.get(stop) ?? 0) + 1);
    }
  const walk = pips
    .map((p) => p.walk)
    .filter(Boolean)
    .at(-1);
  return `Pips: ${marked} of ${pips.length} pip lines marked a pill.${stops.size ? ` Search stopped at: ${[...stops].map(([k, n]) => `${k} (${n})`).join(', ')}.` : ''}${walk ? ` Last walk: ${walk.walked} panels, ${walk.roots} abilities panels, ${walk.slots} slots with pips, ${walk.outside} outside, ${walk.ms} ms.` : ''}`;
}
const cell = (s: string): string => s.replace(/\|/g, '/').replace(/\n/g, ' ');
/** REPORT.md: the verdict lines, then every draft. */
/** 0.5.10's new logit on a logged draft (build/train/fit-0510.json); a null call without the fit or for an unread card. */
function callAs0510(): Call059 {
  const f = readPairedFit();
  if (!f) return () => null;
  full ??= fullData();
  const info = infoOf(full.items);
  return (reads) => {
    const c = callAs(reads, 8);
    const cards = c ? xCards(reads, c, info) : null;
    if (!c || !cards) return null;
    const u = utilities(f.logit, { m: 0, hero: reads.hero, cards, kept: -1 });
    return rankCall(c, u, softmax(u));
  };
}
/**
 * The High-elo drafts screens (plan R15) and the date of the yardstick run they show. The log the plan names may be kept
 * only under plans/ (gitignored); its drafts 1 and 8 are read from there then.
 */
export function highElo(
  as: CallAs = callAs,
  logsDir = process.env.SBH_LOGS ?? join(ROOT, 'logs'),
  as059: Call059 = callAs059,
): { screens: Screen[]; date: string } {
  const saved = savedChoices(logsDir, parseLog);
  full ??= fullData();
  const names = {
    hero: (id: number) => full!.heroes.find((h) => h.id === id)?.name ?? `hero ${id}`,
    itemId: (n: string) => itemByName(full!.items, n)?.id ?? null,
  };
  const planLog = join(ROOT, 'plans', PLAN_DRAFTS.log);
  // the plan's log may also be kept in logs/ inside a longer copy of the same game session: its choices count once
  const withPlan =
    saved.some((c) => c.log === PLAN_DRAFTS.log) || !existsSync(planLog)
      ? saved
      : withNamedLog(saved, choicesOf(parseLog(readFileSync(planLog, 'utf8')), PLAN_DRAFTS.log));
  const y = readYardstick();
  const ordersFile = join(ROOT, 'data', 'ability-orders.json');
  const orders = existsSync(ordersFile) ? (JSON.parse(readFileSync(ordersFile, 'utf8')) as AbilityOrdersFile) : null;
  const screens = highEloScreens(y, withPlan, as, as059, names, callAs0510(), orders);
  if (screens.length > MAX_HIGH_ELO_SCREENS) throw new Error(`${screens.length} high-elo screens`);
  return { screens, date: (y?.made ?? etStamp(new Date())).slice(0, 10) };
}

export function reportMd(a: Analysis, source: string, when: string, as: CallAs = callAs, logsDir = process.env.SBH_LOGS ?? join(ROOT, 'logs')): string {
  const out = [`# SB helper ${VERSION} report`, '', `Read from \`${source}\` at ${when}.`, ''];
  if (!a.lines) return out.concat([NO_LINES, '']).join('\n');
  const sc = screens(a);
  out.push(...sc[0].map((l) => `- ${l}`), ...sc[sc.length - 2].map((l) => `- ${l}`), ...sc[sc.length - 1].map((l) => `- ${l}`), '');
  out.push(
    '## Drafts',
    '',
    '| start | draft | at | round | choice | cards | re-rolls | owned ids | mod call | app call | mod scores | app scores | same | ms | reveal ms |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  );
  for (const d of a.drafts) {
    out.push(
      `| ${d.load} | ${d.n}${d.redraw ? ' (redraw)' : ''} | ${d.at} | ${d.round} | ${d.choice} | ${cell(d.cards.join(', '))} | ${d.rerolls ?? 'unread'} | ${d.owned.join(' ') || 'none'} | ${cell(d.mod)} | ${cell(d.app)} | ${nums(d.modScores)} | ${nums(d.appScores)} | ${d.same ? 'yes' : '**no**'} | ${d.ms} | ${d.revealMs ?? 'none'} |`,
    );
  }
  out.push('', '## Picks that differed from the advice', '', ...differedMd(a), '');
  const saved = savedChoices(logsDir, parseLog);
  const he = highElo(as, logsDir);
  out.push(...screensMd(he.screens, he.date, 2), '');
  out.push('## 0.5.8: calls as played, 0.5.7 and 0.5.8 side by side', '', ...asPlayedMd(asPlayed(saved, as, [7, 8])), '');
  out.push(`## 0.5.8: draft ${PRISM_DRAFT.draft} of ${PRISM_DRAFT.log}`, '', ...draftMd(saved, PRISM_DRAFT.log, PRISM_DRAFT.draft, as, [7, 8]), '');
  out.push('## 0.5.7: calls as played, 0.5.6 and 0.5.7 side by side', '', ...asPlayedMd(asPlayed(saved, as)), '');
  out.push(`## 0.5.7: draft ${WITCHMAIL_DRAFT.draft} of ${WITCHMAIL_DRAFT.log}`, '', ...draftMd(saved, WITCHMAIL_DRAFT.log, WITCHMAIL_DRAFT.draft, as), '');
  out.push('## 0.5.0', '', `Log written by: ${a.version || 'unknown'}`, '', ...markExtraLines(a.extra).map((l) => `- ${l}`), '');
  if (a.extra.bonus.length) {
    out.push('| draft | card | bonus | item read |', '| --- | --- | --- | --- |');
    for (const b of a.extra.bonus) out.push(`| ${b.draft} | ${b.slot} | ${b.n} | ${cell(b.name)} |`);
    out.push('');
  }
  out.push(...modelLines().map((l) => `- ${l}`), '');
  full ??= fullData();
  out.push(
    '## Infernus tier 4 at popularity weight 1.0 (0.4.0), 0.5 alone (0.5.0) and now (0.2 with unbacked popularity taken off, 0.5.2)',
    '',
    ...infernusTable(full),
    '',
  );
  out.push('## Gap list', '', ...gapMd(full));
  out.push('', '## Picks', '', a.picks.length ? '| draft | card | slot | enhanced |\n| --- | --- | --- | --- |' : 'No pick line.');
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
  out.push('', '## Diagnostics', '', hoverVerdict(a), pipVerdict(a), '');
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
  return out.join('\n');
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** One phone screen as a page exactly one screen tall (390x844 css px, 780x1688 at 2x). */
export function screenHtml(lines: string[], n: number, of: number): string {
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

/** Keeps a dated copy of the raw log: the game writes console.log afresh at its next start. */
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

/** Writes REPORT.md and the screens' pages; `shoot` turns one page into a PNG. Returns the PNG paths. */
export function writeReport(
  text: string | null,
  source: string,
  outDir: string,
  mdPath: string,
  shoot: (base: string, html: string) => void,
  engine: AppCall = appEngine,
  lookup: ImbueLookup = imbueLookup,
): { a: Analysis; pngs: string[] } {
  const a = analyse(text === null ? [] : parseLog(text), engine, lookup);
  writeFileSync(mdPath, reportMd(a, source, `${etStamp(new Date())} ET`));
  mkdirSync(outDir, { recursive: true });
  const he = highElo();
  writeFileSync(join(outDir, 'high-elo-drafts.md'), screensMd(he.screens, he.date).join('\n'));
  for (const f of readdirSync(outDir)) if (/^screen-\d+/.test(f)) rmSync(join(outDir, f));
  const sc = screens(a);
  if (sc.length > MAX_SCREENS) throw new Error(`${sc.length} screens`);
  const pngs: string[] = [];
  sc.forEach((lines, i) => {
    const base = join(outDir, `screen-${String(i + 1).padStart(2, '0')}`);
    writeFileSync(`${base}.html`, screenHtml(lines, i + 1, sc.length));
    shoot(base, `${base}.html`);
    pngs.push(`${base}.png`);
  });
  return { a, pngs };
}

export function phoneShot(base: string, html: string): void {
  const tool = join(homedir(), '.claude', 'local-tools', 'phone-shot.sh');
  execFileSync(tool, [base, 'html', html], { stdio: ['ignore', 'pipe', 'inherit'] });
  rmSync(`${base}.cuts.json`, { force: true });
}

/**
 * The log to read: the game's console.log, or the watcher's file when that holds more mod lines of the same sitting
 * (lines from before a restart). A watcher file whose last line is older than console.log's first is an earlier
 * match and is never used.
 */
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
  const { a, pngs } = writeReport(text, log, process.env.SBH_REPORT_DIR ?? join(ROOT, 'report'), process.env.SBH_OUT ?? join(ROOT, 'REPORT.md'), phoneShot);
  console.log(a.lines ? screens(a)[0].join('; ') : NO_LINES);
  console.log(`REPORT.md written; ${pngs.length} screens: ${pngs.join(', ')}`);
}
