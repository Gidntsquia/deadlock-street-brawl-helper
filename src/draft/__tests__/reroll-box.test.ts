// 0.5.14 (rules 14): the re-roll plate's box on the cards' scale. The call is 0.5.13's.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../../../scripts/lib.ts';
import { badUiStrings } from '../../../scripts/patch.ts';
import { fullInput } from '../../../scripts/slim.ts';
import {
  callOn,
  ruleCall,
  REROLL_DEALS,
  REROLL_HEADING,
  callFor,
  draftLog,
  drawCtx,
  gradesOf,
  rerollLines,
  tipLines,
  unpackFit,
  withRules,
  type Call,
  type Fitted,
  type Reads,
} from '../core.ts';
import { redraws, seeded } from '../draw.ts';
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
type Draft = { input: NonNullable<ReturnType<typeof fullInput>>; reads: Reads };
function realDrafts(): Draft[] {
  const out: Draft[] = [];
  const next = rng(5);
  for (const hero of [13, 19, 2, 7, 50]) {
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
/** The suggested card: the highest model score, the first slot on a tie. */
const suggested = (c: Call) => c.plates.reduce((a, p) => ((p.score as number) > (a.score as number) ? p : a));

test(
  "rules 14 with the mod's table: 0.5.13's call and plates; best card now is the suggested card's row sum, and best plus gain is the expected best (R1, R2, R5)",
  { skip: !existsSync(FIT) },
  () => {
    const m = table();
    const drafts = realDrafts();
    assert.ok(drafts.length >= 80, `${drafts.length} drafts`);
    let boxes = 0;
    let rerolls = 0;
    let losses = 0;
    for (const { input, reads } of drafts) {
      const grades = gradesOf(full.tiers, input.items);
      const was = withRules(13, () => callFor(input, grades, reads, { fitted: m }));
      const c = callFor(input, grades, reads, { fitted: m });
      // the pick, the close call, the re-roll rule with its numbers and every plate are 0.5.13's
      assert.deepEqual([c.take, c.tie, c.reroll, c.call, c.gain, c.hold, c.chance], [was.take, was.tie, was.reroll, was.call, was.gain, was.hold, was.chance]);
      assert.deepEqual(c.plates, was.plates);
      // 0.5.13's two numbers under their new names, in the call and in the log
      assert.deepEqual([c.poolBest, c.poolExpected], [was.best ?? null, was.expected ?? null]);
      const log = draftLog(c);
      assert.deepEqual([log.poolBest, log.poolExpected], [was.best ?? undefined, was.expected ?? undefined]);
      assert.deepEqual([log.best, log.expected, log.deals], [c.best ?? undefined, c.expected ?? undefined, c.deals]);
      const lines = rerollLines(c);
      if (was.best == null) {
        assert.deepEqual([c.best, c.expected, c.deals], [null, null, undefined]);
        assert.deepEqual(lines, []);
        continue;
      }
      boxes++;
      if (c.reroll) rerolls++;
      assert.ok(c.deals! > 0 && c.deals! <= REROLL_DEALS, `${c.deals} deals`);
      const top = suggested(c);
      assert.equal(c.best, top.score);
      assert.equal(lines.length, 6);
      assert.equal(lines[0], REROLL_HEADING);
      assert.match(lines[1], /^Best card now (−?\d+\.\d\d)$/);
      assert.match(lines[2], /^Expected best after a re-roll (−?\d+\.\d\d)$/);
      assert.match(lines[3], /^Gain ([+−]\d+\.\d\d|0\.00)$/);
      // best card now: the sum of the suggested card's rows, and of the three lines of its own hover box
      const rows = top.model!.reduce((a, r) => a + r.cents, 0);
      assert.equal(centsOf(lines[1]), rows, lines.join(' | '));
      assert.equal(
        centsOf(lines[1]),
        tipLines(top).reduce((a, l) => a + centsOf(l), 0),
      );
      // best + gain = after, as the box shows them; a loss keeps its sign
      assert.equal(centsOf(lines[1]) + centsOf(lines[3]), centsOf(lines[2]), lines.join(' | '));
      assert.equal(centsOf(lines[2]), Math.round(c.expected! * 100) + 0);
      if (c.expected! < c.best!) {
        losses++;
        assert.match(lines[3], /^Gain −/);
      }
      // the hold and the chance keep 0.5.13's values
      assert.deepEqual(lines.slice(4), rerollLines(was).slice(4));
      for (const l of lines) assert.deepEqual(badUiStrings(`x = '${l}'`), [], l);
      // seeded: the same draft gives the same numbers
      assert.deepEqual(callFor(input, grades, reads, { fitted: m }), c);
    }
    assert.ok(boxes >= 40, `${boxes} drafts with a re-roll box`);
    assert.ok(rerolls >= 1, `${rerolls} re-rolls called`);
    assert.ok(losses >= 1, `${losses} boxes with a negative gain`);
  },
);

test(
  'the expected best is the mean, over the dealt re-rolls, of the highest plate score of each set scored as a draft of its own (R2)',
  { skip: !existsSync(FIT) },
  () => {
    const m = table();
    const drafts = realDrafts().filter((d) => (d.reads.rerolls ?? 0) > 0);
    let checked = 0;
    for (const { input, reads } of [drafts[1], drafts[17], drafts[40]]) {
      const grades = gradesOf(full.tiers, input.items);
      const c = callFor(input, grades, reads, { fitted: m });
      if (c.best == null) continue;
      const item = (id: number) => input.items.find((i) => i.id === id)!;
      const cards = c.plates.map((p) => ({ id: p.itemId as number, tier: item(p.itemId as number).item_tier, enhanced: p.enhanced }));
      const seed = reads.round * 131 + reads.choice * 17 + cards.reduce((a, x) => a + x.id, 0);
      const sets = redraws(drawCtx(input, reads.enemies), cards, reads.owned, REROLL_DEALS, seeded(seed));
      assert.equal(sets.length, c.deals);
      let sum = 0;
      for (const set of sets) {
        // no card of the set on offer and no owned item comes back, and each slot keeps its tier and enhanced state
        set.forEach((d, i) => {
          assert.ok(!cards.some((x) => x.id === d.id) && !reads.owned.includes(d.id));
          assert.deepEqual([d.tier, d.enhanced], [cards[i].tier, cards[i].enhanced]);
        });
        const dealt: Reads = { ...reads, rerolls: (reads.rerolls as number) - 1, cards: set.map((d) => ({ name: item(d.id).name, enhanced: d.enhanced })) };
        const call = withRules(13, () => callFor(input, grades, dealt, { fitted: m }));
        sum += Math.max(...call.plates.map((p) => p.score as number));
      }
      // plate scores are at 2 decimals, the mean in the box is of the unrounded scores
      assert.ok(Math.abs(sum / sets.length - c.expected!) <= 0.011, `${sum / sets.length} against ${c.expected}`);
      checked++;
    }
    assert.ok(checked >= 2, `${checked} drafts checked`);
  },
);

test('the heading names the model score, and with no table the box is three lines: gain, hold and chance (R4)', () => {
  assert.equal(REROLL_HEADING, 'Model score, as on the cards');
  const base: Call = { plates: [], take: 0, reroll: true, call: 're-roll', tie: 0, gain: 0.8, hold: 0.25, chance: 0.87 };
  const model = rerollLines({ ...base, best: -1.65, expected: -0.67, poolBest: 2.1, poolExpected: 2.9, deals: 600 });
  assert.deepEqual(model, [
    'Model score, as on the cards',
    'Best card now −1.65',
    'Expected best after a re-roll −0.67',
    'Gain +0.98',
    'Keeping it for later sets +0.25',
    'Better card: 87%',
  ]);
  assert.ok(!model.some((l) => /Re-roll points/.test(l)));
  // a re-roll called by the rule that the model scores lose on: the gain keeps its sign
  assert.equal(rerollLines({ ...base, best: 1, expected: 0.4, poolBest: 2.1, poolExpected: 2.9, deals: 600 })[3], 'Gain −0.60');
  // no table: no model numbers, so the rule's own gain with the hold and the chance
  const none = rerollLines({ ...base, best: null, expected: null, poolBest: 2.1, poolExpected: 2.9 });
  assert.deepEqual(none, ['Gain +0.80', 'Keeping it for later sets +0.25', 'Better card: 87%']);
  for (const l of [...model, ...none]) assert.deepEqual(badUiStrings(`x = '${l}'`), [], l);
  // no re-roll numbers: no box
  assert.deepEqual(rerollLines({ ...base, gain: null, hold: null, chance: null, best: null, expected: null, poolBest: null, poolExpected: null }), []);
  assert.deepEqual(rerollLines(null), []);
});

test('a real draft with no table: rules 14 keeps the rules-13 call and its box is the three lines (R4)', () => {
  let seen = 0;
  for (const { input, reads } of realDrafts()) {
    const grades = gradesOf(full.tiers, input.items);
    const was = withRules(13, () => callFor(input, grades, reads));
    const c = callFor(input, grades, reads);
    assert.deepEqual(
      [c.take, c.tie, c.reroll, c.call, c.gain, c.hold, c.chance, c.plates],
      [was.take, was.tie, was.reroll, was.call, was.gain, was.hold, was.chance, was.plates],
    );
    assert.deepEqual([c.best, c.expected, c.deals], [null, null, undefined]);
    assert.deepEqual([c.poolBest, c.poolExpected], [was.best ?? null, was.expected ?? null]);
    const lines = rerollLines(c);
    if (c.gain === null) {
      assert.deepEqual(lines, []);
      continue;
    }
    seen++;
    assert.equal(lines.length, 3);
    assert.match(lines[0], /^Gain ([+−]\d+\.\d\d|0\.00)$/);
    assert.equal(centsOf(lines[0]), Math.round(c.gain * 100) + 0);
    assert.match(lines[1], /^Keeping it for later sets ([+−]\d+\.\d\d|0\.00)$/);
    assert.match(lines[2], /^Better card: \d+%$/);
  }
  assert.ok(seen >= 40, `${seen} drafts with re-roll numbers`);
});

test("the yardstick ran rules 14 beside rules 13 on every Test set: the same take, close call, re-roll call and plates; every box's best-now is the suggested plate's score (R5)", () => {
  const y = JSON.parse(readFileSync(join(ROOT, 'data', 'yardstick.json'), 'utf8'));
  assert.equal(y.rules14.sets, y.frozen.sets + y.fresh.sets);
  assert.deepEqual([y.rules14.take, y.rules14.tie, y.rules14.reroll, y.rules14.plates], [0, 0, 0, 0]);
  assert.ok(y.rules14.boxes > 0);
  assert.equal(y.rules14.bestOff, 0);
});

test(
  'the rule call is one call under rules 8 to 14, and a call built on it (callOn) is callFor, the rule call left as it was',
  { skip: !existsSync(FIT) },
  () => {
    const m = table();
    for (const { input, reads } of realDrafts().slice(0, 30)) {
      const grades = gradesOf(full.tiers, input.items);
      const rule = withRules(8, () => ruleCall(input, grades, reads));
      const before = JSON.stringify(rule);
      for (const rules of [8, 9, 10, 13, 14] as const) {
        const extras = { fitted: rules >= 9 ? m : null };
        assert.deepEqual(
          withRules(rules, () => ruleCall(input, grades, reads, extras)),
          rule,
        );
        assert.deepEqual(
          withRules(rules, () => callOn(input, grades, reads, extras, rule)),
          withRules(rules, () => callFor(input, grades, reads, extras)),
        );
      }
      assert.equal(JSON.stringify(rule), before);
    }
  },
);
