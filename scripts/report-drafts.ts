// REPORT.md section `High-elo drafts` (plan R13, R15, R16 and the extras): what npm run yardstick wrote to
// data/yardstick.json, drafts 1 and 8 of the 12-09 log under 0.5.8 beside the two card pairs, and the user's own logged
// picks against each scorer. No account id is read or printed here.
import type { Call } from '../src/draft/core.ts';
import { buildName, type CallAs, type Choice } from './report-057.ts';
import { POOL_UNDER, shareFirst, shareOf, type Yardstick } from './train/yardstick.ts';

/** The log and drafts the plan names (R16). */
export const PLAN_DRAFTS = { log: 'console-2026-12-09-1031.log', drafts: [1, 8] };

export interface Names {
  hero: (id: number) => string;
  itemId: (name: string) => number | null;
}

const pct = (x: number, n: number): string => (n ? `${((100 * x) / n).toFixed(1)}%` : 'none');
const num = (x: number | null, d = 1): string => (x === null ? 'none' : x.toFixed(d));
const cell = (s: string): string => s.replace(/\|/g, '/').replace(/\n/g, ' ');
const first = (c: Call): string | null => {
  const p = c.take
    ? c.plates[c.take - 1]
    : [...c.plates].filter((x) => x.score !== null).sort((a, b) => (b.score as number) - (a.score as number) || a.slot - b.slot)[0];
  return p?.name ?? null;
};

/** A card's high-elo pick share as the report prints it: the share and the Fit offers it rests on. */
export function shareText(y: Yardstick, hero: number, id: number | null): string {
  if (id === null) return 'no item';
  const own = y.shares.hero[String(hero)]?.[String(id)];
  const all = y.shares.pooled[String(id)];
  const v = shareOf(y.shares, hero, id);
  if (v === null) return 'not offered on Fit';
  const pooled = !own || own[1] < POOL_UNDER;
  const [k, n] = pooled ? all : own;
  return `${(100 * v).toFixed(0)}% (${k} of ${n}${pooled ? ', all heroes' : ''})`;
}

export function highEloMd(y: Yardstick | null, saved: Choice[], as: CallAs, names: Names): string[] {
  if (!y) return ['No data/yardstick.json yet: run `npm run drafts:fetch`, then `npm run yardstick`.'];
  const p = y.players;
  const s = y.sets;
  const secs = y.tickAssumed ? `seconds (${y.tickRate} ticks/s assumed)` : `seconds (${y.tickRate} ticks/s from the replay)`;
  const out = [
    `Drafts read from the replays of ${y.matches} Street Brawl matches of 2026-11-29 to 12-06 ET with the most qualifying players (npm run yardstick at ${y.made}). A player is high elo with a badge of 70 or more, or a Street Brawl win rate of 55% or more over 100 games or more; he qualifies in a match when he also has 10 or more earlier matches on that hero. Fit is the older ${y.fitMatches} matches by id, Test the newer ${y.testMatches}.`,
    '',
    '| players by mark | player slots in the matches | players |',
    '| --- | --- | --- |',
    `| badge 70 or more, win rate under the mark | ${p.badge} | ${p.accounts.badge} |`,
    `| win rate 55% or more over 100 games, badge under 70 | ${p.wr} | ${p.accounts.wr} |`,
    `| both marks | ${p.both} | ${p.accounts.both} |`,
    `| no mark | ${p.slots - p.badge - p.wr - p.both} | ${p.accounts.all - p.accounts.badge - p.accounts.wr - p.accounts.both} |`,
    `| qualifying (a mark and 10 earlier matches on the hero) | ${p.qualifying} | ${p.accounts.qualifying ?? ''} |`,
    '',
    `Sets offered to qualifying players: ${s.all}. Kept card known: ${s.keptKnown} (${pct(s.keptKnown, s.all)}). Rerolled: ${s.rerolled} (${pct(s.rerolled, s.all)}). Re-roll marks unknown (a round with more than two re-rolls): ${s.unknown} (${pct(s.unknown, s.all)}). Closed on the same tick as sets of two or more other players (likely the round closing them, not a pick): ${s.sharedClose} (${pct(s.sharedClose, s.all)}).`,
    '',
    "Y1: share of Test sets where the scorer puts the kept card first, scored with the player's hero, enemies and items owned at that set. Y2: match win rate of the Test sets where the kept card is the scorer's first card, minus that of the other Test sets, in points. Random counts each card as first by 1 in the number of cards. Each number has its match-cluster bootstrap SE (200 resamples).",
    '',
    '| scorer | Y1 (%) | SE | Y2 (points) | SE | Test sets |',
    '| --- | --- | --- | --- | --- | --- |',
    ...y.table.map((r) => `| ${r.name} | ${num(r.y1)} | ${num(r.y1se)} | ${num(r.y2)} | ${num(r.y2se)} | ${r.sets} |`),
    '',
    `Test sets with a known kept card that 0.5.8 could not score (a card with no item in the data): ${y.unread}; they are left out of all three rows.`,
    '',
  ];
  if (y.heroes.length) {
    out.push('Y1 per hero with 200 or more Test sets:', '', '| hero | Test sets | random | 0.5.8 | high-elo pick share |', '| --- | --- | --- | --- | --- |');
    for (const h of y.heroes) out.push(`| ${names.hero(h.hero)} | ${h.sets} | ${num(h.random)} | ${num(h.v058)} | ${num(h.share)} |`);
  } else out.push('No hero has 200 or more Test sets.');
  const rr = y.reroll;
  out.push(
    '',
    `Re-roll agreement: Test sets of qualifying players with a re-roll left and known re-roll marks, ${rr.sets}. 0.5.8 called a re-roll on ${rr.callYesRerolled + rr.callYesKept}; the player rerolled ${rr.callYesRerolled} of those (${pct(rr.callYesRerolled, rr.callYesRerolled + rr.callYesKept)}). The player rerolled ${rr.callYesRerolled + rr.callNoRerolled} sets; 0.5.8 had called a re-roll on ${rr.callYesRerolled} of them (${pct(rr.callYesRerolled, rr.callYesRerolled + rr.callNoRerolled)}). Share of these Test sets where a re-roll call met a rerolled set: ${pct(rr.callYesRerolled, rr.sets)}.`,
    '',
    '| 0.5.8 call | player rerolled | player kept a card |',
    '| --- | --- | --- |',
    `| re-roll | ${rr.callYesRerolled} | ${rr.callYesKept} |`,
    `| take a card | ${rr.callNoRerolled} | ${rr.callNoKept} |`,
    '',
    `Median time to pick per round, sets of qualifying players with a known kept card (from the set's first tick on screen to its last). Choice 1 of a round mostly shows no cards in the replay, so these are choices 2 and 3.`,
    '',
    `| round | sets | ${secs} |`,
    '| --- | --- | --- |',
    ...y.medians.map((m) => `| ${m.round} | ${m.sets} | ${num(m.seconds)} |`),
    '',
    `Purchase time of each kept card against the tick its set closed, within matches: ${y.tickFitted.ticksPerSecond === null ? 'no fit' : `${y.tickFitted.ticksPerSecond.toFixed(2)} ticks a second`} over ${y.tickFitted.n} kept cards.`,
    '',
    '### Spirit Burn and Greater Expansion, Mystic Expansion and Extra Spirit',
    '',
    'Sets of the fetched matches (Fit and Test) offering both cards.',
    '',
    '| cards | players | sets | kept first card | kept second card | kept the third | rerolled | kept unknown |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...y.pairs.map((c) =>
      c.sets
        ? `| ${c.cards[0]} and ${c.cards[1]} | ${c.who} | ${c.sets} | ${c.cards[0]} ${c.kept[0]} | ${c.cards[1]} ${c.kept[1]} | ${c.other} | ${c.rerolled} | ${c.unknown} |`
        : `| ${c.cards[0]} and ${c.cards[1]} | ${c.who} | none in the sample | | | | | |`,
    ),
    '',
    ...(y.cards?.length
      ? [
          'How often the replays show each of these cards to qualifying players, against how many of them bought it. Choice 1 of a round mostly shows no cards in the replay, so a card the game deals mostly as round 1 choice 1 is seldom seen offered even when many players buy it.',
          '',
          '| card | sets showing it | of them round 1 choice 1 | qualifying players who bought it | of them Solomon |',
          '| --- | --- | --- | --- | --- |',
          ...y.cards.map((c) => `| ${c.card} | ${c.offered} | ${c.round1choice1} | ${c.bought} | ${c.boughtSolomon} |`),
          '',
        ]
      : []),
    `### Drafts ${PLAN_DRAFTS.drafts.join(' and ')} of ${PLAN_DRAFTS.log} under 0.5.8`,
    '',
  );
  for (const n of PLAN_DRAFTS.drafts) {
    const c = saved.find((x) => x.log === PLAN_DRAFTS.log && x.draft === n);
    if (!c) {
      out.push(`Draft ${n} of ${PLAN_DRAFTS.log} is not among the saved logs.`, '');
      continue;
    }
    const call = as(c.reads, 8);
    const hero = c.reads.hero;
    out.push(
      `Draft ${n}: ${names.hero(hero)}, round ${c.reads.round}, choice ${c.reads.choice}. The user did: ${c.did}.`,
      '',
      '| card | 0.5.8 score | high-elo pick share on this hero (kept of offered on Fit) |',
      '| --- | --- | --- |',
    );
    c.reads.cards.forEach((card, k) => {
      const score = call?.plates[k]?.score;
      out.push(
        `| ${cell(card.name + (card.enhanced ? ' (enhanced)' : ''))} | ${score === null || score === undefined ? '?' : score.toFixed(2)} | ${shareText(y, hero, names.itemId(card.name))} |`,
      );
    });
    out.push('', `0.5.8 calls: ${call ? cell(call.call) : 'no data for this hero'}.`, '');
  }
  // the user's own picks: takes only, as no pick share calls a re-roll
  const takes = saved.filter((c) => c.did.startsWith('take '));
  const tally = { random: 0, 7: 0, 8: 0, share: 0, n: 0 };
  for (const c of takes) {
    const a = as(c.reads, 7);
    const b = as(c.reads, 8);
    if (!a || !b || a.call === 'none' || b.call === 'none') continue;
    const took = c.did.slice(5);
    tally.n++;
    tally.random += 1 / c.reads.cards.length;
    if (first(a) === took) tally[7]++;
    if (first(b) === took) tally[8]++;
    const ids = c.reads.cards.map((x) => ({ id: names.itemId(x.name) ?? -1, name: x.name }));
    const top = shareFirst(y.shares, c.reads.hero, ids);
    if (top !== null && ids.find((x) => x.id === top)?.name === took) tally.share++;
  }
  out.push(
    '',
    "### The user's logged picks against each scorer",
    '',
    `Every card the user took in the saved logs (re-rolls left out), and how often each scorer puts that card first. The user saw the call of the build he was running while he picked, so the two builds' shares partly measure how often he followed that call; he never saw the high-elo pick share.`,
    '',
    `| scorer | puts the user's card first, of ${tally.n} |`,
    '| --- | --- |',
    `| random | ${tally.random.toFixed(1)} (${pct(tally.random, tally.n)}) |`,
    `| ${buildName(7)} | ${tally[7]} (${pct(tally[7], tally.n)}) |`,
    `| ${buildName(8)} | ${tally[8]} (${pct(tally[8], tally.n)}) |`,
    `| high-elo pick share | ${tally.share} (${pct(tally.share, tally.n)}) |`,
  );
  return out;
}
