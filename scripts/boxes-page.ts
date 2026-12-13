// Draws the hover boxes of a saved log's drafts and the heroes' ability orders as pages a phone can show (report/boxes-0514/).
// One page per logged draft (the three plates with their three-row boxes, and the re-roll box where there is one), one page per hero
// (the five sets of the most common high-elo order, data/ability-orders.json). Prints each draft's added ms and dealt re-rolls,
// and replays the log's `SBH ability` lines by round, printing the marks at each round's start beside the points bought.
// Exits 1 when a best-now line is not the suggested card's box total or a round's marks are not its purchases.
//   npx tsx scripts/boxes-page.ts <saved log> [out dir] [hero names, comma separated]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { draftLog, plateCells, REROLL_HEADING, rerollLines, tipLines } from '../src/draft/display.ts';
import { AP_SUMS, orderPlan, PILL_COST, type PipState } from '../src/draft/pips.ts';
import type { Call, Plate } from '../src/draft/types.ts';
import { ROOT } from './lib.ts';
import { callAs, parseLog, type Line } from './report.ts';
import { choicesOf, readsOf, type Choice } from './report-choices.ts';
import { fullData } from './slim.ts';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const COLOUR = ['#EC9719', '#7BBA1D', '#CE90FF'];
const STYLE = `<style>
body{background:#2a2d28;color:#FFEFD7;font:15px Noto Sans,sans-serif;margin:12px}
h1{font-size:19px;margin:0 0 6px}h2{font-size:16px;margin:16px 0 6px}p{margin:6px 0}
.card{margin:12px 0}.card .name{font-size:14px;margin:3px 0}
.plate{display:inline-flex;align-items:center;height:40px;padding:0 10px;background:#10130De6;white-space:nowrap}
.plate b,.plate span{font-size:20px;color:#FFEFD7aa;margin-right:8px}
.plate b{font-size:22px;text-transform:uppercase}
.plate.take{border:2px solid #FFEFD7}.plate.take b,.plate.take span{color:#10130D}
.plate.dim{opacity:.45}
.plate.reroll{border:2px solid #FFEFD7}.plate.reroll b{color:#FFEFD7;font-size:18px;margin:0}
.tip{display:inline-block;padding:6px 10px;background:#10130Df2;border:1px solid #FFEFD733;border-radius:2px;vertical-align:top}
.tip div{font-size:13px;line-height:17px;padding-left:14px;text-indent:-14px}
.small{font-size:13px;color:#FFEFD7aa}
table{border-collapse:collapse;width:100%}td,th{vertical-align:top;text-align:left;padding:6px 5px;border-top:1px solid #FFEFD733;font-size:14px;line-height:19px}
th{color:#FFEFD7aa;font-weight:normal;white-space:nowrap}
</style>`;
const page = (title: string, body: string): string =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>${STYLE}${body}\n`;

function plateHtml(p: Plate, k: number): string {
  const c = plateCells(p);
  const take = p.look === 'take';
  const cells = [`<b>${esc(p.grade)}</b>`, ...[c.score, c.enh, c.bon].filter(Boolean).map((s) => `<span>${esc(s)}</span>`)].join('');
  return `<div class="plate${take ? ' take' : ''}${p.look === 'other' ? ' dim' : ''}"${take ? ` style="background:${COLOUR[k % 3]}"` : ''}>${cells}</div>`;
}
const tipHtml = (lines: string[]): string => `<div class="tip">${lines.map((l) => `<div>${esc(l)}</div>`).join('')}</div>`;

type Full = ReturnType<typeof fullData>;
interface Orders {
  heroes: Record<string, { name: string; rounds: number[]; sets: string[][]; matches: number; wins: number; full: number }>;
  model: string[];
}
interface Totals {
  rerolls: number;
  logged: number;
  boxed: number;
  differ: number;
  slowest: number;
}

/** `Label -1.65` as hundredths. */
function centsOf(line: string): number {
  const x = /([+−]?)(\d+\.\d\d)$/.exec(line);
  if (!x) throw new Error(`no number in "${line}"`);
  return Math.round(Number(x[2]) * 100) * (x[1] === '−' ? -1 : 1) + 0;
}

/** Every `SBH draft` line is one drawing of the plates: a set is drawn again when an owned item or a bonus name is read. */
function drawnOf(lines: Line[], saved: Choice[], log: string): Choice[] {
  const didOf = new Map(saved.map((c) => [c.draft, c.did]));
  const out: Choice[] = [];
  for (const l of lines) {
    const v = l.value;
    if (l.kind !== 'draft' || !v || !Array.isArray(v.cards)) continue;
    out.push({ log: basename(log), version: '', at: l.at, draft: v.draft, reads: readsOf(v), did: didOf.get(v.draft) ?? 'not logged' });
  }
  return out;
}

interface Drawing {
  ch: Choice;
  n: number;
  k: number;
  of: number;
  sets: number;
  total: number;
  heroName: (id: number) => string;
}

function drawingHtml(d: Drawing, call: Call, boxes: string[][], box: string[]): string {
  const { ch } = d;
  const cards = call.plates
    .map((p, k) => `<div class="card"><div class="name">${esc(p.name)}${p.enhanced ? ', enhanced' : ''}</div>${plateHtml(p, k)} ${tipHtml(boxes[k])}</div>`)
    .join('');
  const rerollPart = call.reroll
    ? `<h2>Re-roll plate and its hover box</h2><div class="card"><div class="plate reroll"><b>RE-ROLL THIS SET</b></div> ${tipHtml(box)}</div>`
    : box.length
      ? `<h2>No re-roll is called, so no re-roll plate is drawn. Its box would read</h2><div class="card">${tipHtml(box)}</div>`
      : '<p class="small">No re-roll is called, so no re-roll plate is drawn.</p>';
  return page(
    `Draft ${ch.draft}`,
    `<h1>${esc(d.heroName(ch.reads.hero))}, set ${ch.draft} of ${d.sets}, round ${ch.reads.round}</h1>
<p class="small">Picture ${d.n + 1} of ${d.total}: drawing ${d.k} of ${d.of} of this set. 0.5.14's plates and hover boxes on the draft logged at ${esc(ch.at)} ET. Call: ${esc(call.call)}. You: ${esc(ch.did)}.</p>
${cards}
${rerollPart}`,
  );
}

/** One drawing: its page, its console lines, and the check that the best-now line is the suggested card's box total. */
function drawOne(d: Drawing, dir: string, t: Totals): void {
  const { ch } = d;
  const t0 = performance.now();
  callAs(ch.reads, 13);
  const t1 = performance.now();
  const call = callAs(ch.reads, 14);
  const added = performance.now() - t1 - (t1 - t0);
  if (!call) throw new Error(`draft ${ch.draft}: no call`);
  const boxes = call.plates.map((p) => tipLines(p));
  const bad = boxes.findIndex((b, k) => call.plates[k].itemId !== null && b.length !== 3);
  if (bad >= 0) throw new Error(`draft ${ch.draft}: card ${bad + 1} has ${boxes[bad].length} lines`);
  const box = rerollLines(call);
  if (call.reroll && box.length !== 6 && box.length !== 3) throw new Error(`draft ${ch.draft}: a re-roll with ${box.length} box lines`);
  if (call.reroll) t.rerolls++;
  // the suggested card: the highest model score, the first slot on a tie (the card the plates would mark with no re-roll)
  const top = call.plates.reduce((a, p) => ((p.score ?? -Infinity) > (a.score ?? -Infinity) ? p : a));
  const total = (top.model ?? []).reduce((a, row) => a + row.cents, 0);
  const dl = draftLog(call);
  if (dl.best !== undefined && dl.expected !== undefined) t.logged++;
  writeFileSync(join(dir, `draft-${String(d.n + 1).padStart(2, '0')}.html`), drawingHtml(d, call, boxes, box));
  console.log(
    `picture ${d.n + 1}, draft ${ch.draft} (${d.k}/${d.of}) r${ch.reads.round}: ${call.plates.map((p, k) => `${p.name}${p.enhanced ? ' (enhanced)' : ''} ${p.grade}${plateCells(p).score} ${p.score} [${boxes[k].join(' | ')}]`).join('; ')}; call ${call.call}; you ${ch.did}`,
  );
  if (box[0] === REROLL_HEADING) {
    t.boxed++;
    t.slowest = Math.max(t.slowest, added);
    const same = centsOf(box[1]) === total && total === Math.round((top.score as number) * 100) + 0;
    if (!same) t.differ++;
    console.log(
      `    re-roll box${call.reroll ? '' : ' (not called)'}: ${box.join(' | ')}; suggested card ${top.name}, its box total ${(total / 100).toFixed(2)}: ${same ? 'equal' : 'DIFFERENT'}; added ${added.toFixed(0)} ms to the replay's ${(t1 - t0).toFixed(0)} ms as rules 13, ${dl.deals} deals; log best ${dl.best}, expected ${dl.expected}, re-roll points best ${dl.poolBest}, expected ${dl.poolExpected}, gain ${dl.gain}, hold ${dl.hold}, chance ${dl.chance}`,
    );
  } else if (box.length) console.log(`    re-roll box, no model numbers: ${box.join(' | ')}`);
}

function drawings(lines: Line[], saved: Choice[], log: string, dir: string, heroName: (id: number) => string): void {
  const t: Totals = { rerolls: 0, logged: 0, boxed: 0, differ: 0, slowest: 0 };
  // the caches both rules share are filled before any call is timed
  if (saved[0]) callAs(saved[0].reads, 13);
  const drawn = drawnOf(lines, saved, log);
  const sets = new Set(drawn.map((d) => d.draft)).size;
  const nth = new Map<number, number>();
  drawn.forEach((ch, n) => {
    const k = (nth.get(ch.draft) ?? 0) + 1;
    nth.set(ch.draft, k);
    const of = drawn.filter((x) => x.draft === ch.draft).length;
    drawOne({ ch, n, k, of, sets, total: drawn.length, heroName }, dir, t);
  });
  console.log(`${drawn.length} drawings of ${sets} sets, ${t.rerolls} with a re-roll called; SBH draft of the replay carries best and expected on ${t.logged}`);
  console.log(
    `re-roll boxes on the cards' scale: ${t.boxed}; best-now line equal to the suggested card's box total on ${t.boxed - t.differ}, different on ${t.differ}; most time added to one draft ${t.slowest.toFixed(0)} ms`,
  );
  if (t.differ) process.exitCode = 1;
}

function kitOf(full: Full, id: number): string[] {
  const h = full.heroes.find((x) => x.id === id);
  if (!h) throw new Error(`no hero ${id}`);
  return (h.abilities as string[])
    .slice(0, 4)
    .map((c) => (full.abilities as { class_name: string; name: string }[]).find((a) => a.class_name === c)?.name ?? c);
}

function orderPages(full: Full, orders: Orders, heroes: string[], dir: string): void {
  for (const name of heroes) {
    const hero = full.heroes.find((h) => h.name === name);
    if (!hero) throw new Error(`no hero ${name}`);
    const o = orders.heroes[String(hero.id)];
    const names = kitOf(full, hero.id);
    const body = o
      ? `<p class="small">0.5.14 marks these pills, a round at a time. Used in ${o.matches.toLocaleString('en-US')} of ${o.full.toLocaleString('en-US')} high-elo matches with all 12 points; ${o.wins.toLocaleString('en-US')} of them won.</p>
<table>${o.sets.map((s, r) => `<tr><th>Round ${r + 1}<br>${[6, 6, 5, 5, 10][r]} points</th><td>${s.map((p) => `${esc(names[Number(p[0]) - 1])} ${p[2]}`).join('<br>')}</td></tr>`).join('')}</table>
<p class="small">Slots, left to right: ${names.map((x, k) => `${k + 1} ${esc(x)}`).join(', ')}. The number after a name is the pill: 1 costs 1 point, 2 costs 2, 3 costs 5.</p>`
      : `<p>No order with 30 matches: the marks stay the model's.</p>`;
    writeFileSync(
      join(dir, `order-${name.toLowerCase()}.html`),
      page(`${name} ability order`, `<h1>${esc(name)}: the most common high-elo ability order</h1>${body}`),
    );
    console.log(
      `${name}: ${o ? o.sets.map((s, r) => `R${r + 1} ${s.map((p) => `${names[Number(p[0]) - 1]}${p[2]}`).join(' ')}`).join(' | ') : "model's marking"}`,
    );
  }
}

/** The log's own ability points, a round at a time, against the marks at the start of the round. */
function abilityReplay(lines: Line[], hero: number, orders: Orders, heroName: (id: number) => string): void {
  const bought = lines.filter((l) => l.kind === 'ability' && l.value).map((l) => (Number(l.value?.ability) - 1) * 3 + Number(l.value?.level) - 1);
  if (!bought.length) {
    console.log('no SBH ability line in this log: nothing to replay');
    return;
  }
  const rounds = orders.heroes[String(hero)]?.rounds;
  if (!rounds) throw new Error(`${heroName(hero)} has no order`);
  const pillName = (i: number): string => `${Math.floor(i / 3) + 1}.${(i % 3) + 1}`;
  const state: PipState[] = Array.from({ length: 12 }, () => ({ bought: false, buyable: false }));
  let spent = 0;
  let at = 0;
  let off = 0;
  for (let r = 1; r <= 5; r++) {
    const marks = orderPlan(rounds, r, state).marks.map((m) => m.ability * 3 + m.tier - 1);
    const mine: number[] = [];
    while (at < bought.length && spent + PILL_COST[bought[at] % 3] <= AP_SUMS[r - 1]) {
      spent += PILL_COST[bought[at] % 3];
      mine.push(bought[at++]);
    }
    const same = [...marks].sort((a, b) => a - b).join() === [...mine].sort((a, b) => a - b).join();
    if (!same) off++;
    console.log(
      `replay ${heroName(hero)} round ${r}: marked ${marks.map(pillName).join(' ') || 'none'}; bought ${mine.map(pillName).join(' ') || 'none'}; ${same ? 'equal' : 'DIFFERENT'}`,
    );
    for (const i of mine) state[i].bought = true;
  }
  console.log(`replay: marks equal purchases in ${5 - off} of 5 rounds (${bought.length} points bought)`);
  if (off) process.exitCode = 1;
}

function main(): void {
  const log = process.argv[2];
  if (!log) throw new Error('usage: npx tsx scripts/boxes-page.ts <saved log> [out dir] [heroes]');
  const dir = process.argv[3] ?? join(ROOT, 'report', 'boxes-0514');
  const heroes = (process.argv[4] ?? 'Solomon,Infernus,Shiv,Kelvin').split(',');
  mkdirSync(dir, { recursive: true });
  const full = fullData();
  const heroName = (id: number): string => full.heroes.find((h) => h.id === id)?.name ?? `hero ${id}`;
  const lines = parseLog(readFileSync(log, 'utf8'));
  const saved = choicesOf(lines, basename(log));
  drawings(lines, saved, log, dir, heroName);
  const orders = JSON.parse(readFileSync(join(ROOT, 'data', 'ability-orders.json'), 'utf8')) as Orders;
  orderPages(full, orders, heroes, dir);
  abilityReplay(lines, saved[0].reads.hero, orders, heroName);
}
main();
