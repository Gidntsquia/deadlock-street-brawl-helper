// The merge (plan R8) and the setting 0.5.8 ships: what data/merge.json kept is what the draft script scores with.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { settingA } from '../../../scripts/approach-a.ts';
import { settingB } from '../../../scripts/approach-b.ts';
import { ITEM_VALUE, MERGE, type ApproachFile, type MergeFile } from '../../../scripts/heldout.ts';
import { winPiece, withWinRow } from '../../../scripts/merge.ts';
import { ITEM_VALUES, SCORING_057, SCORING_058, callFor, gradesOf, rowValues, winParts, type ItemValueFile } from '../core.ts';
import { draftOf, full, madeUp } from './madeup.ts';

const merged = JSON.parse(readFileSync(MERGE, 'utf8')) as MergeFile;

test('0.5.8 scores by the setting the merge kept, with the item-value table only when it kept B', () => {
  assert.deepEqual(SCORING_058, merged.setting);
  const table = JSON.parse(readFileSync(ITEM_VALUE, 'utf8')) as ItemValueFile;
  assert.deepEqual(ITEM_VALUES, table);
  if (merged.values) assert.ok(table.ids.length > 0 && Object.keys(table.heroes).length > 0);
  else assert.deepEqual(table, { ids: [], heroes: {} });
  // the three pieces in the plan's order, each kept or left out, and the setting is 0.5.7's when none was kept
  assert.equal(merged.steps.length, 3);
  assert.match(merged.steps[0].piece, /^approach [AB]'s win row/);
  assert.equal(merged.steps[1].piece, "approach C's row weights");
  assert.equal(merged.steps[2].piece, "approach C's pair row");
  const kept = merged.steps.filter((s) => s.kept);
  assert.deepEqual(merged.setting, kept.length ? kept[kept.length - 1].setting : SCORING_057);
});

test('the first piece takes the win row of A or B by mean rank, and only the win row', () => {
  const cell = (m1: number, m3: number, m5: number, m6: number): ApproachFile['grid'][number]['choose'] => ({
    value: { m1, m3, m5, m6, top: 0 },
    se: { m1: 0, m3: 0, m5: 0, m6: 0, top: 0 },
  });
  const file = (choose: ReturnType<typeof cell>): ApproachFile =>
    ({ approach: 'A', written: '', grid: [{ label: '', setting: SCORING_057, choose, meanRank: 0 }], chosen: 0, setting: SCORING_057 }) as ApproachFile;
  assert.equal(winPiece(file(cell(2, 60, 1, 0.5)), file(cell(3, 61, 2, 0.6))), 'B');
  assert.equal(winPiece(file(cell(3, 61, 2, 0.6)), file(cell(2, 60, 1, 0.5))), 'A');
  // two numbers each: a tie goes to A
  assert.equal(winPiece(file(cell(3, 61, 1, 0.5)), file(cell(2, 60, 2, 0.6))), 'A');
  const a = withWinRow(SCORING_057, settingA(0.3, 500, 0.1));
  assert.deepEqual(a, { ...SCORING_057, win: 'flat', perPoint: 0.3, k: 500 });
  const b = withWinRow({ ...SCORING_057, rows: { ...SCORING_057.rows, kit: 2 } }, settingB);
  assert.equal(b.win, 'model');
  assert.equal(b.rows.kit, 2);
});

test("C's rows read the win row of the setting they are fitted under (the merge fits C again after a new win row)", () => {
  const { input, ids } = madeUp((k, mean) => mean + [0.03, 0, -0.03][k]);
  const s = withWinRow(SCORING_057, settingA(0.3, 500, 0.1));
  ids.forEach((id) => {
    const r = rowValues(input, id, s)!;
    const w = winParts(input, id, s)!;
    assert.equal(r.above, w.above);
    assert.equal(r.below, w.below);
    assert.deepEqual(rowValues(input, id), rowValues(input, id, SCORING_057));
  });
  // A's row is the shrunk gap times 0.3 per point on both sides of the mean
  assert.ok(rowValues(input, ids[0], s)!.above > 0.5);
  assert.ok(rowValues(input, ids[2], s)!.below < -0.5);
});

test('the kept row has its name in the hover box: wins above and below the hero average, and the rows add up to the score', () => {
  const { input, names } = madeUp((k, mean) => mean + [0.04, 0.002, -0.04][k]);
  const c = callFor(input, gradesOf(full.tiers, input.items), draftOf(names));
  const row = (k: number, re: RegExp): number => {
    const r = c.plates[k].rows.find((x) => re.test(x));
    assert.ok(r, c.plates[k].rows.join(' | '));
    return Number(r!.replace('−', '-').split(' ').pop());
  };
  assert.ok(row(0, /^Wins above Madeup average [+]\d\.\d\d$/) > 0.8);
  assert.ok(row(2, /^Wins below Madeup average −\d\.\d\d$/) < -0.8);
  assert.equal(c.call, `take ${names[0]}`);
  for (const p of c.plates) {
    assert.ok(p.rows.includes('3000 matches on Madeup'));
    assert.ok(!p.rows.some((r) => r.startsWith('Win rate ')), p.rows.join(' | '));
    const sum = p.rows
      .filter((r) => !/ matches on /.test(r))
      .reduce((a, r) => a + Number((/([+−-]\d+\.\d+)(?: \([^)]*\))?$/.exec(r)?.[1] ?? '0').replace('−', '-')), 0);
    assert.ok(Math.abs(sum - (p.score as number)) <= 0.03, `${sum} ${p.score}`);
  }
});
