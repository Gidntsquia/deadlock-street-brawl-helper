// 0.5.11's plates and hover boxes as a page (report/signs-0511.html): one plate for each of the five signs, the hover
// box of an enhanced card (one the log holds enhanced, when it has one) and of a plain card of the same draft, with the texts the mod draws (`plateCells`, `tipLines`) on the drafts of a saved log under rules 11, in the
// stylesheet's sizes and colours. The game is not started; the fonts are the browser's.
//   npx tsx scripts/signs-page.ts <saved log> [out.html]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { SIGNS, plateCells, tipLines, type Plate, type Reads } from '../src/draft/core.ts';
import { ROOT } from './lib.ts';
import { callAs, parseLog } from './report.ts';
import { choicesOf } from './report-057.ts';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const COLOUR = ['#EC9719', '#7BBA1D', '#CE90FF'];

function plateHtml(p: Plate, k: number): string {
  const c = plateCells(p);
  const take = p.look === 'take';
  const cells = [`<b>${esc(p.grade)}</b>`, ...[c.score, c.enh, c.bon].filter(Boolean).map((s) => `<span>${esc(s)}</span>`)].join('');
  return `<div class="plate${take ? ' take' : ''}${p.look === 'other' ? ' dim' : ''}"${take ? ` style="background:${COLOUR[k % 3]}"` : ''}>${cells}</div>`;
}
const tipHtml = (p: Plate): string =>
  `<div class="tip">${tipLines(p)
    .map((l) => `<div>${esc(l)}</div>`)
    .join('')}</div>`;

function main(): void {
  const log = process.argv[2];
  if (!log) throw new Error('usage: npx tsx scripts/signs-page.ts <saved log> [out.html]');
  const out = process.argv[3] ?? join(ROOT, 'report', 'signs-0511.html');
  const saved = choicesOf(parseLog(readFileSync(log, 'utf8')), basename(log));
  // each logged draft as read, and once more with each card enhanced in turn (the logs hold few enhanced cards)
  const reads: { r: Reads; logged: boolean }[] = saved.flatMap((ch) => [
    { r: ch.reads, logged: true },
    ...ch.reads.cards.map((_, i) => ({ r: { ...ch.reads, cards: ch.reads.cards.map((c, j) => ({ ...c, enhanced: j === i })) }, logged: false })),
  ]);
  const bySign = new Map<string, { p: Plate; k: number; hero: number }>();
  let hover: Plate | null = null;
  let hoverLogged = false;
  let draft: Plate[] = [];
  let unscored: Plate | null = null;
  let n = 0;
  for (const { r, logged } of reads) {
    const call = callAs(r, 11);
    if (!call) continue;
    n++;
    call.plates.forEach((p, k) => {
      // a plate for each sign, the card to take when a draft has one at that sign
      if (p.sign && p.sign !== '?' && (!bySign.has(p.sign) || (p.look === 'take' && bySign.get(p.sign)!.p.look !== 'take')))
        bySign.set(p.sign, { p, k, hero: r.hero });
      // the hover box of an enhanced card to take: one the log holds enhanced before one enhanced here, then the most notes
      if (p.enhanced && p.look === 'take' && p.model && tipLines(p).length <= 15) {
        const better = !hover || (logged && !hoverLogged) || (logged === hoverLogged && p.notes.length > hover.notes.length);
        if (better) {
          hover = p;
          hoverLogged = logged;
          draft = call.plates;
        }
      }
      if (p.sign === '?' && !unscored) unscored = p;
    });
  }
  const missing = SIGNS.filter((s) => !bySign.has(s));
  if (missing.length || !hover) throw new Error(`no plate for ${missing.join(' ')}${hover ? '' : ', no hover box'} in ${n} drafts`);
  const plain = draft.find((p) => !p.enhanced && p.model) ?? null;
  const rows = SIGNS.map((s) => {
    const { p, k } = bySign.get(s)!;
    return `<tr><td>${plateHtml(p, k)}</td><td>${esc(p.name)}${p.enhanced ? ', enhanced' : ''}<br>model score ${p.score!.toFixed(2)}${p.look === 'take' ? ', the card to take' : p.look === 'other' ? ', dimmed' : ''}</td></tr>`;
  });
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>0.5.11 plates and hover boxes</title>
<style>
body{background:#2a2d28;color:#FFEFD7;font:16px Noto Sans,sans-serif;margin:12px}
h1{font-size:20px}h2{font-size:17px;margin:18px 0 8px}
td{padding:6px 10px 6px 0;vertical-align:middle;font-size:14px}
.plate{display:inline-flex;align-items:center;height:40px;padding:0 10px;background:#10130De6;white-space:nowrap}
.plate b,.plate span{font-size:20px;color:#FFEFD7aa;margin-right:8px}
.plate b{font-size:22px;text-transform:uppercase}
.plate.take{border:2px solid #FFEFD7}.plate.take b,.plate.take span{color:#10130D}
.plate.dim{opacity:.45}
.tip{display:inline-block;padding:6px 10px;background:#10130Df2;border:1px solid #FFEFD733;border-radius:2px}
.tip div{font-size:13px;line-height:17px;padding-left:14px;text-indent:-14px}
</style>
<h1>0.5.11: plates and hover boxes</h1>
<p>Texts from the mod's own code on ${n} drafts of ${esc(basename(log))}; drawn by a browser, not the game.</p>
<h2>A plate at each sign</h2><table>${rows.join('')}${unscored ? `<tr><td>${plateHtml(unscored, 0)}</td><td>${esc((unscored as Plate).name)}<br>no model score</td></tr>` : ''}</table>
<h2>One draft: the card to take filled, the others dimmed</h2><p>${draft.map((p, k) => plateHtml(p, k)).join(' ')}</p><p>${draft.map((p) => `${esc(p.name)} ${p.score!.toFixed(2)}`).join(', ')}</p>
<h2>Hover box: ${esc((hover as Plate).name)}, enhanced${hoverLogged ? ' in the log' : ' here, not in the log'}, ${tipLines(hover).length} lines</h2>${tipHtml(hover)}
${plain ? `<h2>Hover box: ${esc(plain.name)}, a plain card, ${tipLines(plain).length} lines</h2>${tipHtml(plain)}` : ''}
`;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html);
  console.log(`${out}: ${SIGNS.map((s) => `${s} ${bySign.get(s)!.p.name} ${bySign.get(s)!.p.score}`).join('; ')}; hover ${(hover as Plate).name}`);
  for (const l of tipLines(hover)) console.log(`  ${l}`);
  if (plain) console.log(`plain ${plain.name}`);
  for (const l of plain ? tipLines(plain) : []) console.log(`  ${l}`);
}
main();
