import { plateCells } from '../../src/draft/core/plate-text.ts';
import type { Plate } from '../../src/draft/core/types.ts';

export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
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
export const page = (title: string, body: string): string =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>${STYLE}${body}\n`;

export function plateHtml(p: Plate, k: number): string {
  const c = plateCells(p);
  const take = p.look === 'take';
  const cells = [`<b>${esc(p.grade)}</b>`, ...[c.score, c.enhanced].filter(Boolean).map((s) => `<span>${esc(s)}</span>`)].join('');
  return `<div class="plate${take ? ' take' : ''}${p.look === 'other' ? ' dim' : ''}"${take ? ` style="background:${COLOUR[k % 3]}"` : ''}>${cells}</div>`;
}
export const tipHtml = (lines: string[]): string => `<div class="tip">${lines.map((l) => `<div>${esc(l)}</div>`).join('')}</div>`;
