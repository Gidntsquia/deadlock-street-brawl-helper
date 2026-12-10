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
/** "A 3.49, B 0.10 and C 2.41" */
const scoresText = (c: Call): string => list(c.plates.map((p) => `${p.name}${p.enhanced ? ' (enhanced)' : ''} ${cents(p.score)}`));
const firstText = (c: Call): string => {
  const t = tiedNames(c);
  return t.length > 1 ? `${list(t)} tie for first` : `${t[0] ?? 'no card'} comes first`;
};

/** R7: the heroes in three sentences, below by over 2 SE, within 2 SE and above by over 2 SE, each with its difference and SE. */
export function heroGroups(hs: HeroLine[]): string[] {
  const one = (h: HeroLine): string => `${h.name} ${withSe(h.d, h.se, '')}`;
  const groups: [string, HeroLine[]][] = [
    ['0.5.9 is below 0.5.8 by over 2 SE on', hs.filter((h) => h.below)],
    ['It is within 2 SE on', hs.filter((h) => !h.below && h.d !== null && h.se !== null && h.d <= 2 * h.se)],
    ['It is above by over 2 SE on', hs.filter((h) => h.d !== null && h.se !== null && h.d > 2 * h.se)],
  ];
  return groups.filter(([, xs]) => xs.length).map(([lead, xs]) => `${lead} ${list(xs.map(one))}.`);
}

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

/** R8: the failed checks in words, with their margins; empty when 0.5.9 ships. */
export function failedChecks(y: Yardstick): string[] {
  const s = y.ship;
  const out: string[] = [];
  if (!s.y1.ok)
    out.push(
      s.y1.d === null || s.y1.se === null
        ? 'Y1 could not be measured'
        : `Y1 is ${versus(s.y1.d)} 0.5.8 where it had to be over ${(2 * s.y1.se).toFixed(1)} points above, ${(2 * s.y1.se - s.y1.d).toFixed(1)} points short`,
    );
  if (!s.y2.ok) out.push(s.y2.d === null ? 'Y2 could not be measured' : `Y2 is ${versus(s.y2.d)} 0.5.8 where it could not be below`);
  if (!s.heroes.ok) out.push(`${list(s.heroes.named)} ${s.heroes.named.length === 1 ? 'is' : 'are'} below 0.5.8 by over 2 SE`);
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
      `The older ${big(y.fitMatches)} matches are Fit and the newer ${big(y.testMatches)} are Test, where every row is measured, and nothing from the first Test match on enters 0.5.9's tables.`,
      "0.5.8 is the mod as released, and 0.5.9 keeps its rows and re-roll logic but reads only qualifying players' picks and wins on the hero.",
      'Random puts each card first 1 time in 3.',
      'A set counts as a hit when the kept card is among the cards tied for first at 2 decimals.',
    ],
  });
  out.push({
    title: 'Y1: the kept card first',
    answer: `0.5.9 put the kept card first on ${f1(v059.y1)}% of Test sets and 0.5.8 on ${f1(v058.y1)}%.`,
    lines: [
      `Y1 is the share of the ${big(s.test)} Test sets with a known kept card where the kept card is among the build's first cards.`,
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
          `A Test set is in this sample when each of its cards was offered 50 or more times to qualifying players of the hero on Fit, enhanced copies apart. <!-- covered.sets ${c.sets} -->`,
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
      ? `0.5.9's Y1 is below 0.5.8's by over 2 SE on ${list(below.map((h) => h.name))}.`
      : `None of the ${y.perHero.length} heroes with ${y.minHeroSets} or more Test sets has 0.5.9 below 0.5.8 by over 2 SE.`,
    lines: y.perHero.length
      ? [
          `${y.perHero.length} ${y.perHero.length === 1 ? 'hero had' : 'heroes had'} ${y.minHeroSets} or more Test sets, and each is given with 0.5.9's Y1 minus 0.5.8's in points and its SE. <!-- perHero -->`,
          ...heroGroups(y.perHero),
        ]
      : [`No hero had ${y.minHeroSets} or more Test sets.`],
  });
  out.push({
    title: 'Ship result',
    answer: y.ship.beats
      ? '0.5.9 passed all three checks, so it is built as version 0.5.9.'
      : `0.5.9 failed ${fails.length} of the three checks, so the version stays 0.5.8.`,
    lines: [
      'To ship, 0.5.9 had to put the kept card first more often than 0.5.8 by over 2 SE, keep Y2 at least level with 0.5.8 and have no hero named on the screen before.',
      `On Y1, 0.5.9 is ${versus(y.ship.y1.d)} 0.5.8 with an SE of ${f1(y.ship.y1.se)}, so this check ${y.ship.y1.ok ? 'passed' : 'failed'}. <!-- ship.y1 -->`,
      `On Y2, 0.5.9 is ${versus(y.ship.y2.d)} 0.5.8, so this check ${y.ship.y2.ok ? 'passed' : 'failed'}. <!-- ship.y2 -->`,
      `${y.ship.heroes.named.length ? `${list(y.ship.heroes.named)} ${y.ship.heroes.named.length === 1 ? 'was' : 'were'} named` : 'No hero was named'}, so this check ${y.ship.heroes.ok ? 'passed' : 'failed'}. <!-- ship.heroes -->`,
      ...(fails.length ? [`In short, ${fails.join(', and ')}.`] : []),
    ],
  });
  const cv = y.coverage;
  const pr = (n: number): string => `${big(n)} ${n === 1 ? 'row' : 'rows'}`;
  out.push({
    title: 'What 0.5.9 has a rate for',
    answer: `0.5.9 has a pick rate for ${cv.cardsRated} of the ${big(cv.cards)} hero-cards offered to qualifying players on Fit and a win rate for ${big(cv.itemsRated)} of the ${big(cv.items)} hero-items qualifying players picked.`,
    lines: [
      'A pick rate needs 50 offers of the card to qualifying players of the hero, and a win rate needs 50 picks, and every row without one gives 0.',
      // the drafts window starts 2026-11-29 00:00 ET (FROM in scripts/train/drafts-fetch.ts)
      `Pick rates count the ${big(cv.fitSets)} sets of ${big(cv.fitPlayers)} qualifying players in the Fit replays, and the other tables and the model count the picks of ${big(cv.metaPlayers)} qualifying players in every Street Brawl match from 29 November up to the first Test match. <!-- coverage.metaPlayers -->`,
      `The enemy, pair and enhanced tables have ${pr(cv.vsRated)}, ${pr(cv.pairsRated)} and ${pr(cv.enhancedRated)} with 50 picks.`,
      `Of the ${big(y.testCards.all)} cards offered on Test sets, ${share(y.testCards.rated, y.testCards.all)} had a pick rate on the hero.`,
      cv.modelHeroes.length
        ? `The build-fit model was retrained for the ${cv.modelHeroes.length} heroes with 50 or more qualifying winners: ${list(cv.modelHeroes.map(names.hero))}.`
        : 'No hero had 50 qualifying winners, so 0.5.9 has no build-fit model.',
      `0.5.9 is scored by a copy of 0.5.8's call, which gave 0.5.8's exact call on ${y.port.sets - y.port.mismatches} of ${y.port.sets} Test sets when fed 0.5.8's data. <!-- port.mismatches ${y.port.mismatches} -->`,
    ],
  });
  // re-rolls on Test against the players, and the user's own logged picks against each build
  const rr = (k: '0.5.8' | '0.5.9'): string => {
    const r = y.reroll[k];
    const yes = r.callYesRerolled + r.callYesKept;
    return `${k} called a re-roll on ${big(yes)} of ${big(r.sets)} Test sets with a re-roll left, and the players rerolled ${share(r.callYesRerolled, yes)} of those and ${share(r.callNoRerolled, r.callNoRerolled + r.callNoKept)} of the rest.`;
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
      'You saw the call of the build you were running, so the counts for 0.5.7 and 0.5.8 partly show how often you followed it, and you never saw 0.5.9.',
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
    lines.push(
      `In draft ${n} you were ${names.hero(ch.reads.hero)}, offered ${list(cards)}, and ${ch.did === 're-roll' ? 'rerolled' : ch.did.startsWith('take ') ? `took ${ch.did.slice(5)}` : 'made no pick the log shows'}.`,
    );
    lines.push(a ? `Under 0.5.8 the scores are ${scoresText(a)}, so ${firstText(a)}, and 0.5.8 ${callText(a)}.` : `0.5.8 ${callText(a)}.`);
    lines.push(b ? `Under 0.5.9 the scores are ${scoresText(b)}, so ${firstText(b)}, and 0.5.9 ${callText(b)}.` : '0.5.9 could not score this draft.');
    firsts.push(`draft ${n} ${a ? tiedNames(a)[0] : 'nothing'} under 0.5.8 and ${b ? tiedNames(b)[0] : 'nothing'} under 0.5.9`);
  }
  out.push({
    title: 'Drafts 1 and 8',
    answer: firsts.length ? `The first cards are ${firsts.join(', and ')}.` : `Drafts 1 and 8 of ${PLAN_DRAFTS.log} are not among the saved logs.`,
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
