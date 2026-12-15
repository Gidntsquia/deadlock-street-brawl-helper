import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { callFor } from '../../src/draft/core/call.ts';
import { unpackFit } from '../../src/draft/core/fit-table.ts';
import { imbueStats } from '../../src/draft/core/imbue.ts';
import { gradesOf, itemByName } from '../../src/draft/core/items.ts';
import type { ModelFile } from '../../src/draft/core/sequence-model.ts';
import { ruleCall } from '../../src/draft/core/rule.ts';
import type { Call, Extras, Fitted, Reads, Ruled } from '../../src/draft/core/types.ts';
import { cardNames, oldCalls, type OldCall } from './choices.ts';
import { EXTRACTED, ROOT } from '../paths.ts';
import { fullData, fullInput, slimData, type FullData } from '../build/bundle-data.ts';

export interface LoggedAt {
  version: string;
  at: string;
  draft: number;
}
export type AppCall = (reads: Reads, line?: LoggedAt) => OldCall | null;

let full: FullData | null = null;
let slim: ReturnType<typeof slimData> | null = null;
let model: ModelFile | null | undefined;
let fitted: Fitted | null | undefined;

export function loadCommittedOnly(): void {
  full ??= fullData();
  slim ??= slimData(full, '');
}

function loaded(): { full: FullData; slim: ReturnType<typeof slimData> } {
  full ??= fullData();
  slim ??= slimData(full, existsSync(join(EXTRACTED, 'vdata', 'scripts', 'abilities.vdata')) ? undefined : '');
  return { full, slim };
}

function sideOf(reads: Reads): { input: NonNullable<ReturnType<typeof fullInput>>; grades: Map<number, string>; extras: Extras } | null {
  const { full: f, slim: s } = loaded();
  const input = fullInput(f, reads.hero);
  if (!input) return null;
  if (model === undefined) model = existsSync(join(ROOT, 'data', 'model.json')) ? JSON.parse(readFileSync(join(ROOT, 'data', 'model.json'), 'utf8')) : null;
  if (fitted === undefined) fitted = s.fitted ? unpackFit(s.fitted) : null;
  return { input, grades: gradesOf(f.tiers, input.items), extras: { model, fitted } };
}
export function replayCall(reads: Reads, table?: Fitted): Call | null {
  const s = sideOf(reads);
  return s && callFor(s.input, s.grades, reads, table ? { ...s.extras, fitted: table } : s.extras);
}
export function replayRule(reads: Reads): Ruled | null {
  const s = sideOf(reads);
  return s && ruleCall(s.input, s.grades, reads, s.extras);
}

export const appEngine: AppCall = (reads, line) => {
  const frozen = line && oldCalls().logged[[line.version, line.at, line.draft, reads.round, reads.choice, reads.rerolls, cardNames(reads)].join('|')];
  if (frozen) return frozen;
  const c = replayCall(reads);
  return (
    c && {
      call: c.call,
      scores: c.plates.map((p) => (p.score === null ? null : Math.round(p.score * 100) / 100)),
      tie: c.tie ? c.plates[c.tie - 1].name : undefined,
    }
  );
};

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
