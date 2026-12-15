import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bonusFromTip, bonusTarget } from '../bonus-value.ts';
import { gradesOf, itemByName } from '../items.ts';
import { ruleCall } from '../rule.ts';
import { type Reads, ROW_KEYS } from '../types.ts';
import { draftOf, full, LOGGED, madeUp, sideOf } from './fixtures.ts';

const LEECH: Reads = {
  hero: 66,
  enemies: [19, 87, 25, 58],
  cards: [
    { name: 'Fury Trance', enhanced: false },
    { name: 'Leech', enhanced: true },
    { name: 'Tesla Bullets', enhanced: false },
  ],
  round: 2,
  choice: 3,
  rerolls: 1,
  owned: [968099481, 2081037738, 876563814, 2947183272, 3919289022],
  ownedEnhanced: [],
  seq: [],
};
const withBonus = (name: string): Reads => ({ ...LEECH, cards: LEECH.cards.map((c, i) => (i === 1 ? { ...c, bonus: [{ name, active: false }] } : c)) });
const centsOf = (rows: string[]): number =>
  rows.reduce((s, row) => {
    const m = /([+−-]?)(\d+\.\d\d)(?: \(.*\))?$/.exec(row);
    return m ? s + Math.round(Number(m[2]) * 100) * (m[1] === '+' || m[1] === '' ? 1 : -1) : s;
  }, 0);

test('plates come in card order, each with its item, letter, a score its rows sum to, and a number for every input', () => {
  for (const r of [...LOGGED, LEECH]) {
    const s = sideOf(r.hero);
    const ruled = ruleCall(s.input, s.grades, r);
    assert.deepEqual(
      ruled.plates.map((p) => [p.slot, p.name, p.enhanced]),
      r.cards.map((c, i) => [i + 1, c.name, c.enhanced]),
    );
    for (const p of ruled.plates) {
      assert.equal(p.itemId, itemByName(s.input.items, p.name)?.id);
      assert.ok(p.score !== null && p.nums !== null);
      assert.deepEqual(Object.keys(p.nums).sort(), [...ROW_KEYS].sort());
      assert.ok(Math.abs(centsOf(p.rows) - Math.round(p.score * 100)) <= 1, `${p.name}: ${p.rows.join(' | ')}`);
    }
    assert.ok(ruled.take >= 1 && ruled.take <= 3);
  }
});

test('on a made-up hero the card that wins most is taken, and two that win alike are a close call', () => {
  const clear = madeUp((k, mean) => mean + [0.06, 0, -0.06][k]);
  const a = ruleCall(clear.input, gradesOf(full.tiers, clear.input.items), draftOf(clear.names));
  assert.deepEqual([a.take, a.tie], [1, 0]);
  const close = madeUp((k, mean) => mean + [0.03, 0.03, -0.06][k]);
  const b = ruleCall(close.input, gradesOf(full.tiers, close.input.items), draftOf(close.names));
  assert.deepEqual([b.take, b.tie].sort(), [1, 2]);
  for (const p of b.plates.slice(0, 2)) assert.match(p.notes[0], /^Close call with /);
});

test('a card with no matching item is left unscored, and no card is taken unless the best beats anything it could be', () => {
  const s = sideOf(LEECH.hero);
  const ruled = ruleCall(s.input, s.grades, { ...LEECH, cards: [{ name: 'No Such Card', enhanced: false }, ...LEECH.cards.slice(1)] });
  assert.deepEqual([ruled.plates[0].score, ruled.plates[0].itemId, ruled.plates[0].grade], [null, null, '?']);
  assert.equal(ruled.tie, 0);
  assert.ok(ruled.take === 0 || ruled.plates[ruled.take - 1].score !== null);
});

test('a bonus the tooltip named gives two rows, the bonus by name and the item used up; unread, it counts the average', () => {
  const s = sideOf(LEECH.hero);
  const unread = ruleCall(s.input, s.grades, withBonus('')).plates[1];
  assert.ok(unread.rows.some((r) => /^Bonus, average of/.test(r)));
  assert.ok(unread.notes.includes('Hover the bonus picture to count the exact item'), unread.notes.join(' | '));
  const read = ruleCall(s.input, s.grades, withBonus('Enduring Speed')).plates[1];
  const rows = read.rows.filter((r) => /^(Bonus|Uses up)/.test(r));
  assert.equal(rows.length, 2, read.rows.join(' | '));
  assert.match(rows[0], /^Bonus Enduring Speed [+−-]\d/);
  assert.match(rows[1], /^Uses up Spirit Lifesteal [−-]\d/);
  assert.ok(!read.notes.some((n) => /Hover the bonus/.test(n)));
  assert.notEqual(read.score, unread.score);
  assert.equal(read.bonusCounted, true);
});

test('the tooltip over a bonus picture names the bonus only when it is an item that is neither a card nor owned', () => {
  const { input } = sideOf(LEECH.hero);
  const names = LEECH.cards.map((c) => c.name);
  const tip = (t: string): string => bonusFromTip(input.items, names, LEECH.owned, t);
  assert.equal(tip('Enduring Speed'), 'Enduring Speed');
  assert.deepEqual([tip('Leech'), tip('Fury Trance'), tip('Spirit Lifesteal'), tip('Not An Item'), tip('')], ['', '', '', '', '']);
});

test('the next bonus picture to read is the first one without a name that has tries left', () => {
  const none = { bonus: [], got: [], tries: [0, 0] };
  assert.equal(bonusTarget([none, none, none], 6), null);
  assert.deepEqual(bonusTarget([none, { bonus: [1], got: [], tries: [0, 0] }, none], 6), { slot: 2, n: 1, idx: 0 });
  assert.deepEqual(bonusTarget([none, { bonus: [1, 2], got: ['Healbane'], tries: [1, 0] }, none], 6), { slot: 2, n: 2, idx: 1 });
  assert.deepEqual(bonusTarget([{ bonus: [1], got: [], tries: [6, 0] }, none, { bonus: [1], got: [], tries: [2, 0] }], 6), { slot: 3, n: 1, idx: 0 });
  assert.equal(bonusTarget([{ bonus: [1], got: ['Healbane'], tries: [1, 0] }, none, none], 6), null);
});
