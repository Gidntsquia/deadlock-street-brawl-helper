// npm run heldout: the held-out table (plan R9 to R12). Builds every hero's item rows from the Fit days of
// build/train/picks.jsonl.gz (npm run train:fetch), scores each row of the table (the baselines, the builds, the
// approaches' chosen settings from data/approach-*.json and 0.5.8) with scripts/measure.ts on the Choose and Final
// days, measures each merge piece of data/merge.json on Choose, and writes data/heldout.json, which npm run report
// prints. Nothing is fetched.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrawlInput } from '@app/src/brawl/types';
import { ITEM_VALUES, SCORING_058, itemValuesFrom, type ItemValueFile, type ItemValues, type Scoring } from '../src/draft/core.ts';
import { ROOT, etStamp } from './lib.ts';
import {
  BLOCKS,
  CHOOSE,
  FINAL,
  FIT,
  baselines,
  blocksOf,
  change,
  fitInputs,
  keeps,
  loadRows,
  makeBlock,
  makeBoot,
  measure,
  pairOf,
  rulesRun,
  scoresOf,
  settingRun,
  type Block,
  type Boot,
  type Measured,
  type Numbers,
} from './measure.ts';
import { fullData } from './slim.ts';

export const HELDOUT = join(ROOT, 'data', 'heldout.json');
export const MERGE = join(ROOT, 'data', 'merge.json');
export const ITEM_VALUE = join(ROOT, 'data', 'item-value.json');
export const approachFile = (x: 'a' | 'b' | 'c'): string => join(ROOT, 'data', `approach-${x}.json`);

export interface Cell {
  value: Numbers;
  se: Numbers;
}
/** What an approach script writes: its grid in order with each setting's numbers on Choose, and the setting R7 keeps. */
export interface ApproachFile {
  approach: 'A' | 'B' | 'C';
  written: string;
  grid: { label: string; setting: Scoring; choose: Cell; meanRank: number }[];
  chosen: number;
  setting: Scoring;
  /** B: the item-value table of the chosen setting, fitted on Fit (the merge ships it as data/item-value.json when it keeps B's row). */
  values?: ItemValueFile;
}
/** What the merge writes (plan R8): each piece tried in order, its setting (`values`: it reads approach B's table), whether it was kept, and 0.5.8. */
export interface MergeFile {
  written: string;
  steps: { piece: string; setting: Scoring; values: boolean; kept: boolean; change: Cell }[];
  setting: Scoring;
  values: boolean;
}
export interface Heldout {
  written: string;
  blocks: { name: string; from: string; to: string; players: number; matches: number }[];
  rows: { name: string; note: string; choose: Cell | null; final: Cell | null }[];
  pieces: { piece: string; kept: boolean; change: Cell }[] | null;
  vs057: { choose: Cell; final: Cell } | null;
}

const readJson = <T>(file: string): T | null => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : null);
const cell = (m: Measured): Cell => ({ value: m.value, se: m.se });

/** One row of the table: how to score it on a block, or why it is not built yet. */
interface RowSpec {
  name: string;
  note: string;
  score: ((b: Block, inputs: Map<number, BrawlInput>) => { scores: Float64Array; pair?: ReturnType<typeof pairOf> }) | null;
}
const setting =
  (s: Scoring, values: ItemValues | null) =>
  (b: Block, inputs: Map<number, BrawlInput>): { scores: Float64Array; pair?: ReturnType<typeof pairOf> } => ({
    scores: scoresOf(b, inputs, settingRun(s, values)),
    pair: pairOf(b, inputs, s),
  });

export function rowSpecs(): RowSpec[] {
  const approach = (x: 'a' | 'b' | 'c', name: string): RowSpec => {
    const f = readJson<ApproachFile>(approachFile(x));
    if (!f) return { name, note: 'not built', score: null };
    return { name, note: f.grid[f.chosen].label, score: setting(f.setting, f.values ? itemValuesFrom(f.values) : null) };
  };
  const merge = readJson<MergeFile>(MERGE);
  return [
    { name: 'random', note: 'a seeded random number per hero and item', score: (b, i) => ({ scores: baselines.random(b, i) }) },
    { name: 'pick count', note: 'Fit picks of the item on the hero', score: (b, i) => ({ scores: baselines.pickCount(b, i) }) },
    { name: 'win rate alone', note: 'Fit win rate shrunk with 500 matches toward the prior', score: (b, i) => ({ scores: baselines.winRate(b, i) }) },
    { name: '0.5.6', note: 'rules 6', score: (b, i) => ({ scores: scoresOf(b, i, rulesRun(6)) }) },
    { name: '0.5.7', note: 'rules 7', score: (b, i) => ({ scores: scoresOf(b, i, rulesRun(7)) }) },
    approach('a', 'approach A'),
    approach('b', 'approach B'),
    approach('c', 'approach C'),
    merge
      ? { name: '0.5.8', note: 'rules 8, the merge', score: setting(SCORING_058, merge.values ? itemValuesFrom(ITEM_VALUES as ItemValueFile) : null) }
      : { name: '0.5.8', note: 'not built', score: null },
    { name: 'hindsight', note: "the block's own win rates", score: (b) => ({ scores: baselines.hindsight(b) }) },
  ];
}

/** Measures every row on Choose and Final, every merge piece on Choose, and 0.5.8 against 0.5.7. */
export async function heldout(log = console.log): Promise<Heldout> {
  const full = fullData();
  const rows = await loadRows(full);
  const blocks = blocksOf(rows);
  const inputs = fitInputs(rows, full, (r) => blocks[r] === FIT);
  log(`item rows of ${inputs.size} heroes from the Fit days`);
  const specs = rowSpecs();
  const merge = readJson<MergeFile>(MERGE);
  const bFile = readJson<ApproachFile>(approachFile('b'));
  const values = bFile?.values ? itemValuesFrom(bFile.values) : null;
  const out: Heldout = {
    written: etStamp(new Date()),
    blocks: [],
    rows: specs.map((s) => ({ name: s.name, note: s.note, choose: null, final: null })),
    pieces: null,
    vs057: null,
  };
  const count = (which: number): { players: number; matches: number } => {
    let players = 0;
    const ms = new Set<number>();
    for (let r = 0; r < rows.n; r++)
      if (blocks[r] === which) {
        players++;
        ms.add(rows.match[r]);
      }
    return { players, matches: ms.size };
  };
  out.blocks = BLOCKS.map((b, i) => ({ name: b.name, from: b.from, to: b.to, ...count(i) }));
  for (const which of [CHOOSE, FINAL]) {
    const b = makeBlock(rows, blocks, which, inputs);
    const boot: Boot = makeBoot(b);
    log(`${b.name}: ${b.P} players in ${b.M} matches, ${b.groups.length} hero-tier groups, ${b.setHero.length} dealt sets`);
    const got = new Map<string, Measured>();
    specs.forEach((s, k) => {
      if (!s.score) return;
      const { scores, pair } = s.score(b, inputs);
      const m = measure(b, boot, scores, pair);
      got.set(s.name, m);
      out.rows[k][which === CHOOSE ? 'choose' : 'final'] = cell(m);
      log(`  ${s.name}: M1 ${m.value.m1.toFixed(2)} M3 ${m.value.m3.toFixed(2)} M5 ${m.value.m5.toFixed(2)} M6 ${m.value.m6.toFixed(3)}`);
    });
    const a = got.get('0.5.8');
    const z = got.get('0.5.7');
    if (a && z) {
      out.vs057 ??= { choose: change(a, z), final: change(a, z) };
      out.vs057[which === CHOOSE ? 'choose' : 'final'] = change(a, z);
    }
    if (which === CHOOSE && merge) {
      // each piece against the build before it, as the merge decided it
      let before = z!;
      out.pieces = [];
      for (const st of merge.steps) {
        const m = measure(b, boot, scoresOf(b, inputs, settingRun(st.setting, st.values ? values : null)), pairOf(b, inputs, st.setting));
        const d = change(m, before);
        if (keeps(d) !== st.kept) log(`  ${st.piece}: kept is ${keeps(d)} now and ${st.kept} in data/merge.json`);
        out.pieces.push({ piece: st.piece, kept: keeps(d), change: d });
        if (keeps(d)) before = m;
      }
    }
  }
  return out;
}

const NUM = { m1: 2, m3: 2, m5: 2, m6: 3, top: 2 } as const;
const fmt = (c: Cell, k: keyof Numbers, signed = false): string => {
  const v = c.value[k];
  const s = v.toFixed(NUM[k]);
  return `${signed && v >= 0 ? '+' : ''}${s} (${c.se[k].toFixed(NUM[k] + 1)})`;
};
/** The report's lines for data/heldout.json; one line saying how to make it when it is missing. */
export function heldoutLines(file = HELDOUT): string[] {
  const h = readJson<Heldout>(file);
  if (!h || !h.rows) return ['No data/heldout.json of this build: run `npm run heldout` (it needs build/train/picks.jsonl.gz from `npm run train:fetch`).'];
  const blk = (name: string): Heldout['blocks'][number] => h.blocks.find((b) => b.name === name)!;
  const day = (d: string): string => d.slice(5);
  const out = [
    `Player rows split by Eastern day: Fit ${blk('Fit').from} to ${day(blk('Fit').to)} (${blk('Fit').players} players), Choose ${day(blk('Choose').from)} to ${day(blk('Choose').to)} (${blk('Choose').players} players in ${blk('Choose').matches} matches), Final ${day(blk('Final').from)} to ${day(blk('Final').to)} (${blk('Final').players} players in ${blk('Final').matches} matches). Item rows and fits read Fit only, settings were chosen on Choose, and nothing but this table reads Final (written ${h.written} ET).`,
    '',
    'Each number has its match-cluster bootstrap SE (200 resamples) in brackets. M1: win rate of held-out picks in the top third of their hero and tier minus the other picks, in points. M3: share of matches won by the team whose picks rank higher on average, in percent. M5: over sets dealt by the game draw, the held-out win rate of the card the score ranks first minus the set mean, in points. M6: rank correlation of score and held-out win rate inside hero and tier. Top third: the win rate of the top-third picks, the number earlier builds printed.',
    '',
    '| score | Choose M1 | Choose M3 | Choose M5 | Choose M6 | Choose top third | Final M1 | Final M3 | Final M5 | Final M6 | Final top third |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  const keys = ['m1', 'm3', 'm5', 'm6', 'top'] as const;
  for (const r of h.rows) {
    const cells = (c: Cell | null): string[] => keys.map((k) => (c ? fmt(c, k) : r.note));
    out.push(
      `| ${r.name}${r.choose && r.note && r.name.startsWith('approach') ? ` (${r.note})` : ''} | ${[...cells(r.choose), ...cells(r.final)].join(' | ')} |`,
    );
  }
  out.push('');
  if (h.pieces) {
    out.push(
      'The merge, from 0.5.7: each piece against the build before it on Choose. A piece is kept when at least 3 of the 4 numbers rise by more than 2 SE and none falls by more than 2 SE.',
      '',
      '| piece | M1 | M3 | M5 | M6 | |',
      '| --- | --- | --- | --- | --- | --- |',
      ...h.pieces.map(
        (p) => `| ${p.piece} | ${(['m1', 'm3', 'm5', 'm6'] as const).map((k) => fmt(p.change, k, true)).join(' | ')} | ${p.kept ? 'kept' : 'left out'} |`,
      ),
      '',
    );
    if (!h.pieces.some((p) => p.kept)) out.push('None kept: 0.5.8 scores as 0.5.7.', '');
  } else out.push('The merge: not built.', '');
  if (h.vs057)
    out.push(
      `0.5.8 against 0.5.7 on Choose: ${(['m1', 'm3', 'm5', 'm6'] as const).map((k) => `${k.toUpperCase()} ${fmt(h.vs057!.choose, k, true)}`).join(', ')}. On Final: ${(['m1', 'm3', 'm5', 'm6'] as const).map((k) => `${k.toUpperCase()} ${fmt(h.vs057!.final, k, true)}`).join(', ')}.`,
      '',
    );
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const t0 = Date.now();
  const out = await heldout();
  writeFileSync(HELDOUT, JSON.stringify(out, null, 1) + '\n');
  console.log(heldoutLines().join('\n'));
  console.log(`(${Math.round((Date.now() - t0) / 1000)} s)`);
}
