// The mod's own panels over the draft (draft.xml): a plate above each card, the veil and glow on the cards, the
// re-roll plate, the line under the cards and the hover box. Nothing is added to the game's panels.
import { imbueText, missingPanels, plateCells, platesTouch, plateWidth, rerollLines, tipLines } from './display.ts';
import { cardPanels, TYPE_CLASS } from './hud.ts';
import { absPos, type Box, ctx, cursor, find, has, hoverStyle, place, relPos, round1, say, setClass, setText, tryGet } from './panel.ts';
import { state } from './state.ts';

/** Layout px of the three cards at 1920x1080, used until the game has sized them. */
const CARD_BOX = [
  { x: 334, y: 475, w: 400, h: 400 },
  { x: 760, y: 229, w: 400, h: 400 },
  { x: 1186, y: 475, w: 400, h: 400 },
];
/** The card's circle inside its 400 px box: 350 px across, centred (measured on a recording). */
const CIRCLE = 0.875;
const PLATE_H = 40;
/** The re-roll plate is taller than a card's: players missed the call at card height. */
const REROLL_H = 48;
/** The widest a plate's slot may be; slots as wide as 800 px lay over each other and no plate got a hover. */
const SLOT_W = 800;
/** The hover slot of the RE-ROLL THIS SET plate (the cards are 1 to 3). */
const REROLL_SLOT = 4;
/** Height of one hover box row in layout px (18 px text). */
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
/**
 * Panels of the mod the layout did not give it (a game update that renamed the draft panel, a broken install). With
 * any missing nothing is drawn: the call is still worked out and logged.
 */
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
const tipHeight = (rows: number): number => ROW_H * Math.min(ui.tipRows.length, rows) + 12;

/** Puts the shown call's panels where the cards and the re-roll button are now. */
export function layout(cards: Panel[]): void {
  const shown = state.draft.shown;
  if (!shown) return;
  const o = relPos(ui.root) ?? { x: 0, y: 0 };
  let bottom = 0;
  const pitch = Math.abs(cardBox(cards, 1).x - cardBox(cards, 0).x) || SLOT_W;
  for (let i = 0; i < 3; i++) {
    const b = cardBox(cards, i);
    const d = Math.round(b.w * CIRCLE);
    const cx = b.x + (b.w - d) / 2 - o.x;
    const cy = b.y + (b.h - d) / 2 - o.y;
    // the slot is as wide as the distance between cards: wide enough for an imbue cell, never over a neighbour's slot
    const sw = Math.max(b.w, Math.min(SLOT_W, pitch));
    place(ui.slot[i], { x: b.x - o.x - Math.round((sw - b.w) / 2), y: Math.round(cy - PLATE_H - 6), w: sw, h: PLATE_H });
    place(ui.veil[i], { x: Math.round(cx), y: Math.round(cy), w: d, h: d });
    place(ui.glow[i], { x: Math.round(cx), y: Math.round(cy), w: d, h: d });
    bottom = Math.max(bottom, b.y + b.h - o.y);
    if (state.tip.hovered === i + 1) {
      const h = tipHeight(shown.call ? tipLines(shown.call.plates[i]).length : 1);
      place(ui.tip, { x: b.x - o.x + Math.round((b.w - state.tip.width) / 2), y: Math.round(cy), w: state.tip.width, h });
    }
  }
  const btn = relPos(find(ctx, 'ReRollButton'));
  if (btn) {
    place(ui.rerollSlot, { x: Math.round(btn.x + btn.w / 2 - 200 - o.x), y: btn.y - REROLL_H - 12 - o.y, w: 400, h: REROLL_H });
    place(ui.rerollGlow, { x: btn.x - o.x, y: btn.y - o.y, w: btn.w, h: btn.h });
    bottom = Math.max(bottom, btn.y + btn.h - o.y);
    // the re-roll plate's box sits to the plate's right, its foot level with the plate's
    if (state.tip.hovered === REROLL_SLOT) {
      const pl = relPos(ui.rerollPlate);
      const h = tipHeight(rerollLines(shown.call).length);
      const right = pl && pl.w > 20 ? pl.x + pl.w - o.x : Math.round(btn.x + btn.w / 2 + 200 - o.x);
      place(ui.tip, { x: Math.round(right + 10), y: btn.y - 12 - o.y - h, w: state.tip.width, h });
    }
  }
  // the re-roll call shows with the third card, like the plates
  const rr = !!shown.call && shown.call.reroll && !!btn && shown.revealed.every(Boolean);
  setClass(ui.rerollSlot, 'SbhOn', rr);
  setClass(ui.rerollGlow, 'SbhOn', rr);
  if (!rr && state.tip.hovered === REROLL_SLOT) hideTip(REROLL_SLOT);
  place(ui.line, { x: 0, y: bottom + 8, w: Math.max(1920, o.x), h: 40 });
}

/** Each card's plate, ring and veil come when that card's reveal ends, and ease in (sb_helper.css). */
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
  // a card with a bonus item: what the bonus adds net of the owned item the card uses up (the hover box names both)
  setText(ui.bon[i], cell.bon);
  setClass(ui.bon[i], 'SbhOn', p.bonus !== null && p.score !== null);
  setClass(ui.plate[i], 'SbhTake', p.look === 'take');
  setClass(ui.plate[i], 'SbhDim', p.look === 'other');
  setClass(ui.veil[i], 'SbhOn', p.look === 'other');
  setClass(ui.glow[i], 'SbhOn', p.look === 'take');
  // the glow and the take plate wear the card's own category colour
  for (const [c] of TYPE_CLASS) {
    setClass(ui.glow[i], `Sbh${c}`, has(cards[i], c));
    setClass(ui.plate[i], `Sbh${c}`, has(cards[i], c));
  }
}
export function draw(cards: Panel[]): void {
  const shown = state.draft.shown;
  if (!shown) return;
  if (lostPanels.length) return hideAll();
  const call = shown.call;
  // the imbue cell drops the ability name when two plates would touch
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
  // the re-roll plate's box only while the plate is up, which is only on a called re-roll
  const lines = re ? (has(ui.rerollSlot, 'SbhOn') ? rerollLines(shown.call) : []) : p ? tipLines(p) : [];
  if (!lines.length) return;
  state.tip.hovered = slot;
  state.tip.via = via;
  const rows = lines.slice(0, ui.tipRows.length);
  // wide enough for its longest row: the bonus rows are longer than the 300 px the other rows fit in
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
/**
 * The box does not depend on the plate's mouse events alone (in some matches none fired): each tick the plates are
 * also asked for their hover style, and the mouse position, where the game gives one, is tested against their boxes.
 */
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
/** Where the plates, their slots and the cards are on screen, logged once per draft 300 ms after the plates are drawn. */
export function logPlates(cards: Panel[]): void {
  state.draft.plateLogAt = 0;
  const shown = state.draft.shown;
  if (!shown) return;
  say('plate', {
    draft: shown.n,
    cursor: cursor(),
    scale: tryGet(() => ctx.actualuiscale_x),
    root: round1(absPos(ui.root)),
    plates: [0, 1, 2].map((i) => ({
      on: has(ui.slot[i], 'SbhOn'),
      plate: round1(absPos(ui.plate[i])),
      slot: round1(absPos(ui.slot[i])),
      card: round1(absPos(cards[i])),
      hover: hoverStyle(ui.plate[i]),
      cardHover: hoverStyle(cards[i]),
      visible: tryGet(() => ui.plate[i]?.visible),
      hittest: tryGet(() => ui.plate[i]?.hittest),
      enabled: tryGet(() => ui.plate[i]?.enabled),
    })),
  });
}
/** Mouse events on the mod's own plates only (the cards' three and the re-roll plate): no listener on a game panel. */
export function listenToPlates(): void {
  [...ui.plate, ui.rerollPlate].forEach((p, i) => {
    if (!p) return;
    tryGet(() => p.SetPanelEvent('onmouseover', () => showTip(i + 1)));
    tryGet(() => p.SetPanelEvent('onmouseout', () => hideTip(i + 1)));
  });
}
