// The High-elo drafts screens (plan R15 to R18 and the extras): what npm run yardstick wrote to data/yardstick.json,
// written in the screens format of docs/report-style.md (claude-config) to report/high-elo-drafts.md, and the same
// screens one heading level lower as REPORT.md's section. Drafts 1 and 8 of the 12-09 log come last. No account id is
// read or printed here.
import type { Call } from '../src/draft/core.ts';
import { buildName, type CallAs, type Choice } from './report-057.ts';
import { highOrder, type PairCount, type Row, type Yardstick } from './train/yardstick.ts';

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
const firstName = (c: Call): string | null => {
  const p = c.take
    ? c.plates[c.take - 1]
    : [...c.plates].filter((x) => x.score !== null).sort((a, b) => (b.score as number) - (a.score as number) || a.slot - b.slot)[0];
  return p?.name ?? null;
};
const callText = (c: Call | null): string =>
  !c ? 'had no data for the hero' : c.reroll ? 'called a re-roll' : c.take ? `called take ${c.plates[c.take - 1].name}` : 'called nothing';

/** The high-elo row's first card on a logged draft, from the hero's own Fit counts; null with an unread card. */
export function highFirst(y: Yardstick, hero: number, cards: { name: string; enhanced: boolean }[], names: Names): string | null {
  const ids = cards.map((c) => ({ id: names.itemId(c.name) ?? -1, enhanced: c.enhanced }));
  if (!ids.length || ids.some((c) => c.id < 0)) return null;
  return cards[highOrder(y.shares, hero, ids)[0].slot - 1].name;
}

export function pairLine(c: PairCount): string {
  const [a, b] = c.cards;
  if (!c.sets) return `Kept counts for ${a} against ${b} are none in the sample.`;
  const rest = [
    c.other ? `a third card in ${c.other}` : '',
    c.rerolled ? `a re-roll in ${c.rerolled}` : '',
    c.unknown ? `the kept card unknown in ${c.unknown}` : '',
  ].filter(Boolean);
  return `${a} with ${b} came in ${c.sets} sets (${c.fit} Fit, ${c.test} Test), and the players kept ${a} in ${c.kept[0]} and ${b} in ${c.kept[1]}${rest.length ? `, with ${list(rest)}` : ''}.`;
}

/** The screens; the first is the title screen. */
export function highEloScreens(y: Yardstick | null, saved: Choice[], as: CallAs, names: Names): Screen[] {
  if (!y)
    return [
      {
        title: 'No drafts read yet',
        answer: 'No high-elo drafts have been scored yet, so this part has no numbers.',
        lines: ['Run `npm run drafts:read` and then `npm run yardstick` to score them.'],
      },
    ];
  const [rnd, v058, high] = y.rows as [Row, Row, Row];
  const d = y.diff;
  const p = y.players;
  const s = y.sets;
  const out: Screen[] = [];
  out.push({
    title: 'How often each scorer picks the card high-elo players kept',
    answer: `The high-elo row put the kept card first on ${f1(high.y1)}% of Test sets, ${versus(d.y1)} 0.5.8 at ${f1(v058.y1)}%, and random gets ${f1(rnd.y1)}%.`,
    lines: [
      `These numbers come from the replays of ${y.matches} Street Brawl matches with the most high-elo players. <!-- src: data/yardstick.json (npm run yardstick at ${y.made}) -->`,
      'A player is high elo with a badge of 70 or more or a win rate of 55% or more over 100 games, and he counts once he has 10 earlier matches on his hero.',
      `The older ${y.fitMatches} matches are Fit, where the high-elo row learns, and the newer ${y.testMatches} are Test, where every scorer is measured.`,
    ],
  });
  out.push({
    title: 'The three scorers',
    answer: 'Each scorer puts one card of every Test set first, and the yardstick checks it against the card the player kept.',
    lines: [
      'Random puts each card first 1 time in 3.',
      '0.5.8 scores the set as the mod does, from the hero, the enemies, the items owned, the round, the choice and the re-rolls left.',
      "The high-elo row ranks a card by how often this hero's players kept it when it was offered on Fit, counting enhanced copies apart.",
      'A card never offered to the hero on Fit ranks last, and ties go to the card offered more, then to the earlier slot.',
    ],
  });
  out.push({
    title: 'Y1: the kept card first',
    answer: `The high-elo row put the kept card first on ${f1(high.y1)}% of Test sets and 0.5.8 on ${f1(v058.y1)}%.`,
    lines: [
      `Y1 is the share of the ${big(s.test)} Test sets with a known kept card where the scorer's first card is that card.`,
      `Random has ${withSe(rnd.y1, rnd.y1se)}, 0.5.8 has ${withSe(v058.y1, v058.y1se)} and the high-elo row has ${withSe(high.y1, high.y1se)}.`,
      `The high-elo row is ${versus(d.y1)} 0.5.8 (SE ${f1(d.y1se)}). <!-- diff.y1, diff.y1se -->`,
      `Each SE comes from 200 resamples of whole Test matches, and ${y.unread ? `${y.unread} Test sets that 0.5.8 could not read are left out of every row` : '0.5.8 could read every Test set'}.`,
    ],
  });
  out.push({
    title: 'Either card',
    answer: `Counting a close second card too, the high-elo row matched the kept card on ${f1(high.ec)}% of Test sets and 0.5.8 on ${f1(v058.ec)}%.`,
    lines: [
      "A set also counts when the kept card is the scorer's second card within the scorer's margin of the first, ties included.",
      `0.5.8 names a second card within 0.10 when it calls no re-roll, on ${big(v058.twoCard)} Test sets, and the high-elo row's margin of ${(high.margin ?? 0).toFixed(3)} names one on ${big(high.twoCard)}.`,
      `Random has ${withSe(rnd.ec, rnd.ecse)}, 0.5.8 has ${withSe(v058.ec, v058.ecse)} and the high-elo row has ${withSe(high.ec, high.ecse)}.`,
      `The high-elo row is ${versus(d.ec)} 0.5.8 (SE ${f1(d.ecse)}). <!-- diff.ec, diff.ecse -->`,
    ],
  });
  out.push({
    title: 'Y2: agreeing and winning',
    answer: `Players won ${versus(high.y2)} the rest when they kept the high-elo row's first card, and ${versus(v058.y2)} when they kept 0.5.8's.`,
    lines: [
      "Y2 is the win rate of Test sets where the kept card was the scorer's first card, minus the win rate of the other Test sets, in points.",
      `Random, which draws its first card with a fixed seed, has ${withSe(rnd.y2, rnd.y2se, ' points')}.`,
      `0.5.8 has ${withSe(v058.y2, v058.y2se, ' points')} and the high-elo row has ${withSe(high.y2, high.y2se, ' points')}.`,
      `The high-elo row is ${versus(d.y2)} 0.5.8 (SE ${f1(d.y2se)}). <!-- diff.y2, diff.y2se -->`,
    ],
  });
  const left = Object.entries(p.out).filter(([, n]) => n > 0);
  const leftText: Record<string, string> = {
    'no pawn': 'with no pawn in the replay',
    'pawn under 3': 'whose pawn matched under 3 purchases',
    'pawn two ways': 'whose pawn paired two ways',
    'no game time': 'with no game time',
    'over 5 rounds': 'with over 5 rounds of purchases',
  };
  const outN = left.reduce((a, [, n]) => a + n, 0);
  out.push({
    title: 'What the replays gave',
    answer: `The ${y.matches} replays gave ${big(s.all)} sets from ${big(p.read)} high-elo players, with the kept card known on ${share(s.keptKnown, s.all)}.`,
    lines: [
      `The matches had ${big(p.slots)} player slots: ${big(p.badge)} with the badge mark only, ${big(p.wr)} with the win-rate mark only and ${big(p.both)} with both.`,
      `Of the ${big(p.qualifying)} that qualified, ${outN} were left out: ${list(left.map(([k, n]) => `${n} ${leftText[k]}`))}.`,
      `Of the ${big(s.all)} sets, ${share(s.keptKnown, s.all)} have a known kept card and ${share(s.rerolled, s.all)} were rerolled.`,
    ],
  });
  const rr = y.reroll;
  const yes = rr.callYesRerolled + rr.callYesKept;
  const did = rr.callYesRerolled + rr.callNoRerolled;
  const med = y.medians.filter((m) => m.seconds !== null);
  out.push({
    title: 'Re-rolls and time to pick',
    answer: `0.5.8 called a re-roll on ${big(yes)} of ${big(rr.sets)} Test sets with a re-roll left, and the players rerolled ${share(rr.callYesRerolled, yes)} of those.`,
    lines: [
      `The players rerolled ${big(did)} of these sets, and 0.5.8 had called a re-roll on ${share(rr.callYesRerolled, did)} of them.`,
      `The median time a set stayed on screen before the pick was ${list(med.map((m) => `${f1(m.seconds)} s in round ${m.round}`))}. <!-- medians: sets with a known kept card, first tick to last -->`,
    ],
  });
  // the user's own logged picks against each build's call and the high-elo row's first card
  const takes = { n: 0, random: 0, 7: 0, 8: 0, high: 0 };
  const rerolls = { n: 0, 7: 0, 8: 0 };
  for (const c of saved) {
    const a = as(c.reads, 7);
    const b = as(c.reads, 8);
    if (!a || !b) continue;
    if (c.did === 're-roll') {
      rerolls.n++;
      if (a.reroll) rerolls[7]++;
      if (b.reroll) rerolls[8]++;
      continue;
    }
    if (!c.did.startsWith('take ')) continue;
    const took = c.did.slice(5);
    takes.n++;
    takes.random += 1 / c.reads.cards.length;
    if (firstName(a) === took) takes[7]++;
    if (firstName(b) === took) takes[8]++;
    if (highFirst(y, c.reads.hero, c.reads.cards, names) === took) takes.high++;
  }
  out.push({
    title: 'Your picks against each build',
    answer: `Of your ${takes.n} logged takes, ${buildName(8)} put your card first on ${takes[8]}, ${buildName(7)} on ${takes[7]} and the high-elo row on ${takes.high}.`,
    lines: [
      `Random would put your card first on ${takes.random.toFixed(1)} of them. <!-- src: logs/console-*.log and plans/${PLAN_DRAFTS.log} -->`,
      'You saw the call of the build you were running, so those two counts partly show how often you followed it, and you never saw the high-elo row.',
      `You rerolled ${rerolls.n} ${rerolls.n === 1 ? 'time' : 'times'}, and ${buildName(7)} had called a re-roll on ${rerolls[7]} of them and ${buildName(8)} on ${rerolls[8]}.`,
    ],
  });
  // R18, last: drafts 1 and 8 of the 12-09 log beside the qualifying Solomon sets offering both cards
  const lines: string[] = [];
  const told = new Set<PairCount>();
  for (const n of PLAN_DRAFTS.drafts) {
    const c = saved.find((x) => x.log === PLAN_DRAFTS.log && x.draft === n);
    if (!c) {
      lines.push(`Draft ${n} of ${PLAN_DRAFTS.log} is not among the saved logs.`);
      continue;
    }
    // the pair this draft offered follows it
    const pair = y.pairs.find((x) => !told.has(x) && x.cards.every((name) => c.reads.cards.some((k) => k.name === name)));
    const cards = c.reads.cards.map((x) => x.name + (x.enhanced ? ' (enhanced)' : ''));
    const hf = highFirst(y, c.reads.hero, c.reads.cards, names);
    lines.push(
      `In draft ${n} you were ${names.hero(c.reads.hero)}, offered ${list(cards)}, and ${c.did === 're-roll' ? 'rerolled' : `took ${c.did.slice(5)}`}; 0.5.8 ${callText(as(c.reads, 8))}${hf ? ` and the high-elo row put ${hf} first` : ''}.`,
    );
    if (pair) {
      told.add(pair);
      lines.push(pairLine(pair));
    }
  }
  const seen = y.pairs.filter((c) => c.sets);
  out.push({
    title: 'Drafts 1 and 8',
    answer: seen.length
      ? `In ${y.matches} matches, qualifying Solomon players saw ${list(seen.map((c) => `${c.cards[0]} with ${c.cards[1]} ${c.sets} times`))}.`
      : 'No qualifying Solomon player in the sample was offered Spirit Burn with Greater Expansion, or Mystic Expansion with Extra Spirit.',
    lines: [...lines, ...y.pairs.filter((x) => !told.has(x)).map(pairLine)],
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
