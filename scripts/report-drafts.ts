// The High-elo drafts screens: the mod's call on the frozen and fresh Test sets as npm run yardstick:full wrote them to
// data/yardstick.json, your logged takes, and the ability order screen, in the screens format of docs/report-style.md
// (claude-config), to report/high-elo-drafts.md and one heading level lower as REPORT.md's section. No account id is
// read or printed here.
import type { Call } from '../src/draft/types.ts';
import type { CallAs, Choice } from './report-choices.ts';
import type { Scored, Yardstick } from './train/yardstick.ts';

/** The log and drafts the report always reads. */
export const PLAN_DRAFTS = { log: 'console-2026-12-09-1031.log', drafts: [1, 8] };
export const MAX_HIGH_ELO_SCREENS = 10;

/** One screen: its title, its one-sentence Answer, and its lines, each a full sentence (an HTML comment may follow). */
export interface Screen {
  title: string;
  answer: string;
  lines: string[];
}

const f1 = (x: number | null): string => (x === null ? 'none' : x.toFixed(1).replace(/^-0\.0$/, '0.0'));
const big = (n: number): string => n.toLocaleString('en-US');
/** The names of the cards tied for a call's first card at 2 decimals, the first card first. */
export function tiedNames(c: Call): string[] {
  const first = c.take
    ? c.plates[c.take - 1]
    : [...c.plates].filter((x) => x.score !== null).sort((a, b) => (b.score as number) - (a.score as number) || a.slot - b.slot)[0];
  if (!first) return [];
  if (first.score === null) return [first.name];
  const top = Math.round(first.score * 100);
  return [first.name, ...c.plates.filter((p) => p !== first && p.score !== null && Math.round(p.score * 100) === top).map((p) => p.name)];
}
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
/** How often the marks on the ability pills were the pills bought, the model's marks against the order's. */
export function abilityScreen(o: AbilityOrdersFile): Screen {
  const a = o.agreement;
  const pct = (x: number): string => `${f1(x * 100)}%`;
  const counts = Object.values(o.heroes).map((h) => h.matches);
  const open = a.byRound.filter((r) => r.round < 5);
  const last = a.byRound.find((r) => r.round === 5);
  return {
    title: 'Ability order',
    answer: `The marks from each hero's most common high-elo order were the pills bought in ${pct(a.order.share)} of later player-rounds, against ${pct(a.model.share)} for the model's marks.`,
    lines: [
      `Orders came from matches before ${a.firstTest} and were scored on ${big(a.rounds)} player-rounds of ${big(a.matches)} later matches. <!-- hits: model ${big(a.model.hits)}, order ${big(a.order.hits)} -->`,
      'A hit is a round whose marks at its first point are the pills its points bought.',
      `Model and order by round: ${open.map((r) => `${pct(r.model)} and ${pct(r.order)}`).join(', ')}${last ? `, and ${pct(last.model)} and ${pct(last.order)} in round 5` : ''}. <!-- rounds ${a.byRound.map((r) => big(r.rounds)).join(', ')}; round 5 has only the unbought pills left -->`,
      `The mod carries orders counted from all ${big(o.rows)} player-matches; a hero's leading order has ${big(Math.min(...counts))} to ${big(Math.max(...counts))} matches. <!-- ships at ${o.min} -->`,
      `Heroes on the model's marking: ${o.model.join(', ') || 'none'}. <!-- in the scored split: ${a.onModel.join(', ') || 'none'} -->`,
    ],
  };
}

const rate = (s: Scored, key: 'y1' | 'either'): string => `${f1(s[key].value)}% (SE ${f1(s[key].se)})`;

/** The screens; the first is the title screen, and the Ability order screen comes last when the orders file is there. */
export function highEloScreens(y: Yardstick | null, saved: Choice[], as: CallAs, orders: AbilityOrdersFile | null = null): Screen[] {
  if (!y)
    return [
      {
        title: 'No drafts read yet',
        answer: 'No high-elo drafts have been scored yet, so this part has no numbers.',
        lines: ['Run `npm run drafts:read` and then `npm run yardstick:full` to score them.'],
      },
    ];
  const { frozen, fresh } = y;
  const out: Screen[] = [
    {
      title: "The mod's call on high-elo drafts",
      answer: `The mod puts the card high-elo players kept first on ${f1(frozen.y1.value)}% of the frozen Test sets and ${f1(fresh.y1.value)}% of the fresh ones.`,
      lines: [
        'Each number is the percent of sets with the kept card first, with its SE in brackets.',
        `Frozen, ${big(frozen.sets)} sets of ${big(frozen.matches)} matches: ${rate(frozen, 'y1')}.`,
        `Fresh, ${big(fresh.sets)} sets of ${big(fresh.matches)} matches: ${rate(fresh, 'y1')}.`,
        `With a close second card counted: ${rate(frozen, 'either')} frozen and ${rate(fresh, 'either')} fresh.`,
        `${big(y.unread)} sets with an unread card are left out.`,
      ],
    },
  ];
  let takes = 0;
  let first = 0;
  let random = 0;
  for (const ch of saved) {
    if (!ch.did.startsWith('take ')) continue;
    const c = as(ch.reads, 14);
    if (!c) continue;
    takes++;
    random += 1 / ch.reads.cards.length;
    if (tiedNames(c).includes(ch.did.slice(5))) first++;
  }
  out.push({
    title: 'Your takes',
    answer: `Of your ${takes} logged takes, the mod's call puts your card first on ${first}.`,
    lines: [`A random pick would match ${random.toFixed(1)}.`, 'You saw the call of the build you ran, so this count partly shows how often you followed it.'],
  });
  if (orders) out.push(abilityScreen(orders));
  return out;
}

/** The screens as Markdown: the title line `# High-elo drafts — <date> — <title>`, each other screen a heading one level lower. */
export function screensMd(sc: Screen[], date: string, level = 1): string[] {
  const h = (n: number): string => '#'.repeat(n);
  const body = (s: Screen): string[] => [`**Answer:** ${s.answer}`, '', ...s.lines.flatMap((l) => [l, ''])];
  const [t, ...rest] = sc;
  return [`${h(level)} High-elo drafts — ${date} — ${t.title}`, '', ...body(t), ...rest.flatMap((s) => [`${h(level + 1)} ${s.title}`, '', ...body(s)])];
}
