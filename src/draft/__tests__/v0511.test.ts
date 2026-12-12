// 0.5.11 (rules 11): the plate shows a sign for the model score, the hover box rows that sum to it, and the call is 0.5.10's.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../../../scripts/lib.ts';
import { badUiStrings } from '../../../scripts/patch.ts';
import {
  FIT_INPUTS_10,
  SIGNS,
  callFor,
  draftLog,
  gradesOf,
  modelRows,
  plateCells,
  signOf,
  tipLines,
  unpackFit,
  utility,
  winTable,
  withRules,
  type FitCard,
  type Fitted,
  type Reads,
} from '../core.ts';
import { fullInput } from '../../../scripts/slim.ts';
import { draftOf, full, madeUp } from './madeup.ts';

const FIT = join(ROOT, 'data', 'fit-0510.json');
const table = (): Fitted => unpackFit(JSON.parse(readFileSync(FIT, 'utf8')).table);
const sumOf = (rows: { cents: number }[]): number => rows.reduce((a, r) => a + r.cents, 0);
/** A seeded generator, so a failure repeats. */
const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

test('the sign of a model score: each cut point at its edge (R3)', () => {
  assert.deepEqual([...SIGNS], ['−', '~', '+', '++', '+++']);
  const cases: [number, string][] = [
    [-5.39, '−'],
    [-1.51, '−'],
    [-1.5, '~'],
    [-0.01, '~'],
    [0, '+'],
    [0.99, '+'],
    [1, '++'],
    [2.49, '++'],
    [2.5, '+++'],
    [12.01, '+++'],
  ];
  for (const [score, sign] of cases) assert.equal(signOf(score), sign, String(score));
  // the minus is U+2212, not a hyphen
  assert.equal(signOf(-2).charCodeAt(0), 0x2212);
});

test('model rows sum to the model score to the cent on 20,000 random cards, with the gap on the largest row and no row at 0 (R9)', () => {
  const next = rng(11);
  const around = (size: number): number => (next() - 0.5) * 2 * size;
  for (let n = 0; n < 20000; n++) {
    const m: Fitted = {
      mean: Array.from({ length: FIT_INPUTS_10 }, () => around(1)),
      // some inputs with no spread: the model skips them, and so do the rows
      sd: Array.from({ length: FIT_INPUTS_10 }, () => (next() < 0.1 ? 0 : 0.01 + next())),
      w: Array.from({ length: FIT_INPUTS_10 }, () => around(0.6)),
      card: { '5:0': around(1) },
      heroCard: { '7|5:0': around(1) },
      pair: { 'e3|5:0': around(1), 'o9|5:0': around(1) },
    };
    const c: FitCard = { key: '5:0', x: Array.from({ length: FIT_INPUTS_10 }, () => around(2)), pairs: ['e3|5:0', 'e4|5:0', 'o9|5:0'] };
    const rows = modelRows(m, 7, c, 'Hero');
    assert.equal(sumOf(rows), Math.round(utility(m, 7, c) * 100) + 0);
    assert.ok(rows.every((r) => r.cents !== 0));
    assert.ok(rows.length <= 9);
  }
});

test('each input lands in the row the plan names (R7, R8): one weight at a time', () => {
  const want = (j: number): string =>
    j === 5 || (j >= 15 && j <= 46) || j === 48
      ? 'Item tier'
      : j === 8 || j === 14
        ? 'Enhanced'
        : j === 1 || j === 10
          ? 'Popularity'
          : j === 0
            ? 'Win rate'
            : j === 3
              ? 'Vs enemy team'
              : j === 4 || j === 47
                ? 'With your items'
                : j === 2 || j === 13
                  ? 'Hero and build fit'
                  : 'Other';
  const zero = (): Fitted => ({
    mean: new Array<number>(FIT_INPUTS_10).fill(0),
    sd: new Array<number>(FIT_INPUTS_10).fill(1),
    w: new Array<number>(FIT_INPUTS_10).fill(0),
    card: {},
    heroCard: {},
    pair: {},
  });
  const c: FitCard = { key: '5:1', x: new Array<number>(FIT_INPUTS_10).fill(2), pairs: ['e3|5:1', 'o9|5:1'] };
  for (let j = 0; j < FIT_INPUTS_10; j++) {
    const m = zero();
    m.w[j] = 1;
    assert.deepEqual(modelRows(m, 7, c, 'Hero'), [{ label: want(j), cents: 200 }], `input ${j}`);
  }
  const m = zero();
  m.card['5:1'] = 0.25;
  m.heroCard['7|5:1'] = 0.5;
  m.pair = { 'e3|5:1': 1, 'o9|5:1': -2 };
  assert.deepEqual(modelRows(m, 7, c, 'Hero'), [
    { label: 'Vs enemy team', cents: 100 },
    { label: 'With your items', cents: -200 },
    { label: 'High-elo picks on Hero', cents: 75 },
  ]);
  // the Enhanced row counts from 0: the centring constant of its inputs is in Other, so a plain card has no Enhanced row
  const e = zero();
  e.w[8] = 0.5394;
  e.mean[8] = 0.023;
  e.sd[8] = 0.097;
  const plain = modelRows(e, 7, { key: '5:0', x: new Array<number>(FIT_INPUTS_10).fill(0) }, 'Hero');
  assert.deepEqual(plain, [{ label: 'Other', cents: -13 }]);
  const x = new Array<number>(FIT_INPUTS_10).fill(0);
  x[8] = 0.35;
  assert.deepEqual(modelRows(e, 7, { key: '5:1', x }, 'Hero'), [
    { label: 'Enhanced', cents: 195 },
    { label: 'Other', cents: -13 },
  ]);
});

/** Drafts on a real hero with the table the mod carries: plain and enhanced cards, enemies, owned items, each round. */
function realDrafts(): { input: NonNullable<ReturnType<typeof fullInput>>; reads: Reads }[] {
  const out: { input: NonNullable<ReturnType<typeof fullInput>>; reads: Reads }[] = [];
  const next = rng(5);
  for (const hero of [13, 19, 2, 7, 50]) {
    const input = fullInput(full, hero);
    if (!input) continue;
    const pool = input.items.filter(
      (i) => !i.disabled && i.item_tier >= 1 && i.item_tier <= 4 && input.analytics.item_stats.some((s) => s.item_id === i.id && s.matches > 0),
    );
    for (let n = 0; n < 12; n++) {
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
          rerolls: n % 2,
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
  "rules 11 with the mod's table: 0.5.10's take, close call, re-roll and scores; a sign and no digit on the plate; rows that sum to the score (R1, R2, R5, R9, R10)",
  { skip: !existsSync(FIT) },
  () => {
    const m = table();
    const drafts = realDrafts();
    assert.ok(drafts.length >= 40, `${drafts.length} drafts`);
    let enhanced = 0;
    let over1 = 0;
    let plain = 0;
    const signs = new Set<string>();
    for (const { input, reads } of drafts) {
      const grades = gradesOf(full.tiers, input.items);
      const was = withRules(10, () => callFor(input, grades, reads, { fitted: m }));
      const c = callFor(input, grades, reads, { fitted: m });
      assert.deepEqual([c.take, c.tie, c.reroll, c.call, c.gain, c.hold, c.chance], [was.take, was.tie, was.reroll, was.call, was.gain, was.hold, was.chance]);
      assert.deepEqual(
        c.plates.map((p) => [p.score, p.look, p.grade]),
        was.plates.map((p) => [p.score, p.look, p.grade]),
      );
      c.plates.forEach((p, i) => {
        const score = p.score as number;
        assert.equal(p.sign, signOf(score));
        signs.add(p.sign as string);
        // the plate: the tier letter and the sign, `Enhanced` on an enhanced card, no digit
        const cell = plateCells(p);
        assert.equal(cell.score, p.sign);
        assert.equal(cell.enh, p.enhanced ? 'Enhanced' : '');
        assert.ok(!/\d/.test(p.grade + cell.score + cell.enh + cell.bon), JSON.stringify(cell));
        // the rows sum to the model score exactly
        assert.equal(sumOf(p.model!), Math.round(score * 100), p.name);
        const enh = p.model!.find((r) => r.label === 'Enhanced');
        if (p.enhanced) {
          enhanced++;
          // 0.5.8 sizes the enhanced points by hero and card (`enhancedFactor`), so the row differs by card
          assert.ok(enh && enh.cents > 0, `${p.name} enhanced row ${enh?.cents}`);
          if (enh.cents > 100) over1++;
        } else {
          plain++;
          assert.equal(enh, undefined, p.name);
        }
        // the hover box: name with its sign; close-call and re-roll notes; win rate; kept chance; model score; the rows
        const lines = tipLines(p);
        assert.ok(lines.length <= 15, `${lines.length} lines`);
        assert.equal(lines[0], `${p.name}  ${p.sign}`);
        const lead = p.notes.filter((n) => /^(Close call with |Better card on a re-roll: )/.test(n));
        assert.deepEqual(lines.slice(1, 1 + lead.length), lead);
        const rest = lines.slice(1 + lead.length);
        assert.match(rest[0], new RegExp(`^Win rate on ${input.hero.name}: (average|[+−]\\d+\\.\\d% against the average item), [\\d,]+ match(es)?$`));
        assert.match(rest[1], /^Kept by high-elo players: \d+%$/);
        assert.match(rest[2], /^Model score: [+−]?\d+\.\d\d, from the rows below$/);
        const shown = rest.slice(3, 3 + p.model!.length);
        const cents = shown.map((row) => {
          const x = /^(.*) ([+−])(\d+\.\d\d)$/.exec(row)!;
          return Math.round(Number(x[3]) * 100) * (x[2] === '−' ? -1 : 1);
        });
        assert.equal(
          cents.reduce((a, b) => a + b, 0),
          Math.round(score * 100),
        );
        assert.equal(Number(/Model score: ([+−]?)(\d+\.\d\d)/.exec(rest[2])![2]) * (rest[2].includes('−') ? -1 : 1), score);
        // nothing of 0.5.8's score or rows is left
        assert.ok(!lines.some((l) => /0\.5\.8 score|Pick rate|matches on |^With .* \d+\.\d\d$/.test(l)), lines.join(' / '));
        for (const l of lines) assert.deepEqual(badUiStrings(`x = '${l.replace(/'/g, '')}'`), [], l);
        // the same row order under rules 10 had 0.5.8's rows
        assert.ok(was.plates[i].rows[1].startsWith('0.5.8 score: '));
      });
      // the log: scores as before, with the signs and the model rows as numbers
      const log = draftLog(c);
      assert.deepEqual(
        log.signs,
        c.plates.map((p) => p.sign),
      );
      c.plates.forEach((p, i) =>
        assert.equal(Math.round(Object.values(log.model![i]).reduce((a, b) => a + b, 0) * 100), Math.round((p.score as number) * 100)),
      );
      assert.equal(draftLog(was).signs, undefined);
    }
    assert.ok(enhanced >= 40 && plain >= 80, `${enhanced} enhanced, ${plain} plain`);
    assert.ok(over1 >= enhanced * 0.75, `${over1} of ${enhanced} enhanced rows above 1.00`);
    assert.ok(signs.size >= 4, [...signs].join(' '));
  },
);

test('the win-rate line: the shrunk rate against the average item, one decimal, signed, `average` under 0.05 (R6)', () => {
  const m: Fitted = {
    mean: new Array<number>(FIT_INPUTS_10).fill(0),
    sd: new Array<number>(FIT_INPUTS_10).fill(1),
    w: new Array<number>(FIT_INPUTS_10).fill(0),
    card: {},
    heroCard: {},
    pair: {},
  };
  const { input, ids, names } = madeUp((k, mu) => mu + [0.06, 0.0001, -0.06][k], 1240);
  const c = callFor(input, gradesOf(full.tiers, input.items), draftOf(names), { fitted: m });
  const t = winTable(input);
  const lines = c.plates.map((p) => p.rows[0]);
  ids.forEach((id, k) => {
    const d = (t.rows.get(id)!.rate - t.mean) * 100;
    const gap = Math.abs(d) < 0.05 ? 'average' : `${d > 0 ? '+' : '−'}${(Math.round(Math.abs(d) * 10) / 10).toFixed(1)}% against the average item`;
    assert.equal(lines[k], `Win rate on Madeup: ${gap}, 1,240 matches`);
  });
  assert.match(lines[0], /: \+\d\.\d% against/);
  assert.match(lines[2], /: −\d\.\d% against/);
  // an empty table: every card at 0.00, the lowest plus sign, no model row
  assert.deepEqual(
    c.plates.map((p) => [p.score, p.sign, p.model]),
    [0, 0, 0].map(() => [0, '+', []]),
  );
  assert.equal(c.plates[0].rows[2], 'Model score: 0.00, from the rows below');
});

test('rules 11 with no fitted table, or a card that does not read: `?` on the plate and no number (R4)', () => {
  const { input, names } = madeUp((k, mean) => mean + [0.06, 0, -0.06][k]);
  const grades = gradesOf(full.tiers, input.items);
  const c058 = withRules(8, () => callFor(input, grades, draftOf(names)));
  const c = callFor(input, grades, draftOf(names));
  assert.deepEqual([c.take, c.tie, c.reroll, c.call], [c058.take, c058.tie, c058.reroll, c058.call]);
  c.plates.forEach((p, i) => {
    assert.deepEqual([p.score, p.sign, p.look], [c058.plates[i].score, '?', c058.plates[i].look]);
    assert.deepEqual(plateCells(p), { score: '?', enh: '', bon: '' });
    assert.equal(tipLines(p)[0], `${p.name}  ?`);
    assert.deepEqual(p.rows.slice(1), c058.plates[i].rows);
  });
  const odd = callFor(input, grades, { ...draftOf(names), cards: [{ name: 'No such item', enhanced: true }, ...draftOf(names).cards.slice(1)] });
  assert.deepEqual(plateCells(odd.plates[0]), { score: '?', enh: '', bon: '' });
  assert.deepEqual(tipLines(odd.plates[0]), ['Name not matched to an item']);
  // before 0.5.11 the plate carried the number
  assert.match(plateCells(c058.plates[0]).score, /^Score: \d+\.\d\d$/);
});

test("the yardstick ran the mod under rules 11 on every Test card: its call is the logit's on 18,219 of 18,219 sets and every card's rows sum to its score (R9, R11, R12)", () => {
  const y = JSON.parse(readFileSync(join(ROOT, 'data', 'yardstick.json'), 'utf8'));
  assert.deepEqual(y.ship, { sets: 18219, mismatches: 0, as: 'logit' });
  const logit = (s: { rows: { name: string; y1: number }[] }): string => s.rows.find((r) => r.name === 'logit')!.y1.toFixed(2);
  assert.deepEqual([logit(y.frozen), logit(y.fresh)], ['70.34', '71.43']);
  const d = y.display;
  assert.equal(d.rows.mismatches, 0);
  assert.equal(d.rows.cards, d.frozen.cards + d.fresh.cards);
  assert.equal(d.rows.cards, 35157 + 18025);
  for (const s of [d.frozen, d.fresh]) {
    assert.deepEqual(Object.keys(s.counts).sort(), [...SIGNS].sort());
    assert.equal(
      (Object.values(s.counts) as number[]).reduce((a, b) => a + b, 0),
      s.cards,
    );
  }
  assert.equal(d.enhanced.plainWithRow, 0);
});
