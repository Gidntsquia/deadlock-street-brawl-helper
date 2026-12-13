// 0.5.14's hover boxes on the drafts of a saved log, the ability orders of heroes, and the log's ability points replayed,
// as pages a phone can show (report/boxes-0514/): one page per logged drawing of a draft (the three plates under rules 14, each with its
// three-row box, and the re-roll box of every draft that has re-roll numbers, on the RE-ROLL THIS SET plate where a re-roll is
// called) and one page per hero (the five sets of the most common high-elo order, data/ability-orders.json). Each draft
// with a re-roll box prints its best-now line beside the suggested card's box total, the time rules 14 adds to the call
// over rules 13 and the dealt re-rolls used. The replay walks the log's `SBH ability` lines by round and prints the marks
// at the start of each round beside the points bought. It exits 1 when a best-now line is not the suggested card's total
// or a round's marks are not its purchases. The game is not started; the fonts are the browser's.
//   npx tsx scripts/boxes-page.ts <saved log> [out dir] [hero names, comma separated]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { AP_SUMS, PILL_COST, REROLL_HEADING, draftLog, orderPlan, plateCells, rerollLines, tipLines, type PipState, type Plate } from '../src/draft/core.ts';
import { ROOT } from './lib.ts';
import { callAs, parseLog } from './report.ts';
import { choicesOf, type Choice } from './report-choices.ts';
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
  let rerolls = 0;
  let logged = 0;
  let boxed = 0;
  let differ = 0;
  let slowest = 0;
  /** `Label −1.65` as hundredths. */
  const centsOf = (line: string): number => {
    const x = /([+−]?)(\d+\.\d\d)$/.exec(line);
    if (!x) throw new Error(`no number in "${line}"`);
    return Math.round(Number(x[2]) * 100) * (x[1] === '−' ? -1 : 1) + 0;
  };
  // the caches both rules share are filled before any call is timed
  if (saved[0]) callAs(saved[0].reads, 13);
  // every `SBH draft` line is one drawing of the plates: a set is drawn again when an owned item or a bonus name is read
  const didOf = new Map(saved.map((c) => [c.draft, c.did]));
  const drawn: Choice[] = lines
    .filter((l) => l.kind === 'draft' && l.value && Array.isArray(l.value.cards))
    .map((l) => ({
      log: basename(log),
      version: '',
      at: l.at,
      draft: l.value.draft,
      reads: {
        hero: l.value.hero,
        enemies: l.value.enemies ?? [],
        cards: l.value.cards,
        round: l.value.round,
        choice: l.value.choice,
        rerolls: l.value.rerolls ?? null,
        owned: l.value.owned ?? [],
        ownedEnhanced: l.value.ownedEnhanced ?? [],
        seq: Array.isArray(l.value.seq) ? l.value.seq : undefined,
      },
      did: didOf.get(l.value.draft) ?? 'not logged',
    }));
  const sets = new Set(drawn.map((d) => d.draft)).size;
  const nth = new Map<number, number>();
  drawn.forEach((ch, n) => {
    const k = (nth.get(ch.draft) ?? 0) + 1;
    nth.set(ch.draft, k);
    const of = drawn.filter((d) => d.draft === ch.draft).length;
    const t0 = performance.now();
    callAs(ch.reads, 13);
    const t1 = performance.now();
    const call = callAs(ch.reads, 14);
    const added = performance.now() - t1 - (t1 - t0);
    if (!call) throw new Error(`draft ${ch.draft}: no call`);
    const boxes = call.plates.map((p) => tipLines(p));
    const bad = boxes.findIndex((b, k) => call.plates[k].itemId !== null && b.length !== 3);
    if (bad >= 0) throw new Error(`draft ${ch.draft}: card ${bad + 1} has ${boxes[bad].length} lines`);
    const cards = call.plates
      .map((p, k) => `<div class="card"><div class="name">${esc(p.name)}${p.enhanced ? ', enhanced' : ''}</div>${plateHtml(p, k)} ${tipHtml(boxes[k])}</div>`)
      .join('');
    const box = rerollLines(call);
    if (call.reroll && box.length !== 6 && box.length !== 3) throw new Error(`draft ${ch.draft}: a re-roll with ${box.length} box lines`);
    if (call.reroll) rerolls++;
    // the suggested card: the highest model score, the first slot on a tie (the card the plates would mark with no re-roll)
    const top = call.plates.reduce((a, p) => ((p.score ?? -Infinity) > (a.score ?? -Infinity) ? p : a));
    const total = (top.model ?? []).reduce((a, row) => a + row.cents, 0);
    const d = draftLog(call);
    if (d.best !== undefined && d.expected !== undefined) logged++;
    const html = page(
      `Draft ${ch.draft}`,
      `<h1>${esc(heroName(ch.reads.hero))}, set ${ch.draft} of ${sets}, round ${ch.reads.round}</h1>
<p class="small">Picture ${n + 1} of ${drawn.length}: drawing ${k} of ${of} of this set. 0.5.14's plates and hover boxes on the draft logged at ${esc(ch.at)} ET. Call: ${esc(call.call)}. You: ${esc(ch.did)}.</p>
${cards}
${call.reroll ? `<h2>Re-roll plate and its hover box</h2><div class="card"><div class="plate reroll"><b>RE-ROLL THIS SET</b></div> ${tipHtml(box)}</div>` : box.length ? `<h2>No re-roll is called, so no re-roll plate is drawn. Its box would read</h2><div class="card">${tipHtml(box)}</div>` : '<p class="small">No re-roll is called, so no re-roll plate is drawn.</p>'}`,
    );
    writeFileSync(join(dir, `draft-${String(n + 1).padStart(2, '0')}.html`), html);
    console.log(
      `picture ${n + 1}, draft ${ch.draft} (${k}/${of}) r${ch.reads.round}: ${call.plates.map((p, k) => `${p.name}${p.enhanced ? ' (enhanced)' : ''} ${p.grade}${plateCells(p).score} ${p.score} [${boxes[k].join(' | ')}]`).join('; ')}; call ${call.call}; you ${ch.did}`,
    );
    if (box[0] === REROLL_HEADING) {
      boxed++;
      slowest = Math.max(slowest, added);
      const same = centsOf(box[1]) === total && total === Math.round((top.score as number) * 100) + 0;
      if (!same) differ++;
      console.log(
        `    re-roll box${call.reroll ? '' : ' (not called)'}: ${box.join(' | ')}; suggested card ${top.name}, its box total ${(total / 100).toFixed(2)}: ${same ? 'equal' : 'DIFFERENT'}; added ${added.toFixed(0)} ms to the replay's ${(t1 - t0).toFixed(0)} ms as rules 13, ${d.deals} deals; log best ${d.best}, expected ${d.expected}, re-roll points best ${d.poolBest}, expected ${d.poolExpected}, gain ${d.gain}, hold ${d.hold}, chance ${d.chance}`,
      );
    } else if (box.length) console.log(`    re-roll box, no model numbers: ${box.join(' | ')}`);
  });
  console.log(`${drawn.length} drawings of ${sets} sets, ${rerolls} with a re-roll called; SBH draft of the replay carries best and expected on ${logged}`);
  console.log(
    `re-roll boxes on the cards' scale: ${boxed}; best-now line equal to the suggested card's box total on ${boxed - differ}, different on ${differ}; most time added to one draft ${slowest.toFixed(0)} ms`,
  );
  if (differ) process.exitCode = 1;

  const orders = JSON.parse(readFileSync(join(ROOT, 'data', 'ability-orders.json'), 'utf8')) as {
    heroes: Record<string, { name: string; rounds: number[]; sets: string[][]; matches: number; wins: number; full: number }>;
    model: string[];
  };
  const kit = (id: number): string[] => {
    const h = full.heroes.find((x) => x.id === id)!;
    return (h.abilities as string[])
      .slice(0, 4)
      .map((c) => (full.abilities as { class_name: string; name: string }[]).find((a) => a.class_name === c)?.name ?? c);
  };
  for (const name of heroes) {
    const hero = full.heroes.find((h) => h.name === name);
    if (!hero) throw new Error(`no hero ${name}`);
    const o = orders.heroes[String(hero.id)];
    const names = kit(hero.id);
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

  // the log's own ability points, a round at a time, against the marks at the start of the round
  const bought = lines.filter((l) => l.kind === 'ability' && l.value).map((l) => (l.value.ability - 1) * 3 + l.value.level - 1);
  if (!bought.length) {
    console.log('no SBH ability line in this log: nothing to replay');
    return;
  }
  const hero = saved[0].reads.hero;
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
main();
