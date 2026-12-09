// The merge (plan R8): from 0.5.7's scoring, try in order (1) the win row of approach A or B, whichever has the lower
// mean rank on Choose, (2) C's row weights, (3) C's pair row. Each piece is measured on Choose against the build before
// it and kept when at least 3 of the 4 numbers rise by more than 2 SE and none falls by more than 2 SE. Writes
// data/merge.json and, when B's row is kept, B's table as data/item-value.json (else an empty table): the build ships
// it. src/draft/core.ts's SCORING_058 is set from data/merge.json by hand, and a test checks the two agree.
//
// C's weights were fitted on 0.5.7's rows. When the first piece changed the win row, C's method is run again on the rows
// as they now stand (the same regression with the new win row's values), so the weights fit the row they multiply.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SCORING_057, itemValuesFrom, type ItemValueFile, type Scoring } from '../src/draft/core.ts';
import { gridC } from './approach-c.ts';
import { loadCtx } from './approach.ts';
import { ITEM_VALUE, MERGE, approachFile, type ApproachFile, type MergeFile } from './heldout.ts';
import { etStamp } from './lib.ts';
import { CHOOSE, JUDGED, bestByRank, change, keeps, makeBlock, makeBoot, measure, pairOf, scoresOf, settingRun, type Measured } from './measure.ts';

const read = (x: 'a' | 'b' | 'c'): ApproachFile => JSON.parse(readFileSync(approachFile(x), 'utf8')) as ApproachFile;

/** Which win row the first piece tries: A's or B's chosen setting, by their mean rank against each other (A on a tie). */
export function winPiece(a: ApproachFile, b: ApproachFile): 'A' | 'B' {
  return bestByRank([a.grid[a.chosen].choose.value, b.grid[b.chosen].choose.value]).best === 0 ? 'A' : 'B';
}
/** The first piece: the current setting with the approach's win row (its kind, weight per point and K) and nothing else. */
export const withWinRow = (cur: Scoring, from: Scoring): Scoring => ({ ...cur, win: from.win, perPoint: from.perPoint, k: from.k });

export async function merge(log = console.log): Promise<MergeFile> {
  const ctx = await loadCtx(log);
  const b = makeBlock(ctx.rows, ctx.blocks, CHOOSE, ctx.inputs);
  const boot = makeBoot(b);
  const A = read('a');
  const B = read('b');
  const C = read('c');
  const run = (s: Scoring, values: ItemValueFile | null): Measured =>
    measure(b, boot, scoresOf(b, ctx.inputs, settingRun(s, values ? itemValuesFrom(values) : null)), pairOf(b, ctx.inputs, s));
  let cur = SCORING_057;
  let curValues: ItemValueFile | null = null;
  let before = run(cur, null);
  const steps: MergeFile['steps'] = [];
  const tryPiece = (piece: string, s: Scoring, values: ItemValueFile | null): boolean => {
    const m = run(s, values);
    const d = change(m, before);
    const kept = keeps(d);
    log(
      `${piece}: ${JUDGED.map((k) => `${k.toUpperCase()} ${d.value[k] >= 0 ? '+' : ''}${d.value[k].toFixed(3)} (SE ${d.se[k].toFixed(3)})`).join(', ')}: ${kept ? 'kept' : 'left out'}`,
    );
    steps.push({ piece, setting: s, values: !!values, kept, change: { value: d.value, se: d.se } });
    if (kept) {
      cur = s;
      curValues = values;
      before = m;
    }
    return kept;
  };
  // (1) the win row
  const w = winPiece(A, B);
  log(
    `win row: approach ${w} (mean rank ${bestByRank([A.grid[A.chosen].choose.value, B.grid[B.chosen].choose.value])
      .ranks.map((r) => r.toFixed(1))
      .join(' against ')})`,
  );
  if (w === 'A') tryPiece(`approach A's win row (${A.grid[A.chosen].label})`, withWinRow(cur, A.setting), null);
  else tryPiece(`approach B's win row (${B.grid[B.chosen].label})`, withWinRow(cur, B.setting), B.values ?? null);
  // (2) C's weights, fitted on the rows as they now stand
  let c = C.setting;
  if (cur.win !== SCORING_057.win) {
    log("C's weights fitted again on the new win row");
    const values = curValues ? itemValuesFrom(curValues) : null;
    c = settingRun(cur, values)(() => gridC(ctx, log, cur))[0].setting;
  }
  tryPiece("approach C's row weights", { ...cur, rows: c.rows }, curValues);
  // (3) C's pair row
  tryPiece("approach C's pair row", { ...cur, pair: c.pair }, curValues);
  const out: MergeFile = { written: etStamp(new Date()), steps, setting: cur, values: !!curValues };
  writeFileSync(MERGE, JSON.stringify(out, null, 1) + '\n');
  writeFileSync(ITEM_VALUE, JSON.stringify(curValues ?? { ids: [], heroes: {} }) + '\n');
  log(`0.5.8: ${JSON.stringify(cur)}${curValues ? ' with B item values' : ''}`);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await merge();
