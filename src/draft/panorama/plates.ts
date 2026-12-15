import type { Call } from '../core/types.ts';
import { imbueText, plateCells, rerollLines, tipLines } from '../core/plate-text.ts';
import { cardPanels, TYPE_CLASS } from './hud.ts';
import { say } from './log.ts';
import { absPos, type Box, ctx, cursor, find, has, hoverStyle, onEvent, place, relPos, round1, setClass, setText, uiScale } from './panels.ts';
import { state } from './state.ts';

const CARD_BOX = [
  { x: 334, y: 475, w: 400, h: 400 },
  { x: 760, y: 229, w: 400, h: 400 },
  { x: 1186, y: 475, w: 400, h: 400 },
];
const CIRCLE = 0.875;
const PLATE_H = 40;
const REROLL_H = 48;
const SLOT_W = 800;
const REROLL_SLOT = 4;
const ROW_H = 26;

const three = (id: string): (Panel | null)[] => [1, 2, 3].map((i) => find(ctx, `${id}${i}`));
const counted = (id: string, n: number): (Panel | null)[] => Array.from({ length: n }, (_, i) => find(ctx, `${id}${i}`));
export const ui = {
  root: find(ctx, 'SbhRoot'),
  slot: three('SbhSlot'),
  plate: three('SbhPlate'),
  tier: three('SbhTier'),
  score: three('SbhScore'),
  enh: three('SbhEnh'),
  imb: three('SbhImb'),
  bon: three('SbhBon'),
  pip: counted('SbhPip', 12),
  pipCost: counted('SbhPipCost', 12),
  veil: three('SbhVeil'),
  glow: three('SbhGlow'),
  rerollSlot: find(ctx, 'SbhRerollSlot'),
  rerollPlate: find(ctx, 'SbhRerollPlate'),
  rerollGlow: find(ctx, 'SbhRerollGlow'),
  line: find(ctx, 'SbhLine'),
  tip: find(ctx, 'SbhTip'),
  tipRows: counted('SbhTipRow', 15),
};
function missingPanels(panels: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(panels)) {
    if (Array.isArray(v)) v.forEach((x, i) => !x && out.push(`${k}${i + 1}`));
    else if (!v) out.push(k);
  }
  return out;
}
export const lostPanels = missingPanels(ui);

export function hideAll(): void {
  for (let i = 0; i < 3; i++) {
    setClass(ui.slot[i], 'SbhOn', false);
    setClass(ui.veil[i], 'SbhOn', false);
    setClass(ui.glow[i], 'SbhOn', false);
  }
  setClass(ui.rerollSlot, 'SbhOn', false);
  setClass(ui.rerollGlow, 'SbhOn', false);
  setClass(ui.line, 'SbhOn', false);
  setClass(ui.tip, 'SbhOn', false);
  state.tip.hovered = 0;
}
export function hideCall(): void {
  if (!state.draft.shown) return;
  state.draft.shown = null;
  hideAll();
}

function cardBox(cards: Panel[], i: number): Box {
  const b = relPos(cards[i]);
  return b && b.w > 50 && b.h > 50 ? b : CARD_BOX[i];
}
function plateWidth(cells: string[]): number {
  return 22 + cells.filter(Boolean).reduce((w, c) => w + c.length * 10.5 + 10, 0);
}

function platesTouch(plates: { cx: number; y: number; w: number }[], h: number): boolean {
  for (let i = 0; i < plates.length; i++)
    for (let j = i + 1; j < plates.length; j++) {
      const a = plates[i];
      const b = plates[j];
      if (!a.w || !b.w || Math.abs(a.y - b.y) >= h) continue;
      if (Math.abs(a.cx - b.cx) < (a.w + b.w) / 2 + 8) return true;
    }
  return false;
}
const tipHeight = (rows: number): number => ROW_H * Math.min(ui.tipRows.length, rows) + 12;

function layCard(b: Box, i: number, o: { x: number; y: number }, pitch: number, call: Call | null): number {
  const d = Math.round(b.w * CIRCLE);
  const cx = b.x + (b.w - d) / 2 - o.x;
  const cy = b.y + (b.h - d) / 2 - o.y;
  const sw = Math.max(b.w, Math.min(SLOT_W, pitch));
  place(ui.slot[i], { x: b.x - o.x - Math.round((sw - b.w) / 2), y: Math.round(cy - PLATE_H - 6), w: sw, h: PLATE_H });
  place(ui.veil[i], { x: Math.round(cx), y: Math.round(cy), w: d, h: d });
  place(ui.glow[i], { x: Math.round(cx), y: Math.round(cy), w: d, h: d });
  if (state.tip.hovered === i + 1) {
    const h = tipHeight(call ? tipLines(call.plates[i]).length : 1);
    place(ui.tip, { x: b.x - o.x + Math.round((b.w - state.tip.width) / 2), y: Math.round(cy), w: state.tip.width, h });
  }
  return b.y + b.h - o.y;
}

function layReroll(btn: Box, o: { x: number; y: number }, call: Call | null): number {
  place(ui.rerollSlot, { x: Math.round(btn.x + btn.w / 2 - 200 - o.x), y: btn.y - REROLL_H - 12 - o.y, w: 400, h: REROLL_H });
  place(ui.rerollGlow, { x: btn.x - o.x, y: btn.y - o.y, w: btn.w, h: btn.h });
  if (state.tip.hovered === REROLL_SLOT) {
    const pl = relPos(ui.rerollPlate);
    const h = tipHeight(rerollLines(call).length);
    const right = pl && pl.w > 20 ? pl.x + pl.w - o.x : Math.round(btn.x + btn.w / 2 + 200 - o.x);
    place(ui.tip, { x: Math.round(right + 10), y: btn.y - 12 - o.y - h, w: state.tip.width, h });
  }
  return btn.y + btn.h - o.y;
}

export function layout(cards: Panel[]): void {
  const shown = state.draft.shown;
  if (!shown) return;
  const o = relPos(ui.root) ?? { x: 0, y: 0 };
  const pitch = Math.abs(cardBox(cards, 1).x - cardBox(cards, 0).x) || SLOT_W;
  let bottom = Math.max(0, ...[0, 1, 2].map((i) => layCard(cardBox(cards, i), i, o, pitch, shown.call)));
  const btn = relPos(find(ctx, 'ReRollButton'));
  if (btn) bottom = Math.max(bottom, layReroll(btn, o, shown.call));
  const rr = !!shown.call && shown.call.reroll && !!btn && shown.revealed.every(Boolean);
  setClass(ui.rerollSlot, 'SbhOn', rr);
  setClass(ui.rerollGlow, 'SbhOn', rr);
  if (!rr && state.tip.hovered === REROLL_SLOT) hideTip(REROLL_SLOT);
  place(ui.line, { x: 0, y: bottom + 8, w: Math.max(1920, o.x), h: 40 });
}

function drawPlate(cards: Panel[], i: number, short: boolean): void {
  const shown = state.draft.shown;
  const p = shown?.call ? shown.call.plates[i] : null;
  const im = p ? shown?.imbue[i] : null;
  setText(ui.imb[i], im ? imbueText(im.bar, im.ability, short) : '');
  setClass(ui.imb[i], 'SbhOn', !!im);
  const on = !!p && !!shown?.revealed[i];
  setClass(ui.slot[i], 'SbhOn', on);
  if (!p || !on) {
    setClass(ui.bon[i], 'SbhOn', false);
    setClass(ui.veil[i], 'SbhOn', false);
    setClass(ui.glow[i], 'SbhOn', false);
    return;
  }
  setText(ui.tier[i], p.grade);
  const cell = plateCells(p);
  setText(ui.score[i], cell.score);
  setText(ui.enh[i], cell.enh);
  setClass(ui.enh[i], 'SbhOn', p.enhanced && p.score !== null);
  setText(ui.bon[i], cell.bon);
  setClass(ui.bon[i], 'SbhOn', p.bonus !== null && p.score !== null);
  setClass(ui.plate[i], 'SbhTake', p.look === 'take');
  setClass(ui.plate[i], 'SbhDim', p.look === 'other');
  setClass(ui.veil[i], 'SbhOn', p.look === 'other');
  setClass(ui.glow[i], 'SbhOn', p.look === 'take');
  for (const [c] of TYPE_CLASS) {
    setClass(ui.glow[i], `Sbh${c}`, has(cards[i], c));
    setClass(ui.plate[i], `Sbh${c}`, has(cards[i], c));
  }
}
export function drawPlates(cards: Panel[]): void {
  const shown = state.draft.shown;
  if (!shown) return;
  if (lostPanels.length) return hideAll();
  const call = shown.call;
  const cells = [0, 1, 2].map((i) => {
    const p = call ? call.plates[i] : null;
    const im = shown.imbue[i];
    return p ? [p.grade, plateCells(p).score, plateCells(p).enh, plateCells(p).bon, im ? imbueText(im.bar, im.ability, false) : ''] : [];
  });
  const short = platesTouch(
    [0, 1, 2].map((i) => {
      const b = cardBox(cards, i);
      return { cx: b.x + b.w / 2, y: b.y, w: cells[i].length ? plateWidth(cells[i]) : 0 };
    }),
    PLATE_H,
  );
  for (let i = 0; i < 3; i++) drawPlate(cards, i, short);
  setText(ui.line, shown.line);
  setClass(ui.line, 'SbhOn', !!shown.line);
  layout(cards);
}

const hoverLogged = new Set<string>();
function showTip(slot: number, via = 'event'): void {
  const shown = state.draft.shown;
  if (!shown || !ui.tip) return;
  const re = slot === REROLL_SLOT;
  const p = shown.call && !re ? shown.call.plates[slot - 1] : null;
  const lines = re ? (has(ui.rerollSlot, 'SbhOn') ? rerollLines(shown.call) : []) : p ? tipLines(p) : [];
  if (!lines.length) return;
  state.tip.hovered = slot;
  state.tip.via = via;
  const rows = lines.slice(0, ui.tipRows.length);
  state.tip.width = Math.min(640, Math.max(300, Math.round(26 + 9.5 * Math.max(...rows.map((x) => x.length)))));
  ui.tipRows.forEach((l, k) => {
    setText(l, rows[k] ?? '');
    setClass(l, 'SbhOn', k < rows.length);
  });
  setClass(ui.tip, 'SbhOn', true);
  layout(cardPanels());
  const key = `${shown.n}:${slot}:${via}`;
  if (hoverLogged.has(key)) return;
  hoverLogged.add(key);
  say('hover', {
    draft: shown.n,
    slot: re ? 'reroll' : slot,
    name: p ? p.name : 'RE-ROLL THIS SET',
    rows: rows.length,
    via,
    cursor: cursor() ?? undefined,
    tip: has(ui.tip, 'SbhOn'),
  });
}
function hideTip(slot: number): void {
  if (state.tip.hovered !== slot) return;
  state.tip.hovered = 0;
  setClass(ui.tip, 'SbhOn', false);
}
const inside = (c: [number, number], b: Box | null): boolean => !!b && c[0] >= b.x && c[0] < b.x + b.w && c[1] >= b.y && c[1] < b.y + b.h;
export function pollHover(): void {
  const shown = state.draft.shown;
  if (!shown || !shown.call) return;
  const c = cursor();
  let want = 0;
  let via = '';
  const plates = [ui.plate[0], ui.plate[1], ui.plate[2], ui.rerollPlate];
  const slots = [ui.slot[0], ui.slot[1], ui.slot[2], ui.rerollSlot];
  for (let i = 0; i < plates.length && !want; i++) {
    if (!has(slots[i], 'SbhOn')) continue;
    if (hoverStyle(plates[i])) {
      want = i + 1;
      via = 'style';
    } else if (c && inside(c, absPos(plates[i]))) {
      want = i + 1;
      via = 'cursor';
    }
  }
  if (want) {
    if (state.tip.hovered !== want) showTip(want, via);
  } else if (state.tip.hovered && state.tip.via !== 'event') hideTip(state.tip.hovered);
}
export function logPlates(cards: Panel[]): void {
  state.draft.plateLogAt = 0;
  const shown = state.draft.shown;
  if (!shown) return;
  say('plate', {
    draft: shown.n,
    cursor: cursor(),
    scale: uiScale(),
    root: round1(absPos(ui.root)),
    plates: [0, 1, 2].map((i) => ({
      on: has(ui.slot[i], 'SbhOn'),
      plate: round1(absPos(ui.plate[i])),
      slot: round1(absPos(ui.slot[i])),
      card: round1(absPos(cards[i])),
    })),
  });
}
export function listenToPlates(): void {
  [...ui.plate, ui.rerollPlate].forEach((p, i) => {
    if (!p) return;
    onEvent(p, 'onmouseover', () => showTip(i + 1));
    onEvent(p, 'onmouseout', () => hideTip(i + 1));
  });
}
