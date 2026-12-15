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
import { EXTRACTED, ROOT } from './lib.ts';
import { PLAIN_FIT_FILE, fullData, fullInput, slimData, type FullData } from './slim.ts';

export type AppCall = (reads: Reads, version?: string) => { call: string; scores: (number | null)[]; tie?: string } | null;

let full: FullData | null = null;
let slim: ReturnType<typeof slimData> | null = null;
let model: ModelFile | null | undefined;
let plainFit: Fitted | null | undefined;
let fitNow: Fitted | null | undefined;

export function loadCommittedOnly(): void {
  full ??= fullData();
  slim ??= slimData(full, '');
}

function loaded(): { full: FullData; slim: ReturnType<typeof slimData> } {
  full ??= fullData();
  slim ??= slimData(full, existsSync(join(EXTRACTED, 'vdata', 'scripts', 'abilities.vdata')) ? undefined : '');
  return { full, slim };
}
function modelFile(): ModelFile | null {
  if (model === undefined) model = existsSync(join(ROOT, 'data', 'model.json')) ? JSON.parse(readFileSync(join(ROOT, 'data', 'model.json'), 'utf8')) : null;
  return model ?? null;
}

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

function callAtVersion(input: Input, grades: Map<number, string>, reads: Reads, version: string | undefined) {
  const v5 = /^0\.5\.(\d+)/.exec(String(version));
  const minor = v5 ? Number(v5[1]) : 99;
  const extras = { model: modelFile(), fitted: minor < 9 ? null : shipped(minor === 9 ? 9 : 10) };
  const rules = Math.min(CURRENT_RULES, Math.max(5, minor)) as Rules;
  const run = () => callForAs(rules, input, grades, reads, extras);
  const v = String(version);
  return /^0\.5\.0\b/.test(v) ? withPopularity(0.5, run, 0, 0.5) : /^0\.5\.1\b/.test(v) ? withPopularity(0.5, run, 0.75, 0.5) : run();
}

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
  const { full: f } = loaded();
  const input = fullInput(f, reads.hero);
  if (!input) return null;
  return { input, grades: gradesOf(f.tiers, input.items), extras: { model: modelFile() } };
}
export const callAs: CallAs = (reads: Reads, rules: Rules): Call | null => {
  const s = sideOf(reads);
  const rule = s && ruleCallAs(rules, s.input, s.grades, reads, s.extras);
  return rule && callOnAs(reads, rules, rule);
};
export function callOnAs(reads: Reads, rules: Rules, rule: Call): Call | null {
  const s = sideOf(reads);
  return s && callOnAsRules(rules, { input: s.input, grades: s.grades, r: reads, extras: { ...s.extras, fitted: rules >= 9 ? shipped(rules) : null } }, rule);
}

export interface ImbueRow {
  hero: number;
  item: string;
  bar: number;
  ability: string;
  picker: boolean;
  stats: { bar: number; ability: string; matches: number; wins: number }[];
}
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

export function fullDataOnce(): FullData {
  return loaded().full;
}
