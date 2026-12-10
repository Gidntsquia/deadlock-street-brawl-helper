// The High-elo drafts screens: 0.5.9 (from qualifying high-elo players only) against 0.5.8 and random, as npm run
// yardstick wrote them to data/yardstick.json, in the screens format of docs/report-style.md (claude-config), to
// report/high-elo-drafts.md and one heading level lower as REPORT.md's section. Drafts 1 and 8 of the 12-09 log come
// last. No account id is read or printed here.
import type { Call, Reads } from '../src/draft/core.ts';
import { buildName, type CallAs, type Choice } from './report-057.ts';
import type { HeroLine, Row, Sample, Yardstick } from './train/yardstick.ts';

/** The log and drafts the plan names (R18). */
export const PLAN_DRAFTS = { log: 'console-2026-12-09-1031.log', drafts: [1, 8] };
/** R15. */
export const MAX_HIGH_ELO_SCREENS = 10;

export interface Names {
  hero: (id: number) => string;
  itemId: (name: string) => number | null;
}

/** One screen: its title, its one-sentence Answer, and its lines, each a full sentence (an HTML comment may follow). */
export interface Screen {
  title: string;
  answer: string;
  lines: string[];
}

const f1 = (x: number | null): string => (x === null ? 'none' : x.toFixed(1));
const share = (x: number, n: number): string => (n ? `${((100 * x) / n).toFixed(1)}%` : 'none');
const big = (n: number): string => n.toLocaleString('en-US');
/** A difference in points, in words, with no minus sign: "4.2 points above", "1.0 point below". */
export function versus(d: number | null): string {
  if (d === null) return 'not measurable against';
  const v = Math.abs(d).toFixed(1);
  if (v === '0.0') return 'level with';
  return `${v} ${v === '1.0' ? 'point' : 'points'} ${d > 0 ? 'above' : 'below'}`;
}
/** "x% (SE y)", a negative value as "minus x". */
export const withSe = (x: number | null, se: number | null, unit = '%'): string =>
  x === null ? 'none' : `${x < 0 && x.toFixed(1) !== '-0.0' ? 'minus ' : ''}${Math.abs(x).toFixed(1)}${unit} (SE ${f1(se)})`;
const list = (xs: string[]): string => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
/** The names of the cards tied for a call's first card at 2 decimals, the first card first (R6). */
export function tiedNames(c: Call): string[] {
  const first = c.take
    ? c.plates[c.take - 1]
    : [...c.plates].filter((x) => x.score !== null).sort((a, b) => (b.score as number) - (a.score as number) || a.slot - b.slot)[0];
  if (!first) return [];
  if (first.score === null) return [first.name];
  const top = Math.round(first.score * 100);
  return [first.name, ...c.plates.filter((p) => p !== first && p.score !== null && Math.round(p.score * 100) === top).map((p) => p.name)];
}
const callText = (c: Call | null): string =>
  !c ? 'had no data for the hero' : c.reroll ? 'called a re-roll' : c.take ? `called take ${c.plates[c.take - 1].name}` : 'called nothing';
const cents = (x: number | null): string => (x === null ? 'unread' : x.toFixed(2));
/** "3.49, 0.10 and 2.41", in the order the cards were offered */
const scoresText = (c: Call): string => list(c.plates.map((p) => cents(p.score)));
const firstText = (c: Call): string => {
  const t = tiedNames(c);
  return t.length > 1 ? `${list(t)} tie for first` : `${t[0] ?? 'no card'} comes first`;
};

/** R7: the heroes in up to four sentences (below by over 2 SE, below within 2 SE, above or level within 2 SE, above by over
 * 2 SE), each hero with how many points 0.5.9's Y1 is from 0.5.8's and its SE in brackets, so that 24 heroes fit one phone
 * screen; a hero without a number is left out. */
export function heroGroups(hs: HeroLine[]): string[] {
  const known = hs.filter((h): h is HeroLine & { d: number; se: number } => h.d !== null && h.se !== null);
  const one = (h: { name: string; d: number; se: number }): string => `${h.name} ${f1(Math.abs(h.d))} (${f1(h.se)})`;
  const under = (h: { d: number }): boolean => h.d < 0 && f1(-h.d) !== '0.0';
  const groups: [string, { name: string; d: number; se: number }[]][] = [
    ['0.5.9 is below 0.5.8 by over 2 SE on', known.filter((h) => h.below)],
    ['It is below within 2 SE on', known.filter((h) => !h.below && under(h))],
    ['It is above or level within 2 SE on', known.filter((h) => !under(h) && h.d <= 2 * h.se)],
    ['It is above by over 2 SE on', known.filter((h) => h.d > 2 * h.se)],
  ];
  return groups.filter(([, xs]) => xs.length).map(([lead, xs]) => `${lead} ${list(xs.map(one))}.`);
}

/** More heroes than this below 0.5.8 are counted, not named, in an Answer and in the ship check; the hero screen's lines name them all. */
const NAMED = 4;

/** 0.5.9's call on a logged draft (scripts/train/score059.ts); null without the qualifying tables or for an unknown hero. */
export type Call059 = (reads: Reads) => Call | null;

const rowsLine = (rs: Row[], key: 'y1' | 'ec' | 'y2', unit = '%'): string => {
  const [rnd, a, b] = rs;
  const se = (r: Row): string => withSe(r[key], r[`${key}se`], unit);
  return `Random has ${se(rnd)}, 0.5.8 has ${se(a)} and 0.5.9 has ${se(b)}.`;
};
const diffLine = (s: Pick<Sample, 'diff'>, key: 'y1' | 'ec' | 'y2'): string => {
  const d = s.diff[key];
  const se = s.diff[`${key}se`];
  return `0.5.9 is ${versus(d)} 0.5.8 (SE ${f1(se)}). <!-- diff.${key}, diff.${key}se -->`;
};

/** R8: the checks 0.5.9 passed, as sentences without the full stop. */
export function passedChecks(y: Yardstick): string[] {
  const s = y.ship;
  const out: string[] = [];
  if (s.y1.ok) out.push(`On Y1, 0.5.9 is ${versus(s.y1.d)} 0.5.8, over 2 SE of ${f1(s.y1.se)}, so this check passed`);
  if (s.y2.ok) out.push(`On Y2, 0.5.9 is ${versus(s.y2.d)} 0.5.8, so this check passed`);
  if (s.heroes.ok) out.push('No hero is below 0.5.8 by over 2 SE, so this check passed');
  return out;
}

/** R8: the failed checks in words, each with what it missed by, as sentences without the full stop; empty when 0.5.9 ships. */
export function failedChecks(y: Yardstick): string[] {
  const s = y.ship;
  const out: string[] = [];
  const pts = (x: number): string => `${x.toFixed(1)} ${x.toFixed(1) === '1.0' ? 'point' : 'points'}`;
  if (!s.y1.ok)
    out.push(
      s.y1.d === null || s.y1.se === null
        ? 'On Y1, 0.5.9 could not be measured, so this check failed'
        : `On Y1, 0.5.9 is ${versus(s.y1.d)} 0.5.8 where it had to be over ${pts(2 * s.y1.se)} above, so this check failed by ${pts(2 * s.y1.se - s.y1.d)}`,
    );
  if (!s.y2.ok)
    out.push(
      s.y2.d === null
        ? 'On Y2, 0.5.9 could not be measured, so this check failed'
        : `On Y2, 0.5.9 is ${versus(s.y2.d)} 0.5.8 where it could not be below, so this check failed by ${pts(-s.y2.d)}`,
    );
  if (!s.heroes.ok)
    out.push(
      s.heroes.named.length > NAMED
        ? `${s.heroes.named.length} of the ${y.perHero.length} heroes with ${y.minHeroSets} or more Test sets are below 0.5.8 by over 2 SE, so this check failed`
        : `${list(s.heroes.named)} ${s.heroes.named.length === 1 ? 'is' : 'are'} below 0.5.8 by over 2 SE, so this check failed`,
    );
  return out;
}

/** The screens; the first is the title screen. */
export function highEloScreens(y: Yardstick | null, saved: Choice[], as: CallAs, as059: Call059, names: Names): Screen[] {
  if (!y)
    return [
      {
        title: 'No drafts read yet',
        answer: 'No high-elo drafts have been scored yet, so this part has no numbers.',
        lines: ['Run `npm run drafts:read`, `npm run qualifying` and then `npm run yardstick` to score them.'],
      },
    ];
  const [, v058, v059] = y.rows as [Row, Row, Row];
  const d = y.diff;
  const s = y.sets;
  const fails = failedChecks(y);
  const out: Screen[] = [];
  out.push({
    title: '0.5.9 from high-elo players only, against 0.5.8',
    answer: y.ship.beats
      ? `0.5.9 ships: it put the kept card first on ${f1(v059.y1)}% of Test sets, ${versus(d.y1)} 0.5.8 at ${f1(v058.y1)}%.`
      : `0.5.9 does not ship and the mod stays at 0.5.8, because 0.5.9 put the kept card first on ${f1(v059.y1)}% of Test sets against ${f1(v058.y1)}% for 0.5.8.`,
    lines: [
      `These numbers come from the replays of ${big(y.matches)} Street Brawl matches with the most high-elo players. <!-- src: data/yardstick.json (npm run yardstick at ${y.made}) -->`,
      'A player qualifies with a badge of 70 or more or a win rate of 55% or more over 100 games, once he has 10 earlier matches on his hero.',
      `The older ${big(y.fitMatches)} matches are Fit and the newer ${big(y.testMatches)} are Test, and no table 0.5.9 reads holds a Test match.`,
      "0.5.9 keeps 0.5.8's rows and re-roll logic but reads only qualifying players' picks and wins on the hero.",
    ],
  });
  out.push({
    title: 'Y1: the kept card first',
    answer: `0.5.9 put the kept card first on ${f1(v059.y1)}% of Test sets and 0.5.8 on ${f1(v058.y1)}%.`,
    lines: [
      `Y1 is the share of the ${big(s.test)} Test sets with a known kept card where the kept card is first or tied for first at 2 decimals.`,
      'Random puts each card first 1 time in 3.',
      rowsLine(y.rows, 'y1'),
      diffLine(y, 'y1'),
      `Two or three cards tied for first on ${big(v059.tied)} Test sets under 0.5.9 and on ${big(v058.tied)} under 0.5.8. <!-- rows[].tied -->`,
      `Each SE comes from 200 resamples of whole Test matches, and ${y.unread ? `${y.unread} Test sets that a build could not read are left out of every row` : 'both builds could read every Test set'}.`,
    ],
  });
  out.push({
    title: 'Either card',
    answer: `Counting a close second card too, 0.5.9 matched the kept card on ${f1(v059.ec)}% of Test sets and 0.5.8 on ${f1(v058.ec)}%.`,
    lines: [
      "A set also counts when the kept card is the build's second card, which it names within 0.10 of the first when it calls no re-roll.",
      `0.5.8 names a second card on ${big(v058.twoCard)} Test sets and 0.5.9 on ${big(v059.twoCard)}.`,
      rowsLine(y.rows, 'ec'),
      diffLine(y, 'ec'),
    ],
  });
  out.push({
    title: 'Y2: agreeing and winning',
    answer: `Players won ${versus(v059.y2)} the rest when they kept 0.5.9's first card, and ${versus(v058.y2)} when they kept 0.5.8's.`,
    lines: [
      'Y2 is the win rate of Test sets where Y1 hits, minus the win rate of the other Test sets, in points.',
      'Random draws its first card with a fixed seed.',
      rowsLine(y.rows, 'y2', ' points'),
      diffLine(y, 'y2'),
    ],
  });
  const c = y.covered;
  const [cr, ca, cb] = c.rows as [Row, Row, Row];
  out.push({
    title: 'The well-covered sample',
    answer: c.sets
      ? `On the ${big(c.sets)} Test sets where each card had 50 or more Fit offers, 0.5.9 put the kept card first on ${f1(cb.y1)}% and 0.5.8 on ${f1(ca.y1)}%.`
      : 'No Test set had 50 or more Fit offers on every card, so the well-covered sample is empty.',
    lines: c.sets
      ? [
          `Offers count on the hero, enhanced copies apart. <!-- covered.sets ${c.sets} -->`,
          `For Y1, ${rowsLine(c.rows, 'y1').replace(/^R/, 'r')}`,
          `For either card, ${rowsLine(c.rows, 'ec').replace(/^R/, 'r')}`,
          `For Y2, ${rowsLine(c.rows, 'y2', ' points').replace(/^R/, 'r')}`,
          `0.5.9 minus 0.5.8 is ${withSe(c.diff.y1, c.diff.y1se, ' points')} on Y1, ${withSe(c.diff.ec, c.diff.ecse, ' points')} on either card and ${withSe(c.diff.y2, c.diff.y2se, ' points')} on Y2. <!-- covered.diff; random ${f1(cr.y1)} -->`,
        ]
      : [`Only ${y.testCards.rated} of the ${big(y.testCards.all)} cards offered on Test sets had 50 or more Fit offers on the hero.`],
  });
  const below = y.perHero.filter((h) => h.below);
  out.push({
    title: 'Heroes where 0.5.9 is below 0.5.8',
    answer: below.length
      ? below.length > NAMED
        ? `0.5.9's Y1 is below 0.5.8's by over 2 SE on ${below.length} of the ${y.perHero.length} heroes with ${y.minHeroSets} or more Test sets.`
        : `0.5.9's Y1 is below 0.5.8's by over 2 SE on ${list(below.map((h) => h.name))}, ${below.length} of the ${y.perHero.length} heroes with ${y.minHeroSets} or more Test sets.`
      : `None of the ${y.perHero.length} heroes with ${y.minHeroSets} or more Test sets has 0.5.9 below 0.5.8 by over 2 SE.`,
    lines: y.perHero.length
      ? [
          `Each number is the points between 0.5.9's Y1 and 0.5.8's, with its SE in brackets. <!-- perHero: d = 0.5.9 minus 0.5.8; ${y.perHero.length} heroes with ${y.minHeroSets}+ Test sets -->`,
          ...heroGroups(y.perHero),
        ]
      : [`No hero had ${y.minHeroSets} or more Test sets.`],
  });
  out.push({
    title: 'Ship result',
    answer: y.ship.beats
      ? '0.5.9 passed all three checks, so it is built as version 0.5.9.'
      : `0.5.9 failed ${fails.length === 3 ? 'all three' : `${['', 'one', 'two'][fails.length]} of the three`} checks, so the version stays 0.5.8.`,
    lines: [
      '0.5.9 ships only if it passes all three checks.',
      ...fails.map((x) => `${x}. <!-- ship -->`),
      ...passedChecks(y).map((x) => `${x}. <!-- ship -->`),
      `0.5.9's scorer is a copy of 0.5.8's call, and fed 0.5.8's data it gave 0.5.8's exact call on ${big(y.port.sets - y.port.mismatches)} of ${big(y.port.sets)} Test sets. <!-- port.mismatches ${y.port.mismatches} -->`,
    ],
  });
  const cv = y.coverage;
  out.push({
    title: 'What 0.5.9 has a rate for',
    answer: `0.5.9 has a pick rate for ${big(cv.cardsRated)} of ${big(cv.cards)} hero-cards and a win rate for ${big(cv.itemsRated)} of ${big(cv.items)} hero-items.`,
    lines: [
      'A pick rate needs 50 offers and a win rate 50 picks on the hero, and a row without one gives 0.',
      `Pick rates count ${big(cv.fitSets)} Fit replay sets of ${big(cv.fitPlayers)} qualifying players.`,
      // the drafts window starts 2026-11-29 00:00 ET (FROM in scripts/train/drafts-fetch.ts)
      cv.modelHeroes.length
        ? `The other tables and the build-fit model, retrained for the ${cv.modelHeroes.length} heroes with 50 or more qualifying winners, count ${big(cv.metaPlayers)} qualifying players in every match from 29 November to the first Test match. <!-- coverage.metaPlayers; modelHeroes: ${list(cv.modelHeroes.map(names.hero))} -->`
        : `The other tables count ${big(cv.metaPlayers)} qualifying players in every match from 29 November to the first Test match, and no hero had 50 qualifying winners for a build-fit model. <!-- coverage.metaPlayers -->`,
      `The enemy, pair and enhanced tables have ${big(cv.vsRated)}, ${big(cv.pairsRated)} and ${big(cv.enhancedRated)} rows with 50 picks.`,
      `${share(y.testCards.rated, y.testCards.all)} of the ${big(y.testCards.all)} cards offered on Test sets had a pick rate.`,
    ],
  });
  // re-rolls on Test against the players, and the user's own logged picks against each build
  const rr = (k: '0.5.8' | '0.5.9'): string => {
    const r = y.reroll[k];
    const yes = r.callYesRerolled + r.callYesKept;
    return `${k} called a re-roll on ${big(yes)} of ${big(r.sets)} Test sets with one left, and players rerolled ${share(r.callYesRerolled, yes)} of those and ${share(r.callNoRerolled, r.callNoRerolled + r.callNoKept)} of the rest.`;
  };
  const takes = { n: 0, random: 0, 7: 0, 8: 0, 9: 0 };
  const rerolls = { n: 0, 7: 0, 8: 0, 9: 0 };
  for (const ch of saved) {
    const a = as(ch.reads, 7);
    const b = as(ch.reads, 8);
    const n = as059(ch.reads);
    if (!a || !b) continue;
    if (ch.did === 're-roll') {
      rerolls.n++;
      if (a.reroll) rerolls[7]++;
      if (b.reroll) rerolls[8]++;
      if (n?.reroll) rerolls[9]++;
      continue;
    }
    if (!ch.did.startsWith('take ')) continue;
    const took = ch.did.slice(5);
    takes.n++;
    takes.random += 1 / ch.reads.cards.length;
    if (tiedNames(a).includes(took)) takes[7]++;
    if (tiedNames(b).includes(took)) takes[8]++;
    if (n && tiedNames(n).includes(took)) takes[9]++;
  }
  out.push({
    title: 'Re-rolls and your picks',
    answer: `Of your ${takes.n} logged takes, ${buildName(8)} put your card first on ${takes[8]}, ${buildName(7)} on ${takes[7]} and 0.5.9 on ${takes[9]}.`,
    lines: [
      rr('0.5.8'),
      rr('0.5.9'),
      `Random would put your card first on ${takes.random.toFixed(1)} of your takes. <!-- src: logs/console-*.log and plans/${PLAN_DRAFTS.log} -->`,
      'You saw the call of the build you ran, so the counts for 0.5.7 and 0.5.8 partly show how often you followed it.',
      `You rerolled ${rerolls.n} ${rerolls.n === 1 ? 'time' : 'times'}, and ${buildName(7)} had called a re-roll on ${rerolls[7]} of them, ${buildName(8)} on ${rerolls[8]} and 0.5.9 on ${rerolls[9]}.`,
    ],
  });
  // R13, last: drafts 1 and 8 of the 12-09 log, each card's score under both builds and each build's first card
  const lines: string[] = [];
  const firsts: string[] = [];
  for (const n of PLAN_DRAFTS.drafts) {
    const ch = saved.find((x) => x.log === PLAN_DRAFTS.log && x.draft === n);
    if (!ch) {
      lines.push(`Draft ${n} of ${PLAN_DRAFTS.log} is not among the saved logs.`);
      continue;
    }
    const a = as(ch.reads, 8);
    const b = as059(ch.reads);
    const cards = ch.reads.cards.map((x) => x.name + (x.enhanced ? ' (enhanced)' : ''));
    // a tie or a re-roll call is said; otherwise the first card is the one the Answer names
    const tail = (c: Call): string => (c.reroll ? ', and it calls a re-roll' : tiedNames(c).length > 1 ? `, so ${firstText(c)}` : '');
    lines.push(
      `In draft ${n} you were ${names.hero(ch.reads.hero)} and ${ch.did === 're-roll' ? 'rerolled' : ch.did.startsWith('take ') ? `took ${ch.did.slice(5)}` : 'made no pick the log shows'}.`,
    );
    lines.push(a ? `0.5.8 gives ${list(cards.map((x, i) => `${x} ${cents(a.plates[i]?.score ?? null)}`))}${tail(a)}.` : `0.5.8 ${callText(a)}.`);
    lines.push(b ? `0.5.9 gives them ${scoresText(b)}${tail(b)}.` : '0.5.9 could not score this draft.');
    const fa = a ? (tiedNames(a)[0] ?? 'no card') : 'no card';
    const fb = b ? (tiedNames(b)[0] ?? 'no card') : 'no card';
    firsts.push(fa === fb ? `in draft ${n} both put ${fa} first` : `in draft ${n}, 0.5.8 puts ${fa} first and 0.5.9 ${fb}`);
  }
  out.push({
    title: 'Drafts 1 and 8',
    answer: firsts.length ? `${firsts.join(', and ').replace(/^i/, 'I')}.` : `Drafts 1 and 8 of ${PLAN_DRAFTS.log} are not among the saved logs.`,
    lines,
  });
  return out;
}

/** The screens as Markdown: the title line `# High-elo drafts — <date> — <title>`, each other screen a heading one level lower. */
export function screensMd(sc: Screen[], date: string, level = 1): string[] {
  const h = (n: number): string => '#'.repeat(n);
  const body = (s: Screen): string[] => [`**Answer:** ${s.answer}`, '', ...s.lines.flatMap((l) => [l, ''])];
  const [t, ...rest] = sc;
  return [`${h(level)} High-elo drafts — ${date} — ${t.title}`, '', ...body(t), ...rest.flatMap((s) => [`${h(level + 1)} ${s.title}`, '', ...body(s)])];
}
