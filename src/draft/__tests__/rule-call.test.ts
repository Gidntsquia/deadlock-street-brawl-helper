// The win term under the hero's average, shrunk rates, close calls, and what the log lines carry.
import { callForAs } from '../../../scripts/old-rules.ts';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { BrawlInput } from '@app/src/brawl/types';
import { asPlayed, asPlayedMd, callText, choicesOf, draftMd, followed } from '../../../scripts/report-choices.ts';
import { callAs, parseLog } from '../../../scripts/report.ts';
import { fullData, fullInput, slimData } from '../../../scripts/slim.ts';
import { callFor } from '../call.ts';
import { draftLog, missingPanels, pipsLog } from '../display.ts';
import { gradesOf, itemByName } from '../items.ts';
import { pipPlan, type PipState } from '../pips.ts';
import { winTable } from '../scoring.ts';
import type { Reads } from '../types.ts';
import { inputFor, tierData } from '../data.ts';

const full = fullData();
const slim = slimData(full);
/** What the game hands the call: the build-fit model and the item pictures. */
const opts = { model: slim.model, images: slim.images };

/** Draft 16 of logs/console-2026-12-08-2328.log as the mod read it when the set opened (Solomon, round 5, choice 2). */
const SOLOMON_DRAFT: Reads = {
  hero: 85,
  enemies: [11, 69, 78, 66],
  cards: [
    { name: 'Siphon Bullets', enhanced: false },
    { name: 'Witchmail', enhanced: false },
    { name: 'Vampiric Burst', enhanced: true },
  ],
  seq: [
    876563814, 2603935618, 915014646, -1, -2, -4, -7, -10, 7409189, 334300056, 343572757, -3, 805079544, 3140772621, 3005970438, -5, -8, -11, 2800629741,
    493591231, 3577481646, -12, 1132564516,
  ],
  round: 5,
  choice: 2,
  rerolls: 1,
  owned: [876563814, 2603935618, 7409189, 805079544, 334300056, 3140772621, 915014646, 3005970438, 343572757, 2800629741, 493591231, 3577481646, 1132564516],
  ownedEnhanced: [3140772621, 3005970438, 493591231],
};
const LOG = 'logs/console-2026-12-08-2328.log';

test('draft 16 of the Solomon match: enhanced Vampiric Burst ends below Witchmail, as the player judged it', () => {
  let reads = SOLOMON_DRAFT;
  if (existsSync(LOG)) {
    // the saved log itself, where it is kept (logs/ is not committed): the same reads
    const c = choicesOf(parseLog(readFileSync(LOG, 'utf8')), LOG).find((x) => x.draft === 16)!;
    assert.deepEqual({ ...c.reads, cards: c.reads.cards.map((x) => ({ name: x.name, enhanced: x.enhanced })) }, SOLOMON_DRAFT);
    assert.equal(c.did, 're-roll');
    reads = c.reads;
  }
  const input = inputFor(slim, 85)!;
  const grades = gradesOf(tierData(slim), input.items);
  const was = callForAs(6, input, grades, reads, opts);
  assert.equal(was.call, 'take Vampiric Burst');
  const now = callForAs(7, input, grades, reads, opts);
  // the rule takes 0.3 points per point of win rate under the average: Vampiric Burst stays under Witchmail
  const v58 = callFor(input, grades, reads, opts);
  assert.ok((v58.plates[2].score as number) < (v58.plates[1].score as number), v58.plates.map((p) => p.score).join(' '));
  assert.ok(
    v58.plates[2].rows.some((r) => /^Wins below Solomon average −\d\.\d\d$/.test(r)),
    v58.plates[2].rows.join(' | '),
  );
  const [siphon, witch, burst] = now.plates.map((p) => p.score as number);
  assert.ok(burst < witch, `Vampiric Burst ${burst}, Witchmail ${witch}`);
  assert.ok(siphon < burst);
  assert.notEqual(now.call, 'take Vampiric Burst');
  // the row that says why, and the matches it rests on
  const rows = now.plates[2].rows;
  const at = rows.findIndex((r) => /^Wins below Solomon average −0\.\d\d$/.test(r));
  assert.ok(at >= 0, rows.join(' | '));
  assert.match(rows[at + 1], /^\d+ matches on Solomon$/);
  // shrunk toward the hero's mean and the item's all-hero rate, the rate sits between the raw rate and the mean
  const t = winTable(input);
  const vb = t.rows.get(itemByName(input.items, 'Vampiric Burst')!.id)!;
  assert.ok(vb.wins / vb.matches < vb.rate && vb.rate < t.mean, `${vb.wins / vb.matches} ${vb.rate} ${t.mean}`);
  assert.ok(Math.abs(vb.rate - (vb.wins + 500 * vb.prior) / (vb.matches + 500)) < 1e-12);
  assert.ok(Math.abs(vb.below - (vb.rate - t.mean) * 10) < 1e-12);
});

/** A hero the data does not have: a real hero's kit under another name and id, with the tier-4 win rates set by the test. */
function madeUp(rates: (k: number, mean: number) => number | null): { input: BrawlInput; names: string[]; mean: number } {
  const real = fullInput(full, 13)!;
  const mean = winTable(real).mean;
  const tier4 = real.items
    .filter((i) => i.item_tier === 4 && !i.disabled && !i.is_active_item && real.analytics.item_stats.some((s) => s.item_id === i.id && s.matches > 0))
    .slice(0, 3);
  assert.equal(tier4.length, 3);
  const ids = tier4.map((i) => i.id);
  const input = {
    ...real,
    hero: { ...real.hero, id: 9999, name: 'Madeup' },
    analytics: {
      ...real.analytics,
      enhanced_stats: undefined,
      item_stats: real.analytics.item_stats.map((s) => {
        const k = ids.indexOf(s.item_id);
        const r = k < 0 ? null : rates(k, mean);
        return r === null ? s : { ...s, matches: 3000, wins: Math.round(3000 * r) };
      }),
    },
  } as BrawlInput;
  return { input, names: tier4.map((i) => i.name), mean };
}
const draftOf = (names: string[], rerolls: number | null = 0): Reads => ({
  hero: 9999,
  enemies: [],
  cards: names.map((name) => ({ name, enhanced: false })),
  round: 5,
  choice: 1,
  rerolls,
  owned: [],
});

test('no hero or item is named in the rule: on a made-up hero a tier-4 card 6 points under the mean scores below an average card of its tier', () => {
  for (let low = 0; low < 3; low++) {
    const { input, names } = madeUp((k, mean) => (k === low ? mean - 0.06 : mean + 0.002));
    const c = callForAs(7, input, gradesOf(full.tiers, input.items), draftOf(names));
    // the same card, at 0.3 points per point of win rate (three times the earlier weight)
    const ruled = callFor(input, gradesOf(full.tiers, input.items), draftOf(names));
    const s58 = ruled.plates.map((p) => p.score as number);
    assert.ok(s58[low] < Math.min(...s58.filter((_, k) => k !== low)), `${names[low]} ${s58.join(' ')}`);
    const winRow = ruled.plates[low].rows.find((r) => r.startsWith('Wins below Madeup average'))!;
    const v58 = Number(winRow.replace('−', '-').split(' ').pop());
    assert.ok(v58 <= -1.44 && v58 >= -1.68, winRow);
    const s = c.plates.map((p) => p.score as number);
    const others = s.filter((_, k) => k !== low);
    assert.ok(s[low] < Math.min(...others), `${names[low]} ${s.join(' ')}`);
    const row = c.plates[low].rows.find((r) => r.startsWith('Wins below Madeup average'))!;
    assert.ok(row, c.plates[low].rows.join(' | '));
    // 3000 matches against a prior of 500: 6 points shrink to a little over 5, at 10 score points per point of win rate
    const v = Number(row.replace('−', '-').split(' ').pop());
    assert.ok(v <= -0.48 && v >= -0.56, row);
    // the same card at the tier's average: the row is the plain win-rate row and it is no longer last
    const even = madeUp((_, mean) => mean + 0.002);
    const e = callForAs(7, even.input, gradesOf(full.tiers, even.input.items), draftOf(names));
    assert.ok(!e.plates[low].rows.some((r) => r.startsWith('Wins below')));
    assert.ok((e.plates[low].score as number) - s[low] > 0.4);
    assert.ok(c.plates[low].rows.includes('3000 matches on Madeup'));
  }
});

test('two cards 0.05 apart with no re-roll are both marked, each names the other, and the third dims', () => {
  // under the earlier rules, where a point of win rate under the mean is 10 score points in 100 (the later rules mark close calls the same way)
  // the first two cards sit under the hero's mean, where a point of win rate is a set number of score points: the
  // lower card's rate is stepped until the two scores are `gap` hundredths apart
  const at = (gap: number) => {
    let low = 0.04;
    let lo = 1;
    for (let step = 0; step < 12; step++) {
      const m = madeUp((k, mean) => (k === 2 ? mean - 0.12 : k === lo ? mean - low : mean - 0.04));
      const g = gradesOf(full.tiers, m.input.items);
      const c = callForAs(7, m.input, g, draftOf(m.names));
      if (step === 0 && (c.plates[1].score as number) > (c.plates[0].score as number)) {
        lo = 0;
        continue;
      }
      const hi = 1 - lo;
      const d = Math.round(((c.plates[hi].score as number) - (c.plates[lo].score as number)) * 100);
      if (d === gap) return { c, hi, lo, names: m.names, input: m.input, g };
      low += (gap - d) / 100 / 8.5;
    }
    throw new Error(`no draft ${gap} hundredths apart`);
  };
  const tied = at(5);
  assert.equal(tied.c.call, `take ${tied.names[tied.hi]}`);
  assert.equal(tied.c.take, tied.hi + 1);
  assert.equal(tied.c.tie, tied.lo + 1);
  assert.deepEqual(
    tied.c.plates.map((p) => p.look),
    [0, 1, 2].map((k) => (k === 2 ? 'other' : 'take')),
  );
  assert.ok(tied.c.plates[tied.hi].notes.includes(`Close call with ${tied.names[tied.lo]}`));
  assert.ok(tied.c.plates[tied.lo].notes.includes(`Close call with ${tied.names[tied.hi]}`));
  assert.ok(!tied.c.plates[2].notes.some((n) => n.startsWith('Close call')));
  // the log line names the other card
  assert.equal(draftLog(tied.c).tie, tied.names[tied.lo]);
  // an earlier build marked one card
  const was = callForAs(6, tied.input, tied.g, draftOf(tied.names));
  assert.equal(was.tie, 0);
  assert.equal(was.plates.filter((p) => p.look === 'take').length, 1);
  // further apart than 0.10: one card
  const apart = at(15);
  assert.equal(apart.c.tie, 0);
  assert.equal(apart.c.plates.filter((p) => p.look === 'take').length, 1);
  assert.ok(!apart.c.plates.some((p) => p.notes.some((n) => n.startsWith('Close call'))));
  // a re-roll call marks no card at all
  const rr = callForAs(7, inputFor(slim, 85)!, gradesOf(tierData(slim), inputFor(slim, 85)!.items), {
    ...SOLOMON_DRAFT,
    cards: SOLOMON_DRAFT.cards.map((x) => ({ ...x, enhanced: false })),
    round: 5,
    owned: [],
    ownedEnhanced: [],
    seq: undefined,
  });
  if (rr.reroll) assert.ok(rr.tie === 0 && rr.plates.every((p) => p.look === 'other'));
});

test('the draft line carries every row of every card, the re-roll chance, gain and hold value; the pips line the budget, the points spent and each cost', () => {
  const input = inputFor(slim, 85)!;
  const c = callFor(input, gradesOf(tierData(slim), input.items), SOLOMON_DRAFT, opts);
  const line = JSON.parse(JSON.stringify({ draft: 16, call: c.call, ...draftLog(c) }));
  assert.equal(line.rows.length, 3);
  line.rows.forEach((rows: string[], k: number) => assert.deepEqual(rows, [...c.plates[k].rows, ...c.plates[k].notes]));
  assert.ok(line.rows.every((rows: string[]) => rows.some((r) => /^Item tier \+\d\.\d\d$/.test(r)) && rows.some((r) => / matches on Solomon$/.test(r))));
  assert.equal(typeof line.gain, 'number');
  assert.equal(typeof line.hold, 'number');
  assert.deepEqual([line.gain, line.hold], [c.gain, c.hold]);
  assert.equal(line.chance, c.chance);
  // the rule the three numbers feed: a re-roll only when over half of re-rolls beat the best card and the gain beats the hold value
  assert.equal(typeof c.chance, 'number');
  assert.equal(c.reroll, (c.chance as number) > 0.5 && (c.gain as number) > (c.hold as number));
  // no re-roll left: no gain to log
  const none = draftLog(callFor(input, gradesOf(tierData(slim), input.items), { ...SOLOMON_DRAFT, rerolls: 0 }));
  assert.ok(!('gain' in JSON.parse(JSON.stringify(none))));
  assert.deepEqual(draftLog(null), {});

  const state: PipState[] = Array.from({ length: 12 }, (_, i) => ({ bought: i === 0, buyable: i !== 0 }));
  const plan = pipPlan(slim.stats['85']?.pills ?? null, 3, state);
  const pips = pipsLog(plan);
  assert.equal(pips.want.length, pips.costs.length);
  assert.ok(pips.want.length > 0 && pips.want.every((w) => /^[1-4]:[1-3]$/.test(w)));
  assert.equal(pips.spent, 1);
  assert.equal(pips.budget, pips.owed - pips.spent);
  assert.ok(pips.costs.reduce((a, b) => a + b, 0) <= pips.budget);
  pips.want.forEach((w, k) => assert.equal(pips.costs[k], [1, 2, 5][Number(w[2]) - 1]));
});

test('a panel the layout did not give is named, and none missing is an empty list', () => {
  assert.deepEqual(missingPanels({ root: {}, plate: [{}, {}, {}], tip: {} }), []);
  assert.deepEqual(missingPanels({ root: null, plate: [{}, null, {}], tip: {} }), ['root', 'plate2']);
});

test('the report replays a log under both builds: a pick, a re-roll, and either card of a close call counted as played', () => {
  const line = (kind: string, v: object): string => `12/08 23:40:01 [PanoramaScript] SBH ${kind} 1/1: ${JSON.stringify(v)}`;
  const d = (n: number, cards: string[], more: object = {}): string =>
    line('draft', { draft: n, ...SOLOMON_DRAFT, cards: cards.map((name) => ({ name, enhanced: name === 'Vampiric Burst' })), ...more });
  const set16 = ['Siphon Bullets', 'Witchmail', 'Vampiric Burst'];
  const log = [
    line('start', { version: '0.5.6' }),
    d(16, set16),
    // the redraw after the button was pressed shows one re-roll fewer: the set keeps the count it opened with
    d(16, set16, { redraw: true, rerolls: 0 }),
    d(17, ['Siphon Bullets', 'Witchmail', 'Leech'], { rerolls: 0 }),
    line('pick', { draft: 17, name: 'Witchmail', slot: 2 }),
    // a set with no pick and no re-roll after it has no known outcome
    d(18, ['Leech', 'Witchmail', 'Colossus'], { round: 6, choice: 1 }),
  ].join('\n');
  const all = choicesOf(parseLog(log), 'console-test.log');
  assert.deepEqual(
    all.map((c) => [c.draft, c.did, c.reads.rerolls, c.version]),
    [
      [16, 're-roll', 1, '0.5.6'],
      [17, 'take Witchmail', 0, '0.5.6'],
    ],
  );
  const p = asPlayed(all, callAs);
  assert.equal(p.choices, 2);
  // draft 16: an earlier build called Vampiric Burst, this build does not; the player re-rolled
  const m = p.moved.find((x) => x.c.draft === 16)!;
  assert.equal(m.a.call, 'take Vampiric Burst');
  assert.notEqual(m.b.call, 'take Vampiric Burst');
  const md = asPlayedMd(p).join('\n');
  assert.match(md, /\| calls as played, of 2 \| \d \| \d \|/);
  assert.match(md, /\| 16 \| Siphon Bullets, Witchmail, Vampiric Burst \(enhanced\) \|.*\| take Vampiric Burst \|.*\| re-roll \|/);
  const one = draftMd(all, 'console-test.log', 16, callAs).join('\n');
  assert.match(one, /The player did: re-roll/);
  assert.match(one, /Wins below Solomon average/);
  assert.ok(!/[!—→·]/.test(md + one));
  // a close call: a pick of either card follows it, the third card does not
  const tie = { ...m.b, call: 'take Witchmail', take: 2, tie: 3, reroll: false };
  assert.equal(callText(tie), 'take Witchmail or Vampiric Burst');
  assert.ok(followed(tie, 'take Witchmail') && followed(tie, 'take Vampiric Burst'));
  assert.ok(!followed(tie, 'take Siphon Bullets') && !followed(tie, 're-roll') && !followed(tie, 'take Vampiric Burst', false));
});
