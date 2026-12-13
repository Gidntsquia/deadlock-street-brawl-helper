// A hover box on the re-roll plate, a card box of three rows, and the marks on the ability pills from
// the hero's most common high-elo order. The call is unchanged.
import { callForAs } from '../../../scripts/old-rules.ts';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../../../scripts/lib.ts';
import { badUiStrings } from '../../../scripts/patch.ts';
import { fullInput } from '../../../scripts/slim.ts';
import { heroRows } from '../../../scripts/old-rules.ts';
import { callFor } from '../call.ts';
import { draftLog, plateCells, rerollLines, tipLines } from '../display.ts';
import { type FitCard, type Fitted, PAIRED_FIT_INPUTS, unpackFit, utility } from '../fitted.ts';
import { gradesOf } from '../items.ts';
import { AP_SUMS, orderPlan, type PipState, roundsOfOrder } from '../pips.ts';
import { bucketRows, BUCKETS } from '../tiers.ts';
import { type Call, type Reads, ROW_KEYS } from '../types.ts';
import { full } from './madeup.ts';

const FIT = join(ROOT, 'data', 'fit-0510.json');
const table = (): Fitted => unpackFit(JSON.parse(readFileSync(FIT, 'utf8')).table);
const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
/** `Label +1.23`, `Label −0.40` or `Label 0.00` as hundredths. */
const centsOf = (line: string): number => {
  const x = /^.* ([+−]?)(\d+\.\d\d)%?$/.exec(line);
  assert.ok(x, line);
  return Math.round(Number(x[2]) * 100) * (x[1] === '−' ? -1 : 1) + 0;
};
const heroId = (name: string): number => (full.heroes as { id: number; name: string }[]).find((h) => h.name === name)!.id;
const callOf = (over: Partial<Call>): Call => ({ plates: [], take: 0, reroll: true, call: 're-roll', tie: 0, gain: 0, hold: 0, chance: 0, ...over });

test('the re-roll box: six lines in order, and best card now plus gain is the expected best as shown', () => {
  const next = rng(3);
  for (let n = 0; n < 20000; n++) {
    const best = (next() - 0.3) * 6;
    const expected = best + (next() - 0.4) * 2;
    const hold = (next() - 0.2) * 0.8;
    const chance = next();
    // the call carries the numbers at 2 decimals, the gain worked out before the rounding
    const round2 = (x: number): number => Math.round(x * 100) / 100;
    const c = callOf({ best: round2(best), expected: round2(expected), gain: round2(expected - best), hold: round2(hold), chance: round2(chance) });
    const lines = rerollLines(c);
    assert.equal(lines.length, 6);
    assert.equal(lines[0], 'Re-roll points');
    assert.match(lines[1], /^Best card now (−?\d+\.\d\d)$/);
    assert.match(lines[2], /^Expected best after a re-roll (−?\d+\.\d\d)$/);
    assert.match(lines[3], /^Gain ([+−]\d+\.\d\d|0\.00)$/);
    assert.match(lines[4], /^Keeping it for later sets ([+−]\d+\.\d\d|0\.00)$/);
    assert.match(lines[5], /^Better card: \d+%$/);
    assert.equal(centsOf(lines[1]) + centsOf(lines[3]), centsOf(lines[2]), lines.join(' | '));
    assert.equal(centsOf(lines[1]), Math.round(c.best! * 100) + 0);
    assert.equal(centsOf(lines[2]), Math.round(c.expected! * 100) + 0);
    assert.equal(centsOf(lines[4]), Math.round(c.hold! * 100) + 0);
    assert.equal(lines[5], `Better card: ${Math.round(c.chance! * 100)}%`);
    for (const l of lines) assert.deepEqual(badUiStrings(`x = '${l}'`), [], l);
  }
  // no numbers (no re-roll left, an unread card): no box
  assert.deepEqual(rerollLines(callOf({ best: null, expected: null, gain: null, hold: null, chance: null })), []);
  assert.deepEqual(rerollLines(callOf({})), []);
  assert.deepEqual(rerollLines(null), []);
});

function realDrafts(): { input: NonNullable<ReturnType<typeof fullInput>>; reads: Reads }[] {
  const out: { input: NonNullable<ReturnType<typeof fullInput>>; reads: Reads }[] = [];
  const next = rng(5);
  for (const hero of [13, 19, 2, 7, 50, heroId('Solomon')]) {
    const input = fullInput(full, hero);
    if (!input) continue;
    const pool = input.items.filter(
      (i) => !i.disabled && i.item_tier >= 1 && i.item_tier <= 4 && input.analytics.item_stats.some((s) => s.item_id === i.id && s.matches > 0),
    );
    for (let n = 0; n < 24; n++) {
      const tier = 1 + (n % 4);
      const of = pool.filter((i) => i.item_tier === tier);
      const cards = [0, 1, 2].map(() => of[Math.floor(next() * of.length)]).filter((c, i, a) => a.indexOf(c) === i);
      if (cards.length < 3) continue;
      out.push({
        input,
        reads: {
          hero,
          enemies: [1, 3, 6, 8].filter((h) => h !== hero),
          cards: cards.map((c, i) => ({ name: c.name, enhanced: i === n % 3 })),
          round: 1 + (n % 5),
          choice: 1 + (n % 3),
          rerolls: n % 3 ? 1 : 0,
          owned: pool.slice(n, n + (n % 4)).map((i) => i.id),
          ownedEnhanced: [],
          seq: [],
        },
      });
    }
  }
  return out;
}

test(
  "the mod's table: the unchanged call, letters and signs; the box is three lines that sum to the score; the re-roll's two numbers in the call and the log",
  { skip: !existsSync(FIT) },
  () => {
    const m = table();
    const drafts = realDrafts();
    assert.ok(drafts.length >= 100, `${drafts.length} drafts`);
    let withOdds = 0;
    let rerolls = 0;
    for (const { input, reads } of drafts) {
      const grades = gradesOf(full.tiers, input.items);
      const was = callForAs(12, input, grades, reads, { fitted: m });
      const c = callForAs(13, input, grades, reads, { fitted: m });
      // the pick, the close call, the re-roll rule and its numbers are unchanged
      assert.deepEqual([c.take, c.tie, c.reroll, c.call, c.gain, c.hold, c.chance], [was.take, was.tie, was.reroll, was.call, was.gain, was.hold, was.chance]);
      assert.deepEqual(
        c.plates.map((p) => [p.score, p.look, p.sign, p.grade, p.general, p.heroTier, p.notes, plateCells(p), p.enhanced, p.bonus]),
        was.plates.map((p) => [p.score, p.look, p.sign, p.grade, p.general, p.heroTier, p.notes, plateCells(p), p.enhanced, p.bonus]),
      );
      c.plates.forEach((p, i) => {
        const lines = tipLines(p);
        assert.equal(lines.length, 3, lines.join(' | '));
        lines.forEach((l, k) => assert.match(l, new RegExp(`^${BUCKETS[k]} ([+−]\\d+\\.\\d\\d|0\\.00)$`)));
        assert.equal(
          lines.reduce((a, l) => a + centsOf(l), 0),
          Math.round((p.score as number) * 100),
          p.name,
        );
        assert.deepEqual(
          p.model!.map((r) => r.label),
          [...BUCKETS],
        );
        // against the earlier letter-and-draft rows: Context is its three draft rows, Extra its Enhanced row, Base the rest (a cent of rounding a row)
        const old = Object.fromEntries(was.plates[i].model!.map((r) => [r.label, r.cents]));
        const of = (...labels: string[]): number => labels.reduce((a, l) => a + (old[l] ?? 0), 0);
        const tier = was.plates[i].model![0].cents;
        assert.ok(Math.abs(p.model![1].cents - of('Build fit', 'With your items', 'Vs enemy team')) <= 3, p.name);
        assert.ok(Math.abs(p.model![2].cents - of('Enhanced')) <= 3, p.name);
        assert.ok(Math.abs(p.model![0].cents - (tier + of('Round and cost', 'Other'))) <= 3, p.name);
        if (!p.enhanced) assert.equal(p.model![2].cents, 0, p.name);
        for (const l of lines) assert.deepEqual(badUiStrings(`x = '${l}'`), [], l);
      });
      // the log keeps the letters and tier numbers, and `model` carries the three labels
      const log = draftLog(c);
      const before = draftLog(was);
      assert.deepEqual(
        [log.heroGrades, log.heroTier, log.signs, log.gain, log.hold, log.chance],
        [before.heroGrades, before.heroTier, before.signs, before.gain, before.hold, before.chance],
      );
      for (const row of log.model!) assert.deepEqual(Object.keys(row), [...BUCKETS]);
      // the re-roll's numbers: both or neither, at 2 decimals, the gain between them
      assert.equal(c.best == null, c.gain === null);
      assert.equal(c.expected == null, c.gain === null);
      if (c.gain === null) {
        assert.equal(log.best, undefined);
        assert.deepEqual(rerollLines(c), []);
        continue;
      }
      withOdds++;
      if (c.reroll) rerolls++;
      assert.deepEqual([log.best, log.expected], [c.best, c.expected]);
      assert.equal(Math.round(c.best! * 100) / 100, c.best);
      assert.ok(Math.abs(c.expected! - c.best! - c.gain) <= 0.011, `${c.best} ${c.expected} ${c.gain}`);
      const lines = rerollLines(c);
      assert.equal(centsOf(lines[1]) + centsOf(lines[3]), centsOf(lines[2]));
    }
    assert.ok(withOdds >= 40, `${withOdds} drafts with re-roll numbers`);
    assert.ok(rerolls >= 1, `${rerolls} re-rolls called`);
  },
);

test('an unmatched card and a draft with no table keep the box of the letter-and-draft rows', { skip: !existsSync(FIT) }, () => {
  const m = table();
  const { input, reads } = realDrafts()[0];
  const grades = gradesOf(full.tiers, input.items);
  const odd: Reads = { ...reads, cards: [{ name: 'No such item', enhanced: false }, ...reads.cards.slice(1)] };
  assert.deepEqual(tipLines(callFor(input, grades, odd, { fitted: m }).plates[0]), ['Name not matched to an item']);
  const none = callFor(input, grades, reads);
  const noneBefore = callForAs(12, input, grades, reads);
  assert.deepEqual(none.plates.map(tipLines), noneBefore.plates.map(tipLines));
  assert.ok(none.plates.every((p) => p.box === undefined));
});

test('three rows, always all three, that sum to the model score on 20,000 random cards; each input lands in the row the rows name', () => {
  const next = rng(13);
  const around = (size: number): number => (next() - 0.5) * 2 * size;
  for (let n = 0; n < 20000; n++) {
    const m: Fitted = {
      mean: Array.from({ length: PAIRED_FIT_INPUTS }, () => around(1)),
      sd: Array.from({ length: PAIRED_FIT_INPUTS }, () => (next() < 0.1 ? 0 : 0.01 + next())),
      w: Array.from({ length: PAIRED_FIT_INPUTS }, () => (n % 40 === 0 ? 0 : around(0.6))),
      card: { '5:0': around(1), '5:1': around(1) },
      heroCard: { '7|5:0': around(1), '7|5:1': around(1) },
      pair: { 'e3|5:1': around(1), 'o9|5:1': around(1), 'e3|5:0': around(1) },
    };
    const key = n % 2 ? '5:1' : '5:0';
    const c: FitCard = { key, x: Array.from({ length: PAIRED_FIT_INPUTS }, () => around(2)), pairs: [`e3|${key}`, `e4|${key}`, `o9|${key}`] };
    const rows = bucketRows(m, 7, c);
    assert.deepEqual(
      rows.map((r) => r.label),
      ['Base item value', 'Context', 'Extra'],
    );
    assert.equal(
      rows.reduce((a, r) => a + r.cents, 0),
      Math.round(utility(m, 7, c) * 100) + 0,
    );
  }
  // one weight at a time, against the earlier rows: which of the three rows the input moves
  const zero = (): Fitted => ({
    mean: new Array<number>(PAIRED_FIT_INPUTS).fill(0),
    sd: new Array<number>(PAIRED_FIT_INPUTS).fill(1),
    w: new Array<number>(PAIRED_FIT_INPUTS).fill(0),
    card: {},
    heroCard: {},
    pair: {},
  });
  const bucketOf: Record<string, number> = { 'Vs enemy team': 1, 'With your items': 1, 'Build fit': 1, Enhanced: 2, 'Round and cost': 0, Other: 0 };
  const bonus = ROW_KEYS.indexOf('bonus');
  assert.equal(bonus, 12);
  for (let j = 0; j < PAIRED_FIT_INPUTS; j++) {
    const m = zero();
    m.w[j] = 1;
    const c: FitCard = { key: '5:1', x: new Array<number>(PAIRED_FIT_INPUTS).fill(0), pairs: [] };
    c.x[j] = 2;
    const old = heroRows(m, 7, c, { name: 'Hero', grade: 'B', h: 0 });
    const rows = bucketRows(m, 7, c);
    const want: number = j === bonus ? 2 : old.length === 1 ? 0 : bucketOf[old[1].label];
    assert.deepEqual(
      rows.map((r) => r.cents),
      [0, 1, 2].map((k) => (k === want ? 200 : 0)),
      `input ${j}`,
    );
  }
  // the enhanced copy's own terms are Extra, the pair terms Context, the plain item's terms Base
  const m = zero();
  m.card = { '5:0': 0.5, '5:1': 0.8 };
  m.heroCard = { '7|5:0': 0.1, '7|5:1': 0.3 };
  m.pair = { 'e3|5:1': 0.25, 'o9|5:1': -0.05 };
  const c: FitCard = { key: '5:1', x: new Array<number>(PAIRED_FIT_INPUTS).fill(0), pairs: ['e3|5:1', 'o9|5:1'] };
  assert.deepEqual(
    bucketRows(m, 7, c).map((r) => r.cents),
    [60, 20, 50],
  );
});

const pill = (name: string): number => {
  const [slot, tier] = name.split('.').map(Number);
  return (slot - 1) * 3 + tier - 1;
};
const order = (s: string): number[] => s.split(' ').map(pill);
// Solomon's leading order: Bishop 1, Knight 2, Rook 3, Queen 4
const SOLOMON = '1.1 1.2 4.1 4.2 1.3 2.1 4.3 2.2 3.1 3.2 2.3 3.3';
const setsOf = (rounds: number[]): string[] =>
  [1, 2, 3, 4, 5].map((r) =>
    rounds
      .map((x, i) => (x === r ? `${Math.floor(i / 3) + 1}.${(i % 3) + 1}` : ''))
      .filter(Boolean)
      .join(' '),
  );

test('an order as five sets: a point belongs to the first round whose summed points cover the summed cost', () => {
  assert.deepEqual([...AP_SUMS], [6, 12, 17, 22, 32]);
  assert.deepEqual(setsOf(roundsOfOrder(order(SOLOMON))!), ['1.1 1.2 4.1 4.2', '1.3 2.1', '4.3', '2.2 3.1 3.2', '2.3 3.3']);
  // the same sets bought in another order inside each round are the same order
  assert.deepEqual(roundsOfOrder(order('4.1 1.1 4.2 1.2 2.1 1.3 4.3 3.1 3.2 2.2 3.3 2.3')), roundsOfOrder(order(SOLOMON)));
  // 1.3 takes the sum to 11, inside round 2's 12; 2.2 takes it to 13 and is round 3, and 4.2 lands on 17 exactly, still round 3
  const five = roundsOfOrder(order('1.1 2.1 3.1 4.1 1.2 1.3 2.2 3.2 4.2 2.3 3.3 4.3'))!;
  assert.deepEqual(setsOf(five), ['1.1 1.2 2.1 3.1 4.1', '1.3', '2.2 3.2 4.2', '2.3', '3.3 4.3']);
  // not all 12 points, a point twice, a pill that does not exist: no order
  assert.equal(roundsOfOrder(order(SOLOMON).slice(0, 11)), null);
  assert.equal(roundsOfOrder([...order(SOLOMON).slice(0, 11), 0]), null);
  assert.equal(roundsOfOrder([...order(SOLOMON).slice(0, 11), 12]), null);
});

test('the walk: rounds in turn, by cost and slot inside a round, owned pills skipped, marked while the points cover it, stop at the first that does not fit', () => {
  const rounds = roundsOfOrder(order(SOLOMON))!;
  const state = (bought: string): PipState[] => {
    const have = new Set(bought ? order(bought) : []);
    return Array.from({ length: 12 }, (_, i) => ({ bought: have.has(i), buyable: false }));
  };
  const marks = (round: number, bought: string): string =>
    orderPlan(rounds, round, state(bought))
      .marks.map((m) => `${m.ability + 1}.${m.tier}`)
      .join(' ');
  // each round after the order was followed: that round's set
  assert.equal(marks(1, ''), '1.1 4.1 1.2 4.2');
  assert.equal(marks(2, '1.1 1.2 4.1 4.2'), '2.1 1.3');
  assert.equal(marks(3, '1.1 1.2 4.1 4.2 1.3 2.1'), '4.3');
  assert.equal(marks(4, '1.1 1.2 4.1 4.2 1.3 2.1 4.3'), '3.1 2.2 3.2');
  assert.equal(marks(5, '1.1 1.2 4.1 4.2 1.3 2.1 4.3 2.2 3.1 3.2'), '2.3 3.3');
  assert.equal(marks(5, SOLOMON), '');
  // part of a round bought: the rest of it
  assert.equal(marks(1, '1.1 4.1'), '1.2 4.2');
  // off the order (2.1 and 3.1 bought in round 1): 2 points on hand, the walk marks 1.2 and stops at 4.2 with no point left
  assert.equal(marks(1, '1.1 2.1 3.1 4.1'), '1.2');
  // round 2 after that, 1.2 bought (6 on hand): 4.2, then 2.1 is owned and skipped, then 1.3 costs 5 with 4 left and ends the walk
  assert.equal(marks(2, '1.1 2.1 3.1 4.1 1.2'), '4.2');
  // with 1.1 1.2 4.1 bought (4 spent, 8 on hand): 4.2, 2.1 and 1.3 all fit
  assert.equal(marks(2, '1.1 1.2 4.1'), '4.2 2.1 1.3');
  // points saved from round 1: round 2 with nothing bought has 12 and marks both sets
  assert.equal(marks(2, ''), '1.1 4.1 1.2 4.2 2.1 1.3');
  // the first pill that does not fit ends the walk even when a cheaper one later would: 2 points on hand, 1.3 costs 5
  const off = state('1.1 1.2 4.1 4.2 2.1 3.1 2.2');
  assert.equal(orderPlan(rounds, 2, off).budget, 2);
  assert.deepEqual(orderPlan(rounds, 2, off).marks, []);
  // the game shows a pill as buyable: at least its cost is on hand
  const shown = state('1.1 1.2 4.1 4.2 2.1 3.1 2.2');
  shown[pill('1.3')].buyable = true;
  assert.equal(
    orderPlan(rounds, 2, shown)
      .marks.map((m) => `${m.ability + 1}.${m.tier}`)
      .join(' '),
    '1.3',
  );
  // no state read, or a broken order: no marks
  assert.deepEqual(orderPlan(rounds, 1, null).marks, []);
  assert.deepEqual(orderPlan([1, 2], 1, state('')).marks, []);
});

test("the yardstick ran the mod on every Test set: the new logit's call on 18,219 of 18,219, three rows that sum on every card, no plain card with an Extra", () => {
  const y = JSON.parse(readFileSync(join(ROOT, 'data', 'yardstick.json'), 'utf8'));
  assert.deepEqual(y.ship, { sets: 18219, mismatches: 0, as: 'logit' });
  assert.equal(y.display.rows.mismatches, 0);
  assert.equal(y.display.rows.cards, 53182);
  assert.equal(y.display.enhanced.plainWithRow, 0);
  assert.equal(y.display.letters.rows.tierRowOff, 0);
});
