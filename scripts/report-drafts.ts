// The High-elo drafts screens: 0.5.9 (the scorer fitted on the Fit drafts to predict the kept card) against the per-card
// fit, 0.5.8 and random, with the verdict solid or not solid, as npm run yardstick wrote them to data/yardstick.json, in the screens format of docs/report-style.md (claude-config), to
// report/high-elo-drafts.md and one heading level lower as REPORT.md's section. Drafts 1 and 8 of the 12-09 log come
// last. No account id is read or printed here.
import type { Call, Reads } from '../src/draft/core.ts';
import { buildName, type CallAs, type Choice } from './report-057.ts';
import type { HeroLine, Row, Yardstick } from './train/yardstick.ts';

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
/** A weight in words: "0.42", "minus 0.42". */
const withSe0 = (x: number): string => `${x < 0 ? 'minus ' : ''}${Math.abs(x).toFixed(2)}`;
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
const cents = (x: number | null): string => (x === null ? 'unread' : withSe0(x));
/** "3.49, 0.10 and 2.41", in the order the cards were offered */
const scoresText = (c: Call): string => list(c.plates.map((p) => cents(p.score)));
const firstText = (c: Call): string => {
  const t = tiedNames(c);
  return t.length > 1 ? `${list(t)} tie for first` : `${t[0] ?? 'no card'} comes first`;
};

/** The heroes in up to three sentences (above, below, level), each with the points between 0.5.9's Y1 and 0.5.8's on its
 * covered sets and the SE in brackets; a hero without a number is left out. */
export function heroGroups(hs: HeroLine[]): string[] {
  const known = hs.filter((h): h is HeroLine & { d: number; se: number } => h.d !== null && h.se !== null);
  const one = (h: { name: string; d: number; se: number }): string => `${h.name} ${f1(Math.abs(h.d))} (${f1(h.se)})`;
  const level = (h: { d: number }): boolean => f1(Math.abs(h.d)) === '0.0';
  const groups: [string, { name: string; d: number; se: number }[]][] = [
    ['0.5.9 is above 0.5.8 on', known.filter((h) => !level(h) && h.d > 0)],
    ['0.5.9 is below 0.5.8 on', known.filter((h) => !level(h) && h.d < 0)],
    ['The two are level on', known.filter(level)],
  ];
  return groups.filter(([, xs]) => xs.length).map(([lead, xs]) => `${lead} ${list(xs.map(one))}.`);
}

/** 0.5.9's call on a logged draft (the fitted table under build/train/); null without the table or for an unread card. */
export type Call059 = (reads: Reads) => Call | null;

const pts = (x: number): string => `${x.toFixed(1)} ${x.toFixed(1) === '1.0' ? 'point' : 'points'}`;
const rowsLine = (rs: Row[], key: 'y1' | 'ec' | 'y2', unit = '%'): string => {
  const [rnd, a, pc, b] = rs;
  const se = (r: Row): string => withSe(r[key], r[`${key}se`], unit);
  return `Random has ${se(rnd)}, 0.5.8 has ${se(a)}, the per-card fit has ${se(pc)} and 0.5.9 has ${se(b)}.`;
};
const lower = (s: string): string => s.replace(/^R/, 'r');

/** R9, R11: what the verdict missed by, as sentences without the full stop; empty when 0.5.9 is solid. */
export function missed(y: Yardstick): string[] {
  const { all, covered } = y.solid;
  const out: string[] = [];
  if (!all.ok)
    out.push(
      all.d === null || all.short === null
        ? 'On all Test sets 0.5.9 could not be measured against 0.5.8'
        : `On all Test sets 0.5.9 is ${versus(all.d)} 0.5.8 where it needed 5.0 points above, so it missed by ${pts(all.short)}`,
    );
  if (!covered.ok)
    out.push(
      covered.d === null || covered.se === null || covered.short === null
        ? 'On the covered sets 0.5.9 could not be measured against 0.5.8'
        : `On the covered sets 0.5.9 is ${versus(covered.d)} 0.5.8 where it needed over ${pts(2 * covered.se)} above, which is 2 SE, so it missed by ${pts(covered.short)}`,
    );
  return out;
}

/** The same margins in one short sentence each, for the first screen. */
export function missedShort(y: Yardstick): string[] {
  const { all, covered } = y.solid;
  const out: string[] = [];
  if (!all.ok)
    out.push(all.short === null ? 'The gap on all Test sets could not be measured.' : `It missed the 5.0 points on all Test sets by ${pts(all.short)}.`);
  if (!covered.ok)
    out.push(covered.short === null ? 'The gap on the covered sets could not be measured.' : `It missed 2 SE on the covered sets by ${pts(covered.short)}.`);
  return out;
}

/** Bytes left under the build's cap of 1 MB over the 0.4.0 vpk, before the fitted table (plans/PLAN.md, R11). */
export const VPK_ROOM = 149322;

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
  const [, v058, vpc, v059] = y.rows as [Row, Row, Row, Row];
  const d = y.diff;
  const s = y.sets;
  const c = y.covered;
  const [, ca, , cb] = c.rows as [Row, Row, Row, Row];
  const word = y.solid.solid ? 'solid' : 'not solid';
  const miss = missed(y);
  const out: Screen[] = [];
  out.push({
    title: '0.5.9 against 0.5.8',
    answer: `0.5.9 is ${word}: it put the kept card first ${versus(d.y1)} 0.5.8 on all ${big(s.test)} Test sets (SE ${f1(d.y1se)}) and ${versus(c.diff.y1)} it on the ${big(c.sets)} covered sets (SE ${f1(c.diff.y1se)}).`,
    lines: [
      `On all ${big(s.test)} Test sets, ${lower(rowsLine(y.rows, 'y1'))} <!-- src: data/yardstick.json rows (npm run yardstick at ${y.made}) -->`,
      `On the ${big(c.sets)} covered sets, ${lower(rowsLine(c.rows, 'y1'))} <!-- covered.rows -->`,
      'These are Y1, the share of sets where the kept card is first or tied for first at 2 decimals.',
      // not solid: the margins take the place of two definitions, so the screen stays one screen
      ...(miss.length
        ? missedShort(y).map((x) => `${x} <!-- solid -->`)
        : ['A covered set has 50 or more Fit offers for each card.', 'The per-card fit is 0.5.9 without its context inputs.']),
    ],
  });
  const ft = y.fit;
  const sh = y.shuffled;
  out.push({
    title: 'What 0.5.9 is now',
    answer: `0.5.9 is now fitted on ${big(ft.sets)} Fit sets to predict the card a qualifying player kept, and the fit reads no Test match.`,
    lines: [
      `A card's utility is its strength on the hero plus its strength across heroes plus ${ft.inputs} weighted context inputs. <!-- fit: ${big(ft.heroCards)} hero-cards, ${big(ft.cards)} cards; an enhanced copy is a card of its own -->`,
      "The inputs are 0.5.8's rows as numbers, the card's tier by round and by re-rolls left, and the owned items in its category.",
      `The newest Fit match is ${ft.newest}, and the first Test match is ${ft.before}. <!-- fit.newest, fit.before; ${big(ft.matches)} Fit matches -->`,
      ...(sh
        ? [
            // Done 2: on the sets of three cards a random pick scores exactly 33.3%; on all Test sets a random pick scores more,
            // because some sets offered two cards or one
            `${sh.fits} fits with the kept cards shuffled averaged ${withSe(sh.three.y1, sh.three.y1se)} on the ${big(sh.three.sets)} three-card Test sets, ${sh.three.ok ? 'within' : 'not within'} 2 SE of 33.3%. <!-- shuffled.three: a tie for first counted as 1 / k; single fits ${f1(sh.three.low)} to ${f1(sh.three.high)} -->`,
            `On all Test sets they averaged ${withSe(sh.all.y1, sh.all.y1se)}, ${sh.all.ok ? 'within' : 'not within'} 2 SE of the ${f1(sh.all.chance)}% of a random pick. <!-- shuffled.all: ${big(y.byCards.two)} sets offered two cards and ${big(y.byCards.one)} one; single fits ${f1(sh.all.low)} to ${f1(sh.all.high)} -->`,
          ]
        : ['The shuffled check was not run.']),
    ],
  });
  const ts = y.tableSwap;
  out.push({
    title: 'Why the earlier 0.5.9 lost',
    answer: `The earlier 0.5.9 scored ${f1(ts.y1)}% against ${f1(v058.y1)}% for 0.5.8 because its extra data only went into thinner copies of 0.5.8's tables, and nothing in it was fitted to the kept card.`,
    lines: [
      // R10: the Cause in two sentences with its probe numbers
      `The whole gap sat in its item win table, which counted far fewer player-matches and left out every hero-item under 50 picks: 0.5.8 with only that table swapped scored ${f1(ts.itemStats.sample)}% on a sample of ${big(ts.sampleSets)} Test sets against ${f1(ts.v058.sample)}% for 0.5.8, and ${f1(ts.itemStats.covered)}% against ${f1(ts.v058.covered)}% on the covered sets. <!-- src: plans/research/why-table-swap-lost.md, Probes and Cause; tableSwap in data/yardstick.json -->`,
      `Its pick rate had too little weight to change the order, although the highest Fit pick rate alone scored ${f1(ts.pickAlone.covered)}% on the covered sets, above both builds.`,
    ],
  });
  out.push({
    title: 'Either card and Y2',
    answer: `With a close second card counted too, 0.5.9 is ${versus(d.ec)} 0.5.8 on all Test sets (SE ${f1(d.ecse)}).`,
    lines: [
      '0.5.8 names a second card within 0.10 points, and a fit within 0.10 of fitted probability.',
      `For either card, ${lower(rowsLine(y.rows, 'ec'))} <!-- rows[].ec; a second card named on ${big(v058.twoCard)} Test sets by 0.5.8, ${big(vpc.twoCard)} by the per-card fit and ${big(v059.twoCard)} by 0.5.9 -->`,
      `Y2 is the win rate of Test sets where the kept card is first, minus that of the others, and ${lower(rowsLine(y.rows, 'y2', ' points'))}`,
      `Cards tied for first on ${big(v059.tied)} Test sets under 0.5.9 and on ${big(v058.tied)} under 0.5.8. <!-- rows[].tied -->`,
    ],
  });
  const c100 = y.covered100;
  const [, ha, hp, hb] = c100.rows as [Row, Row, Row, Row];
  out.push({
    title: 'The covered sets',
    answer: c.sets
      ? `On the ${big(c.sets)} covered sets 0.5.9's Y1 is ${f1(cb.y1)}% and 0.5.8's is ${f1(ca.y1)}%, a gap of ${withSe(c.diff.y1, c.diff.y1se, ' points')}.`
      : 'No Test set had 50 or more Fit offers on every card, so there is no covered set.',
    lines: c.sets
      ? [
          `Enhanced copies count apart, and ${big(y.coverage.cards50)} of ${big(y.coverage.cards)} hero-cards have 50 or more Fit offers. <!-- coverage -->`,
          `For either card, ${lower(rowsLine(c.rows, 'ec'))} <!-- covered.rows; 0.5.9 minus 0.5.8 ${withSe(c.diff.ec, c.diff.ecse, ' points')} -->`,
          `For Y2, ${lower(rowsLine(c.rows, 'y2', ' points'))} <!-- covered.rows; 0.5.9 minus 0.5.8 ${withSe(c.diff.y2, c.diff.y2se, ' points')} -->`,
          c100.sets
            ? `On the ${big(c100.sets)} sets with 100 or more offers per card, 0.5.8 has ${withSe(ha.y1, ha.y1se)}, the per-card fit ${withSe(hp.y1, hp.y1se)} and 0.5.9 ${withSe(hb.y1, hb.y1se)}. <!-- covered100 -->`
            : 'No Test set had 100 or more offers on every card.',
        ]
      : [`Only ${big(y.coverage.cards50)} of ${big(y.coverage.cards)} hero-cards had 50 or more Fit offers.`],
  });
  const up = y.perHero.filter((h) => h.d !== null && h.d > 0 && f1(h.d) !== '0.0').length;
  out.push({
    title: 'Heroes on the covered sets',
    answer: y.perHero.length
      ? `0.5.9's Y1 is above 0.5.8's on ${up} of the ${y.perHero.length} heroes with ${y.minHeroSets} or more covered sets.`
      : `No hero had ${y.minHeroSets} or more covered sets.`,
    lines: y.perHero.length
      ? [
          `Each number is the points between 0.5.9's Y1 and 0.5.8's on the hero's covered sets, with its SE in brackets. <!-- perHero: d = 0.5.9 minus 0.5.8 -->`,
          ...heroGroups(y.perHero),
          `These heroes have ${list(y.perHero.map((h) => `${h.sets}`))} covered sets in that order of hero id. <!-- perHero[].sets: ${y.perHero.map((h) => h.name).join(', ')} -->`,
        ]
      : ['The covered sets are spread too thin over the heroes for a line each.'],
  });
  out.push({
    title: 'Ship result',
    answer: y.solid.solid ? '0.5.9 is solid, so it is built as version 0.5.9.' : `0.5.9 is not solid, so the version stays 0.5.8.`,
    lines: [
      '"Ship 0.5.9 if it beats 0.5.8" is the rule, and solid is the bar: 5.0 points on all Test sets and over 2 SE on the covered sets.',
      ...(y.solid.solid
        ? [
            `0.5.9 is ${versus(y.solid.all.d)} 0.5.8 on all Test sets and ${versus(y.solid.covered.d)} on the covered sets, where 2 SE is ${pts(2 * (y.solid.covered.se ?? 0))}. <!-- solid -->`,
          ]
        : [
            ...(y.solid.all.ok ? [`On all Test sets 0.5.9 is ${versus(y.solid.all.d)} 0.5.8, which meets the 5.0 points. <!-- solid.all -->`] : []),
            ...(y.solid.covered.ok
              ? [
                  `On the covered sets it is ${versus(y.solid.covered.d)}, which is over the ${pts(2 * (y.solid.covered.se ?? 0))} of 2 SE. <!-- solid.covered -->`,
                ]
              : []),
          ]),
      ...miss.map((x) => `${x}. <!-- solid -->`),
      ...(y.solid.solid
        ? [
            "Version 0.5.9 marks the card with the highest fitted utility, shows 0.5.8's rows under it and keeps 0.5.8's re-roll calls.",
            y.ship
              ? `The mod's own call gave the 0.5.9 row's call on ${big(y.ship.sets - y.ship.mismatches)} of ${big(y.ship.sets)} Test sets. <!-- ship.mismatches ${y.ship.mismatches} -->`
              : "The mod's own call was not checked against the 0.5.9 row in this run.",
            `The fitted table is ${big(ft.bytes)} bytes, inside the ${big(VPK_ROOM)} left under the 1 MB cap. <!-- fit.bytes -->`,
          ]
        : []),
      y.port.sets
        ? `0.5.8's own calls are unchanged on ${big(y.port.sets - y.port.mismatches)} of ${big(y.port.sets)} Test sets. <!-- port.mismatches ${y.port.mismatches}: a second copy of its scorer against callFor -->`
        : "0.5.8's calls were not checked against the second copy of its scorer in this run.",
    ],
  });
  const w = ft.weights;
  out.push({
    title: 'The largest context weights',
    answer: w.length
      ? `The context input with the largest weight is ${w[0].name}, at ${withSe0(w[0].w)} utility per standard deviation.`
      : 'The fit has no context weights.',
    lines: w.length
      ? [
          'A weight is the utility a card gains when the input is one standard deviation higher.',
          ...w.slice(1).map((x, i) => `${['Second', 'Third', 'Fourth', 'Fifth'][i] ?? 'Next'} is ${x.name}, at ${withSe0(x.w)}. <!-- fit.weights -->`),
          `The penalty on the weights is ${ft.l2}, the best of ${list(ft.tried.map((t) => `${t.l2} (${f1(t.y1)}%)`))} by Y1 on the newest ${big(ft.holdSets)} Fit sets. <!-- fit.tried -->`,
        ]
      : [],
  });
  // re-rolls on Test against the players, and the user's own logged picks against each build
  const r = y.reroll;
  const yes = r.callYesRerolled + r.callYesKept;
  const takes = { n: 0, random: 0, 7: 0, 8: 0, 9: 0 };
  const rerolls = { n: 0, 7: 0, 8: 0 };
  for (const ch of saved) {
    const a = as(ch.reads, 7);
    const b = as(ch.reads, 8);
    const n = as059(ch.reads);
    if (!a || !b) continue;
    if (ch.did === 're-roll') {
      rerolls.n++;
      if (a.reroll) rerolls[7]++;
      if (b.reroll) rerolls[8]++;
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
    answer: `Of your ${takes.n} logged takes, 0.5.9 put your card first on ${takes[9]}, ${buildName(8)} on ${takes[8]} and ${buildName(7)} on ${takes[7]}.`,
    lines: [
      `Random would put your card first on ${takes.random.toFixed(1)} of your takes. <!-- src: logs/console-*.log and plans/${PLAN_DRAFTS.log} -->`,
      'You saw the call of the build you ran, so the counts for 0.5.7 and 0.5.8 partly show how often you followed it.',
      "0.5.9 keeps 0.5.8's re-roll calls.",
      `0.5.8 called a re-roll on ${big(yes)} of ${big(r.sets)} Test sets with one left, and players rerolled ${share(r.callYesRerolled, yes)} of those and ${share(r.callNoRerolled, r.callNoRerolled + r.callNoKept)} of the rest. <!-- reroll -->`,
      `You rerolled ${rerolls.n} ${rerolls.n === 1 ? 'time' : 'times'}, and ${buildName(7)} had called a re-roll on ${rerolls[7]} of them and ${buildName(8)} on ${rerolls[8]}.`,
    ],
  });
  // last: drafts 1 and 8 of the 12-09 log, each card's score under 0.5.8 and its utility under 0.5.9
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
    lines.push(
      b ? `0.5.9 gives them the utilities ${scoresText(b)}${tiedNames(b).length > 1 ? `, so ${firstText(b)}` : ''}.` : '0.5.9 could not score this draft.',
    );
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
