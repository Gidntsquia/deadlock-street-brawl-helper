// npm run abilities: every hero's most common high-elo ability order, for the marks on the ability pills.
// Reads build/train/qual-meta.jsonl.gz (npm run qualifying:meta: the qualifying player-matches of the drafts window, no
// account id) and writes data/ability-orders.json:
//  - per hero, the order most players with all 12 points used. An order is five sets, one per round: a point belongs to
//    the first round whose summed points (6, 12, 17, 22, 32) cover the summed cost so far (`roundsOfOrder`). Two orders
//    with the same count: more wins first, then the one that puts the lower slots earlier.
//  - a hero whose leading order has under ORDER_MIN matches gets none and keeps the build-fit model's marking.
//  - `agreement`: orders counted the same way from the matches below FIRST_TEST only, scored on the later matches. A
//    player-round counts when the player went on to spend points of a later round (or spent all 32); it is a hit when the
//    pills the mod would mark at the round's first purchase equal the pills the player bought with that round's points.
//    The old marking (the model's next-pick chance, `pipPlan`) and the new one (`orderPlan`) are scored on the same rounds.
// No network. About 2 minutes.
import { createReadStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';
import { AP_SUMS, orderPlan, PILL_COST, pipPlan, type PipState, roundsOfOrder } from '../../src/draft/pips.ts';
import { abilityToken, modelHasAbilities, nextChances, type ModelFile, type Token } from '../../src/draft/model.ts';
import { ROOT } from '../lib.ts';
import { fullData, fullInput, pillRoundsOf, type FullData } from '../slim.ts';

const QUAL_META = join(ROOT, 'build', 'train', 'qual-meta.jsonl.gz');
export const ORDERS = join(ROOT, 'data', 'ability-orders.json');
/** The first frozen Test match of the yardstick: orders for the agreement figure come from matches below it. */
export const FIRST_TEST = 149643942;
/** A hero's leading order is shipped when this many matches used it. */
export const ORDER_MIN = 30;

/** One full order as counted: the round per pill (ability * 3 + tier - 1), how many matches used it and how many won. */
interface OrderCount {
  rounds: number[];
  matches: number;
  wins: number;
}
/** The orders of a hero, counted: `add` takes a player's 12 pills in the order bought. */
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
  /** Most matches first; then more wins; then the order whose lower slots come in earlier rounds. */
  ranked(): OrderCount[] {
    return [...this.by.values()].sort((a, b) => b.matches - a.matches || b.wins - a.wins || lowerSlotsFirst(a.rounds, b.rounds));
  }
  /** The order to ship: the leading one when `min` or more matches used it, else null (the hero keeps the model's marking). */
  lead(min = ORDER_MIN): OrderCount | null {
    const top = this.ranked()[0];
    return top && top.matches >= min ? top : null;
  }
}
/** Negative when `a` buys the lower slots earlier than `b`: the first pill, in bar order, that the two put in different rounds. */
export function lowerSlotsFirst(a: number[], b: number[]): number {
  for (let i = 0; i < 12; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}
/** The five sets of an order as `slot.tier` names, inside a round by cost and then by slot (the walk of `orderPlan`). */
export function setsOf(rounds: number[]): string[][] {
  return [1, 2, 3, 4, 5].map((r) =>
    rounds
      .map((x, i) => ({ x, i }))
      .filter((p) => p.x === r)
      .sort((a, b) => PILL_COST[a.i % 3] - PILL_COST[b.i % 3] || a.i - b.i)
      .map((p) => `${Math.floor(p.i / 3) + 1}.${(p.i % 3) + 1}`),
  );
}

/** A player's ability points of one match by round, for as far as he got: the pills per round and the rounds that are closed. */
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
  // a round is closed when a later round's points were spent, or every point of the match was
  return { sets, closed: spent >= AP_SUMS[AP_SUMS.length - 1] ? 5 : Math.max(0, last - 1) };
}

interface Row {
  m: number;
  w: number;
  /** Tokens in the order picked: item ids and ability points (`abilityToken`). */
  seq: Token[];
}
interface HeroRow {
  id: number;
  name: string;
  /** Ability class names; the first four are the bar. */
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

/** The pills and the pick tokens of one player-match, or null for a hero with no bar. */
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
}

/** Every hero's leading order, and the names of the heroes that keep the model's marking. */
function leadingOrders(heroes: HeroRow[], all: Map<number, OrderTally>): { shipped: Record<string, Shipped>; onModel: string[] } {
  const shipped: Record<string, Shipped> = {};
  const onModel: string[] = [];
  for (const h of heroes) {
    const t = all.get(h.id);
    const lead = t?.lead() ?? null;
    if (!t || !lead) onModel.push(h.name);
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

/** Both markings at one round of one player-match, as hits against the pills bought with that round's points. */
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

/** Scores one player-match's closed rounds into the given totals; false when no round was closed. */
function scoreRow(c: Marking, row: Row, totals: { sum: Score; byRound: Score[]; mine: Score }): boolean {
  const played = roundsPlayed(row.seq.filter((t) => t < 0).map((t) => -t - 1));
  if (!played.closed) return false;
  const bought = new Array<boolean>(12).fill(false);
  let at = 0;
  for (let r = 1; r <= played.closed; r++) {
    const want = played.sets[r - 1];
    if (want.length) {
      // the picks before the round's first point: what the mod has seen when that point is about to be bought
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

/** The agreement figure: orders from the Fit matches, both markings on the later matches' closed rounds. */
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
  const { shipped, onModel } = leadingOrders(heroes, counted.all);
  const agreement = agreementOf(full, heroes, counted);
  const out = {
    source: 'build/train/qual-meta.jsonl.gz (npm run qualifying:meta), high-elo Street Brawl player-matches of 2026-11-29 to 2026-12-06 ET',
    rows: counted.rows,
    min: ORDER_MIN,
    heroes: shipped,
    model: onModel,
    agreement,
  };
  writeFileSync(ORDERS, `${JSON.stringify(out)}\n`);
  const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
  console.log(`${counted.rows} player-matches; ${Object.keys(shipped).length} heroes with an order, on the model's marking: ${onModel.join(', ') || 'none'}`);
  for (const [id, h] of Object.entries(shipped))
    console.log(`  ${h.name} (${id}): ${h.sets.map((s, i) => `R${i + 1} ${s.join(' ')}`).join(' | ')}; ${h.matches} of ${h.full} full orders, ${h.wins} wins`);
  console.log(
    `agreement on ${agreement.rounds} player-rounds of ${agreement.matches} matches from ${FIRST_TEST}: model ${pct(agreement.model.share)}, high-elo order ${pct(agreement.order.share)}; Fit heroes on the model's marking: ${agreement.onModel.join(', ') || 'none'}`,
  );
  for (const r of agreement.byRound) console.log(`  round ${r.round}: ${r.rounds} rounds, model ${pct(r.model)}, order ${pct(r.order)}`);
  console.log(`wrote ${ORDERS}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
