import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lagMatches, lagMd } from '../lag.ts';
import { parseLog } from '../log.ts';

const line = (kind: string, value: object): string => `12/16 18:20:00 [PanoramaScript] SBH ${kind} 1/1: ${JSON.stringify(value)}`;

test('the Lag table gives one row a match from its draft, perf and pips lines beside the 0.5.20 figures', () => {
  const log = [
    line('start', { version: '0.5.21', events: [] }),
    line('start', { version: '0.5.21', events: ['CitadelOpenItemDraft'] }),
    line('draft', { draft: 1, round: 1, choice: 1, engineMs: 400, slices: 20, wallMs: 900, openedBy: 'CitadelOpenItemDraft' }),
    line('draft', { draft: 1, redraw: true, engineMs: 12, slices: 1, wallMs: 12, openedBy: 'CitadelOpenItemDraft' }),
    line('draft', { draft: 2, engineMs: 500, slices: 24, wallMs: 1100, openedBy: 'load' }),
    line('draft', { draft: 3, engineMs: 300, slices: 14, wallMs: 700, openedBy: 'CitadelItemDraftEnterState' }),
    line('pips', { draft: 1, walk: { walked: 5200, ms: 610 }, slices: 31 }),
    line('pips', { draft: 2, walk: { walked: 0, ms: 0 }, slices: 0 }),
    line('perf', { round: 'ROUND 1', maxMs: 24, over8ms: 3, waitTicks: 4 }),
    line('perf', { round: 'ROUND 2', maxMs: 19, over8ms: 2, waitTicks: 2 }),
    line('draft', { draft: 4, round: 1, choice: 1, engineMs: 350, slices: 15, wallMs: 760, openedBy: 'CitadelOpenItemDraft' }),
    line('perf', { round: 'ROUND 1', maxMs: 21, over8ms: 1, waitTicks: 3 }),
  ].join('\n');
  const matches = lagMatches(parseLog(log));
  assert.equal(matches.length, 2);
  const table = lagMd(matches);
  assert.equal(table[7], '| 0.5.21 at 12/16 18:20:00 | 400 / 500 | 12 | 800 | 24 | 5 | 2 | 610 ms in 31 slices | 2 of 3 drafts |');
  assert.equal(table[8], '| 0.5.21 at 12/16 18:20:00 | 350 / 350 | none | 760 | 21 | 1 | 3 | none | 1 of 1 drafts |');
  assert.match(
    table[9],
    /^\| 0\.5\.20 baseline, calls with a re-roll left, three logged rounds \| 784\.5 \/ 1,179 \| 725 \|.*226, 794, 873 \| 1 \+ 8 \+ 8 = 17 \|.*724 ms/,
  );
});

test('a log of an older build has its engine times and says what it did not log', () => {
  const log = [line('draft', { draft: 1, engineMs: 784 }), line('perf', { round: 'ROUND 1', maxMs: 226, over8ms: 1 })].join('\n');
  assert.equal(
    lagMd(lagMatches(parseLog(log)))[7],
    '| version not logged at 12/16 18:20:00 | 784 / 784 | none | not logged | 226 | 1 | not logged | none | 0 of 1 drafts |',
  );
});
