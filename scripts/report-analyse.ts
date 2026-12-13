// What the report finds in a log: every logged draft beside what the app's engine says for it, the picks, the owned
// slots and the imbue suggestions.
import { readsOf } from './report-choices.ts';
import { appEngine, imageSource, imbueLookup, type AppCall, type ImageSource, type ImbueLookup, type ImbueRow } from './report-engine.ts';
import type { Line, LogValue } from './report-log.ts';
import { markExtras, type MarkExtras } from './report-marks.ts';

interface DraftRow {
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
  /** The card the mod marked beside the one to take (a close call); '' when none. */
  modTie: string;
  nowTie: string;
  modScores: (number | null)[];
  app: string;
  appScores: (number | null)[];
  same: boolean;
  ms: number;
  /** Ms from the third card's reveal to the plates; null when the line carries none (old logs, or no reveal seen). */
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
  /** Bonus pictures, buyable points, cost outside drafts. */
  extra: MarkExtras;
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

const sameScores = (a: (number | null)[], b: (number | null)[]): boolean =>
  a.length === b.length && a.every((x, i) => (x === null || b[i] === null ? x === b[i] : Math.abs(x - (b[i] as number)) < 0.011));

/** One draft line against the engine: what the log's build called and what it and this build call now. */
function draftRow(l: Line, v: LogValue, load: number, version: string, engine: AppCall): DraftRow {
  const reads = readsOf(v);
  const modHasCall = !/^none/.test(String(v.call));
  const app = modHasCall || reads.hero ? engine(reads, version) : null;
  const cur = reads.hero ? engine(reads, CURRENT) : null;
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

/** The imbue row for an item on a hero, made on first sight; later lines of the same item only mark the picker. */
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
  // The script started in the middle of a match: the game was restarted (console.log starts afresh, so the
  // lines from before are only in the watcher's copy).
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
  if (lines.some((l) => l.kind === 'draft' || l.kind === 'pips' || l.kind === 'perf')) {
    const p = pictures();
    a.extra = markExtras(lines, p.images, p.items);
  }
  return a;
}
