// SB helper: the script of the item draft layout. Reads the draft off the game's own panels, runs the app's engine on
// it and draws the plates, the re-roll call and the pip outlines. It adds no listener and no panel to a card, never
// listens to a purchase event and never takes focus: everything it draws sits in its own panel beside the cards.
import slim from '@slim';
import { callFor, choiceOf, gradesOf, nameSlots, pillsFor, rerollsOf, roundOf, scoreText, enhancedText, unnamedLine, type Call, type Reads, type SlotName, type SlotRead } from './core.ts';
import { inputFor, tierData, type SlimData } from './data.ts';

declare const $: any;
declare const SBH_VERSION: string;
declare const SBH_STAMP: string;

const data = slim as unknown as SlimData;
const TEAL = '#2ec4b6';
const TICK_S = 0.05;
const IDLE_S = 0.1;
/** Layout px of the three cards at 1920x1080 (11:06 match), used until the game has sized them. */
const CARD_BOX = [
  { x: 334, y: 475, w: 400, h: 400 },
  { x: 760, y: 229, w: 400, h: 400 },
  { x: 1186, y: 475, w: 400, h: 400 },
];
/** The card's circle inside its 400 px box: 350 px across, centred (measured on the recording). */
const CIRCLE = 0.875;
const PLATE_H = 40;
const NAMES_ATTR = 'sbh_names';
const TYPE_CLASS: [string, string][] = [
  ['isWeapon', 'weapon'],
  ['isArmor', 'vitality'],
  ['isTech', 'spirit'],
];

type Panel = any;
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const ctx: Panel = $.GetContextPanel();
const t0 = Date.now();
const tryGet = <T>(fn: () => T): T | null => {
  try {
    const v = fn();
    return v === undefined ? null : v;
  } catch (e) {
    return null;
  }
};
const find = (p: Panel, id: string): Panel => (p ? tryGet(() => p.FindChildTraverse(id)) : null);
const has = (p: Panel, cls: string): boolean => !!p && tryGet(() => p.BHasClass(cls)) === true;
const text = (p: Panel): string => (p ? String(tryGet(() => p.text) ?? '') : '');
const parentOf = (p: Panel): Panel => tryGet(() => p.GetParent());
const kids = (p: Panel): Panel[] => {
  const out: Panel[] = [];
  const n = (p && tryGet(() => p.GetChildCount())) || 0;
  for (let i = 0; i < n; i++) {
    const c = tryGet(() => p.GetChild(i));
    if (c) out.push(c);
  }
  return out;
};
const setClass = (p: Panel, cls: string, on: boolean): void => {
  if (!p) return;
  try {
    if (on) p.AddClass(cls);
    else p.RemoveClass(cls);
  } catch (e) {
    /* the panel is gone */
  }
};
const setText = (p: Panel, t: string): void => {
  if (p && text(p) !== t) tryGet(() => (p.text = t));
};

/** One log line, cut in parts of 400 characters: `SBH <kind> <part>/<parts>: <text>`. */
function say(kind: string, value: unknown): void {
  const s = typeof value === 'string' ? value : JSON.stringify(value);
  const parts = Math.max(1, Math.ceil(s.length / 400));
  for (let i = 0; i < parts; i++) tryGet(() => $.Msg(`SBH ${kind} ${i + 1}/${parts}: ${s.slice(i * 400, (i + 1) * 400)}`));
}
const errors = new Set<string>();
function fail(where: string, e: unknown): void {
  const m = `${where}: ${String((e as any)?.message ?? e).slice(0, 200)}`;
  if (errors.has(m) || errors.size > 20) return;
  errors.add(m);
  say('error', m);
}

let hudRoot: Panel = null;
function hud(): Panel {
  if (hudRoot) return hudRoot;
  let p = ctx;
  for (let i = 0; i < 40 && p; i++) {
    const up = parentOf(p);
    if (!up) break;
    p = up;
  }
  hudRoot = p;
  return p;
}

/** A panel's box in layout px, measured from the draft panel; null until the game has sized it. */
function relPos(p: Panel): Box | null {
  if (!p) return null;
  let x = 0;
  let y = 0;
  let q = p;
  for (let i = 0; i < 30 && q && q !== ctx; i++) {
    const dx = tryGet(() => q.actualxoffset);
    const dy = tryGet(() => q.actualyoffset);
    if (typeof dx !== 'number' || typeof dy !== 'number' || !(Math.abs(dx) < 1e7) || !(Math.abs(dy) < 1e7)) return null;
    x += dx;
    y += dy;
    q = parentOf(q);
  }
  if (q !== ctx) return null;
  const w = tryGet(() => p.actuallayoutwidth);
  const h = tryGet(() => p.actuallayoutheight);
  if (typeof w !== 'number' || typeof h !== 'number' || !w || !h) return null;
  let s = tryGet(() => ctx.actualuiscale_x);
  if (typeof s !== 'number' || !s) s = 1;
  const r = (n: number): number => Math.round(n / (s as number));
  return { x: r(x), y: r(y), w: r(w), h: r(h) };
}
function place(p: Panel, b: Box): void {
  if (!p) return;
  const key = `${b.x},${b.y},${b.w},${b.h}`;
  if (p.__sbhBox === key) return;
  try {
    p.style.marginLeft = `${b.x}px`;
    p.style.marginTop = `${b.y}px`;
    p.style.width = `${b.w}px`;
    p.style.height = `${b.h}px`;
    p.__sbhBox = key;
  } catch (e) {
    fail('place', e);
  }
}

// ---- reads ----------------------------------------------------------------------------------------------------
function heroIdOf(entry: Panel): number {
  const badge = find(entry, 'HeroBadge');
  if (!badge) return 0;
  const v = tryGet(() => badge.heroid);
  const n = typeof v === 'number' || typeof v === 'string' ? Number(v) : 0;
  if (n > 0) return n;
  const a = tryGet(() => badge.GetAttributeInt('heroid', 0));
  return typeof a === 'number' && a > 0 ? a : 0;
}
/** A panel found once from the HUD root and kept: a search of the whole HUD every tick would cost the game time. */
const kept: Record<string, Panel> = {};
function hudPanel(id: string): Panel {
  if (!kept[id]) kept[id] = find(hud(), id);
  return kept[id];
}
function topBar(): Panel {
  return hudPanel('TopBar') || hud();
}
function players(teamId: string): Panel[] {
  const team = find(topBar(), teamId);
  return team ? kids(find(team, 'PlayersContainer') || team) : [];
}
function localHero(): number {
  for (const team of ['TeamFriendly', 'TeamEnemy']) for (const p of players(team)) if (has(p, 'LocalPlayer')) return heroIdOf(p);
  return 0;
}
function enemyHeroes(): number[] {
  // The enemy team is the one the local player is not in.
  const friendly = players('TeamFriendly');
  const enemy = players('TeamEnemy');
  const mineIsEnemySide = enemy.some((p) => has(p, 'LocalPlayer'));
  return (mineIsEnemySide ? friendly : enemy).map(heroIdOf).filter((n) => n > 0);
}
let roundLabel: Panel = null;
function roundText(): string {
  if (roundLabel) {
    const t = text(roundLabel);
    if (/\d/.test(t)) return t;
  }
  const box = find(topBar(), 'StretBrawlContainer');
  if (!box) return '';
  const stack: Panel[] = [box];
  let seen = 0;
  while (stack.length && seen++ < 80) {
    const p = stack.pop();
    const s = text(p);
    if (/\d/.test(s) && (has(p, 'roundTitle') || /round/i.test(s))) {
      roundLabel = p;
      return s;
    }
    for (const k of kids(p)) stack.push(k);
  }
  return '';
}
function cardPanels(): Panel[] {
  const box = find(ctx, 'OptionsContainer') || ctx;
  const out: Panel[] = [];
  for (let i = 1; i <= 3; i++) {
    const c = find(box, `DraftOption${i}`);
    if (c) out.push(c);
  }
  return out;
}

const CLASS_NAMES: string[] = [];
for (const c of data.classes) if (c.cls && CLASS_NAMES.indexOf(c.cls) < 0) CLASS_NAMES.push(c.cls);
const itemNames = new Map<number, string>();
for (const i of data.items as { id: number; name: string }[]) itemNames.set(i.id, i.name);
const nameOf = (id: number): string => itemNames.get(id) ?? String(id);

const slotCls: string[] = [];
let slotsAt = 0;
let slotsCache: SlotRead[] = [];
/** Every filled slot of the player's own item grid. */
function ownedSlots(): SlotRead[] {
  const grid = hudPanel('ModPurchasedPanelUniversal');
  const out: SlotRead[] = [];
  if (!grid) return out;
  for (let i = 0; i < 15; i++) {
    const icon = find(grid, `ModIcon${i}`);
    if (!icon || !has(icon, 'hasAbility')) continue;
    const box = find(icon, 'modIconContainer');
    let cls = '';
    const lastCls = slotCls[i] || '';
    if (lastCls && has(box, lastCls)) cls = lastCls;
    else
      for (const c of CLASS_NAMES)
        if (has(box, c)) {
          cls = c;
          break;
        }
    slotCls[i] = cls;
    let type = '';
    for (const [c, t] of TYPE_CLASS) if (has(icon, c)) type = t;
    let tier = 0;
    const tierBox = find(icon, 'TierContainer') || box;
    for (const label of kids(tierBox)) for (let t = 1; t <= 5; t++) if (has(label, `ModTierLevel${t}`)) tier = t;
    const loc = tryGet(() => $.Localize('{s:mod_name}', icon));
    out.push({ i, cls, type, tier, active: has(icon, 'isActiveItem'), enhanced: has(icon, 'isEnhanced'), localized: typeof loc === 'string' && !/[{}#]/.test(loc) ? loc.trim() : '' });
  }
  return out;
}
/** Item names the tooltip, sell popup and quickbuy scripts stored this match (sb_helper_names.js). */
function seenNames(): string[] {
  const raw = tryGet(() => hud().GetAttributeString(NAMES_ATTR, ''));
  return typeof raw === 'string' && raw ? raw.split('|').filter(Boolean) : [];
}

// ---- the mod's own panels -------------------------------------------------------------------------------------
const ui = {
  root: find(ctx, 'SbhRoot'),
  slot: [1, 2, 3].map((i) => find(ctx, `SbhSlot${i}`)),
  plate: [1, 2, 3].map((i) => find(ctx, `SbhPlate${i}`)),
  tier: [1, 2, 3].map((i) => find(ctx, `SbhTier${i}`)),
  score: [1, 2, 3].map((i) => find(ctx, `SbhScore${i}`)),
  enh: [1, 2, 3].map((i) => find(ctx, `SbhEnh${i}`)),
  veil: [1, 2, 3].map((i) => find(ctx, `SbhVeil${i}`)),
  ring: [1, 2, 3].map((i) => find(ctx, `SbhRing${i}`)),
  rerollSlot: find(ctx, 'SbhRerollSlot'),
  rerollRing: find(ctx, 'SbhRerollRing'),
  line: find(ctx, 'SbhLine'),
  tip: find(ctx, 'SbhTip'),
  tipRows: Array.from({ length: 11 }, (_, i) => find(ctx, `SbhTipRow${i}`)),
};

interface Shown {
  key: string;
  sig: string;
  call: Call | null;
  line: string;
  n: number;
}
let shown: Shown | null = null;
let hovered = 0;
const hoverLogged = new Set<string>();

function origin(): { x: number; y: number } {
  const b = relPos(ui.root);
  return b ? { x: b.x, y: b.y } : { x: 0, y: 0 };
}
function cardBox(cards: Panel[], i: number): Box {
  const b = relPos(cards[i]);
  return b && b.w > 50 && b.h > 50 ? b : CARD_BOX[i];
}
function hideAll(): void {
  for (let i = 0; i < 3; i++) {
    setClass(ui.slot[i], 'SbhOn', false);
    setClass(ui.veil[i], 'SbhOn', false);
    setClass(ui.ring[i], 'SbhOn', false);
  }
  setClass(ui.rerollSlot, 'SbhOn', false);
  setClass(ui.rerollRing, 'SbhOn', false);
  setClass(ui.line, 'SbhOn', false);
  setClass(ui.tip, 'SbhOn', false);
  hovered = 0;
}
/** Puts the shown call's panels where the cards and the re-roll button are now. */
function layout(cards: Panel[]): void {
  if (!shown) return;
  const o = origin();
  let bottom = 0;
  for (let i = 0; i < 3; i++) {
    const b = cardBox(cards, i);
    const d = Math.round(b.w * CIRCLE);
    const cx = b.x + (b.w - d) / 2 - o.x;
    const cy = b.y + (b.h - d) / 2 - o.y;
    place(ui.slot[i], { x: b.x - o.x, y: Math.round(cy - PLATE_H - 6), w: b.w, h: PLATE_H });
    place(ui.veil[i], { x: Math.round(cx), y: Math.round(cy), w: d, h: d });
    place(ui.ring[i], { x: Math.round(cx) - 3, y: Math.round(cy) - 3, w: d + 6, h: d + 6 });
    bottom = Math.max(bottom, b.y + b.h - o.y);
    if (hovered === i + 1) place(ui.tip, { x: b.x - o.x + Math.round((b.w - 300) / 2), y: Math.round(cy), w: 300, h: 26 * (1 + (shown.call?.plates[i].rows.length ?? 0)) + 12 });
  }
  const btn = relPos(find(ctx, 'ReRollButton'));
  if (btn) {
    place(ui.rerollSlot, { x: Math.round(btn.x + btn.w / 2 - 200 - o.x), y: btn.y - PLATE_H - 10 - o.y, w: 400, h: PLATE_H });
    place(ui.rerollRing, { x: btn.x - 4 - o.x, y: btn.y - 4 - o.y, w: btn.w + 8, h: btn.h + 8 });
    bottom = Math.max(bottom, btn.y + btn.h - o.y);
  }
  setClass(ui.rerollSlot, 'SbhOn', !!shown.call && shown.call.reroll && !!btn);
  setClass(ui.rerollRing, 'SbhOn', !!shown.call && shown.call.reroll && !!btn);
  place(ui.line, { x: 0, y: bottom + 8, w: Math.max(1920, o.x), h: 30 });
}
function draw(cards: Panel[]): void {
  if (!shown) return;
  const call = shown.call;
  for (let i = 0; i < 3; i++) {
    const p = call ? call.plates[i] : null;
    setClass(ui.slot[i], 'SbhOn', !!p);
    if (!p) {
      setClass(ui.veil[i], 'SbhOn', false);
      setClass(ui.ring[i], 'SbhOn', false);
      continue;
    }
    setText(ui.tier[i], p.grade);
    setText(ui.score[i], scoreText(p.score));
    setText(ui.enh[i], p.enhanced && p.score !== null ? enhancedText(p.enhancedBonus) : '');
    setClass(ui.enh[i], 'SbhOn', p.enhanced && p.score !== null);
    setClass(ui.plate[i], 'SbhTake', p.look === 'take');
    setClass(ui.plate[i], 'SbhDim', p.look === 'other');
    setClass(ui.veil[i], 'SbhOn', p.look === 'other');
    setClass(ui.ring[i], 'SbhOn', p.look === 'take');
  }
  setText(ui.line, shown.line);
  setClass(ui.line, 'SbhOn', !!shown.line);
  layout(cards);
}
function showTip(slot: number): void {
  const p = shown && shown.call ? shown.call.plates[slot - 1] : null;
  if (!p || !ui.tip) return;
  hovered = slot;
  const rows = p.score === null ? ['Name not matched to an item'] : [`${p.name}  ${scoreText(p.score)}`, ...p.rows];
  ui.tipRows.forEach((l, k) => {
    setText(l, rows[k] ?? '');
    setClass(l, 'SbhOn', k < rows.length);
  });
  setClass(ui.tip, 'SbhOn', true);
  layout(cardPanels());
  const key = `${shown!.n}:${slot}`;
  if (!hoverLogged.has(key)) {
    hoverLogged.add(key);
    say('hover', { draft: shown!.n, slot, name: p.name, rows: rows.length });
  }
}
function hideTip(slot: number): void {
  if (hovered !== slot) return;
  hovered = 0;
  setClass(ui.tip, 'SbhOn', false);
}
ui.plate.forEach((p, i) => {
  if (!p) return;
  tryGet(() => p.SetPanelEvent('onmouseover', () => showTip(i + 1)));
  tryGet(() => p.SetPanelEvent('onmouseout', () => hideTip(i + 1)));
});

// ---- pips -----------------------------------------------------------------------------------------------------
interface PipMark {
  box: Panel;
  mark: Panel;
  ability: number;
  tier: number;
}
let pipMarks: PipMark[] = [];
let pipRound = '';
function pipBought(box: Panel): boolean {
  if (has(box, 'hasAbilityUpgrade')) return true;
  return kids(box).some((k) => has(k, 'hasAbilityUpgrade'));
}
function clearPips(why: string): void {
  if (!pipMarks.length) return;
  for (const m of pipMarks) tryGet(() => m.mark.DeleteAsync(0));
  say('pips', { removed: pipMarks.length, why });
  pipMarks = [];
}
function markPips(hero: number, round: number, n: number): void {
  const want = pillsFor(data.stats[String(hero)]?.pills ?? null, round);
  const made: string[] = [];
  const bought: string[] = [];
  const missing: string[] = [];
  for (const w of want) {
    const tag = `${w.ability + 1}:${w.tier}`;
    if (pipMarks.some((m) => m.ability === w.ability && m.tier === w.tier)) continue;
    const slot = find(hudPanel('abilities') || hud(), `slot_signature_${w.ability + 1}`);
    const box = find(find(slot, 'AbilityUpgradePips') || slot, `AbilityUnlock${w.tier}`);
    if (!box) {
      missing.push(tag);
      continue;
    }
    if (pipBought(box)) {
      bought.push(tag);
      continue;
    }
    const mark = tryGet(() => $.CreatePanel('Panel', box, 'SbhPip'));
    if (!mark) {
      missing.push(tag);
      continue;
    }
    try {
      mark.hittest = false;
      mark.style.width = '100%';
      mark.style.height = '100%';
      mark.style.border = `2px solid ${TEAL}`;
      mark.style.borderRadius = '100px';
    } catch (e) {
      fail('pip style', e);
    }
    pipMarks.push({ box, mark, ability: w.ability, tier: w.tier });
    made.push(tag);
  }
  say('pips', { draft: n, round, want: want.map((w) => `${w.ability + 1}:${w.tier}`), outlined: made, bought, missing });
}
function watchPips(rt: string): void {
  if (rt !== pipRound) {
    if (pipRound) clearPips('round label changed');
    pipRound = rt;
  }
  if (!pipMarks.length) return;
  const keep: PipMark[] = [];
  for (const m of pipMarks) {
    if (pipBought(m.box)) {
      tryGet(() => m.mark.DeleteAsync(0));
      say('pips', { removed: 1, why: 'bought', pip: `${m.ability + 1}:${m.tier}` });
    } else keep.push(m);
  }
  pipMarks = keep;
}

// ---- the draft ------------------------------------------------------------------------------------------------
let draftN = 0;
let lastKey = '';
let keyAt = 0;
let keyTicks = 0;
/** The set a pick or a dismiss was seen on: never advised again. */
let spentKey = '';
const stale = [false, false, false];
let loggedPick = '';
let lastSlotLog = '';
let warmHero = 0;

/** True while the draft panel is up: the script then looks 20 times a second, else 10. */
let busy = false;
function step(): void {
  const rt = roundText();
  watchPips(rt);
  const hero = localHero();
  if (hero && hero !== warmHero) {
    // build the hero's engine input before the first draft needs it
    warmHero = hero;
    const input = inputFor(data, hero);
    if (input) gradesOf(tierData(data), input.items);
  }
  const cards = cardPanels();
  const names = cards.map((c) => text(find(c, 'ItemName')).trim());
  const key = cards.length === 3 && names.every(Boolean) ? names.join('|') : '';
  const open = tryGet(() => ctx.visible) !== false && !has(ctx, 'NoDraftsAvailable');
  busy = open && !!key;
  if (key !== lastKey) {
    lastKey = key;
    keyAt = Date.now();
    keyTicks = 0;
    cards.forEach((c, i) => (stale[i] = has(c, 'selected') || has(c, 'dismiss')));
  } else keyTicks++;
  let gone = false;
  cards.forEach((c, i) => {
    const sel = has(c, 'selected');
    const dis = has(c, 'dismiss');
    if (!sel && !dis) {
      stale[i] = false;
      return;
    }
    if (stale[i]) return;
    gone = true;
    if (sel && key && loggedPick !== key) {
      loggedPick = key;
      say('pick', { draft: draftN, name: names[i], slot: i + 1, enhanced: has(c, 'isEnhanced'), round: roundOf(rt), choice: choiceOf(text(find(ctx, 'CountLabel'))) });
    }
  });
  if (gone && key) spentKey = key;
  if (!open || !key || key === spentKey) {
    if (shown) {
      shown = null;
      hideAll();
    }
    return;
  }
  // the names must hold for one more tick: the game may set the three labels a frame apart
  if (keyTicks < 1) return;
  const countText = text(find(ctx, 'CountLabel'));
  const rerollText = text(find(ctx, 'ReRollCount'));
  const depleted = has(find(ctx, 'ReRollPanel'), 'depleted');
  const enh = cards.map((c) => (has(c, 'isEnhanced') ? '+' : '-')).join('');
  if (!shown || Date.now() - slotsAt >= 250) {
    slotsCache = ownedSlots();
    slotsAt = Date.now();
  }
  const slots = slotsCache;
  const seen = seenNames();
  const sig = [key, enh, countText, rerollText, depleted, rt, hero, slots.map((s) => `${s.i}${s.cls}${s.type}${s.tier}${s.active}${s.localized}`).join(','), seen.join(',')].join('~');
  if (shown && shown.sig === sig) {
    layout(cards);
    return;
  }
  const isNew = !shown || shown.key !== key;
  const t = Date.now();
  const round = roundOf(rt);
  const choice = choiceOf(countText);
  if (isNew) {
    draftN++;
    if (round === 1 && choice === 1) tryGet(() => hud().SetAttributeString(NAMES_ATTR, ''));
  }
  const named: SlotName[] = nameSlots(data.classes, nameOf, slots, round === 1 && choice === 1 && isNew ? [] : seen);
  const slotLog = named.map((s) => `${s.i}:${s.cls || 'item_passive'}:${s.route}:${s.name}`).join(',');
  if (slotLog !== lastSlotLog) {
    lastSlotLog = slotLog;
    for (const s of named) say('slot', { draft: draftN, slot: s.i, cls: s.cls || 'item_passive', type: s.type, tier: s.tier, active: s.active, enhanced: s.enhanced, route: s.route, name: s.name, candidates: s.route === 'none' ? s.candidates : undefined });
  }
  const reads: Reads = {
    hero,
    enemies: enemyHeroes(),
    cards: cards.map((c, i) => ({ name: names[i], enhanced: has(c, 'isEnhanced') })),
    round,
    choice,
    rerolls: rerollsOf(rerollText, depleted),
    owned: named.filter((s) => s.id !== null).map((s) => s.id as number),
  };
  const input = hero ? inputFor(data, hero) : null;
  let line = !hero ? 'Hero not read' : !input ? 'No Street Brawl data for this hero' : unnamedLine(named);
  let call: Call | null = null;
  if (!line && input) {
    try {
      call = callFor(input, gradesOf(tierData(data), input.items), reads);
    } catch (e) {
      fail('engine', e);
      line = 'Advice failed. See console.log';
    }
  }
  shown = { key, sig, call, line, n: draftN };
  draw(cards);
  const now = Date.now();
  say('draft', {
    draft: draftN,
    redraw: isNew ? undefined : true,
    ...reads,
    call: call ? call.call : `none (${line})`,
    scores: call ? call.plates.map((p) => (p.score === null ? null : Math.round(p.score * 100) / 100)) : [],
    grades: call ? call.plates.map((p) => p.grade) : [],
    ms: now - keyAt,
    engineMs: now - t,
  });
  if (call && call.reroll) say('reroll', { draft: draftN, plate: has(ui.rerollSlot, 'SbhOn') });
  if (isNew && hero) markPips(hero, round, draftN);
}

function tick(): void {
  try {
    step();
  } catch (e) {
    fail('step', e);
  }
  tryGet(() => $.Schedule(busy ? TICK_S : IDLE_S, tick));
}

say('start', { version: SBH_VERSION, built: SBH_STAMP, loadMs: Date.now() - t0, heroes: data.heroes.length, items: data.classes.length, panels: !!ui.root && ui.plate.every(Boolean) });
hideAll();
tick();
