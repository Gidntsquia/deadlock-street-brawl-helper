// The data the mod carries gives the same call as the app's whole data files, hero by hero.
import { callForAs } from '../../../scripts/old-rules.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fullData, fullInput, pillRoundsOf, slimData, cssClasses, classRows } from '../../../scripts/slim.ts';
import { callFor } from '../call.ts';
import { bonusText } from '../display.ts';
import { IMBUE_MIN_MATCHES, imbueStats, suggestImbue } from '../imbue.ts';
import { componentsOf, gradesOf, itemByName } from '../items.ts';
import { pillsFor } from '../pips.ts';
import { candidatesOf, choiceOf, nameSlots, rerollsOf, roundOf, type SlotRead, unnamedLine } from '../slots.ts';
import type { Reads } from '../types.ts';
import { inputFor, tierData } from '../data.ts';

const VDATA = `{
\tupgrade_clip_size = 
\t{
\t\tm_strCSSClass = "clipSize"
\t\tm_nested = 
\t\t{
\t\t\tm_strCSSClass = "wrong"
\t\t}
\t}
\tupgrade_none = 
\t{
\t\tm_x = 1
\t}
}`;
const full = fullData();
const slim = slimData(full, VDATA);
const round = (n: number | null): number | null => (n === null ? null : Math.round(n * 1e6) / 1e6);

/** A small fixed random source, so a failure names the same draft every run. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test("the slim data gives the app's call, scores and tooltip rows for every hero", () => {
  const draftable = full.items.filter((i) => !i.disabled && i.item_tier >= 1 && i.shopable !== false && !/^upgrade_|Disabled/.test(i.name));
  const heroIds = full.heroes.map((h) => h.id as number);
  const next = rng(7);
  const pick = <T>(xs: T[]): T => xs[Math.floor(next() * xs.length)];
  let drafts = 0;
  for (const hero of heroIds) {
    const a = fullInput(full, hero);
    const b = inputFor(slim, hero);
    assert.ok(a && b, `hero ${hero} has data`);
    const ga = gradesOf(full.tiers, a.items);
    const gb = gradesOf(tierData(slim), b.items);
    for (let k = 0; k < 12; k++) {
      const r = 1 + Math.floor(next() * 5);
      const tier = Math.min(4, r);
      const pool = draftable.filter((i) => i.item_tier === tier || i.item_tier === tier + 1);
      const reads: Reads = {
        hero,
        enemies: [pick(heroIds), pick(heroIds), pick(heroIds), pick(heroIds)].filter((e) => e !== hero),
        cards: [0, 1, 2].map((slot) => ({ name: k === 5 && slot === 2 ? 'Not An Item' : pick(pool).name, enhanced: next() < 0.3 })),
        round: r,
        choice: 1 + Math.floor(next() * 3),
        rerolls: k % 4 === 3 ? null : k % 4 === 2 ? 0 : 1,
        owned: Array.from({ length: Math.floor(next() * 6) }, () => pick(draftable).id),
      };
      const x = callFor(a, ga, reads);
      const y = callFor(b, gb, reads);
      const flat = (c: typeof x) => ({ ...c, plates: c.plates.map((p) => ({ ...p, score: round(p.score), enhancedBonus: round(p.enhancedBonus) })) });
      assert.deepEqual(flat(y), flat(x), `hero ${hero} draft ${JSON.stringify(reads)}`);
      drafts++;
    }
    assert.deepEqual(slim.stats[String(hero)].pills, pillRoundsOf(a), `hero ${hero} pills`);
  }
  assert.equal(drafts, heroIds.length * 12);
});

test('a call has a take or a re-roll, plates in card order, and rows that sum to the score', () => {
  const input = inputFor(slim, 19)!;
  const grades = gradesOf(tierData(slim), input.items);
  const reads: Reads = {
    hero: 19,
    enemies: [],
    cards: [
      { name: 'Spirit Lifesteal', enhanced: false },
      { name: 'MYSTIC  regeneration', enhanced: true },
      { name: 'Monster Rounds', enhanced: false },
    ],
    round: 1,
    choice: 1,
    rerolls: 1,
    owned: [],
  };
  // the earlier rows, as the builds before the signs showed them (the signs put a line above them, signs-and-rows.test.ts)
  const c = callForAs(10, input, grades, reads);
  assert.deepEqual(
    c.plates.map((p) => p.slot),
    [1, 2, 3],
  );
  assert.ok(c.plates.every((p) => p.itemId !== null && p.score !== null && /^[SABC-]$/.test(p.grade)));
  assert.ok(
    c.reroll ? c.take === 0 && c.plates.every((p) => p.look === 'other') : c.take >= 1 && c.plates.filter((p) => p.look === 'take').length === (c.tie ? 2 : 1),
  );
  for (const p of c.plates) {
    const cents = p.rows
      .filter((row) => !/ matches on /.test(row))
      .map((row) => Number(/([+−]?)(\d+\.\d\d)/.exec(row)![2]) * (row.includes('−') ? -100 : 100))
      .reduce((s, n) => s + Math.round(n), 0);
    assert.equal(cents, Math.round(p.score! * 100), p.name);
  }
  assert.ok(c.plates[1].enhancedBonus > 0);
  // no re-roll call without a read count, and none on a set with a card that matched no item
  assert.equal(callFor(input, grades, { ...reads, rerolls: null }).reroll, false);
  const q = callFor(input, grades, { ...reads, cards: [reads.cards[0], { name: 'Zzz', enhanced: false }, reads.cards[2]] });
  assert.equal(q.reroll, false);
  assert.deepEqual([q.plates[1].itemId, q.plates[1].grade, q.plates[1].score], [null, '?', null]);
  const none = callFor(input, grades, { ...reads, cards: reads.cards.map(() => ({ name: 'x', enhanced: false })) });
  assert.deepEqual([none.take, none.reroll, none.call], [0, false, 'none']);
});

test('the class table comes from the top-level class of each entry', () => {
  const css = cssClasses(VDATA);
  assert.equal(css.get('upgrade_clip_size'), 'clipSize');
  assert.equal(css.get('upgrade_none'), '');
  const rows = classRows(full.items, css);
  assert.equal(rows.find((r) => r.cls === 'clipSize')?.id, itemByName(full.items, 'Extended Magazine')?.id);
});

test("an owned slot is named by class, then by the icon's own name, then by a name seen in a tooltip", () => {
  const id = (n: string): number => itemByName(full.items, n)!.id;
  const table = [
    { id: id('Extended Magazine'), cls: 'clipSize', type: 'weapon', tier: 1, active: false },
    { id: id('Weapon Shielding'), cls: 'bulletShield', type: 'vitality', tier: 2, active: false },
    { id: id('Spirit Shielding'), cls: 'bulletShield', type: 'vitality', tier: 2, active: false },
    { id: id('Battle Vest'), cls: 'bulletShield', type: 'vitality', tier: 2, active: false },
    { id: id('Express Shot'), cls: '', type: 'weapon', tier: 3, active: false },
  ];
  const nameOf = (i: number): string => full.items.find((x) => x.id === i)?.name ?? '';
  const slot = (i: number, cls: string, type: string, tier: number, localized = ''): SlotRead => ({
    i,
    cls,
    type,
    tier,
    active: false,
    enhanced: i === 0,
    localized,
  });
  const shield = slot(1, 'bulletShield', 'vitality', 2);
  assert.equal(candidatesOf(table, shield).length, 3);
  let out = nameSlots(table, nameOf, [slot(0, 'clipSize', 'weapon', 1), shield, slot(2, '', 'weapon', 3)], []);
  assert.deepEqual(
    out.map((s) => [s.name, s.route]),
    [
      ['Extended Magazine', 'class'],
      ['', 'none'],
      ['Express Shot', 'class'],
    ],
  );
  assert.equal(out[0].enhanced, true);
  assert.equal(
    unnamedLine(out),
    'One owned item is not identified (it is Weapon Shielding or Spirit Shielding or Battle Vest), so advice leaves it out. Hover it in your item grid to fix this',
  );
  out = nameSlots(table, nameOf, [{ ...shield, localized: 'Spirit Shielding' }], []);
  assert.deepEqual([out[0].name, out[0].route], ['Spirit Shielding', 'localize']);
  // a localized text that is not a candidate names nothing
  assert.equal(nameSlots(table, nameOf, [{ ...shield, localized: 'Extended Magazine' }], [])[0].route, 'none');
  out = nameSlots(table, nameOf, [shield], ['Monster Rounds', 'battle vest']);
  assert.deepEqual([out[0].name, out[0].route, unnamedLine(out)], ['Battle Vest', 'tooltip', '']);
  // two slots of the class and two seen names: both named; one seen name: neither
  out = nameSlots(table, nameOf, [shield, { ...shield, i: 2 }], ['Battle Vest', 'Weapon Shielding']);
  assert.deepEqual(out.map((s) => s.name).sort(), ['Battle Vest', 'Weapon Shielding']);
  assert.ok(nameSlots(table, nameOf, [shield, { ...shield, i: 2 }], ['Battle Vest']).every((s) => s.route === 'none'));
  // a card picked this match names a look-alike slot, ahead of a tooltip name
  out = nameSlots(table, nameOf, [shield], ['Battle Vest'], ['Weapon Shielding']);
  assert.deepEqual([out[0].name, out[0].route], ['Weapon Shielding', 'pick']);
  // a slot nothing fits
  assert.match(unnamedLine(nameSlots(table, nameOf, [slot(3, 'unknown', 'spirit', 4)], [])), /no item fits its icon/);
});

test('the labels read as numbers', () => {
  assert.deepEqual([roundOf('ROUND 2'), roundOf(''), choiceOf('CHOICE 2 OF 3'), choiceOf('x')], [2, 0, 2, 0]);
  assert.deepEqual(
    [rerollsOf('1 Re-Roll Remaining', false), rerollsOf('0 Re-Rolls Remaining', true), rerollsOf('', true), rerollsOf('', false)],
    [1, 0, 0, null],
  );
  assert.deepEqual(pillsFor([1, 2, 3, 1, 1, 2, 4, 4, 5, 2, 4, 5], 2), [
    { ability: 0, tier: 2 },
    { ability: 1, tier: 3 },
    { ability: 3, tier: 1 },
  ]);
  assert.deepEqual(pillsFor(null, 1), []);
});

// The two bonus drafts of the 16:06 ET match of 2026-12-07 (hero 66), as the mod logged them.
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
};
const cents = (rows: string[]): number =>
  rows.reduce((s, row) => {
    const m = /([+−-]?)(\d+\.\d\d)(?: \(.*\))?$/.exec(row);
    return m ? s + Math.round(Number(m[2]) * 100) * (m[1] === '+' || m[1] === '' ? 1 : -1) : s;
  }, 0);

test('a card with a bonus item counts the bonus and subtracts the owned item it uses up', () => {
  const input = inputFor(slim, 66)!;
  const grades = gradesOf(tierData(slim), input.items);
  const lifesteal = itemByName(input.items, 'Spirit Lifesteal')!;
  const leech = itemByName(input.items, 'Leech')!;
  assert.ok(componentsOf(input.items, leech).has(lifesteal.class_name));
  assert.ok(LEECH.owned.includes(lifesteal.id));

  const plain = callFor(input, grades, LEECH);
  assert.deepEqual([plain.call, plain.plates[1].bonus, plain.plates[1].bonusCounted], ['take Leech', null, false]);

  // the picture has no name: the bonus is the average of the items it can be
  const withBonus = (name: string): Reads => ({
    ...LEECH,
    ownedEnhanced: [lifesteal.id],
    cards: LEECH.cards.map((c, i) => (i === 1 ? { ...c, bonus: [{ name, active: false }] } : c)),
  });
  const unnamed = callFor(input, grades, withBonus(''));
  const p = unnamed.plates[1];
  assert.equal(p.bonusCounted, true);
  assert.ok(
    p.rows.some((r) => /^Bonus, average of \d+ tier 2 items \+\d/.test(r)),
    p.rows.join(' | '),
  );
  assert.ok(
    p.rows.some((r) => /^Uses up Spirit Lifesteal \(enhanced\) [−-]\d/.test(r)),
    p.rows.join(' | '),
  );
  assert.equal(Math.round(p.score! * 100), Math.round(plain.plates[1].score! * 100) + Math.round(p.bonus! * 100));
  assert.equal(cents(p.rows), Math.round(p.score! * 100), p.rows.join(' | '));
  assert.ok(p.bonus! < 0, 'an enhanced owned item is worth more than an average tier 2 item');
  assert.equal(unnamed.call, 're-roll');
  assert.equal(bonusText(p.bonus!), `Bonus ${p.bonus! < 0 ? '−' : '+'}${Math.abs(p.bonus!).toFixed(2)}`);
  // the other cards are untouched
  assert.deepEqual([unnamed.plates[0].score, unnamed.plates[2].score], [plain.plates[0].score, plain.plates[2].score]);

  // a named bonus is scored as that item
  const named = callFor(input, grades, withBonus('Enduring Speed')).plates[1];
  assert.ok(
    named.rows.some((r) => /^Bonus Enduring Speed /.test(r)),
    named.rows.join(' | '),
  );
  assert.equal(cents(named.rows), Math.round(named.score! * 100));

  // no owned item the card is built from: the score stays and the plate says so
  const none = callFor(input, grades, { ...withBonus(''), owned: LEECH.owned.filter((id) => id !== lifesteal.id) }).plates[1];
  assert.deepEqual([none.bonus, none.bonusCounted, bonusText(0, false)], [0, false, 'Bonus ?']);
  assert.ok(none.rows.includes('Bonus not counted, replaced item not identified'));
});

test('the imbue suggestion needs 200 matches before win rate decides', () => {
  assert.equal(IMBUE_MIN_MATCHES, 200);
  const rows = imbueStats([1, 199, 199, 2, 200, 100, 3, 5000, 2400, 4, 300, 180]);
  assert.deepEqual(rows[0], { bar: 1, matches: 199, wins: 199 });
  // ability 1 wins every match but has 199: ability 4 (60% of 300) is the call
  assert.equal(suggestImbue(rows, false), 4);
  // the item cannot go on ability 4: ability 2 (50% of 200) beats ability 3 (48%)
  assert.equal(suggestImbue(rows, true), 2);
  // nothing at 200: the most played
  assert.equal(suggestImbue(imbueStats([1, 10, 9, 2, 150, 30, 3, 199, 1]), false), 3);
  assert.equal(suggestImbue([], false), 0);
  assert.deepEqual(imbueStats(null), []);
});
