import { callForAs } from '../../../scripts/old-rules.ts';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BRAWL_WEIGHTS } from '@app/src/brawl/engine';
import { INFERNUS, advisedRanks, currentRanks } from '../../../scripts/report-marks.ts';
import { fullData, slimData } from '../../../scripts/slim.ts';
import { bonusFromTip, bonusTarget } from '../bonus.ts';
import { callFor } from '../call.ts';
import { gradesOf, itemByName } from '../items.ts';
import { type PipState, pipPlan } from '../pips.ts';
import { POPULARITY_WEIGHT, unbackedPopularity, winTable, withPopularity } from '../scoring.ts';
import type { Reads } from '../types.ts';
import { inputFor, tierData } from '../data.ts';
import { abilityToken, nextChances, nextLogits, tokenAbility, type ModelFile } from '../model.ts';

const VDATA = `{
\tupgrade_test_a =
\t{
\t\tm_strAbilityImage = panorama:"file://{images}/upgrades/mods_weapon/ricochet.psd"
\t}
}`;
const full = fullData();
const slim = slimData(full, VDATA);

test('the popularity weight is 0.2 in the engine the mod runs', () => {
  assert.equal(POPULARITY_WEIGHT, 0.2);
  assert.equal(BRAWL_WEIGHTS.popularity, 0.2);
});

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

test('a bonus the tooltip named gives two rows, the bonus by name and the item used up', () => {
  const input = inputFor(slim, 66)!;
  const grades = gradesOf(tierData(slim), input.items);
  const lifesteal = itemByName(input.items, 'Spirit Lifesteal')!;
  const speed = itemByName(input.items, 'Enduring Speed')!;
  assert.equal(speed.item_tier, lifesteal.item_tier);
  const card = (name: string): Reads => ({ ...LEECH, cards: LEECH.cards.map((c, i) => (i === 1 ? { ...c, bonus: [{ name, active: false }] } : c)) });
  const read = callFor(input, grades, card('Enduring Speed')).plates[1];
  const rows = read.rows.filter((r) => /^(Bonus|Uses up)/.test(r));
  assert.equal(rows.length, 2, read.rows.join(' | '));
  assert.match(rows[0], /^Bonus Enduring Speed [+−-]\d/);
  assert.match(rows[1], /^Uses up Spirit Lifesteal [−-]\d/);
  assert.ok(callFor(input, grades, card('')).plates[1].rows.some((r) => /^Bonus, average of/.test(r)));
});

const pills = (order: number[]): number[] => order;
const ORDER = pills([1, 2, 5, 1, 3, 6, 2, 4, 7, 8, 9, 10]);
const state = (bought: string[], buyable: string[]): PipState[] =>
  Array.from({ length: 12 }, (_, i) => {
    const k = `${Math.floor(i / 3) + 1}:${(i % 3) + 1}`;
    return { bought: bought.includes(k), buyable: buyable.includes(k) };
  });
const keys = (w: { ability: number; tier: number }[]): string[] => w.map((x) => `${x.ability + 1}:${x.tier}`);
const AP = [2, 3];

test('the marks are everything the points of the round buy, not only the next purchase', () => {
  assert.deepEqual(keys(pipPlan(ORDER, 2, state([], ['1:1', '2:1', '3:1', '4:1']), null, AP).marks), ['1:1', '2:1', '1:2', '3:1']);
  assert.deepEqual(keys(pipPlan(ORDER, 2, state([], []), null, AP).marks), ['1:1', '2:1', '1:2', '3:1']);
  assert.deepEqual(keys(pipPlan(ORDER, 2, state(['4:1'], ['1:1', '2:1', '3:1']), null, AP).marks), ['1:1', '2:1', '1:2']);
  assert.deepEqual(keys(pipPlan(ORDER, 2, state(['1:1', '2:1', '3:1'], ['1:2', '2:2']), null, AP).marks), ['1:2']);
  assert.deepEqual(pipPlan(ORDER, 1, state(['1:1', '2:1'], []), null, AP).marks, []);
  assert.deepEqual(keys(pipPlan(ORDER, 1, state(['1:1', '2:1'], ['3:1']), null, AP).marks), ['3:1']);
  assert.deepEqual(pipPlan(ORDER, 2, null).marks, []);
  const asked: number[] = [];
  const rate = (a: number, _t: number, planned: { ability: number; tier: number }[]): number => {
    asked.push(planned.length);
    return a === 2 ? 1 : 0;
  };
  assert.deepEqual(keys(pipPlan(ORDER, 1, state([], ['1:1', '2:1', '3:1']), rate, AP).marks), ['3:1', '1:1']);
  assert.deepEqual(keys(pipPlan(ORDER, 2, state([], []), rate, AP).marks), ['3:1', '3:2', '1:1', '2:1']);
  assert.ok(asked.includes(0) && asked.includes(1) && asked.includes(3), String(asked));
});

test('round 2 of the 12/08 22:52 match: all 6 points are marked at the draft, the 5 point pill and the 1 point pill', () => {
  const bought = ['1:1', '1:2', '2:1', '2:2'];
  const rate = (a: number, t: number): number => (a === 0 && t === 3 ? 2 : a === 3 ? 1 : 0);
  const order = [1, 1, 2, 1, 1, 3, 3, 3, 4, 3, 4, 5];
  assert.deepEqual(keys(pipPlan(order, 2, state(bought, []), rate).marks), ['1:3', '4:1']);
  assert.equal(keys(pipPlan(order, 1, state([], []), rate).marks).length >= 3, true);
  const rate3 = (a: number, t: number): number => (a === 1 && t === 3 ? 2 : 0);
  assert.deepEqual(keys(pipPlan(order, 3, state([...bought, '1:3', '4:1'], []), rate3).marks), ['2:3']);
});

test('the tooltip over a bonus picture names the bonus item, and the card is scored with it', () => {
  const input = inputFor(slim, 66)!;
  const grades = gradesOf(tierData(slim), input.items);
  const names = LEECH.cards.map((c) => c.name);
  assert.equal(bonusFromTip(input.items, names, LEECH.owned, 'Enduring Speed'), 'Enduring Speed');
  assert.equal(bonusFromTip(input.items, names, LEECH.owned, 'Leech'), '');
  assert.equal(bonusFromTip(input.items, names, LEECH.owned, 'Fury Trance'), '');
  assert.equal(bonusFromTip(input.items, names, LEECH.owned, itemByName(input.items, 'Spirit Lifesteal')!.name), '');
  assert.equal(bonusFromTip(input.items, names, LEECH.owned, 'Not An Item'), '');
  assert.equal(bonusFromTip(input.items, names, LEECH.owned, ''), '');
  const card = (name: string): Reads => ({ ...LEECH, cards: LEECH.cards.map((c, i) => (i === 1 ? { ...c, bonus: [{ name, active: false }] } : c)) });
  const unread = callFor(input, grades, card('')).plates[1];
  assert.ok(unread.rows.some((r) => /^Bonus, average of/.test(r)));
  assert.ok(unread.notes.includes('Hover the bonus picture to count the exact item'), unread.notes.join(' | '));
  const read = callFor(input, grades, card('Enduring Speed')).plates[1];
  const rows = read.rows.filter((r) => /^(Bonus|Uses up)/.test(r));
  assert.match(rows[0], /^Bonus Enduring Speed [+−-]\d/);
  assert.match(rows[1], /^Uses up Spirit Lifesteal [−-]\d/);
  assert.equal(rows.length, 2);
  assert.ok(!read.notes.some((n) => /Hover the bonus/.test(n)));
  assert.notEqual(read.score, unread.score);
  const t4 = input.items.find((i) => i.item_tier === 4 && !i.disabled && i.name !== 'Leech')!;
  assert.equal(callFor(input, grades, card(t4.name)).plates[1].score, unread.score);
});

function randomModel(hero: number, E = 16, H = 32): ModelFile {
  const items = (slim.items as any[]).filter((i) => !i.disabled && i.item_tier >= 1).map((i) => i.id as number);
  const tokens = [...items, ...Array.from({ length: 12 }, (_, k) => -(k + 1))];
  const V = tokens.length;
  const n = (V + 1) * E + 3 * H * E + 3 * H * H + 6 * H + V * H + V;
  let s = 12345;
  const bytes = Array.from({ length: n }, () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s >>> 24) & 255;
  });
  const q = Buffer.from(bytes).toString('base64');
  return { version: 'test', tokens, embed: E, hidden: H, heroes: { [hero]: { q, s: [0.02, 0.01, 0.01, 0.01, 0.01, 0.02, 0.01], abilities: true } } };
}

test('Build fit: shares of the three cards times 0.25, and it moves with the order of the picks', () => {
  const model = randomModel(66);
  const input = inputFor(slim, 66)!;
  const grades = gradesOf(tierData(slim), input.items);
  const a = callFor(input, grades, { ...LEECH, seq: [LEECH.owned[0], LEECH.owned[1], abilityToken(0, 1)] }, { model });
  const b = callFor(input, grades, { ...LEECH, seq: [abilityToken(0, 1), LEECH.owned[1], LEECH.owned[0]] }, { model });
  const fits = (c: typeof a): number[] => c.plates.map((p) => p.fit);
  assert.ok(Math.abs(fits(a).reduce((x, y) => x + y, 0) - 0.25) < 1e-9, String(fits(a)));
  assert.notDeepEqual(fits(a), fits(b));
  for (const p of a.plates)
    assert.ok(
      p.rows.some((r) => /^Build fit [+−-]?\d/.test(r)),
      p.rows.join(' | '),
    );
  const none = callFor(input, grades, LEECH);
  assert.ok(none.plates.every((p) => p.fit === 0 && !p.rows.some((r) => /^Build fit/.test(r))));
  assert.deepEqual(tokenAbility(abilityToken(2, 3)), { ability: 2, tier: 3 });
});

test('the model runs in under 5 ms per draft', () => {
  const file = existsSync('data/model.json') ? (JSON.parse(readFileSync('data/model.json', 'utf8')) as ModelFile) : randomModel(66);
  const hero = Number(Object.keys(file.heroes)[0]);
  const seq = file.tokens.slice(0, 30);
  nextLogits(file, hero, seq);
  const t = performance.now();
  for (let k = 0; k < 20; k++) nextChances(file, hero, seq, file.tokens.slice(0, 3));
  const ms = (performance.now() - t) / 20;
  assert.ok(ms < 5, `${ms.toFixed(2)} ms`);
});

test('the TypeScript forward pass gives the trained model its own logits', { skip: !existsSync('data/model-check.json') }, () => {
  const file = JSON.parse(readFileSync('data/model.json', 'utf8')) as ModelFile;
  const check = JSON.parse(readFileSync('data/model-check.json', 'utf8')) as { hero: number; seq: number[]; logits: number[] };
  const r = nextLogits(file, check.hero, check.seq)!;
  check.logits.forEach((v, i) => assert.ok(Math.abs(r.logits[i] - v) < 2e-3, `logit ${i}: ${r.logits[i]} vs ${v}`));
});

test('popularity that neither wins nor the kit back is taken off: Ricochet falls among Infernus tier-4 items, rows still sum', () => {
  const rank = (ranks: { name: string }[]) => ranks.findIndex((x) => x.name === 'Ricochet') + 1;
  const was = rank(advisedRanks(full, INFERNUS, 4, 1.0));
  const now = rank(currentRanks(full, INFERNUS, 4));
  assert.ok(was > 0 && now > was, `old rank ${was}, now ${now}`);
  const input = inputFor(slim, INFERNUS)!;
  const grades = gradesOf(tierData(slim), input.items);
  const id = itemByName(input.items, 'Ricochet')!.id;
  assert.ok(unbackedPopularity(input, id) > 0.04);
  const reads: Reads = { hero: INFERNUS, enemies: [], cards: [{ name: 'Ricochet', enhanced: false }], round: 4, choice: 1, rerolls: 0, owned: [] };
  const p = callFor(input, grades, reads).plates[0];
  const row = p.rows.find((x) => /^Popularity not backed by wins or kit \D0\.\d\d$/.test(x));
  assert.ok(row, p.rows.join(' | '));
  const old = withPopularity(POPULARITY_WEIGHT, () => callFor(input, grades, reads).plates[0], 0, 0.25);
  assert.ok(!old.rows.some((x) => /not backed/.test(x)));
  assert.equal(Math.round((old.score! - p.score!) * 100), Math.round(Number(row.replace(/^.*\D(?=0\.)/, '')) * 100));
});

test('the next bonus picture to read is the first one without a name that has tries left', () => {
  const none = { bonus: [], got: [], tries: [0, 0] };
  assert.equal(bonusTarget([none, none, none], 6), null);
  assert.deepEqual(bonusTarget([none, { bonus: [1], got: [], tries: [0, 0] }, none], 6), { slot: 2, n: 1, idx: 0 });
  assert.deepEqual(bonusTarget([none, { bonus: [1, 2], got: ['Healbane'], tries: [1, 0] }, none], 6), { slot: 2, n: 2, idx: 1 });
  assert.deepEqual(bonusTarget([{ bonus: [1], got: [], tries: [6, 0] }, none, { bonus: [1], got: [], tries: [2, 0] }], 6), { slot: 3, n: 1, idx: 0 });
  assert.equal(bonusTarget([{ bonus: [1], got: ['Healbane'], tries: [1, 0] }, none, none], 6), null);
});

test('an enhanced card that wins more on the hero than the card beside it scores above it (12/08 22:52 match, Victor)', () => {
  const input = inputFor(slim, 66)!;
  const grades = gradesOf(tierData(slim), input.items);
  const reads: Reads = {
    hero: 66,
    enemies: [8, 17, 4, 15],
    cards: [
      { name: 'Indomitable', enhanced: false },
      { name: 'Radiant Regeneration', enhanced: true },
      { name: 'Tankbuster', enhanced: false },
    ],
    round: 2,
    choice: 3,
    rerolls: 1,
    owned: [3399065363, 1193964439, 2163598980, 787198704, 3919289022],
    ownedEnhanced: [3399065363],
  };
  const es = input.analytics.enhanced_stats!;
  const id = (n: string): number => itemByName(input.items, n)!.id;
  const enh = es.only.find((x) => x.item_id === id('Radiant Regeneration'))!;
  const plain = es.plain.find((x) => x.item_id === id('Indomitable'))!;
  const t = winTable(input);
  const er = (enh.wins + 200 * t.rows.get(enh.item_id)!.rate) / (enh.matches + 200);
  const pr = (plain.wins + 500 * t.rows.get(plain.item_id)!.prior) / (plain.matches + 500);
  assert.ok(er > pr);
  const was = callForAs(5, input, grades, reads);
  assert.equal(was.call, 're-roll');
  const v56 = callForAs(6, input, grades, reads);
  assert.equal(v56.call, 'take Radiant Regeneration');
  assert.ok(v56.plates[1].rows.some((r) => r.startsWith('Enhanced beats Indomitable')) && v56.tie === 0);
  const now = callForAs(7, input, grades, reads);
  assert.equal(now.call, 'take Radiant Regeneration');
  assert.equal(callFor(input, grades, reads).call, 'take Radiant Regeneration');
  const gap = Math.round((er - pr) * 1000) / 100;
  assert.ok(Math.abs((now.plates[1].score as number) - (now.plates[0].score as number) - gap) <= 0.011, `${now.plates[1].score} ${now.plates[0].score} ${gap}`);
  const row = now.plates[1].rows.find((r) => /^Enhanced beats Indomitable [+]\d\.\d\d \(\d\d\.\d% to \d\d\.\d% wins\)$/.test(r));
  assert.ok(row, now.plates[1].rows.join(' | '));
  assert.ok(!/[!—→·]/.test(row!));
  const sum = now.plates[1].rows
    .filter((r) => !/ matches on /.test(r))
    .reduce((a, r) => a + Number((/([+−-]\d+\.\d+)(?: \([^)]*\))?$/.exec(r)?.[1] ?? '0').replace('−', '-')), 0);
  assert.ok(Math.abs(sum - (now.plates[1].score as number)) <= 0.03, `${sum} ${now.plates[1].score}`);
  assert.equal(now.plates[0].score, was.plates[0].score);
  assert.equal(v56.plates[2].score, was.plates[2].score);
  assert.ok((now.plates[2].score as number) < (was.plates[2].score as number) && now.plates[2].rows.some((r) => r.startsWith('Wins below Victor average')));
});
