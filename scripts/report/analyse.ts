import { readsOf } from './choices.ts';
import { appEngine, imbueLookup, type AppCall, type ImbueLookup, type ImbueRow } from './replay.ts';
import { lagMatches, type LagMatch } from './lag.ts';
import type { Line, LogValue } from './log.ts';
import { markExtras, type MarkExtras } from './marks.ts';

interface DraftRow {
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
  modTie: string;
  nowTie: string;
  modScores: (number | null)[];
  app: string;
  appScores: (number | null)[];
  same: boolean;
  ms: number;
  revealMs: number | null;
  now: string;
  nowScores: (number | null)[];
}
export interface Analysis {
  lines: number;
  drafts: DraftRow[];
  picks: { draft: number; name: string; slot: number; enhanced: boolean }[];
  slots: { slot: number; cls: string; route: string; name: string; candidates: string[] }[];
  seen: { reroll: boolean; pips: boolean; restart: boolean; hover: boolean; imbue: boolean; picker: boolean };
  imbue: ImbueRow[];
  errors: string[];
  diag: { kind: string; at: string; text: string }[];
  version: string;
  extra: MarkExtras;
  lag: LagMatch[];
}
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
  'event',
  'ability',
  'bonusprobe',
  'bonuswide',
  'bonustip',
  'bonussweep',
  'bonussweepstart',
  'bonusask',
  'bonusaskstart',
  'bonusowned',
];

const sameScores = (a: (number | null)[], b: (number | null)[]): boolean =>
  a.length === b.length && a.every((x, i) => (x === null || b[i] === null ? x === b[i] : Math.abs(x - (b[i] as number)) < 0.011));

function draftRow(l: Line, v: LogValue, load: number, version: string, engine: AppCall): DraftRow {
  const reads = readsOf(v);
  const modHasCall = !/^none/.test(String(v.call));
  const app = modHasCall || reads.hero ? engine(reads, { version, at: l.at, draft: v.draft }) : null;
  const cur = reads.hero ? engine(reads) : null;
  const modTie = typeof v.tie === 'string' ? v.tie : '';
  return {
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
    modTie,
    nowTie: cur?.tie ?? '',
    modScores: v.scores ?? [],
    app: app ? app.call : 'no call (no data for this hero)',
    appScores: app ? app.scores : [],
    same: !!app && modHasCall && app.call === v.call && (app.tie ?? '') === modTie && sameScores(v.scores ?? [], app.scores),
    ms: Number(v.ms) || 0,
    revealMs: typeof v.revealMs === 'number' ? v.revealMs : null,
    now: cur ? cur.call : '',
    nowScores: cur ? cur.scores : [],
  };
}

function imbueRow(a: Analysis, hero: number, v: LogValue, lookup: ImbueLookup): ImbueRow {
  let row = a.imbue.find((r) => r.hero === hero && r.item === v.item);
  if (!row) {
    const made: ImbueRow = {
      hero,
      item: String(v.item),
      bar: Number(v.bar),
      ability: String(v.ability ?? ''),
      picker: false,
      stats: lookup(hero, String(v.item)),
    };
    if (!made.ability) made.ability = made.stats.find((x) => x.bar === made.bar)?.ability ?? '';
    a.imbue.push(made);
    row = made;
  }
  return row;
}

interface Walk {
  hero: number;
  load: number;
  firstOfLoad: boolean;
  slots: Map<string, Analysis['slots'][number]>;
}

function takeDraft(a: Analysis, w: Walk, l: Line, v: LogValue, engine: AppCall): void {
  if (w.firstOfLoad && !v.redraw && (v.round > 1 || v.choice > 1 || a.drafts.length > 0)) a.seen.restart = true;
  w.firstOfLoad = false;
  if (v.hero) w.hero = v.hero;
  a.drafts.push(draftRow(l, v, w.load, a.version, engine));
}

function takeLine(a: Analysis, w: Walk, l: Line, v: LogValue, deps: { engine: AppCall; lookup: ImbueLookup }): void {
  const { engine, lookup } = deps;
  if (l.kind === 'draft') takeDraft(a, w, l, v, engine);
  else if (l.kind === 'pick') a.picks.push({ draft: v.draft, name: String(v.name), slot: v.slot, enhanced: !!v.enhanced });
  else if (l.kind === 'slot')
    w.slots.set(`${Math.max(1, w.load)}:${v.slot}:${v.cls}:${v.type}:${v.tier}`, {
      slot: v.slot,
      cls: String(v.cls),
      route: String(v.route),
      name: v.name ?? '',
      candidates: v.candidates ?? [],
    });
  else if (l.kind === 'reroll' && v.plate) a.seen.reroll = true;
  else if (l.kind === 'pips' && Array.isArray(v.outlined) && v.outlined.length) a.seen.pips = true;
  else if (l.kind === 'hover') a.seen.hover = true;
  else if (l.kind === 'resume') a.seen.restart = true;
  else if (l.kind === 'imbue' && v.item && v.bar) {
    const row = imbueRow(a, w.hero, v, lookup);
    if (v.picker) {
      row.picker = true;
      a.seen.picker = true;
    } else a.seen.imbue = true;
  }
}

export function analyse(lines: Line[], engine: AppCall = appEngine, lookup: ImbueLookup = imbueLookup): Analysis {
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
    lag: lagMatches(lines),
  };
  const w: Walk = { hero: 0, load: 0, firstOfLoad: true, slots: new Map() };
  for (const l of lines) {
    if (DIAG_KINDS.indexOf(l.kind) >= 0) a.diag.push({ kind: l.kind, at: l.at, text: l.text });
    if (l.kind === 'start') {
      a.version = l.value?.version ?? a.version;
      w.load++;
      w.firstOfLoad = true;
      continue;
    }
    if (l.kind === 'error') a.errors.push(l.errorText);
    if (l.value) takeLine(a, w, l, l.value, { engine, lookup });
  }
  a.slots = [...w.slots.values()];
  if (lines.some((l) => l.kind === 'draft' || l.kind === 'pips' || l.kind === 'perf')) a.extra = markExtras(lines);
  return a;
}
