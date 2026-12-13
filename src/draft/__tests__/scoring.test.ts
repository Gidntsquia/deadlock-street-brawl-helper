// The rows' weights as a setting (Scoring in scoring.ts). The current rules with the earlier setting must score as the earlier rules did.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { savedChoices } from '../../../scripts/report-choices.ts';
import { callAs, parseLog } from '../../../scripts/report.ts';
import { baseScores } from '@app/src/brawl/engine';
import { rowValues, scoreMove, type Scoring, UNIT_SCORING, withScoring } from '../scoring.ts';
import type { Reads } from '../types.ts';
import { madeUp } from './madeup.ts';

/** Draft 15 of logs/console-2026-12-08-2328.log (Solomon, round 5): kept here because logs/ is not committed. */
const DRAFT_15: Reads = {
  hero: 85,
  enemies: [11, 69, 78, 66],
  cards: [
    { name: 'Prism Blast', enhanced: false },
    { name: 'Mercurial Magnum', enhanced: false },
    { name: 'Vortex Web', enhanced: false },
  ],
  round: 5,
  choice: 1,
  rerolls: 1,
  owned: [876563814, 2603935618, 7409189, 805079544, 334300056, 3140772621, 915014646, 3005970438, 343572757, 2800629741, 493591231, 3577481646],
  ownedEnhanced: [3140772621, 3005970438, 493591231],
  seq: [
    876563814, 2603935618, 915014646, -1, -2, -4, -7, -10, 7409189, 334300056, 343572757, -3, 805079544, 3140772621, 3005970438, -5, -8, -11, 2800629741,
    493591231, 3577481646, -12,
  ],
};

test('the current rules with the earlier setting give every saved draft the scores, call and re-roll odds the earlier rules give', () => {
  // every sixth saved choice where the logs are kept (all of them take about a minute)
  const all = existsSync('logs') ? savedChoices('logs', parseLog).map((c) => c.reads) : [];
  const drafts = [DRAFT_15, ...all.filter((_, k) => k % 6 === 0)];
  let n = 0;
  for (const reads of drafts) {
    const a = callAs(reads, 7);
    const b = withScoring(UNIT_SCORING, () => callAs(reads, 8));
    if (!a) {
      assert.equal(b, null);
      continue;
    }
    assert.ok(b);
    const what = `${reads.hero} round ${reads.round} ${reads.cards.map((c) => c.name).join(', ')}`;
    assert.deepEqual(
      b.plates.map((p) => p.score),
      a.plates.map((p) => p.score),
      what,
    );
    assert.equal(b.call, a.call, what);
    assert.equal(b.tie, a.tie, what);
    assert.equal(b.chance, a.chance, what);
    assert.equal(b.gain, a.gain, what);
    assert.equal(b.hold, a.hold, what);
    n++;
  }
  assert.ok(n >= 1);
});

test('on a made-up hero, a plain card under the current rules scores its tier plus each earlier row times the multiplier the setting gives it', () => {
  const { input, ids } = madeUp((k, mean) => mean + [0.03, 0, -0.04][k]);
  const s: Scoring = { ...UNIT_SCORING, rows: { above: 1.7, below: 0.4, pick: -0.5, kit: 2, unbacked: 0.3 } };
  for (const id of ids) {
    const b = baseScores(input).get(id)!;
    const r = rowValues(input, id)!;
    const want = b.item.item_tier - 1 + (Object.keys(r) as (keyof Scoring['rows'])[]).reduce((a, k) => a + r[k] * s.rows[k], 0);
    const got = withScoring(s, () => b.base + scoreMove(input, id));
    assert.ok(Math.abs(got - want) < 1e-9, `${id}: ${got} against ${want}`);
    // the earlier setting: the rows at 1 give the earlier score
    const unitScore = b.base + withScoring(UNIT_SCORING, () => scoreMove(input, id));
    assert.ok(Math.abs(unitScore - (b.item.item_tier - 1 + r.above + r.below + r.pick + r.kit + r.unbacked)) < 1e-9);
  }
  // the item 4 points under the mean has its whole gap in the below row, the one 3 points over has none there
  assert.ok(rowValues(input, ids[2])!.below < -0.3);
  assert.equal(rowValues(input, ids[0])!.below, 0);
});
