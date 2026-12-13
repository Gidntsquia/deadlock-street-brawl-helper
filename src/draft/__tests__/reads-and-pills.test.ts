// The bonus picture, the points to mark, the build-fit model and the popularity weight.
import { callForAs } from '../../../scripts/old-rules.ts';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BRAWL_WEIGHTS } from '@app/src/brawl/engine';
import { INFERNUS, advisedRanks, currentRanks } from '../../../scripts/report-marks.ts';
import { fullData, imageIds, slimData } from '../../../scripts/slim.ts';
import { bonusFromTip, bonusTarget } from '../bonus.ts';
import { callFor } from '../call.ts';
import { bonusProbe, gradesOf, imageKey, imageSrcOf, itemByName, type Panel } from '../items.ts';
import { type PipState, pipsToMark } from '../pips.ts';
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

test('a picture source names its item by file', () => {
  for (const src of [
    'file://{images}/upgrades/mods_weapon/ricochet.psd',
    's2r://panorama/images/upgrades/mods_weapon/ricochet_psd.vtex',
    'url("file://{images}/upgrades/mods_weapon/ricochet_psd.vtex")',
  ])
    assert.equal(imageKey(src), 'mods_weapon/ricochet', src);
  const ids = imageIds([{ id: 7, class_name: 'upgrade_test_a' }], VDATA);
  assert.deepEqual(ids, { 'mods_weapon/ricochet': [7] });
  // every route is tried; the first one with a file wins
  const img = { GetImage: () => '', src: '', defaultsrc: 'file://{images}/upgrades/mods_weapon/ricochet.psd', style: {} } as unknown as Panel;
  assert.deepEqual([imageSrcOf(img).src, imageSrcOf(img).via], ['file://{images}/upgrades/mods_weapon/ricochet.psd', 'defaultsrc']);
  assert.equal(imageSrcOf(null).src, '');
  const probe = bonusProbe({ id: 'BonusItem1', GetAttributeString: () => '' } as unknown as Panel, ['a'], ['x']);
  assert.ok('reads' in probe && 'children' in probe, JSON.stringify(probe));
});

// The Leech draft of the 16:06 ET match of 2026-12-07 (hero 66): Leech uses up the owned Spirit Lifesteal.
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

test('a bonus picture that reads gives two rows, the bonus by name and the item used up', () => {
  const input = inputFor(slim, 66)!;
  const grades = gradesOf(tierData(slim), input.items);
  const lifesteal = itemByName(input.items, 'Spirit Lifesteal')!;
  const speed = itemByName(input.items, 'Enduring Speed')!;
  assert.equal(speed.item_tier, lifesteal.item_tier);
  const images = { 'mods_vitality/enduring_speed': [speed.id] };
  const card = (src?: string): Reads => ({ ...LEECH, cards: LEECH.cards.map((c, i) => (i === 1 ? { ...c, bonus: [{ name: '', active: false, src }] } : c)) });
  const read = callFor(input, grades, card('file://{images}/upgrades/mods_vitality/enduring_speed.psd'), { images }).plates[1];
  const rows = read.rows.filter((r) => /^(Bonus|Uses up)/.test(r));
  assert.equal(rows.length, 2, read.rows.join(' | '));
  assert.match(rows[0], /^Bonus Enduring Speed [+−-]\d/);
  assert.match(rows[1], /^Uses up Spirit Lifesteal [−-]\d/);
  // no picture read: the plain score (the average of the items it can be)
  const old = callFor(input, grades, card(undefined), { images }).plates[1];
  const unmatched = callFor(input, grades, card(undefined)).plates[1];
  assert.equal(old.score, unmatched.score);
  assert.ok(old.rows.some((r) => /^Bonus, average of/.test(r)));
});

const pills = (order: number[]): number[] => order;
// hero order: 1:1 in round 1, 2:1 in round 1, 3:1 in round 2, 1:2 in round 2, the rest later
const ORDER = pills([1, 2, 5, 1, 3, 6, 2, 4, 7, 8, 9, 10]);
const state = (bought: string[], buyable: string[]): PipState[] =>
  Array.from({ length: 12 }, (_, i) => {
    const k = `${Math.floor(i / 3) + 1}:${(i % 3) + 1}`;
    return { bought: bought.includes(k), buyable: buyable.includes(k) };
  });
const keys = (w: { ability: number; tier: number }[]): string[] => w.map((x) => `${x.ability + 1}:${x.tier}`);
// points handed out per round in these cases: 2 in round 1, 3 more in round 2
const AP = [2, 3];

test('the marks are everything the points of the round buy, not only the next purchase', () => {
  // by round 2 the game has handed out 5 points: 1:1, 2:1, 1:2 and 3:1. The game shows only the tier 1 pills as affordable now: 1:2 is
  // marked all the same, since it opens once 1:1 is bought (it was once left out until then)
  assert.deepEqual(keys(pipsToMark(ORDER, 2, state([], ['1:1', '2:1', '3:1', '4:1']), null, AP)), ['1:1', '2:1', '1:2', '3:1']);
  // the same at the draft, before the game shows any pill as affordable
  assert.deepEqual(keys(pipsToMark(ORDER, 2, state([], []), null, AP)), ['1:1', '2:1', '1:2', '3:1']);
  // one point spent out of order (4:1): 4 points left, which buy 1:1, 2:1 and 1:2
  assert.deepEqual(keys(pipsToMark(ORDER, 2, state(['4:1'], ['1:1', '2:1', '3:1']), null, AP)), ['1:1', '2:1', '1:2']);
  // a tier is marked only above one bought or marked, and never a pill the points left cannot pay for
  assert.deepEqual(keys(pipsToMark(ORDER, 2, state(['1:1', '2:1', '3:1'], ['1:2', '2:2']), null, AP)), ['1:2']);
  // all owed points spent: nothing, unless the game itself shows a pill as affordable
  assert.deepEqual(pipsToMark(ORDER, 1, state(['1:1', '2:1'], []), null, AP), []);
  assert.deepEqual(keys(pipsToMark(ORDER, 1, state(['1:1', '2:1'], ['3:1']), null, AP)), ['3:1']);
  // pills not read: nothing
  assert.deepEqual(pipsToMark(ORDER, 2, null), []);
  // the model's order when given: asked again after each planned point, with the plan so far
  const asked: number[] = [];
  const rate = (a: number, _t: number, planned: { ability: number; tier: number }[]): number => {
    asked.push(planned.length);
    return a === 2 ? 1 : 0;
  };
  assert.deepEqual(keys(pipsToMark(ORDER, 1, state([], ['1:1', '2:1', '3:1']), rate, AP)), ['3:1', '1:1']);
  assert.deepEqual(keys(pipsToMark(ORDER, 2, state([], []), rate, AP)), ['3:1', '3:2', '1:1', '2:1']);
  assert.ok(asked.includes(0) && asked.includes(1) && asked.includes(3), String(asked));
});

test('round 2 of the 12/08 22:52 match: all 6 points are marked at the draft, the 5 point pill and the 1 point pill', () => {
  // bought in round 1: 1:1, 1:2, 2:1, 2:2 (6 points). Round 2 hands out 6 more; the model wants 1:3 first.
  const bought = ['1:1', '1:2', '2:1', '2:2'];
  const rate = (a: number, t: number): number => (a === 0 && t === 3 ? 2 : a === 3 ? 1 : 0);
  // an order that buys only 5 points' worth in round 2, as the hero's did
  const order = [1, 1, 2, 1, 1, 3, 3, 3, 4, 3, 4, 5];
  assert.deepEqual(keys(pipsToMark(order, 2, state(bought, []), rate)), ['1:3', '4:1']);
  // the game's own numbers: 6, 6, 5, 5, 10
  assert.equal(keys(pipsToMark(order, 1, state([], []), rate)).length >= 3, true);
  // round 3 hands out 5: with 1:3 and 4:1 bought as well, 2:3 takes them all
  const rate3 = (a: number, t: number): number => (a === 1 && t === 3 ? 2 : 0);
  assert.deepEqual(keys(pipsToMark(order, 3, state([...bought, '1:3', '4:1'], []), rate3)), ['2:3']);
});

test('the tooltip over a bonus picture names the bonus item, and the card is scored with it', () => {
  const input = inputFor(slim, 66)!;
  const grades = gradesOf(tierData(slim), input.items);
  const names = LEECH.cards.map((c) => c.name);
  // an item that can be drafted, not a card of the set and not owned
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
  // a name of another tier than the item used up is not this card's bonus: the average stands
  const t4 = input.items.find((i) => i.item_tier === 4 && !i.disabled && i.name !== 'Leech')!;
  assert.equal(callFor(input, grades, card(t4.name)).plates[1].score, unread.score);
});

/** A model with random weights, the size train.py makes, over every draftable item and the 12 points. */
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
  // no model: no row and the plain rows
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
  assert.ok(unbackedPopularity(input, id) > 0.04); // at weight 0.2 (a tenth at the old weight of a half)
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
  // the first is read: the card's second picture is next
  assert.deepEqual(bonusTarget([none, { bonus: [1, 2], got: ['Healbane'], tries: [1, 0] }, none], 6), { slot: 2, n: 2, idx: 1 });
  // out of tries on one card: the next card's picture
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
  // the data the rule reads: the enhanced copy wins more than the plain tier-4 card
  const t = winTable(input);
  const er = (enh.wins + 200 * t.rows.get(enh.item_id)!.rate) / (enh.matches + 200);
  const pr = (plain.wins + 500 * t.rows.get(plain.item_id)!.prior) / (plain.matches + 500);
  assert.ok(er > pr);
  const was = callForAs(5, input, grades, reads);
  assert.equal(was.call, 're-roll');
  // the raw rates were once read and wanted 200 matches of each
  const v56 = callForAs(6, input, grades, reads);
  assert.equal(v56.call, 'take Radiant Regeneration');
  assert.ok(v56.plates[1].rows.some((r) => r.startsWith('Enhanced beats Indomitable')) && v56.tie === 0);
  // the earlier rules (the later ones weigh the win row on both sides of the average, so the plain cards move too)
  const now = callForAs(7, input, grades, reads);
  assert.equal(now.call, 'take Radiant Regeneration');
  assert.equal(callFor(input, grades, reads).call, 'take Radiant Regeneration');
  const gap = Math.round((er - pr) * 1000) / 100;
  assert.ok(Math.abs((now.plates[1].score as number) - (now.plates[0].score as number) - gap) <= 0.011, `${now.plates[1].score} ${now.plates[0].score} ${gap}`);
  const row = now.plates[1].rows.find((r) => /^Enhanced beats Indomitable [+]\d\.\d\d \(\d\d\.\d% to \d\d\.\d% wins\)$/.test(r));
  assert.ok(row, now.plates[1].rows.join(' | '));
  assert.ok(!/[!—→·]/.test(row!));
  // the rows still add up to the score
  const sum = now.plates[1].rows
    .filter((r) => !/ matches on /.test(r))
    .reduce((a, r) => a + Number((/([+−-]\d+\.\d+)(?: \([^)]*\))?$/.exec(r)?.[1] ?? '0').replace('−', '-')), 0);
  assert.ok(Math.abs(sum - (now.plates[1].score as number)) <= 0.03, `${sum} ${now.plates[1].score}`);
  // a plain card is never lifted: the card above the hero's average keeps its score, and the third card moves only by
  // the earlier win term under that average
  assert.equal(now.plates[0].score, was.plates[0].score);
  assert.equal(v56.plates[2].score, was.plates[2].score);
  assert.ok((now.plates[2].score as number) < (was.plates[2].score as number) && now.plates[2].rows.some((r) => r.startsWith('Wins below Victor average')));
});
