// The plate's letter is the item's grade on the hero played, the hover rows open with that grade's
// number and then hold only what the draft adds, and the call is unchanged.
import { callForAs } from '../../../scripts/old-rules.ts';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../../../scripts/lib.ts';
import { badUiStrings } from '../../../scripts/patch.ts';
import { heroRows } from '../../../scripts/old-rules.ts';
import { callFor } from '../call.ts';
import { draftLog, plateCells, tipLines } from '../display.ts';
import { type FitCard, type Fitted, PAIRED_FIT_INPUTS, unpackFit, utility } from '../fitted.ts';
import { gradesOf } from '../items.ts';
import { HERO_GRADES, HERO_INPUTS, heroGradeAt, heroTiersOf } from '../tiers.ts';
import { type Reads, ROW_KEYS } from '../types.ts';
import { fullInput } from '../../../scripts/slim.ts';
import { draftOf, full, madeUp } from './madeup.ts';

const FIT = join(ROOT, 'data', 'fit-0510.json');
const table = (): Fitted => unpackFit(JSON.parse(readFileSync(FIT, 'utf8')).table);
const sumOf = (rows: { cents: number }[]): number => rows.reduce((a, r) => a + r.cents, 0);
const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const zero = (): Fitted => ({
  mean: new Array<number>(PAIRED_FIT_INPUTS).fill(0),
  sd: new Array<number>(PAIRED_FIT_INPUTS).fill(1),
  w: new Array<number>(PAIRED_FIT_INPUTS).fill(0),
  card: {},
  heroCard: {},
  pair: {},
});
const heroId = (name: string): number => (full.heroes as { id: number; name: string }[]).find((h) => h.name === name)!.id;

test('the letter of a rank: S, A, B, C, D at 10/20/40/20/10%, each cut at its edge', () => {
  assert.deepEqual([...HERO_GRADES], ['S', 'A', 'B', 'C', 'D']);
  // 10 items: 1 S, 2 A, 4 B, 2 C, 1 D
  assert.equal([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((r) => heroGradeAt(r, 10)).join(''), 'SAABBBBCCD');
  // 35 items: the cuts are round(3.5) = 4, round(10.5) = 11, round(24.5) = 25, round(31.5) = 32
  const edges: [number, string][] = [
    [4, 'S'],
    [5, 'A'],
    [11, 'A'],
    [12, 'B'],
    [25, 'B'],
    [26, 'C'],
    [32, 'C'],
    [33, 'D'],
    [35, 'D'],
  ];
  for (const [r, g] of edges) assert.equal(heroGradeAt(r, 35), g, `rank ${r} of 35`);
  // 172 items: 17, 52, 120, 155
  for (const [r, g] of [
    [17, 'S'],
    [18, 'A'],
    [52, 'A'],
    [53, 'B'],
    [120, 'B'],
    [121, 'C'],
    [155, 'C'],
    [156, 'D'],
  ] as [number, string][])
    assert.equal(heroGradeAt(r, 172), g, `rank ${r} of 172`);
  // any pool: letters never rise down the ranking, and each letter ends at round(share x n)
  for (let n = 1; n <= 300; n++) {
    const letters = Array.from({ length: n }, (_, i) => heroGradeAt(i + 1, n));
    const idx = letters.map((l) => HERO_GRADES.indexOf(l as (typeof HERO_GRADES)[number]));
    assert.ok(idx.every((v, i) => i === 0 || v >= idx[i - 1]));
    [1, 3, 7, 9].forEach((tenths, k) => assert.equal(idx.filter((v) => v <= k).length, Math.round((tenths * n) / 10), `n ${n} cut ${k}`));
  }
});

test("a hero's letters from the mod's table: every held item ranked by H, ties by id, cut 10/20/40/20/10", { skip: !existsSync(FIT) }, () => {
  const m = table();
  const per: Record<string, string> = {};
  for (const name of ['Solomon', 'Infernus', 'Shiv', 'Kelvin']) {
    const input = fullInput(full, heroId(name))!;
    const tiers = heroTiersOf(input, m);
    assert.equal(heroTiersOf(input, m), tiers, 'worked out once');
    const ranked = [...tiers].filter(([, t]) => t.grade !== '-').map(([id, t]) => ({ id, ...t }));
    const n = ranked.length;
    assert.ok(n >= 150, `${name}: ${n} items`);
    const sorted = [...ranked].sort((a, b) => b.h - a.h || a.id - b.id);
    sorted.forEach((row, i) => assert.equal(row.grade, heroGradeAt(i + 1, n), `${name} rank ${i + 1}`));
    const count = (g: string): number => ranked.filter((r) => r.grade === g).length;
    assert.deepEqual(
      HERO_GRADES.map(count),
      [1, 3, 7, 9, 10].map((t, k, a) => Math.round((t * n) / 10) - (k ? Math.round((a[k - 1] * n) / 10) : 0)),
    );
    per[name] = sorted
      .slice(0, 12)
      .map((r) => r.id)
      .join(',');
    // H is the table's own number: the model score of the plain card alone in a draft, less every term that is not the
    // hero's and item's (checked on 25 items through the rule score's call, which builds the inputs the table reads)
    const grades = gradesOf(full.tiers, input.items);
    for (const row of sorted.filter((_, i) => i % Math.ceil(n / 25) === 0)) {
      const item = input.items.find((i) => i.id === row.id)!;
      const reads: Reads = {
        hero: input.hero.id,
        enemies: [],
        cards: [{ name: item.name, enhanced: false }],
        round: 1,
        choice: 1,
        rerolls: 0,
        owned: [],
        seq: [],
      };
      const c = callForAs(8, input, grades, reads);
      const nums = c.plates[0].nums!;
      let h = (m.heroCard[`${input.hero.id}|${row.id}:0`] ?? 0) + (m.card[`${row.id}:0`] ?? 0);
      for (const j of HERO_INPUTS) h += (m.w[j] * (nums[ROW_KEYS[j]] - m.mean[j])) / m.sd[j];
      assert.ok(Math.abs(h - row.h) < 1e-9, `${name} ${item.name}: ${h} against ${row.h}`);
    }
  }
  // the letter is the hero's: the four heroes do not share a top twelve
  assert.ok(new Set(Object.values(per)).size === 4);
  assert.deepEqual(
    HERO_INPUTS.map((j) => ROW_KEYS[j]),
    ['winLift', 'pop', 'kit', 'tier', 'unbacked'],
  );
});

test('the tier row, then draft rows only, summing to the model score on 20,000 random cards', () => {
  const next = rng(12);
  const around = (size: number): number => (next() - 0.5) * 2 * size;
  for (let n = 0; n < 20000; n++) {
    const m: Fitted = {
      mean: Array.from({ length: PAIRED_FIT_INPUTS }, () => around(1)),
      sd: Array.from({ length: PAIRED_FIT_INPUTS }, () => (next() < 0.1 ? 0 : 0.01 + next())),
      w: Array.from({ length: PAIRED_FIT_INPUTS }, () => around(0.6)),
      card: { '5:0': around(1), '5:1': around(1) },
      heroCard: { '7|5:0': around(1), '7|5:1': around(1) },
      pair: { 'e3|5:1': around(1), 'o9|5:1': around(1), 'e3|5:0': around(1) },
    };
    const key = n % 2 ? '5:1' : '5:0';
    const c: FitCard = { key, x: Array.from({ length: PAIRED_FIT_INPUTS }, () => around(2)), pairs: [`e3|${key}`, `e4|${key}`, `o9|${key}`] };
    // some cards at a tier number of exactly 0: the tier row stays
    const t = { grade: 'B', h: n % 50 === 0 ? 0 : around(2) };
    const rows = heroRows(m, 7, c, { ...t, name: 'Hero' });
    assert.equal(sumOf(rows), Math.round(utility(m, 7, c) * 100) + 0);
    assert.deepEqual(rows[0], { label: 'Hero tier B', cents: Math.round(t.h * 100) + 0 });
    assert.ok(rows.slice(1).every((r) => r.cents !== 0));
    assert.ok(rows.length <= 7);
    const labels = rows.slice(1).map((r) => r.label);
    assert.ok(labels.every((l) => ['Enhanced', 'Vs enemy team', 'With your items', 'Build fit', 'Round and cost', 'Other'].includes(l)));
  }
});

test('each input lands in the row the rows name: one weight at a time', () => {
  const want = (j: number): string =>
    j === 8 || j === 14
      ? 'Enhanced'
      : j === 3
        ? 'Vs enemy team'
        : j === 4 || j === 47
          ? 'With your items'
          : j === 13
            ? 'Build fit'
            : (j >= 15 && j <= 46) || j === 48
              ? 'Round and cost'
              : 'Other';
  const c: FitCard = { key: '5:1', x: new Array<number>(PAIRED_FIT_INPUTS).fill(2), pairs: ['e3|5:1', 'o9|5:1'] };
  const tier = { label: 'Hero tier A', cents: 0 };
  for (let j = 0; j < PAIRED_FIT_INPUTS; j++) {
    const m = zero();
    m.w[j] = 1;
    // the tier row carries the hero inputs: with the item's own number at their terms, nothing is left for the draft rows
    if (HERO_INPUTS.includes(j)) assert.deepEqual(heroRows(m, 7, c, { name: 'Hero', grade: 'A', h: 2 }), [{ label: 'Hero tier A', cents: 200 }], `input ${j}`);
    else assert.deepEqual(heroRows(m, 7, c, { name: 'Hero', grade: 'A', h: 0 }), [tier, { label: want(j), cents: 200 }], `input ${j}`);
  }
  assert.deepEqual([...HERO_INPUTS], [0, 1, 2, 5, 10]);
  // the intercepts: the plain item's are the tier row's, the enhanced copy's above them are the Enhanced row's
  const m = zero();
  m.card = { '5:0': 0.25, '5:1': 0.75 };
  m.heroCard = { '7|5:0': 0.5, '7|5:1': 0.4 };
  m.pair = { 'e3|5:1': 1, 'o9|5:1': -2 };
  assert.deepEqual(heroRows(m, 7, c, { name: 'Hero', grade: 'S', h: 0.75 }), [
    { label: 'Hero tier S', cents: 75 },
    { label: 'Enhanced', cents: 40 },
    { label: 'Vs enemy team', cents: 100 },
    { label: 'With your items', cents: -200 },
  ]);
  // a plain card has no Enhanced row; the centring constant of the enhanced inputs is in Other
  const e = zero();
  e.w[8] = 0.5394;
  e.mean[8] = 0.023;
  e.sd[8] = 0.097;
  assert.deepEqual(heroRows(e, 7, { key: '5:0', x: new Array<number>(PAIRED_FIT_INPUTS).fill(0) }, { name: 'Hero', grade: 'D', h: 0 }), [
    { label: 'Hero tier D', cents: 0 },
    { label: 'Other', cents: -13 },
  ]);
  // the rounding gap goes onto the largest draft row, never onto the tier row
  const g = zero();
  g.w[3] = 1;
  g.w[4] = 1;
  g.w[13] = 1;
  const x = new Array<number>(PAIRED_FIT_INPUTS).fill(0);
  x[3] = 0.504;
  x[4] = 0.304;
  x[13] = 0.104;
  assert.deepEqual(heroRows(g, 7, { key: '5:0', x }, { name: 'Hero', grade: 'C', h: 0 }), [
    { label: 'Hero tier C', cents: 0 },
    { label: 'Vs enemy team', cents: 51 },
    { label: 'With your items', cents: 30 },
    { label: 'Build fit', cents: 10 },
  ]);
});

/** Drafts on real heroes with the table the mod carries: plain and enhanced cards, enemies, owned items, each round. */
function realDrafts(): { input: NonNullable<ReturnType<typeof fullInput>>; reads: Reads }[] {
  const out: { input: NonNullable<ReturnType<typeof fullInput>>; reads: Reads }[] = [];
  const next = rng(5);
  for (const hero of [13, 19, 2, 7, 50, heroId('Solomon')]) {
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
  "the mod's table: the unchanged take, close call, re-roll, scores and signs; the hero's letter on the plate; the tier row first",
  { skip: !existsSync(FIT) },
  () => {
    const m = table();
    const drafts = realDrafts();
    assert.ok(drafts.length >= 50, `${drafts.length} drafts`);
    const letters = new Set<string>();
    const numberOf = new Map<string, number>();
    let enhanced = 0;
    let moved = 0;
    for (const { input, reads } of drafts) {
      const grades = gradesOf(full.tiers, input.items);
      const was = callForAs(11, input, grades, reads, { fitted: m });
      const c = callForAs(12, input, grades, reads, { fitted: m });
      const tiers = heroTiersOf(input, m);
      assert.deepEqual([c.take, c.tie, c.reroll, c.call, c.gain, c.hold, c.chance], [was.take, was.tie, was.reroll, was.call, was.gain, was.hold, was.chance]);
      assert.deepEqual(
        c.plates.map((p) => [p.score, p.look, p.sign, p.notes, plateCells(p), p.enhanced, p.bonus]),
        was.plates.map((p) => [p.score, p.look, p.sign, p.notes, plateCells(p), p.enhanced, p.bonus]),
      );
      c.plates.forEach((p, i) => {
        const score = p.score as number;
        const t = tiers.get(p.itemId as number)!;
        // the plate: the letter of the plain item on this hero, the all-hero letter kept for the log, no digit
        assert.equal(p.grade, t.grade);
        assert.ok((HERO_GRADES as readonly string[]).includes(p.grade), p.grade);
        assert.equal(p.general, was.plates[i].grade);
        assert.equal(was.plates[i].general, undefined);
        if (p.grade !== p.general) moved++;
        letters.add(p.grade);
        const cell = plateCells(p);
        assert.ok(!/\d/.test(p.grade + cell.score + cell.enh + cell.bon), JSON.stringify(cell));
        // the rows: the tier row first at the item's own number, then draft rows, summing to the model score
        const rows = p.model!;
        assert.equal(rows[0].label, `${input.hero.name} tier ${p.grade}`);
        assert.equal(rows[0].cents, Math.round(t.h * 100) + 0);
        assert.equal(p.heroTier, rows[0].cents / 100);
        assert.equal(sumOf(rows), Math.round(score * 100), p.name);
        const key = `${input.hero.id}|${p.itemId}`;
        // the same item on the same hero reads the same number in every draft, plain or enhanced
        if (numberOf.has(key)) assert.equal(rows[0].cents, numberOf.get(key));
        numberOf.set(key, rows[0].cents);
        const enh = rows.find((r) => r.label === 'Enhanced');
        if (p.enhanced) enhanced += enh ? 1 : 0;
        else assert.equal(enh, undefined, p.name);
        assert.ok(!rows.some((r) => /Item tier|Popularity|Win rate|High-elo picks|Hero and build fit/.test(r.label)));
        // the hover box: the earlier lines to the model score, then `<Hero> tier <letter>: <number>`, then the draft rows
        const lines = tipLines(p);
        const before = tipLines(was.plates[i]);
        assert.ok(lines.length <= 15, `${lines.length} lines`);
        const at = lines.findIndex((l) => l.startsWith('Model score: '));
        assert.deepEqual(lines.slice(0, at + 1), before.slice(0, at + 1));
        assert.match(lines[at + 1], new RegExp(`^${input.hero.name} tier [SABCD]: ([+−]\\d+\\.\\d\\d|0\\.00)$`));
        const shown = lines.slice(at + 1, at + 1 + rows.length).map((row) => {
          const x = /^(.*?):? ([+−]?)(\d+\.\d\d)$/.exec(row)!;
          return Math.round(Number(x[3]) * 100) * (x[2] === '−' ? -1 : 1);
        });
        assert.equal(
          shown.reduce((a, b) => a + b, 0),
          Math.round(score * 100),
        );
        // no sentence is added: the lines after the rows are the earlier notes
        assert.deepEqual(lines.slice(at + 1 + rows.length), before.slice(at + 1 + was.plates[i].model!.length));
        for (const l of lines) assert.deepEqual(badUiStrings(`x = '${l.replace(/'/g, '')}'`), [], l);
      });
      // the log: `grades` stays the all-hero letters (main.ts writes `general`), with the hero's letters and tier numbers beside it
      const log = draftLog(c);
      assert.deepEqual(
        log.heroGrades,
        c.plates.map((p) => p.grade),
      );
      assert.deepEqual(
        log.heroTier,
        c.plates.map((p) => p.heroTier),
      );
      assert.deepEqual(log.signs, draftLog(was).signs);
      assert.equal(draftLog(was).heroGrades, undefined);
      c.plates.forEach((p, i) =>
        assert.equal(Math.round(Object.values(log.model![i]).reduce((a, b) => a + b, 0) * 100), Math.round((p.score as number) * 100)),
      );
    }
    assert.ok(enhanced >= 40, `${enhanced} enhanced cards with an Enhanced row`);
    assert.ok(letters.size === 5, [...letters].join(' '));
    assert.ok(moved > 0);
  },
);

test('the letter of an enhanced card, an item the table does not hold, an unmatched card and no table', { skip: !existsSync(FIT) }, () => {
  const m = table();
  const input = fullInput(full, heroId('Solomon'))!;
  const grades = gradesOf(full.tiers, input.items);
  const pool = input.items.filter((i) => !i.disabled && i.item_tier === 3 && input.analytics.item_stats.some((s) => s.item_id === i.id && s.matches > 0));
  const names = pool.slice(0, 3).map((i) => i.name);
  const reads = (enhanced: boolean): Reads => ({
    hero: input.hero.id,
    enemies: [1, 3],
    cards: names.map((name) => ({ name, enhanced })),
    round: 3,
    choice: 1,
    rerolls: 0,
    owned: [],
    seq: [],
  });
  const plain = callFor(input, grades, reads(false), { fitted: m });
  const enh = callFor(input, grades, reads(true), { fitted: m });
  // an enhanced card shows its plain item's letter and tier number
  assert.deepEqual(
    enh.plates.map((p) => [p.grade, p.heroTier]),
    plain.plates.map((p) => [p.grade, p.heroTier]),
  );
  // an item the table does not hold: `-`, and it is not ranked
  const gone = pool[0].id;
  const without: Fitted = {
    ...m,
    card: Object.fromEntries(Object.entries(m.card).filter(([k]) => !k.startsWith(`${gone}:`))),
    heroCard: Object.fromEntries(Object.entries(m.heroCard).filter(([k]) => !k.includes(`|${gone}:`))),
  };
  const c = callForAs(12, input, grades, reads(false), { fitted: without });
  assert.equal(c.plates[0].grade, '-');
  assert.match(
    tipLines(c.plates[0]).find((l) => l.includes(' tier '))!,
    /^Solomon tier -: /,
  );
  assert.equal(
    [...heroTiersOf(input, without).values()].filter((t) => t.grade !== '-').length + 1,
    [...heroTiersOf(input, m).values()].filter((t) => t.grade !== '-').length,
  );
  // an unmatched card: `?`; the cards beside it keep their letter on the hero
  const odd = callFor(input, grades, { ...reads(false), cards: [{ name: 'No such item', enhanced: false }, ...reads(false).cards.slice(1)] }, { fitted: m });
  assert.equal(odd.plates[0].grade, '?');
  assert.deepEqual(tipLines(odd.plates[0]), ['Name not matched to an item']);
  assert.deepEqual(
    odd.plates.slice(1).map((p) => p.grade),
    plain.plates.slice(1).map((p) => p.grade),
  );
  // no fitted table: `?` on every plate, the rule score's call under it, the all-hero letter still logged
  const none = callFor(input, grades, reads(false));
  const ruled = callForAs(8, input, grades, reads(false));
  assert.deepEqual(
    none.plates.map((p) => [p.grade, p.sign, p.general]),
    ruled.plates.map((p) => ['?', '?', p.grade]),
  );
  assert.deepEqual([none.take, none.tie, none.reroll, none.call], [ruled.take, ruled.tie, ruled.reroll, ruled.call]);
  // a hero the table has no row for: letters from the item's own terms (a missing hero entry counts 0)
  const made = madeUp(() => null);
  const mc = callForAs(12, made.input, gradesOf(full.tiers, made.input.items), draftOf(made.names), { fitted: m });
  for (const p of mc.plates) assert.ok((HERO_GRADES as readonly string[]).includes(p.grade), p.grade);
  assert.match(
    tipLines(mc.plates[0]).find((l) => l.includes(' tier '))!,
    /^Madeup tier [SABCD]: /,
  );
});

test("the yardstick ran the mod on every Test set: the new logit's call on 18,219 of 18,219, rows that sum, and the pick below another card's letter far less often", () => {
  const y = JSON.parse(readFileSync(join(ROOT, 'data', 'yardstick.json'), 'utf8'));
  assert.deepEqual(y.ship, { sets: 18219, mismatches: 0, as: 'logit' });
  const logit = (s: { rows: { name: string; y1: number }[] }): string => s.rows.find((r) => r.name === 'logit')!.y1.toFixed(2);
  assert.deepEqual([logit(y.frozen), logit(y.fresh)], ['70.34', '71.43']);
  const d = y.display;
  assert.equal(d.rows.mismatches, 0);
  assert.equal(d.rows.cards, d.frozen.cards + d.fresh.cards);
  assert.equal(d.rows.cards, 35157 + 18025);
  assert.equal(d.enhanced.plainWithRow, 0);
  // the letters: every Test card's tier row is its item's own number, and its draft inputs match the plain card's
  assert.equal(d.letters.rows.cards, d.rows.cards);
  assert.equal(d.letters.rows.tierRowOff, 0);
  for (const s of [d.letters.frozen, d.letters.fresh]) {
    assert.ok(s.sets > 6000);
    // the four shares: the all-hero letter about a third, the hero's letter under 15%
    assert.ok(s.general / s.sets > 0.3 && s.general / s.sets < 0.4, `${s.general} of ${s.sets}`);
    assert.ok(s.hero / s.sets < 0.15, `${s.hero} of ${s.sets}`);
    assert.ok(s.hero2 <= s.hero && s.general2 <= s.general);
  }
  assert.equal(d.letters.frozen.sets + d.letters.fresh.sets, 18219);
});
