// The High-elo drafts screens (plans/PLAN.md, 0.5.10 and 0.5.11's signs screen): the new scorers against 0.5.9 on the frozen and fresh Test sets,
// as npm run yardstick wrote them to data/yardstick.json, in the screens format of docs/report-style.md
// (claude-config), to report/high-elo-drafts.md and one heading level lower as REPORT.md's section. No account id is
// read or printed here.
import { SIGN_CUTS, SIGNS } from '../src/draft/display.ts';
import type { Call, Reads } from '../src/draft/types.ts';
import { buildName, type CallAs, type Choice } from './report-choices.ts';
import { MIN_FRESH, type HeroLine, type Row, type Sample, type SignShare, type Yardstick } from './train/yardstick.ts';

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

const f1 = (x: number | null): string => (x === null ? 'none' : x.toFixed(1).replace(/^-0\.0$/, '0.0'));
const f2 = (x: number | null): string => (x === null ? 'none' : x.toFixed(2));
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
/** The heroes in up to three sentences (above, below, level), each with the points between the new scorer's Y1 and
 * 0.5.9's on its covered sets and the SE in brackets; a hero without a number is left out. */
export function heroGroups(hs: HeroLine[], name = 'The new scorer'): string[] {
  const known = hs.filter((h): h is HeroLine & { d: number; se: number } => h.d !== null && h.se !== null);
  const one = (h: { name: string; d: number; se: number }): string => `${h.name} ${f1(Math.abs(h.d))} (${f1(h.se)})`;
  const level = (h: { d: number }): boolean => f1(Math.abs(h.d)) === '0.0';
  const groups: [string, { name: string; d: number; se: number }[]][] = [
    [`${name} is above 0.5.9 on`, known.filter((h) => !level(h) && h.d > 0)],
    [`${name} is below 0.5.9 on`, known.filter((h) => !level(h) && h.d < 0)],
    ['The two are level on', known.filter(level)],
  ];
  return groups.filter(([, xs]) => xs.length).map(([lead, xs]) => `${lead} ${list(xs.map(one))}.`);
}

/** A fitted scorer's call on a logged draft; null without its table or for an unread card. */
export type Call059 = (reads: Reads) => Call | null;

const SCORER: Record<string, string> = {
  random: 'random',
  '0.5.8': '0.5.8',
  '0.5.9': '0.5.9',
  refit: 'the refit',
  logit: 'the new logit',
  trees: 'the trees',
  'all inputs, offline': 'the offline logit with all inputs',
};
const cap = (s: string): string => s.replace(/^[a-z]/, (c) => c.toUpperCase());
/** All of a sample's rows in one line: each number with its SE in brackets. */
const rowLines = (s: Sample, lead: string, key: 'y1' | 'ec' | 'y2'): string[] => {
  if (!s.sets) return [`${lead}: no sets were read.`];
  const one = (r: Row): string => `${SHORT[r.name]} ${f1(r[key])} (${f1(r[`${key}se`])})`;
  const rows = s.rows.filter((r) => r.name in SHORT);
  return [`${lead}: ${list(rows.map(one))}. <!-- ${big(s.sets)} sets of ${big(s.matches)} matches -->`];
};
const SHORT: Record<string, string> = { random: 'random', '0.5.8': '0.5.8', '0.5.9': '0.5.9', refit: 'refit', logit: 'logit', trees: 'trees' };
const gapOf = (s: Sample, name: string): string => {
  const g = s.gaps.find((x) => x.name === name);
  return g?.y1 === null || !g ? 'not measurable' : `${versus(g.y1)} 0.5.9 (SE ${f1(g.y1se)})`;
};

/** What the Ability order screen reads of data/ability-orders.json (npm run abilities). */
export interface AbilityOrdersFile {
  rows: number;
  min: number;
  heroes: Record<string, { name: string; matches: number; full: number }>;
  /** Heroes with no order of `min` matches: they keep the model's marking. */
  model: string[];
  agreement: {
    firstTest: number;
    matches: number;
    rounds: number;
    model: { hits: number; share: number };
    order: { hits: number; share: number };
    byRound: { round: number; rounds: number; model: number; order: number }[];
    onModel: string[];
  };
}
/** 0.5.13's screen: how often the marks on the ability pills were the pills bought, the model's marks against the order's. */
export function abilityScreen(o: AbilityOrdersFile): Screen {
  const a = o.agreement;
  const pct = (x: number): string => `${f1(x * 100)}%`;
  const counts = Object.values(o.heroes).map((h) => h.matches);
  const open = a.byRound.filter((r) => r.round < 5);
  const last = a.byRound.find((r) => r.round === 5);
  return {
    title: 'Ability order',
    answer: `0.5.13's marks from each hero's most common high-elo order were the pills bought in ${pct(a.order.share)} of later player-rounds, against ${pct(a.model.share)} for the model's marks.`,
    lines: [
      `Orders came from matches before ${a.firstTest} and were scored on ${big(a.rounds)} player-rounds of ${big(a.matches)} later matches. <!-- hits: model ${big(a.model.hits)}, order ${big(a.order.hits)} -->`,
      'A hit is a round whose marks at its first point are the pills its points bought.',
      `Model and order by round: ${open.map((r) => `${pct(r.model)} and ${pct(r.order)}`).join(', ')}${last ? `, and ${pct(last.model)} and ${pct(last.order)} in round 5` : ''}. <!-- rounds ${a.byRound.map((r) => big(r.rounds)).join(', ')}; round 5 has only the unbought pills left -->`,
      `The mod carries orders counted from all ${big(o.rows)} player-matches; a hero's leading order has ${big(Math.min(...counts))} to ${big(Math.max(...counts))} matches. <!-- ships at ${o.min} -->`,
      `Heroes on the model's marking: ${o.model.join(', ') || 'none'}. <!-- in the scored split: ${a.onModel.join(', ') || 'none'} -->`,
    ],
  };
}

/**
 * The screens; the first is the title screen. With `orders` (0.5.13) the last screen is the Ability order screen in
 * place of the plate's letter or sign screen, and the Checks screen gains the hover rows' sum.
 */
export function highEloScreens(
  y: Yardstick | null,
  saved: Choice[],
  as: CallAs,
  as059: Call059,
  _names: Names,
  asNew: Call059 = () => null,
  orders: AbilityOrdersFile | null = null,
): Screen[] {
  if (!y)
    return [
      {
        title: 'No drafts read yet',
        answer: 'No high-elo drafts have been scored yet, so this part has no numbers.',
        lines: ['Run `npm run drafts:read`, `npm run qualifying` and then `npm run yardstick` to score them.'],
      },
    ];
  const v = y.verdict;
  const f = y.facts;
  const cand = v.candidate;
  const New = SCORER[cand];
  const { frozen, fresh, covered } = y;
  const row = (s: Sample, n: string): Row => s.rows.find((r) => r.name === n)!;
  const out: Screen[] = [];
  out.push({
    title: '0.5.10 against 0.5.9',
    answer: v.fresh
      ? `0.5.10's candidate, ${New}, is ${v.words}: ${gapOf(frozen, cand)} on the frozen Test sets and ${gapOf(fresh, cand)} on the fresh ones.`
      : `0.5.10 is ${v.words} (under ${MIN_FRESH}), and on the frozen Test sets ${New} is ${gapOf(frozen, cand)}.`,
    lines: [
      'Each number is the percent of sets with the kept card first, with its SE in brackets.',
      ...rowLines(frozen, `Frozen, ${big(frozen.sets)} sets`, 'y1'),
      ...rowLines(fresh, `Fresh, ${big(fresh.sets)} sets`, 'y1'),
      covered.sets
        ? `On the ${big(covered.sets)} frozen sets covered at 50 or more offers, 0.5.9 has ${f1(row(covered, '0.5.9').y1)}% and ${New} ${f1(row(covered, cand).y1)}%.`
        : 'No frozen set had 50 or more Fit offers on every card.',
    ],
  });
  out.push({
    title: 'Either card',
    answer: `With a close second card counted, ${New} has ${f1(row(frozen, cand).ec)}% on the frozen sets against ${f1(row(frozen, '0.5.9').ec)}% for 0.5.9.`,
    lines: [...rowLines(frozen, 'Frozen', 'ec'), ...rowLines(fresh, 'Fresh', 'ec')],
  });
  out.push({
    title: 'Y2',
    answer: `On the frozen sets, Y2 is ${f1(row(frozen, cand).y2)} points for ${New} and ${f1(row(frozen, '0.5.9').y2)} for 0.5.9.`,
    lines: [
      'Y2 is the win rate when the kept card is first, minus the win rate when it is not.',
      ...rowLines(frozen, 'Frozen', 'y2'),
      ...rowLines(fresh, 'Fresh', 'y2'),
    ],
  });
  const c = y.curve;
  const last = c[c.length - 1];
  out.push({
    title: 'Learning curve',
    answer: `From a quarter of the Fit matches to all of them, the logit's frozen Y1 went from ${f1(c[0].y1)}% to ${f1(last.y1)}%.`,
    lines: c.map(
      (p) =>
        `The oldest ${Math.round(100 * p.share)}% of Fit matches, ${big(p.fitSets)} sets, gave ${withSe(p.y1, p.y1se)} and ${big(p.covered)} covered frozen sets. <!-- curve -->`,
    ),
  });
  out.push({
    title: 'Trees',
    answer: `${v.trees.help ? 'The trees help' : 'The trees do not help'}: they put the kept card first on ${f1(row(frozen, 'trees').y1)}% of the frozen sets and the new logit on ${f1(row(frozen, 'logit').y1)}%.`,
    lines: [
      `The trees are ${withSe(v.trees.d, v.trees.se, ' points')} from the logit, and they help only over 2 SE above it. <!-- verdict.trees -->`,
      `They are LightGBM rankers with 15 leaves and ${big(f.trees.rounds)} rounds, chosen by Y1 on the newest ${big(f.holdSets)} Fit sets. <!-- holdY1 ${f1(f.trees.holdY1)} -->`,
      "They read the new logit's inputs, the hero and the card.",
      ...(v.cap
        ? [
            v.cap.fits
              ? `Packed for the mod they take ${big(v.cap.packed)} bytes, inside the ${big(v.cap.room)} the vpk cap leaves.`
              : `Packed for the mod they take ${big(v.cap.packed)} bytes and the vpk cap leaves ${big(v.cap.room)}, so the logit is the candidate.`,
          ]
        : []),
    ],
  });
  const off = row(frozen, 'all inputs, offline');
  const w = f.logit.weights;
  out.push({
    title: 'What the new logit reads',
    answer: `The new logit adds the enemy team, your items and the other cards on offer to 0.5.9's inputs, with ${big(f.logit.pairs)} pair terms.`,
    lines: [
      `It was fitted on ${big(f.fitSets)} sets from matches below ${y.firstTest}, with penalty ${f.logit.l2}. <!-- ${big(f.fitMatches)} matches, newest ${f.newest}; tried ${f.logit.tried.map((t) => `${t.l2} (${f1(t.y1)}%)`).join(', ')} -->`,
      'A pair term is an enemy hero or owned item with the card, in 200 or more Fit sets.',
      ...(w.length ? [`Its largest input weight is ${w[0].name}, at ${withSe0(w[0].w)} per standard deviation.`] : []),
      `Adding game time and the rare flag, which the mod does not read, gives ${withSe(off.y1, off.y1se)} on the frozen sets.`,
    ],
  });
  const sh = y.shuffled;
  out.push({
    title: 'Checks',
    answer:
      sh?.ok && y.port.mismatches === 0 && y.ship?.mismatches === 0
        ? 'The shuffled fits score like a random pick, and the mod makes the calls scored here.'
        : 'At least one check did not pass, so read these lines before the numbers.',
    lines: [
      ...(sh
        ? [
            `${sh.fits} fits on shuffled kept cards averaged ${withSe(sh.three.y1, sh.three.y1se)} on ${big(sh.three.sets)} three-card frozen sets, ${sh.three.ok ? 'within' : 'not within'} 2 SE of 33.3%.`,
            `On all frozen sets they averaged ${withSe(sh.all.y1, sh.all.y1se)}, ${sh.all.ok ? 'within' : 'not within'} 2 SE of the ${f1(sh.all.chance)}% of a random pick.`,
          ]
        : ['The shuffled check was not run.']),
      y.ship
        ? `The mod's own call gave ${y.ship.as === 'logit' ? "the new logit's" : "0.5.9's"} call on ${big(y.ship.sets - y.ship.mismatches)} of ${big(y.ship.sets)} Test sets.`
        : "The mod's own call was not checked in this run.",
      y.port.sets
        ? `A second copy of 0.5.8's scorer agreed on ${big(y.port.sets - y.port.mismatches)} of ${big(y.port.sets)} sets.`
        : "0.5.8's second copy was not checked in this run.",
      `${big(y.unread)} sets with an unread card are left out of every row.`,
      ...(orders && y.display
        ? [
            `The three hover rows sum to the model score on ${big(y.display.rows.cards - y.display.rows.mismatches)} of ${big(y.display.rows.cards)} Test cards.`,
          ]
        : []),
    ],
  });
  const up = y.perHero.filter((h) => h.d !== null && h.d > 0 && f1(h.d) !== '0.0').length;
  out.push({
    title: 'Covered sets and heroes',
    answer: covered.sets
      ? `On the ${big(covered.sets)} covered frozen sets, ${New} is ${gapOf(covered, cand)}.`
      : 'No frozen set had 50 or more Fit offers on every card.',
    lines: [
      ...(covered.sets ? rowLines(covered, 'Y1', 'y1') : []),
      ...(y.perHero.length
        ? [`It is above 0.5.9 on ${up} of the ${y.perHero.length} heroes with ${y.minHeroSets} or more covered sets.`, ...heroGroups(y.perHero, cap(New))]
        : [`No hero had ${y.minHeroSets} or more covered sets.`]),
    ],
  });
  const takes = { n: 0, random: 0, v8: 0, v9: 0, nw: 0 };
  for (const ch of saved) {
    if (!ch.did.startsWith('take ')) continue;
    const a = as(ch.reads, 8);
    if (!a) continue;
    const took = ch.did.slice(5);
    const b = as059(ch.reads);
    const n = asNew(ch.reads);
    takes.n++;
    takes.random += 1 / ch.reads.cards.length;
    if (tiedNames(a).includes(took)) takes.v8++;
    if (b && tiedNames(b).includes(took)) takes.v9++;
    if (n && tiedNames(n).includes(took)) takes.nw++;
  }
  out.push({
    title: 'Ship result',
    answer: v.better
      ? `${cap(New)} is better on both, so version 0.5.10 orders cards by it.`
      : `${v.fresh ? 'Not better on both' : 'Fresh sets were not judged'}, so the version stays 0.5.9.`,
    lines: [
      `${cap(New)} had to be over 2 SE above 0.5.9 on both. <!-- verdict -->`,
      `On the frozen sets its gap is ${f2(v.frozen.d)} points, ${v.frozen.ok ? 'over' : 'not over'} 2 SE of ${f2(v.frozen.se === null ? null : 2 * v.frozen.se)}.`,
      v.fresh
        ? `On the fresh sets its gap is ${f2(v.fresh.d)} points, ${v.fresh.ok ? 'over' : 'not over'} 2 SE of ${f2(v.fresh.se === null ? null : 2 * v.fresh.se)}.`
        : `Only ${big(fresh.matches)} fresh matches were read, and ${MIN_FRESH} are needed.`,
      "0.5.8's re-roll calls are kept either way.",
      `Of your ${takes.n} logged takes, the new logit puts your card first on ${takes.nw}, 0.5.9 on ${takes.v9} and ${buildName(8)} on ${takes.v8}; a random pick would match ${takes.random.toFixed(1)}.`,
      'You saw the call of the build you ran, so these counts partly show how often you followed it.',
    ],
  });
  const d = y.display;
  if (orders) out.push(abilityScreen(orders));
  else if (d) {
    const pct = (sh: SignShare, sign: string): string => (sh.cards ? f1((100 * (sh.counts[sign] ?? 0)) / sh.cards) : 'none');
    const both = (sign: string): string => `${pct(d.frozen, sign)}% frozen and ${pct(d.fresh, sign)}% fresh`;
    const at = SIGN_CUTS.map((x) => x.toFixed(1).replace('-', 'minus '));
    const e = d.enhanced;
    const l = d.letters;
    const share = (n: number, of: number): string => (of ? f1((100 * n) / of) : 'none');
    const signs = `Signs, minus to three plus: ${SIGNS.map((x) => pct(d.frozen, x)).join(', ')}% of frozen cards. <!-- fresh ${SIGNS.map((x) => pct(d.fresh, x)).join(', ')}%; cuts ${at.join(', ')}; ${big(d.frozen.cards)} frozen cards, ${big(d.fresh.cards)} fresh -->`;
    const rowsLine = `The hover rows sum to the model score to the cent on ${big(d.rows.cards - d.rows.mismatches)} of ${big(d.rows.cards)} Test cards.`;
    if (l)
      out.push({
        title: 'Letter on the plate',
        answer: `0.5.12's hero letter puts the suggested card below another card's letter in ${share(l.frozen.hero, l.frozen.sets)}% of frozen sets, down from ${share(l.frozen.general, l.frozen.sets)}%, with 0.5.10's picks.`,
        lines: [
          `Frozen sets: ${share(l.frozen.general, l.frozen.sets)}% with 0.5.11's all-hero letter, ${share(l.frozen.hero, l.frozen.sets)}% with the hero letter. <!-- ${big(l.frozen.general)} and ${big(l.frozen.hero)} of ${big(l.frozen.sets)} sets -->`,
          `Fresh sets: ${share(l.fresh.general, l.fresh.sets)}% with the all-hero letter, ${share(l.fresh.hero, l.fresh.sets)}% with the hero letter. <!-- ${big(l.fresh.general)} and ${big(l.fresh.hero)} of ${big(l.fresh.sets)} sets -->`,
          `Two or more letters below: ${share(l.frozen.general2, l.frozen.sets)}% before and ${share(l.frozen.hero2, l.frozen.sets)}% now on frozen sets, ${share(l.fresh.general2, l.fresh.sets)}% and ${share(l.fresh.hero2, l.fresh.sets)}% on fresh.`,
          `On ${big(l.rows.cards - l.rows.tierRowOff - d.rows.mismatches)} of ${big(l.rows.cards)} Test cards the tier row is the hero part of the card's inputs and the rows sum to the model score. <!-- tier row off ${l.rows.tierRowOff}, sums off ${d.rows.mismatches} of ${big(d.rows.cards)} -->`,
          signs,
        ],
      });
    else
      out.push({
        title: 'Signs on the plate',
        answer: `0.5.11 shows a sign in place of the number, a minus on ${pct(d.frozen, SIGNS[0])}% of the frozen Test cards, with 0.5.10's picks.`,
        lines: [
          `Minus, under ${at[0]}: ${both(SIGNS[0])}. <!-- ${big(d.frozen.cards)} frozen cards, ${big(d.fresh.cards)} fresh -->`,
          `Tilde, ${at[0]} to under ${at[1]}: ${both(SIGNS[1])}.`,
          `One plus, ${at[1]} to under ${at[2]}: ${both(SIGNS[2])}.`,
          `Two plus, ${at[2]} to under ${at[3]}: ${both(SIGNS[3])}.`,
          `Three plus, ${at[3]} or more: ${both(SIGNS[4])}.`,
          rowsLine,
          e.cards
            ? `Of ${big(e.cards)} enhanced Test cards, ${big(e.over1)} have an Enhanced row above 1.00 (lowest ${f2(e.min)}), and ${big(e.plainWithRow)} plain cards have one.`
            : 'No Test card was enhanced.',
        ],
      });
  }
  return out;
}

/** The screens as Markdown: the title line `# High-elo drafts — <date> — <title>`, each other screen a heading one level lower. */
export function screensMd(sc: Screen[], date: string, level = 1): string[] {
  const h = (n: number): string => '#'.repeat(n);
  const body = (s: Screen): string[] => [`**Answer:** ${s.answer}`, '', ...s.lines.flatMap((l) => [l, ''])];
  const [t, ...rest] = sc;
  return [`${h(level)} High-elo drafts — ${date} — ${t.title}`, '', ...body(t), ...rest.flatMap((s) => [`${h(level + 1)} ${s.title}`, '', ...body(s)])];
}
