import assert from 'node:assert/strict';
import { test } from 'node:test';
import { badUiStrings } from '../../../../scripts/build/patch.ts';
import { callFor, rerollMargin } from '../call.ts';
import { bucketLine, draftLog, imbueText, pipsLog, plateCells, rerollLines, signOf, tipLines, winLine } from '../plate-text.ts';
import type { Call, Plate } from '../types.ts';
import { LOGGED, sideOf, table } from './fixtures.ts';

const m = table();
const calls = (): Call[] => {
  const s = sideOf(LOGGED[0].hero);
  return LOGGED.map((r) => callFor(s.input, s.grades, r, { fitted: m }));
};
const centsOf = (line: string): number => {
  const x = /^.* ([+−]?)(\d+\.\d\d)%?$/.exec(line);
  assert.ok(x, line);
  return Math.round(Number(x[2]) * 100) * (x[1] === '−' ? -1 : 1) + 0;
};

test('the sign steps at minus 1.5, 0, 1 and 2.5', () => {
  assert.deepEqual([-1.51, -1.5, -0.01, 0, 0.99, 1, 2.49, 2.5].map(signOf), ['−', '~', '~', '+', '+', '++', '++', '+++']);
});

test("a plate's box is three lines that sum to the score on the plate", () => {
  for (const c of calls())
    for (const p of c.plates) {
      const box = tipLines(p);
      assert.deepEqual(
        box.map((l) => l.replace(/ [+−]?\d+\.\d\d$/, '')),
        ['Base item value', 'Context', 'Extra'],
      );
      assert.equal(
        box.reduce((a, l) => a + centsOf(l), 0),
        Math.round((p.score as number) * 100),
      );
      assert.deepEqual(box, p.model.map(bucketLine));
      assert.equal(p.sign, signOf(p.score as number));
    }
});

test("the re-roll box: best card now is the suggested card's score, and best plus gain is the expected best", () => {
  for (const [i, c] of calls().entries()) {
    const lines = rerollLines(c);
    assert.equal(lines[0], 'Model score, as on the cards');
    const [best, expected, gain] = lines.slice(1, 4).map(centsOf);
    assert.equal(best, Math.round(Math.max(...c.plates.map((p) => p.score as number)) * 100));
    assert.equal(best + gain, expected);
    assert.match(lines[4], /^Better card: \d+%$/);
    assert.equal(gain > Math.round(rerollMargin(LOGGED[i].rerolls ?? 0) * 100), c.reroll);
  }
  assert.deepEqual(rerollLines(null), []);
});

test('the plate cells show the sign, Enhanced, and Bonus with a question mark until it is counted', () => {
  const [c] = calls();
  const p = c.plates[1];
  assert.deepEqual(plateCells(p), { score: p.sign, enh: 'Enhanced', bon: '' });
  assert.equal(plateCells({ ...p, bonus: 1, bonusCounted: false }).bon, 'Bonus ?');
  assert.equal(plateCells({ ...p, bonus: 1, bonusCounted: true }).bon, 'Bonus');
  const blank: Plate = { ...p, score: null, box: null };
  assert.deepEqual(plateCells(blank), { score: '?', enh: '', bon: '' });
  assert.deepEqual(tipLines(blank), ['Name not matched to an item']);
});

test('the log line of a draft carries every plate row, the model rows in points and the re-roll numbers', () => {
  const [c] = calls();
  const log = draftLog(c);
  assert.deepEqual(
    log.signs,
    c.plates.map((p) => p.sign),
  );
  assert.deepEqual(Object.keys(log.model[0]), ['Base item value', 'Context', 'Extra']);
  assert.deepEqual([log.best, log.expected, log.chance, log.deals], [c.best, c.expected, c.chance, c.deals]);
  assert.equal(log.rows[0].length, c.plates[0].rows.length + c.plates[0].notes.length);
  assert.deepEqual(draftLog(null), {});
});

test('no text a user reads has an exclamation mark, a dash, an arrow or a middle dot', () => {
  const { input } = sideOf(LOGGED[0].hero);
  const texts = calls().flatMap((c) => [...c.plates.flatMap((p) => [...tipLines(p), ...p.rows, ...p.notes]), ...rerollLines(c)]);
  texts.push(imbueText(2, 'Flame Dash', false), imbueText(2, 'Flame Dash', true), winLine(input, input.items[0].id));
  assert.deepEqual(badUiStrings(texts.map((t) => JSON.stringify(t)).join('\n')), []);
  assert.deepEqual([imbueText(2, 'Flame Dash', false), imbueText(2, '', false)], ['Imbue: 2 Flame Dash', 'Imbue: 2']);
});

test('the pip log names each wanted pill as ability and tier', () => {
  const marks = [
    { ability: 0, tier: 3, cost: 5 },
    { ability: 3, tier: 1, cost: 1 },
  ];
  assert.deepEqual(pipsLog({ owed: 6, spent: 0, budget: 6, marks }), { owed: 6, spent: 0, budget: 6, want: ['1:3', '4:1'], costs: [5, 1] });
});
