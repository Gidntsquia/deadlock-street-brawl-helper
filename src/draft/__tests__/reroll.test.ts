// The game's item draw (data/draw-rules.json), the re-roll odds and the re-roll call.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { asPlayed, asPlayedMd, choicesOf, draftMd } from '../../../scripts/report-choices.ts';
import { callAs, parseLog } from '../../../scripts/report.ts';
import { drawRules } from '../../../scripts/draw-rules.ts';
import { parseKv3 } from '../../../scripts/kv3text.ts';
import type { Reads } from '../types.ts';
import { HOLD_DEALS, deal, redraw, rerollOdds, seeded, type DrawCtx, type DrawRules } from '../draw.ts';

/** Draft 15 of logs/console-2026-12-08-2328.log as the mod read it (Solomon, round 5, choice 1, one re-roll left). */
const DRAFT_15: Reads = {
  hero: 85,
  enemies: [11, 69, 78, 66],
  cards: [
    { name: 'Prism Blast', enhanced: false },
    { name: 'Mercurial Magnum', enhanced: false },
    { name: 'Vortex Web', enhanced: false },
  ],
  round: 5,
  choice: 1,
  rerolls: 1,
  owned: [876563814, 2603935618, 7409189, 805079544, 334300056, 3140772621, 915014646, 3005970438, 343572757, 2800629741, 493591231, 3577481646],
  ownedEnhanced: [3140772621, 3005970438, 493591231],
  seq: [
    876563814, 2603935618, 915014646, -1, -2, -4, -7, -10, 7409189, 334300056, 343572757, -3, 805079544, 3140772621, 3005970438, -5, -8, -11, 2800629741,
    493591231, 3577481646, -12,
  ],
};
const LOG = 'logs/console-2026-12-08-2328.log';

test('draft 15 of the Solomon match: on the earlier scores and the game draw the call is take Prism Blast, with the re-roll chance on every card', () => {
  let reads = DRAFT_15;
  if (existsSync(LOG)) {
    // the saved log itself, where it is kept (logs/ is not committed): the same reads
    const c = choicesOf(parseLog(readFileSync(LOG, 'utf8')), LOG).find((x) => x.draft === 15)!;
    assert.deepEqual({ ...c.reads, cards: c.reads.cards.map((x) => ({ name: x.name, enhanced: x.enhanced })) }, DRAFT_15);
    assert.equal(c.did, 'take Prism Blast');
    reads = c.reads;
  }
  const c = callAs(reads, 7)!;
  assert.equal(c.call, 'take Prism Blast');
  assert.equal(c.reroll, false);
  assert.deepEqual(
    c.plates.map((p) => p.score),
    [3.82, 2.87, 2.64],
  );
  assert.equal(typeof c.chance, 'number');
  assert.ok(!((c.chance as number) > 0.5 && (c.gain as number) > (c.hold as number)));
  for (const p of c.plates) assert.ok(p.notes.includes(`Better card on a re-roll: ${Math.round((c.chance as number) * 100)}%`), p.notes.join(' / '));
});

test('the report sets the earlier rules against the later: calls as played, by the first card too, and draft 15 under both', () => {
  const line = (kind: string, v: object): string => `12/08 23:40:01 [PanoramaScript] SBH ${kind} 1/1: ${JSON.stringify(v)}`;
  const log = [line('start', { version: '0.5.7' }), line('draft', { draft: 15, ...DRAFT_15 }), line('pick', { draft: 15, name: 'Prism Blast', slot: 1 })].join(
    '\n',
  );
  const all = choicesOf(parseLog(log), 'console-test.log');
  assert.deepEqual(
    all.map((c) => [c.draft, c.did, c.version]),
    [[15, 'take Prism Blast', '0.5.7']],
  );
  const p = asPlayed(all, callAs, [7, 8]);
  assert.equal(p.choices, 1);
  const md = asPlayedMd(p).join('\n');
  assert.match(md, /\| \| 0\.5\.7 \| 0\.5\.8 \|/);
  assert.match(md, /\| calls as played, of 1 \| [01] \| [01] \|/);
  assert.match(md, /\| the same, first card only \| [01] \| [01] \|/);
  const one = draftMd(all, 'console-test.log', 15, callAs, [7, 8]).join('\n');
  assert.match(one, /\| 0\.5\.7 \| 3\.82 \| 2\.87 \| 2\.64 \| take Prism Blast \|/);
  assert.match(one, /\| 0\.5\.8 \| [-\d.]+ \| [-\d.]+ \| [-\d.]+ \| (take|re-roll)/);
  assert.match(one, /Rows of each card in 0\.5\.8:/);
  assert.match(one, /better card on a re-roll \d+%/);
  assert.ok(!/[!—→·]/.test(md + one));
});

test('the re-roll rule reads no legendary weight and no 4/27 or 3/27 guess', () => {
  const src = ['reroll.ts', 'rule.ts', 'call.ts', 'draw.ts'].map((f) => readFileSync(`src/draft/${f}`, 'utf8')).join('\n');
  assert.ok(!/legendaryS|4 \/ 27|3 \/ 27/.test(src));
});

/** A made-up deck: tier 4 items 1-8 and tier 5 items 11-16, item 16 of weight 0, item 15 countered by enemy hero 900. */
const RULES: DrawRules = {
  players: 4,
  rounds: [
    {
      sets: [
        { normal: 4, rare: 5, rareWeight: null },
        { normal: 4, rare: 5, rareWeight: null },
        { normal: 4, rare: 5, rareWeight: null },
      ],
      rareCount: { '1': 1 },
      enhancedCount: { '1': 1 },
      rarePerCard: [0.2, 0.2, 0.2],
      enhancedPerCard: 0.1,
    },
  ],
  buckets: { '4': { good: 60, normal: 40, threshold: 5 }, '5': { good: 20, normal: 80, threshold: null } },
  weights: { '16': 0, '12': 0.4 },
  counters: { '900': { '15': 2 } },
  good: { '1': [1, 11] },
};
const ITEMS = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => ({ id, tier: 4 })).concat([11, 12, 13, 14, 15, 16].map((id) => ({ id, tier: 5 })));
const CTX: DrawCtx = { rules: RULES, items: ITEMS, hero: 1, enemies: [900] };

test('a re-roll keeps each slot rarity and enhanced state, and leaves out the replaced cards, owned items and items of weight 0', () => {
  const cards = [
    { id: 11, tier: 5, enhanced: true },
    { id: 2, tier: 4, enhanced: false },
    { id: 3, tier: 4, enhanced: true },
  ];
  const owned = [4, 13];
  const rnd = seeded(7);
  const seen = new Set<number>();
  for (let k = 0; k < 2000; k++) {
    const out = redraw(CTX, cards, owned, rnd)!;
    assert.deepEqual(
      out.map((c) => [c.tier, c.enhanced]),
      cards.map((c) => [c.tier, c.enhanced]),
    );
    for (const c of out) {
      assert.ok(!cards.some((x) => x.id === c.id), `replaced card ${c.id} dealt again`);
      assert.ok(!owned.includes(c.id), `owned item ${c.id} dealt`);
      assert.notEqual(c.id, 16);
      assert.equal(ITEMS.find((i) => i.id === c.id)!.tier, c.tier);
      seen.add(c.id);
    }
    assert.equal(new Set(out.map((c) => c.id)).size, 3);
  }
  // the legendary slot drew every legendary it could
  assert.deepEqual(
    [...seen].filter((id) => id > 10).sort((a, b) => a - b),
    [12, 14, 15],
  );
});

test('a slot of tiers 1 to 4 draws its bucket by the tier shares; tier 5 has no split and follows the weights and counter weights', () => {
  const value = (id: number): number => (id === 1 || id === 15 ? 1 : 0);
  // tier 4, replacing item 2 (Normal): Good holds item 1 alone, so it comes up 60% of the time
  const t4 = rerollOdds(CTX, 1, 2, [{ id: 2, tier: 4, enhanced: false }], [], value, 0.5)!;
  assert.ok(Math.abs(t4.chance - 0.6) < 1e-9, String(t4.chance));
  assert.equal(t4.hold, 0);
  // tier 5, replacing item 11: 12 (0.4), 13, 14, 15 (1 x the enemy's 2), 16 never (0): 15 has 2 / 4.4
  const t5 = rerollOdds(CTX, 1, 2, [{ id: 11, tier: 5, enhanced: false }], [], value, 0.5)!;
  assert.ok(Math.abs(t5.chance - 2 / 4.4) < 1e-9, String(t5.chance));
  // with no enemy that counters it, 1 / 3.4
  const plain = rerollOdds({ ...CTX, enemies: [] }, 1, 2, [{ id: 11, tier: 5, enhanced: false }], [], value, 0.5)!;
  assert.ok(Math.abs(plain.chance - 1 / 3.4) < 1e-9, String(plain.chance));
  // a bucket with nothing left hands its share to the other: with item 1 owned only the Normal bucket is left
  const empty = rerollOdds(CTX, 1, 2, [{ id: 2, tier: 4, enhanced: false }], [1], (id) => (id === 3 ? 1 : 0), 0.5)!;
  // items 3 to 8 left, all Normal
  assert.ok(Math.abs(empty.chance - 1 / 6) < 1e-9, String(empty.chance));
});

test("the re-roll odds are every way the re-roll can come out: a count of the game's own deals agrees", () => {
  const cards = [
    { id: 11, tier: 5, enhanced: true },
    { id: 2, tier: 4, enhanced: false },
    { id: 3, tier: 4, enhanced: false },
  ];
  const value = (id: number, enhanced: boolean): number => id / 10 + (enhanced ? 0.25 : 0);
  const best = 1.35;
  const odds = rerollOdds(CTX, 1, 0, cards, [5], value, best)!;
  const rnd = seeded(11);
  let above = 0;
  let sum = 0;
  const n = 40000;
  for (let k = 0; k < n; k++) {
    const out = redraw(CTX, cards, [5], rnd)!;
    const s = Math.max(...out.map((c) => value(c.id, c.enhanced)));
    sum += s;
    if (s > best) above++;
  }
  assert.ok(Math.abs(odds.chance - above / n) < 0.01, `${odds.chance} vs ${above / n}`);
  assert.ok(Math.abs(odds.expected - sum / n) < 0.01, `${odds.expected} vs ${sum / n}`);
  // the hold value: the first set keeps the re-roll for two more sets, so holding it is worth something; the last set holds nothing
  assert.ok(odds.hold > 0);
  assert.equal(rerollOdds(CTX, 1, 2, cards, [5], value, best)!.hold, 0);
  // seeded: the same every time
  assert.equal(rerollOdds(CTX, 1, 0, cards, [5], value, best)!.hold, odds.hold);
  assert.ok(HOLD_DEALS >= 100);
});

test('a deal never repeats a card within a set and never deals an excluded item', () => {
  const rnd = seeded(3);
  for (let k = 0; k < 500; k++) {
    const out = deal(
      CTX,
      [
        { tier: 5, enhanced: false },
        { tier: 5, enhanced: false },
        { tier: 5, enhanced: false },
      ],
      new Set([14]),
      rnd,
    )!;
    assert.equal(new Set(out.map((c) => c.id)).size, 3);
    assert.ok(out.every((c) => c.id !== 14 && c.id !== 16));
  }
  // four tier-5 items of weight above 0 left, three slots: fine; two left: nothing to deal
  assert.equal(
    deal(
      CTX,
      [
        { tier: 5, enhanced: false },
        { tier: 5, enhanced: false },
        { tier: 5, enhanced: false },
      ],
      new Set([11, 12, 13]),
      rnd,
    ),
    null,
  );
});

test("the table is read from the game's files: rare and enhanced chances per card, buckets, weights, counters and Good items", () => {
  const generic =
    parseKv3(`<!-- kv3 encoding:text:version{e21c7f3c-8a33-41c5-9977-a76d3a32aa0d} format:generic:version{7412167c-06e9-4698-aff2-e63eb59037e7} -->
{
  m_StreetBrawl =
  {
    m_vecItemDraftRoundsPerGameRound =
    [
      {
        m_chanceRare = { "0" = 1.0  "4" = 1.0 }
        m_chanceEnhanced = { "3" = 1.0 }
        m_vecItemDraftRounds =
        [
          { m_eNormalModTier = "EModTier_1" m_eRareModTier = "EModTier_2" },
          { m_eNormalModTier = "EModTier_2" m_eRareModTier = "EModTier_3" },
          { m_eNormalModTier = "EModTier_3" m_eRareModTier = "EModTier_4" },
        ]
      },
      {
        m_chanceRare = { "6" = 1.0 }
        m_chanceEnhanced = { "0" = 1.0 }
        m_vecItemDraftRounds =
        [
          { m_eNormalModTier = "EModTier_3" m_eRareModTier = "EModTier_4" m_flRareWeight = 50.0 },
          { m_eNormalModTier = "EModTier_3" m_eRareModTier = "EModTier_4" m_flRareWeight = 50.0 },
          { m_eNormalModTier = "EModTier_4" m_eRareModTier = "EModTier_5" m_flRareWeight = 0.0 },
        ]
      },
    ]
    m_mapItemTierToItemDraftBuckets =
    {
      EModTier_1 = { m_mapBuckets = { Good = 60 Normal = 40 } m_flGoodItemPickRateThreshold = 15.0 }
      EModTier_5 = { m_mapBuckets = { Good = 20 Normal = 80 } }
    }
  }
}`);
  const heroes = parseKv3(`{
    hero_base = { m_mapItemDraftBucketing = { item_a = { m_flWeight = 0.4 } item_z = { m_flWeight = 0.0 } } }
    hero_one = {
      m_HeroID = 7
      m_mapItemDraftCounterWeights = { item_b = 2.5 }
      m_PopularItems = { m_mapGeneratedItemPopularity = {
        ECitadelItemGamePhase_EarlyGame = { item_a = { m_flPickPct = 20.0 } item_b = { m_flPickPct = 3.0 } }
        ECitadelItemGamePhase_LateGame = { item_b = { m_flPickPct = 16.0 } item_c = { m_flPickPct = 99.0 } }
      } }
    }
    hero_two = { m_HeroID = 8 m_PopularItems = null }
  }`);
  const items = [
    { id: 100, class_name: 'item_a', item_tier: 1 },
    { id: 101, class_name: 'item_b', item_tier: 1 },
    { id: 102, class_name: 'item_c', item_tier: 5 },
    { id: 103, class_name: 'item_z', item_tier: 2 },
  ];
  const r = drawRules(generic, heroes, items, 4);
  assert.equal(r.players, 4);
  // round 1: 2 rare cards expected over a team of 4 with 3 even sets: 2 / 3 / 12 per card; 3 enhanced over 36 cards
  assert.ok(Math.abs(r.rounds[0].rarePerCard[0] - 2 / 3 / 12) < 1e-12);
  assert.ok(Math.abs(r.rounds[0].enhancedPerCard - 3 / 36) < 1e-12);
  // round 2: 6 rare cards on the first two sets only, by their weights
  assert.deepEqual(
    r.rounds[1].rarePerCard.map((x) => Math.round(x * 1e6) / 1e6),
    [0.25, 0.25, 0],
  );
  assert.equal(r.rounds[1].enhancedPerCard, 0);
  assert.deepEqual(r.rounds[1].sets[2], { normal: 4, rare: 5, rareWeight: 0 });
  assert.deepEqual(r.buckets, { '1': { good: 60, normal: 40, threshold: 15 }, '5': { good: 20, normal: 80, threshold: null } });
  assert.deepEqual(r.weights, { '100': 0.4, '103': 0 });
  assert.deepEqual(r.counters, { '7': { '101': 2.5 } });
  // Good: above the tier threshold in any phase; tier 5 has no threshold, so no Good items
  assert.deepEqual(r.good, { '7': [100, 101] });
  // a hero with weights of its own does not fit one table
  const odd = parseKv3(
    `{ hero_base = { m_mapItemDraftBucketing = { item_a = { m_flWeight = 0.4 } } } hero_x = { m_HeroID = 9 m_mapItemDraftBucketing = { item_a = { m_flWeight = 0.5 } } } }`,
  );
  assert.throws(() => drawRules(generic, odd, items, 4), /own item weights/);
});

test('data/draw-rules.json is numbers and ids only, and has five rounds of three sets', () => {
  const r = JSON.parse(readFileSync('data/draw-rules.json', 'utf8')) as DrawRules;
  assert.equal(r.rounds.length, 5);
  assert.ok(r.rounds.every((x) => x.sets.length === 3));
  const text = JSON.stringify(r);
  // keys and values: digits, the field names of the table, and numbers
  const words = new Set(text.match(/[A-Za-z_]+/g));
  for (const w of words)
    assert.ok(
      /^(players|rounds|sets|normal|rare|rareWeight|rareCount|enhancedCount|rarePerCard|enhancedPerCard|buckets|good|threshold|weights|counters|null|e)$/.test(
        w,
      ),
      w,
    );
});
