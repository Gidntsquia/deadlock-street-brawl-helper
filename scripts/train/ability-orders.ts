import { createReadStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';
import { AP_SUMS, orderPlan, PILL_COST, pipPlan, type PipState, roundsOfOrder } from '../../src/draft/core/pip-plan.ts';
import { abilityToken, modelHasAbilities, nextChances, type ModelFile, type Token } from '../../src/draft/core/sequence-model.ts';
import { ROOT } from '../paths.ts';
import { fullData, fullInput, pillRoundsOf, type FullData } from '../build/bundle-data.ts';
import { type OrderBook, WIN_ORDER_MIN, winOrders } from './rounds/orders.ts';

const QUAL_META = join(ROOT, 'build', 'train', 'qual-meta.jsonl.gz');
export const ORDERS = join(ROOT, 'data', 'ability-orders.json');
export const FIRST_TEST = 149643942;
export const ORDER_MIN = 30;

interface OrderCount {
  rounds: number[];
  matches: number;
  wins: number;
}
export class OrderTally {
  full = 0;
  private by = new Map<string, OrderCount>();
  add(pills: number[], win: boolean): void {
    const rounds = roundsOfOrder(pills);
    if (!rounds) return;
    this.full++;
    const key = rounds.join('');
    let c = this.by.get(key);
    if (!c) this.by.set(key, (c = { rounds, matches: 0, wins: 0 }));
    c.matches++;
    if (win) c.wins++;
  }
  ranked(): OrderCount[] {
    return [...this.by.values()].sort((a, b) => b.matches - a.matches || b.wins - a.wins || lowerSlotsFirst(a.rounds, b.rounds));
  }
  lead(min = ORDER_MIN): OrderCount | null {
    const top = this.ranked()[0];
    return top && top.matches >= min ? top : null;
  }
}
export function lowerSlotsFirst(a: number[], b: number[]): number {
  for (let i = 0; i < 12; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}
export function setsOf(rounds: number[]): string[][] {
  return [1, 2, 3, 4, 5].map((r) =>
    rounds
      .map((x, i) => ({ x, i }))
      .filter((p) => p.x === r)
      .sort((a, b) => PILL_COST[a.i % 3] - PILL_COST[b.i % 3] || a.i - b.i)
      .map((p) => `${Math.floor(p.i / 3) + 1}.${(p.i % 3) + 1}`),
  );
}

export function roundsPlayed(pills: number[]): { sets: number[][]; closed: number } {
  const sets: number[][] = [[], [], [], [], []];
  let spent = 0;
  let last = 0;
  for (const i of pills) {
    spent += PILL_COST[i % 3];
    const r = AP_SUMS.findIndex((s) => s >= spent);
    if (r < 0) break;
    sets[r].push(i);
    last = r + 1;
  }
  return { sets, closed: spent >= AP_SUMS[AP_SUMS.length - 1] ? 5 : Math.max(0, last - 1) };
}

interface Row {
  m: number;
  w: number;
  seq: Token[];
}
interface HeroRow {
  id: number;
  name: string;
  abilities: string[];
}
interface Score {
  rounds: number;
  model: number;
  order: number;
}
interface HeroScore extends Score {
  name: string;
  fitMatches: number;
}
interface Counted {
  rows: number;
  all: Map<number, OrderTally>;
  fit: Map<number, OrderTally>;
  test: Map<number, Row[]>;
}
const same = (a: number[], b: number[]): boolean => a.length === b.length && [...a].sort((x, y) => x - y).join() === [...b].sort((x, y) => x - y).join();

function tallyOf(by: Map<number, OrderTally>, hero: number): OrderTally {
  let t = by.get(hero);
  if (!t) by.set(hero, (t = new OrderTally()));
  return t;
}

function readPicks(p: [number, number, number, number][], bar: Map<number, number>, items: Set<number>): { seq: Token[]; pills: number[] } {
  const seq: Token[] = [];
  const pills: number[] = [];
  for (const [, id, , bits] of p) {
    const a = bar.get(id);
    if (a !== undefined) {
      const tier = bits === 3 ? 1 : bits === 7 ? 2 : bits === 15 ? 3 : 0;
      if (!tier) continue;
      seq.push(abilityToken(a, tier));
      pills.push(a * 3 + tier - 1);
    } else if (items.has(id) && bits <= 1) seq.push(id);
  }
  return { seq, pills };
}

async function countMatches(heroes: HeroRow[], items: Set<number>, idOf: Map<string, number>): Promise<Counted> {
  const bars = new Map<number, Map<number, number>>(
    heroes.map((h) => [h.id, new Map<number, number>(h.abilities.slice(0, 4).map((c, k) => [idOf.get(c) ?? -1, k]))]),
  );
  const out: Counted = { rows: 0, all: new Map(), fit: new Map(), test: new Map() };
  const lines = createInterface({ input: createReadStream(QUAL_META).pipe(createGunzip()), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line) continue;
    const r = JSON.parse(line) as { m: number; h: number; w: number; p: [number, number, number, number][] };
    const bar = bars.get(r.h);
    if (!bar) continue;
    out.rows++;
    const { seq, pills } = readPicks(r.p, bar, items);
    tallyOf(out.all, r.h).add(pills, r.w === 1);
    if (r.m < FIRST_TEST) tallyOf(out.fit, r.h).add(pills, r.w === 1);
    else out.test.set(r.h, [...(out.test.get(r.h) ?? []), { m: r.m, w: r.w, seq }]);
  }
  return out;
}

interface Shipped {
  name: string;
  rounds: number[];
  sets: string[][];
  matches: number;
  wins: number;
  full: number;
  rate?: number;
}

function leadingOrders(heroes: HeroRow[], all: Map<number, OrderTally>, book: OrderBook): { shipped: Record<string, Shipped>; onModel: string[] } {
  const shipped: Record<string, Shipped> = {};
  const onModel: string[] = [];
  for (const h of heroes) {
    const t = all.get(h.id);
    const lead = t?.lead() ?? null;
    const won = book.best(h.id);
    if (won)
      shipped[String(h.id)] = {
        name: h.name,
        rounds: won.rounds,
        sets: setsOf(won.rounds),
        matches: won.matches,
        wins: won.wins,
        full: won.full,
        rate: won.rate,
      };
    else if (!t || !lead) onModel.push(h.name);
    else shipped[String(h.id)] = { name: h.name, rounds: lead.rounds, sets: setsOf(lead.rounds), matches: lead.matches, wins: lead.wins, full: t.full };
  }
  return { shipped, onModel };
}

interface Marking {
  model: ModelFile | null;
  toks: Token[];
  hero: number;
  tie: number[] | null;
  hasModel: boolean;
  lead: OrderCount | null;
}

function hitsAt(c: Marking, seq: Token[], r: number, bought: boolean[], want: number[]): { old: boolean; now: boolean } {
  const state: PipState[] = bought.map((b) => ({ bought: b, buyable: false }));
  const memo: (number[] | null)[] = [];
  const chances = (planned: { ability: number; tier: number }[]): number[] | null =>
    (memo[planned.length] ??= nextChances(c.model, c.hero, [...seq, ...planned.map((x) => abilityToken(x.ability, x.tier))], c.toks));
  const old = pipPlan(c.tie, r, state, c.hasModel ? (a, t, planned) => chances(planned)?.[a * 3 + t - 1] ?? 0 : null);
  const now = c.lead ? orderPlan(c.lead.rounds, r, state) : old;
  const marks = (p: { marks: { ability: number; tier: number }[] }): number[] => p.marks.map((m) => m.ability * 3 + m.tier - 1);
  return { old: same(marks(old), want), now: same(marks(now), want) };
}

function scoreRow(c: Marking, row: Row, totals: { sum: Score; byRound: Score[]; mine: Score }): boolean {
  const played = roundsPlayed(row.seq.filter((t) => t < 0).map((t) => -t - 1));
  if (!played.closed) return false;
  const bought = new Array<boolean>(12).fill(false);
  let at = 0;
  for (let r = 1; r <= played.closed; r++) {
    const want = played.sets[r - 1];
    if (want.length) {
      while (at < row.seq.length && !(row.seq[at] < 0 && -row.seq[at] - 1 === want[0])) at++;
      const hit = hitsAt(c, row.seq.slice(0, at).slice(-80), r, bought, want);
      for (const s of [totals.sum, totals.byRound[r - 1], totals.mine]) {
        s.rounds++;
        if (hit.old) s.model++;
        if (hit.now) s.order++;
      }
    }
    for (const i of want) bought[i] = true;
  }
  return true;
}

function agreementOf(full: FullData, heroes: HeroRow[], counted: Counted) {
  const modelPath = join(ROOT, 'data', 'model.json');
  const model: ModelFile | null = existsSync(modelPath) ? (JSON.parse(readFileSync(modelPath, 'utf8')) as ModelFile) : null;
  const toks: Token[] = [];
  for (let a = 0; a < 4; a++) for (let t = 1; t <= 3; t++) toks.push(abilityToken(a, t));
  const sum = { matches: 0, rounds: 0, model: 0, order: 0 };
  const byRound: Score[] = [1, 2, 3, 4, 5].map(() => ({ rounds: 0, model: 0, order: 0 }));
  const perHero: Record<string, HeroScore> = {};
  const onModel: string[] = [];
  for (const h of heroes) {
    const lead = counted.fit.get(h.id)?.lead() ?? null;
    if (!lead) onModel.push(h.name);
    const input = fullInput(full, h.id);
    const c: Marking = { model, toks, hero: h.id, tie: input ? pillRoundsOf(input) : null, hasModel: !!model && modelHasAbilities(model, h.id), lead };
    const mine: HeroScore = { name: h.name, rounds: 0, model: 0, order: 0, fitMatches: lead?.matches ?? 0 };
    for (const row of counted.test.get(h.id) ?? []) if (scoreRow(c, row, { sum, byRound, mine })) sum.matches++;
    perHero[String(h.id)] = mine;
  }
  const share = (n: number, d: number): number => (d ? Math.round((n / d) * 10000) / 10000 : 0);
  return {
    firstTest: FIRST_TEST,
    matches: sum.matches,
    rounds: sum.rounds,
    model: { hits: sum.model, share: share(sum.model, sum.rounds) },
    order: { hits: sum.order, share: share(sum.order, sum.rounds) },
    byRound: byRound.map((r, i) => ({ round: i + 1, rounds: r.rounds, model: share(r.model, r.rounds), order: share(r.order, r.rounds) })),
    onModel,
    heroes: perHero,
  };
}

async function main(): Promise<void> {
  if (!existsSync(QUAL_META)) throw new Error(`${QUAL_META} is missing: run npm run qualifying:meta`);
  const full = fullData();
  const idOf = new Map<string, number>((full.abilities as { class_name: string; id: number }[]).map((a) => [a.class_name, a.id]));
  const heroes = [...(full.heroes as HeroRow[])].sort((a, b) => a.id - b.id);
  const items = new Set<number>(
    (full.items as { id: number; disabled?: boolean; item_tier: number }[]).filter((i) => !i.disabled && i.item_tier >= 1).map((i) => i.id),
  );
  const counted = await countMatches(heroes, items, idOf);
  const { shipped, onModel } = leadingOrders(heroes, counted.all, await winOrders());
  const agreement = agreementOf(full, heroes, counted);
  const out = {
    source:
      'build/train/rounds/matches.jsonl.gz (npm run rounds:fetch): the order with the highest player-adjusted round-win rate among orders in 2,500 or more Fit matches of public Street Brawl; a hero with none keeps the leading high-elo order of build/train/qual-meta.jsonl.gz (npm run qualifying:meta)',
    rows: counted.rows,
    min: ORDER_MIN,
    winMin: WIN_ORDER_MIN,
    heroes: shipped,
    model: onModel,
    agreement,
  };
  writeFileSync(ORDERS, `${JSON.stringify(out)}\n`);
  const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
  console.log(`${counted.rows} player-matches; ${Object.keys(shipped).length} heroes with an order, on the model's marking: ${onModel.join(', ') || 'none'}`);
  for (const [id, h] of Object.entries(shipped))
    console.log(
      `  ${h.name} (${id}): ${h.sets.map((s, i) => `R${i + 1} ${s.join(' ')}`).join(' | ')}; ${h.matches} of ${h.full} full orders, ${h.wins} wins${h.rate === undefined ? ', the high-elo order' : `, player-adjusted round-win rate ${(100 * h.rate).toFixed(2)}%`}`,
    );
  console.log(
    `agreement on ${agreement.rounds} player-rounds of ${agreement.matches} matches from ${FIRST_TEST}: model ${pct(agreement.model.share)}, high-elo order ${pct(agreement.order.share)}; Fit heroes on the model's marking: ${agreement.onModel.join(', ') || 'none'}`,
  );
  for (const r of agreement.byRound) console.log(`  round ${r.round}: ${r.rounds} rounds, model ${pct(r.model)}, order ${pct(r.order)}`);
  console.log(`wrote ${ORDERS}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
