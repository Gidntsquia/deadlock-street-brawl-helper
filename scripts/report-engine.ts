// The engine the report replays logged drafts with: this checkout's data, model, pictures and fitted tables, under the
// scoring rules of the build that wrote the log (`appEngine`) or of any replayable rules (`callAs`).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { callFor } from '../src/draft/call.ts';
import { type Fitted, unpackFit } from '../src/draft/fitted.ts';
import { imbueStats } from '../src/draft/imbue.ts';
import { gradesOf, itemByName } from '../src/draft/items.ts';
import type { ModelFile } from '../src/draft/model.ts';
import { withPopularity } from '../src/draft/scoring.ts';
import type { Call, Extras, Reads } from '../src/draft/types.ts';
import { callForAs, callOnAs as callOnAsRules, CURRENT_RULES, ruleCallAs, type Rules } from './old-rules.ts';
import type { CallAs } from './report-choices.ts';
import { beforeMarks } from './report-marks.ts';
import { ROOT } from './lib.ts';
import { PLAIN_FIT_FILE, fullData, fullInput, slimData, type FullData } from './slim.ts';

/** What the app's engine says for a logged draft: its call and the three scores (2 decimals, null for an unread card). */
export type AppCall = (reads: Reads, version?: string) => { call: string; scores: (number | null)[]; tie?: string } | null;

let full: FullData | null = null;
let slim: ReturnType<typeof slimData> | null = null;
let model: ModelFile | null | undefined;
let plainFit: Fitted | null | undefined;
let fitNow: Fitted | null | undefined;

/**
 * Load the data from the committed files alone, with no extracted game files: the class table and the shop pictures
 * stay empty, so only drafts with no pictured bonus item are called as the mod calls them.
 */
export function loadCommittedOnly(): void {
  full ??= fullData();
  slim ??= slimData(full, '');
}

function loaded(): { full: FullData; slim: ReturnType<typeof slimData> } {
  full ??= fullData();
  slim ??= slimData(full);
  return { full, slim };
}
function modelFile(): ModelFile | null {
  if (model === undefined) model = existsSync(join(ROOT, 'data', 'model.json')) ? JSON.parse(readFileSync(join(ROOT, 'data', 'model.json'), 'utf8')) : null;
  return model ?? null;
}

/**
 * The fitted table a build carries: the older table (data/fit-059.json) for the older rules, else the one this
 * checkout's mod carries (the slimmed data: data/fit-0510.json when it exists); null when there is none.
 */
function shipped(rules: Rules = 14): Fitted | null {
  if (rules === 9) {
    if (plainFit === undefined) plainFit = existsSync(PLAIN_FIT_FILE) ? unpackFit(JSON.parse(readFileSync(PLAIN_FIT_FILE, 'utf8')).table) : null;
    return plainFit;
  }
  if (fitNow === undefined) {
    const { slim: s } = loaded();
    fitNow = s.fitted ? unpackFit(s.fitted) : null;
  }
  return fitNow;
}

type Input = NonNullable<ReturnType<typeof fullInput>>;

/** The log's version picks the rules it ran under: each rules number added its own rows, then the fitted table. */
function callAtVersion(input: Input, grades: Map<number, string>, reads: Reads, version: string | undefined) {
  const { slim: s } = loaded();
  const v5 = /^0\.5\.(\d+)/.exec(String(version));
  const minor = v5 ? Number(v5[1]) : 99;
  const extras = { model: modelFile(), images: s.images, fitted: minor < 9 ? null : shipped(minor === 9 ? 9 : 10) };
  // later builds only changed the display, so a log is replayed under the rules of the build that wrote it
  const rules = Math.min(CURRENT_RULES, Math.max(5, minor)) as Rules;
  const run = () => callForAs(rules, input, grades, reads, extras);
  // the first builds differ in popularity weight and build fit weight, and the unbacked-popularity rule came in one build later
  const v = String(version);
  return /^0\.5\.0\b/.test(v) ? withPopularity(0.5, run, 0, 0.5) : /^0\.5\.1\b/.test(v) ? withPopularity(0.5, run, 0.75, 0.5) : run();
}

/**
 * The engine as the build that wrote the log ran it: old builds at popularity weight 1.0 with no build fit or bonus
 * picture, later ones at half that with the model the mod carries and the pictures. So old logs still compare like for like.
 */
export const appEngine: AppCall = (reads, version) => {
  const { full: f } = loaded();
  const input = fullInput(f, reads.hero);
  if (!input) return null;
  const grades = gradesOf(f.tiers, input.items);
  const c = beforeMarks(version)
    ? withPopularity(1.0, () => callFor(input, grades, { ...reads, seq: undefined }))
    : callAtVersion(input, grades, reads, version);
  return {
    call: c.call,
    scores: c.plates.map((p) => (p.score === null ? null : Math.round(p.score * 100) / 100)),
    tie: c.tie ? c.plates[c.tie - 1].name : undefined,
  };
};

function sideOf(reads: Reads): { input: Input; grades: Map<number, string>; extras: Extras } | null {
  const { full: f, slim: s } = loaded();
  const input = fullInput(f, reads.hero);
  if (!input) return null;
  return { input, grades: gradesOf(f.tiers, input.items), extras: { model: modelFile(), images: s.images } };
}
/** A draft under any of the replayable rules, with this checkout's data, model, pictures and fitted table. */
export const callAs: CallAs = (reads: Reads, rules: Rules): Call | null => {
  const s = sideOf(reads);
  const rule = s && ruleCallAs(rules, s.input, s.grades, reads, s.extras);
  return rule && callOnAs(reads, rules, rule);
};
/** `callAs` from a rule call already worked out, so one set under several rules pays for the rule call once. */
export function callOnAs(reads: Reads, rules: Rules, rule: Call): Call | null {
  const s = sideOf(reads);
  return s && callOnAsRules(rules, { input: s.input, grades: s.grades, r: reads, extras: { ...s.extras, fitted: rules >= 9 ? shipped(rules) : null } }, rule);
}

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
export const imbueLookup: ImbueLookup = (hero, item) => {
  const { full: f, slim: s } = loaded();
  const it = itemByName(f.items, item);
  const h = f.heroes.find((x) => x.id === hero);
  if (!it || !h) return [];
  const name = (bar: number): string => f.abilities.find((a) => a.class_name === h.abilities[bar - 1])?.name ?? '';
  return imbueStats(s.imbue[String(hero)]?.[String(it.id)])
    .map((r) => ({ bar: r.bar, ability: name(r.bar), matches: r.matches, wins: r.wins }))
    .sort((x, y) => x.bar - y.bar);
};

/** Pictures and items for naming bonus pictures; lazy, since it needs the extracted vdata. */
export type ImageSource = () => { images: Record<string, number[]>; items: FullData['items'] };
export const imageSource: ImageSource = () => {
  const { full: f, slim: s } = loaded();
  return { images: s.images, items: f.items };
};

/** The full data, loaded once (the report's Infernus table and gap list read it). */
export function fullDataOnce(): FullData {
  return loaded().full;
}
