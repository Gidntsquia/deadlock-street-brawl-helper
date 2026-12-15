import { rng } from './sets.ts';

const RESAMPLES = 200;
const SEED = 1;
const MARGIN_BINS = [0.1, 0.3, 0.5, 1, 2, Infinity];

export interface Rate {
  value: number;
  se: number;
  sets: number;
  matches: number;
}
export interface SetScore {
  row: number;
  m: number;
  hit: number;
  margin: number;
  round: number;
  hero: number;
  tier: number;
  enhanced: number;
  loss: number;
}
export interface RerollScore {
  row: number;
  m: number;
  round: number;
  rerolled: number;
  called: number;
}
export interface Scores {
  y1: SetScore[];
  rerolls: RerollScore[];
}

export function clusterRate(items: { m: number; v: number }[]): Rate {
  const by = new Map<number, { sum: number; n: number }>();
  for (const x of items) {
    const g = by.get(x.m) ?? { sum: 0, n: 0 };
    g.sum += x.v;
    g.n++;
    by.set(x.m, g);
  }
  const groups = [...by].sort((a, b) => a[0] - b[0]).map(([, g]) => g);
  const draw = rng(SEED);
  const means: number[] = [];
  for (let k = 0; k < RESAMPLES && groups.length; k++) {
    let sum = 0;
    let n = 0;
    for (let i = 0; i < groups.length; i++) {
      const g = groups[Math.floor(draw() * groups.length)];
      sum += g.sum;
      n += g.n;
    }
    means.push((100 * sum) / n);
  }
  const mean = means.reduce((a, b) => a + b, 0) / Math.max(1, means.length);
  const se = means.length > 1 ? Math.sqrt(means.reduce((a, b) => a + (b - mean) ** 2, 0) / (means.length - 1)) : 0;
  const total = items.reduce((a, x) => a + x.v, 0);
  return { value: items.length ? (100 * total) / items.length : 0, se, sets: items.length, matches: groups.length };
}

export function pairedGain<T extends { row: number; m: number }>(now: T[], ref: T[], of: (x: T) => number): Rate {
  const was = new Map(ref.map((x) => [x.row, of(x)]));
  return clusterRate(now.flatMap((x) => (was.has(x.row) ? [{ m: x.m, v: of(x) - (was.get(x.row) as number) }] : [])));
}

export const hitOfSet = (x: SetScore): number => x.hit;
export const agreed = (x: RerollScore): number => (x.called === x.rerolled ? 1 : 0);

const f2 = (v: number): string => v.toFixed(2);
const signed = (v: number): string => `${v >= 0 ? '+' : ''}${f2(v)}`;

interface Group<T> {
  name: string;
  of: (x: T) => string;
}
function marginBin(x: SetScore): string {
  const i = MARGIN_BINS.findIndex((under) => x.margin < under);
  const from = i > 0 ? MARGIN_BINS[i - 1] : 0;
  return MARGIN_BINS[i] === Infinity ? `${from} or more` : `${from} to ${MARGIN_BINS[i]}`;
}

function groupTable<T extends { row: number; m: number }>(now: T[], ref: T[] | null, g: Group<T>, of: (x: T) => number): string[] {
  const keys = [...new Set(now.map(g.of))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const rows = keys.map((key) => {
    const mine = now.filter((x) => g.of(x) === key);
    const rate = clusterRate(mine.map((x) => ({ m: x.m, v: of(x) })));
    const gain = ref ? pairedGain(mine, ref, of) : null;
    return `| ${key} | ${rate.sets} | ${f2(rate.value)} | ${f2(rate.se)} | ${gain ? `${signed(gain.value)} (SE ${f2(gain.se)})` : 'none'} |`;
  });
  return [`### By ${g.name}`, '', `| ${g.name} | Sets | Agreement | SE | Against the reference |`, '| --- | --- | --- | --- | --- |', ...rows, ''];
}

export function slicesText(now: Scores, ref: Scores | null, heroName: (id: number) => string): string {
  const y1Groups: Group<SetScore>[] = [
    { name: 'round', of: (x) => String(x.round) },
    { name: 'tier of the kept card', of: (x) => String(x.tier) },
    { name: 'margin between the top two cards', of: marginBin },
    { name: 'Enhanced card in the set', of: (x) => (x.enhanced ? 'yes' : 'no') },
    { name: 'hero', of: (x) => heroName(x.hero) },
  ];
  const all = clusterRate(now.y1.map((x) => ({ m: x.m, v: x.hit })));
  const rer = clusterRate(now.rerolls.map((x) => ({ m: x.m, v: agreed(x) })));
  return [
    '# Slices of the loop score',
    '',
    `Y1 ${f2(all.value)} (SE ${f2(all.se)}) on ${all.sets} sets of ${all.matches} matches. Re-roll agreement ${f2(rer.value)} (SE ${f2(rer.se)}) on ${rer.sets} sets.`,
    '',
    '## Y1',
    '',
    ...y1Groups.flatMap((g) => groupTable(now.y1, ref?.y1 ?? null, g, hitOfSet)),
    '## Re-roll agreement',
    '',
    ...groupTable(now.rerolls, ref?.rerolls ?? null, { name: 'round', of: (x) => String(x.round) }, agreed),
    ...groupTable(now.rerolls, ref?.rerolls ?? null, { name: 'what the player did', of: (x) => (x.rerolled ? 're-rolled' : 'took a card') }, agreed),
  ].join('\n');
}
