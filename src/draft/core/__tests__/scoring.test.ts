import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BRAWL_WEIGHTS } from '@app/src/brawl/engine';
import { basesOf, ENHANCED_PRIOR_MATCHES, movesOf, unbacked, WIN_PRIOR_MATCHES, winTable } from '../scoring.ts';
import { madeUp, sideOf } from './fixtures.ts';

test('a win rate is pulled toward its prior by 500 matches, so few matches move it little', () => {
  const few = madeUp((k, mean) => (k === 0 ? mean + 0.2 : null), 50);
  const many = madeUp((k, mean) => (k === 0 ? mean + 0.2 : null), 50000);
  const a = winTable(few.input);
  const b = winTable(many.input);
  const rowA = a.rows.get(few.ids[0]);
  const rowB = b.rows.get(many.ids[0]);
  assert.ok(rowA && rowB);
  assert.equal(rowA.rate, (rowA.wins + WIN_PRIOR_MATCHES * rowA.prior) / (rowA.matches + WIN_PRIOR_MATCHES));
  assert.ok(rowA.rate - a.mean < 0.03, String(rowA.rate - a.mean));
  assert.ok(rowB.rate - b.mean > 0.15, String(rowB.rate - b.mean));
  assert.equal(winTable(few.input), a);
  assert.ok(ENHANCED_PRIOR_MATCHES < WIN_PRIOR_MATCHES);
});

test('the win row moves the engine score to ten points per point of win rate above the hero average', () => {
  const { input, ids } = madeUp((k, m) => m + [0.05, -0.05, 0][k], 100000);
  const t = winTable(input);
  const perPoint: number[] = [];
  ids.forEach((id, k) => {
    const mv = movesOf(input, id);
    const base = basesOf(input).get(id);
    const row = t.rows.get(id);
    assert.ok(mv.win && base && row);
    assert.match(mv.win.label, k === 1 ? /^Wins below Madeup average$/ : /^Wins above Madeup average$/);
    const total = mv.win.value + BRAWL_WEIGHTS.winLift * base.winLift;
    assert.equal(Math.sign(total), Math.sign(row.rate - t.mean));
    perPoint.push(total / (row.rate - t.mean));
  });
  assert.ok(Math.abs(perPoint[0] - perPoint[1]) < 1e-6 && perPoint[0] > 0, String(perPoint));
  assert.deepEqual(movesOf(input, -1), { win: null, unbacked: 0 });
});

test('popularity that neither wins nor the kit back is taken off, never added', () => {
  const { input } = sideOf(13);
  let off = 0;
  for (const id of basesOf(input).keys()) {
    const u = unbacked(input, id);
    assert.ok(u >= 0);
    assert.equal(movesOf(input, id).unbacked, -u);
    if (u > 0) off++;
  }
  assert.ok(off > 0);
});
