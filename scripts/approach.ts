// What the three approach scripts share (plan R7): the Fit inputs and the Choose block, each grid setting measured on
// Choose, the setting with the lowest mean rank over the four numbers (the earlier one on a tie), and the record in
// data/approach-<x>.json that npm run heldout reads.
import { writeFileSync } from 'node:fs';
import type { BrawlInput } from '@app/src/brawl/types';
import type { ItemValueFile, Scoring } from '../src/draft/core.ts';
import { itemValuesFrom } from '../src/draft/core.ts';
import { approachFile, type ApproachFile } from './heldout.ts';
import { etStamp } from './lib.ts';
import {
  CHOOSE,
  FIT,
  bestByRank,
  blocksOf,
  fitInputs,
  loadRows,
  makeBlock,
  makeBoot,
  measure,
  pairOf,
  scoresOf,
  settingRun,
  type Block,
  type Boot,
  type Rows,
} from './measure.ts';
import { fullData, type FullData } from './slim.ts';

/** One grid setting: its label, the setting, and for approach B the item-value table it reads. */
export interface GridEntry {
  label: string;
  setting: Scoring;
  values?: ItemValueFile;
}
/** What an approach needs to build its grid: the rows, their blocks, and every hero's input from Fit. */
export interface Ctx {
  full: FullData;
  rows: Rows;
  blocks: Int8Array;
  inputs: Map<number, BrawlInput>;
}

export async function loadCtx(log = console.log): Promise<Ctx> {
  const full = fullData();
  const rows = await loadRows(full);
  const blocks = blocksOf(rows);
  const inputs = fitInputs(rows, full, (r) => blocks[r] === FIT);
  log(`${rows.n} player rows, item rows of ${inputs.size} heroes from the Fit days`);
  return { full, rows, blocks, inputs };
}

/** Measures each entry on a block and picks by plan R7. */
export function chooseOnGrid(
  b: Block,
  boot: Boot,
  inputs: Map<number, BrawlInput>,
  grid: GridEntry[],
  log = console.log,
): { cells: ApproachFile['grid']; chosen: number } {
  const cells: ApproachFile['grid'] = [];
  for (const g of grid) {
    const m = measure(b, boot, scoresOf(b, inputs, settingRun(g.setting, g.values ? itemValuesFrom(g.values) : null)), pairOf(b, inputs, g.setting));
    cells.push({ label: g.label, setting: g.setting, choose: { value: m.value, se: m.se }, meanRank: 0 });
    log(`  ${g.label}: M1 ${m.value.m1.toFixed(3)} M3 ${m.value.m3.toFixed(3)} M5 ${m.value.m5.toFixed(3)} M6 ${m.value.m6.toFixed(4)}`);
  }
  const r = bestByRank(cells.map((c) => c.choose.value));
  r.ranks.forEach((v, k) => (cells[k].meanRank = v));
  return { cells, chosen: r.best };
}

/** Runs an approach's grid on Choose and writes data/approach-<x>.json; returns what it wrote. */
export async function runApproach(x: 'a' | 'b' | 'c', grid: (ctx: Ctx) => GridEntry[] | Promise<GridEntry[]>, log = console.log): Promise<ApproachFile> {
  const ctx = await loadCtx(log);
  const entries = await grid(ctx);
  const b = makeBlock(ctx.rows, ctx.blocks, CHOOSE, ctx.inputs);
  const boot = makeBoot(b);
  log(`Choose: ${b.P} players in ${b.M} matches; ${entries.length} settings`);
  const { cells, chosen } = chooseOnGrid(b, boot, ctx.inputs, entries, log);
  const out: ApproachFile = {
    approach: x.toUpperCase() as ApproachFile['approach'],
    written: etStamp(new Date()),
    grid: cells,
    chosen,
    setting: entries[chosen].setting,
    ...(entries[chosen].values ? { values: entries[chosen].values } : {}),
  };
  writeFileSync(approachFile(x), JSON.stringify(out) + '\n');
  log(`chosen: ${cells[chosen].label} (mean rank ${cells[chosen].meanRank.toFixed(2)})`);
  return out;
}
