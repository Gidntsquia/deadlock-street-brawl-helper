// 0.5.12's plates and hover boxes on the drafts of a saved log, and the tier lists of heroes, as pages a phone can show
// (report/letters-0512/): one page per draft (the three plates under rules 12 with the texts the mod draws, `plateCells`
// and `tipLines`, the letters 0.5.11 showed, and the hover box of the suggested card) and one page per hero (every item
// the fitted table holds, by name, in rows S to D, best first). The game is not started; the fonts are the browser's.
//   npx tsx scripts/letters-page.ts <saved log> [out dir] [hero names, comma separated]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { HERO_GRADES, heroTiersOf, plateCells, tipLines, unpackFit, type Plate } from '../src/draft/core.ts';
import { ROOT } from './lib.ts';
import { callAs, parseLog } from './report.ts';
import { choicesOf } from './report-057.ts';
import { fittedFile, fullData, fullInput } from './slim.ts';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const COLOUR = ['#EC9719', '#7BBA1D', '#CE90FF'];
const STYLE = `<style>
body{background:#2a2d28;color:#FFEFD7;font:15px Noto Sans,sans-serif;margin:12px}
h1{font-size:19px;margin:0 0 6px}h2{font-size:16px;margin:16px 0 6px}p{margin:6px 0}
.card{margin:10px 0}.card .name{font-size:14px;margin-top:3px}
.plate{display:inline-flex;align-items:center;height:40px;padding:0 10px;background:#10130De6;white-space:nowrap}
.plate b,.plate span{font-size:20px;color:#FFEFD7aa;margin-right:8px}
.plate b{font-size:22px;text-transform:uppercase}
.plate.take{border:2px solid #FFEFD7}.plate.take b,.plate.take span{color:#10130D}
.plate.dim{opacity:.45}
.tip{display:inline-block;padding:6px 10px;background:#10130Df2;border:1px solid #FFEFD733;border-radius:2px}
.tip div{font-size:13px;line-height:17px;padding-left:14px;text-indent:-14px}
.small{font-size:13px;color:#FFEFD7aa}
table{border-collapse:collapse;width:100%}td{vertical-align:top;padding:4px 5px;border-top:1px solid #FFEFD733;font-size:10.5px;line-height:13.5px}
td.l .n{font-size:10px;line-height:11px;font-weight:normal;color:#FFEFD7aa}td.l{font-size:22px;line-height:24px;font-weight:bold;width:22px;text-align:center}
.S{color:#FF7F7F}.A{color:#FFBF7F}.B{color:#FFDF7F}.C{color:#BFFF7F}.D{color:#7FBFFF}
</style>`;
const page = (title: string, body: string): string =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>${STYLE}${body}\n`;

function plateHtml(p: Plate, k: number, letter = p.grade): string {
  const c = plateCells(p);
  const take = p.look === 'take';
  const cells = [`<b>${esc(letter)}</b>`, ...[c.score, c.enh, c.bon].filter(Boolean).map((s) => `<span>${esc(s)}</span>`)].join('');
  return `<div class="plate${take ? ' take' : ''}${p.look === 'other' ? ' dim' : ''}"${take ? ` style="background:${COLOUR[k % 3]}"` : ''}>${cells}</div>`;
}
const tipHtml = (p: Plate): string =>
  `<div class="tip">${tipLines(p)
    .map((l) => `<div>${esc(l)}</div>`)
    .join('')}</div>`;

function main(): void {
  const log = process.argv[2];
  if (!log) throw new Error('usage: npx tsx scripts/letters-page.ts <saved log> [out dir] [heroes]');
  const dir = process.argv[3] ?? join(ROOT, 'report', 'letters-0512');
  const heroes = (process.argv[4] ?? 'Solomon,Infernus,Shiv,Kelvin').split(',');
  mkdirSync(dir, { recursive: true });
  const full = fullData();
  const heroName = (id: number): string => full.heroes.find((h) => h.id === id)?.name ?? `hero ${id}`;
  const saved = choicesOf(parseLog(readFileSync(log, 'utf8')), basename(log));
  let maxLines = 0;
  saved.forEach((ch, n) => {
    const call = callAs(ch.reads, 12);
    if (!call) throw new Error(`draft ${ch.draft}: no call`);
    const top = call.plates.filter((p) => p.score !== null).reduce((a, p) => ((p.score as number) > (a.score as number) ? p : a));
    const pick = call.take ? call.plates[call.take - 1] : top;
    const lines = call.plates.map((p) => tipLines(p).length);
    maxLines = Math.max(maxLines, ...lines);
    const cards = call.plates
      .map(
        (p, k) =>
          `<div class="card">${plateHtml(p, k)}<div class="name">${esc(p.name)}${p.enhanced ? ', enhanced' : ''}<span class="small">, model score ${esc((p.score as number).toFixed(2))}, 0.5.11 letter ${esc(p.general ?? '?')}</span></div></div>`,
      )
      .join('');
    const html = page(
      `Draft ${ch.draft}`,
      `<h1>${esc(heroName(ch.reads.hero))}, draft ${ch.draft} of ${saved.length}, round ${ch.reads.round}</h1>
<p class="small">0.5.12's plates on the draft logged at ${esc(ch.at)} ET. Call: ${esc(call.call)}. You: ${esc(ch.did)}.</p>
${cards}
<h2>Hover box of ${esc(pick.name)}${call.reroll ? ', the best card of the set' : ', the suggested card'}</h2>${tipHtml(pick)}`,
    );
    const file = join(dir, `draft-${String(n + 1).padStart(2, '0')}.html`);
    writeFileSync(file, html);
    console.log(
      `draft ${ch.draft} r${ch.reads.round}: ${call.plates.map((p) => `${p.name}${p.enhanced ? ' (enhanced)' : ''} ${p.grade}${plateCells(p).score} [was ${p.general}] ${p.score}`).join('; ')}; call ${call.call}; you ${ch.did}`,
    );
    for (const l of tipLines(pick)) console.log(`    ${l}`);
  });
  console.log(`${saved.length} drafts; the longest hover box has ${maxLines} lines`);
  const m = unpackFit(JSON.parse(readFileSync(fittedFile(), 'utf8')).table);
  for (const name of heroes) {
    const hero = full.heroes.find((h) => h.name === name);
    const input = hero ? fullInput(full, hero.id) : null;
    if (!input) throw new Error(`no hero ${name}`);
    const tiers = heroTiersOf(input, m);
    const rows = input.items
      .filter((i) => tiers.has(i.id) && tiers.get(i.id)!.grade !== '-')
      .map((i) => ({ name: i.name, id: i.id, ...tiers.get(i.id)! }))
      .sort((a, b) => b.h - a.h || a.id - b.id);
    const out = HERO_GRADES.map((g) => {
      const of = rows.filter((r) => r.grade === g);
      return `<tr><td class="l ${g}">${g}<div class="n">${of.length}</div></td><td>${of.map((r) => esc(r.name)).join(', ')}</td></tr>`;
    });
    writeFileSync(
      join(dir, `tiers-${name.toLowerCase()}.html`),
      page(
        `${name} tier list`,
        `<h1>${esc(name)}: the letter each item shows on the plate</h1><p class="small">0.5.12, ${rows.length} items, best first in each row, with the count under the letter.</p><table>${out.join('')}</table>`,
      ),
    );
    console.log(
      `${name}: ${rows.length} items; ${HERO_GRADES.map((g) => `${g} ${rows.filter((r) => r.grade === g).length}`).join(', ')}; S: ${rows
        .filter((r) => r.grade === 'S')
        .map((r) => r.name)
        .join(', ')}`,
    );
  }
}
main();
