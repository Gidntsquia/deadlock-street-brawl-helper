import assert from 'node:assert/strict';
import { test } from 'node:test';
import { badUiStrings } from '../../../../scripts/build/patch.ts';
import { callFor, rerollMargin } from '../call.ts';
import { draftLog, modelRows, pipsLog, plateCells, rerollLines, tipLines } from '../plate-text.ts';
import type { Call, Plate } from '../types.ts';
import { winSign } from '../win-table.ts';
import { LOGGED, sideOf, shippedWin } from './fixtures.ts';

const win = shippedWin();
const calls = (): Call[] => {
  const s = sideOf(LOGGED[0].hero);
  return LOGGED.map((r) => callFor(s.input, s.grades, r, { win }));
};
const centsOf = (line: string): number => {
  const x = /^.* ([+−]?)(\d+\.\d\d)%?$/.exec(line);
  assert.ok(x, line);
  return Math.round(Number(x[2]) * 100) * (x[1] === '−' ? -1 : 1) + 0;
};

test('the sign steps at the four cuts of the table, on the score of one round', () => {
  const t = { ...win, cuts: [-0.02, -0.01, 0.01, 0.02] };
  const at = (total: number, round: number): string => winSign(t, { total, onHero: total, roundsLeft: 0, versus: 0 }, round);
  assert.deepEqual(
    [-0.021, -0.02, -0.011, 0, 0.01, 0.019, 0.02].map((v) => at(v, 5)),
    ['−', '~', '~', '+', '++', '++', '+++'],
  );
  assert.deepEqual([at(0.1, 1), at(0.1, 5), at(0.049, 1)], ['+++', '+++', '+']);
});

test("a plate's box is three lines: the win value, and its two parts that sum to it", () => {
  for (const c of calls())
    for (const p of c.plates) {
      const box = tipLines(p);
      assert.deepEqual(
        box.map((l) => l.replace(/ [+−]?\d+\.\d\d$/, '')),
        ['Win value', 'On this hero', 'Rounds left'],
      );
      const [total, onHero, roundsLeft] = box.map(centsOf);
      assert.equal(onHero + roundsLeft, total);
      assert.equal(total, Math.round((p.score as number) * 100));
      assert.deepEqual(p.rows, box);
    }
  assert.deepEqual(
    modelRows({ total: 0.1234, onHero: 0.15, roundsLeft: -0.0266, versus: 0 }).map((r) => r.cents),
    [12, 15, -3],
  );
});

test("the re-roll box: best card now is the suggested card's score, and best plus gain is the expected best", () => {
  for (const [i, c] of calls().entries()) {
    const lines = rerollLines(c);
    assert.equal(lines[0], 'Win value, as on the cards');
    const [best, expected, gain] = lines.slice(1, 4).map(centsOf);
    assert.equal(best, Math.round(Math.max(...c.plates.map((p) => p.score as number)) * 100));
    assert.equal(best + gain, expected);
    assert.match(lines[4], /^Better card: \d+%$/);
    if (Math.abs(gain - rerollMargin(win.tie, LOGGED[i].rerolls ?? 0) * 100) > 1)
      assert.equal(gain > rerollMargin(win.tie, LOGGED[i].rerolls ?? 0) * 100, c.reroll);
  }
  assert.deepEqual(rerollLines(null), []);
});

test('the plate cells show the sign and Enhanced, and nothing for an unread card', () => {
  const [c] = calls();
  const p = c.plates[1];
  assert.deepEqual(plateCells(p), { score: p.sign, enh: 'Enhanced' });
  const blank: Plate = { ...p, score: null, box: null };
  assert.deepEqual(plateCells(blank), { score: '?', enh: '' });
  assert.deepEqual(tipLines(blank), ['Name not matched to an item']);
});

test('the log line of a draft carries every plate row, the model rows in points and the re-roll numbers', () => {
  const [c] = calls();
  const log = draftLog(c);
  assert.deepEqual(
    log.signs,
    c.plates.map((p) => p.sign),
  );
  assert.deepEqual(Object.keys(log.model[0]), ['Win value', 'On this hero', 'Rounds left']);
  assert.deepEqual([log.best, log.expected, log.chance, log.deals], [c.best, c.expected, c.chance, c.deals]);
  assert.equal(log.rows[0].length, c.plates[0].rows.length + c.plates[0].notes.length);
  assert.deepEqual(draftLog(null), {});
});

test('no text a user reads has an exclamation mark, a dash, an arrow or a middle dot', () => {
  const texts = calls().flatMap((c) => [...c.plates.flatMap((p) => [...tipLines(p), ...p.rows, ...p.notes]), ...rerollLines(c)]);
  assert.deepEqual(badUiStrings(texts.map((t) => JSON.stringify(t)).join('\n')), []);
});

test('the pip log names each wanted pill as ability and tier', () => {
  const marks = [
    { ability: 0, tier: 3, cost: 5 },
    { ability: 3, tier: 1, cost: 1 },
  ];
  assert.deepEqual(pipsLog({ owed: 6, spent: 0, budget: 6, marks }), { owed: 6, spent: 0, budget: 6, want: ['1:3', '4:1'], costs: [5, 1] });
});
