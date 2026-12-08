// SB helper: the script of the item draft layout. Reads the draft off the game's own panels, runs the app's engine on
// it and draws the plates, the re-roll call, the imbue suggestion and the pip marks. It adds no listener and no panel to a card, never
// listens to a purchase event and never takes focus: everything it draws sits in its own panel beside the cards.
import slim from '@slim';
import {
  bonusText,
  callFor,
  choiceOf,
  gradesOf,
  imbueStats,
  imbueText,
  itemByName,
  nameSlots,
  pillsFor,
  plateWidth,
  platesTouch,
  suggestImbue,
  rerollsOf,
  roundOf,
  scoreText,
  enhancedText,
  unnamedLine,
  type BonusRead,
  type Call,
  type Reads,
  type SlotName,
  type SlotRead,
} from './core.ts';
import { inputFor, tierData, type SlimData } from './data.ts';

declare const $: any;
declare const SBH_VERSION: string;
declare const SBH_STAMP: string;
declare const GameUI: any;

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
/** Names of the cards picked this match, kept on the topmost panel like the seen names (it outlives a script reload). */
const PICKS_ATTR = 'sbh_picks';
/** The hero's imbue suggestions, `item name=bar number` joined by `|`, on the topmost panel for the picker's script. */
const IMBUE_ATTR = 'sbh_imbue';
const CHARCOAL = '#101314';
/** Plates show this long after the third card gains `reveal` (the game's reveal animation runs 400 ms). */
const REVEAL_WAIT_MS = 400;
const PIP_COST = [1, 2, 5];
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
  const s =
    typeof value === 'string'
      ? value
      : JSON.stringify(value && typeof value === 'object' && !Array.isArray(value) ? { t: Date.now() - t0, ...(value as object) } : value);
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

/** Names an object answers to, own and inherited: what the game's script API offers here. */
function keysOf(o: any, cap = 150): string[] {
  const out: string[] = [];
  if (!o) return out;
  try {
    for (const k in o) if (out.indexOf(k) < 0 && out.length < cap) out.push(k);
    // methods sit on the prototypes and are not listed by for-in
    let q = o;
    for (let depth = 0; depth < 6 && q && q !== Object.prototype && q !== Function.prototype; depth++) {
      for (const k of Object.getOwnPropertyNames(q)) if (k !== 'constructor' && out.indexOf(k) < 0 && out.length < cap) out.push(k);
      q = Object.getPrototypeOf(q);
    }
  } catch (e) {
    /* not an object the script may list */
  }
  return out;
}
/** The mouse in screen px, or null when the game offers no call for it. */
function cursor(): [number, number] | null {
  // the 15:00 match: this client has no GameUI, and `$` lists MousePosition
  const c: any = tryGet(() => GameUI.GetCursorPosition()) ?? tryGet(() => ($ as any).MousePosition());
  if (!c) return null;
  const x = typeof c[0] === 'number' ? c[0] : c.x;
  const y = typeof c[1] === 'number' ? c[1] : c.y;
  return typeof x === 'number' && typeof y === 'number' ? [Math.round(x), Math.round(y)] : null;
}
const hoverStyle = (p: Panel): boolean => !!p && tryGet(() => p.BHasHoverStyle()) === true;
const round1 = (b: Box | null): number[] | null => (b ? [Math.round(b.x), Math.round(b.y), Math.round(b.w), Math.round(b.h)] : null);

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
    out.push({
      i,
      cls,
      type,
      tier,
      active: has(icon, 'isActiveItem'),
      enhanced: has(icon, 'isEnhanced'),
      localized: typeof loc === 'string' && !/[{}#]/.test(loc) ? loc.trim() : '',
    });
  }
  return out;
}
/** Names the game's own code uses near its item icon code (client.dll strings): classes it may set, and attribute names it may write. */
const ICON_FLAGS = [
  'isPassiveItem',
  'isActivatedAbility',
  'HasComponents',
  'isComponent',
  'isImbueItem',
  'usedAsComponent',
  'hasUpgradeLevel',
  'isCorrupted',
  'IsNewItem',
  'disabledFromPurchasing',
  'OnCooldown',
  'OffCooldown',
];
const ICON_ATTRS = [
  'abilityClass',
  'ItemType',
  'ItemTier',
  'modCategory',
  'ModTierLevel',
  'ParentPanelName',
  'CooldownClass',
  'flex_slot_type',
  'context',
  'AbilityID',
  'ability_id',
  'item_id',
  'itemid',
];
/** For the log: which of those read on one owned slot, on the icon or any panel under it. Decides what a later build may name items by. */
function slotExtra(i: number): { flags: string[]; attrs: string[] } {
  const grid = hudPanel('ModPurchasedPanelUniversal');
  const icon: any = grid ? find(grid, `ModIcon${i}`) : null;
  const flags: string[] = [];
  const attrs: string[] = [];
  if (!icon) return { flags, attrs };
  for (const q of iconTree(icon)) {
    const at = q.id || q.paneltype;
    for (const f of ICON_FLAGS) if (has(q, f)) flags.push(`${at}.${f}`);
    for (const k of ICON_ATTRS) {
      const str = tryGet(() => q.GetAttributeString(k, ''));
      const num = tryGet(() => q.GetAttributeUInt32(k, 0));
      if ((typeof str === 'string' && str) || (typeof num === 'number' && num)) attrs.push(`${at}.${k}=${str || ''}/${num || 0}`);
    }
  }
  return { flags, attrs };
}
/** Item names the tooltip, sell popup and quickbuy scripts stored this match (sb_helper_names.js). */
function seenNames(): string[] {
  const raw = tryGet(() => hud().GetAttributeString(NAMES_ATTR, ''));
  return typeof raw === 'string' && raw ? raw.split('|').filter(Boolean) : [];
}

function pickedNames(): string[] {
  const raw = tryGet(() => hud().GetAttributeString(PICKS_ATTR, ''));
  return typeof raw === 'string' && raw ? raw.split('|').filter(Boolean) : [];
}
/** What a script can read of a card's bonus item picture (the game gives it with the pick): logged with the pick. */
function bonusOf(card: Panel): Record<string, unknown>[] | undefined {
  const out: Record<string, unknown>[] = [];
  for (const n of [1, 2]) {
    if (!has(card, `hasBonus${n}`)) continue;
    const img: any = find(card, `BonusItem${n}`);
    const cls: string[] = [];
    if (img) {
      for (const c of CLASS_NAMES) if (c && has(img, c)) cls.push(c);
      for (const c of [
        'isActiveItem',
        'isIconEnhanced',
        'isEnhanced',
        'isWeapon',
        'isArmor',
        'isTech',
        'ModTier1',
        'ModTier2',
        'ModTier3',
        'ModTier4',
        'ModTier5',
      ])
        if (has(img, c)) cls.push(c);
    }
    out.push({
      n,
      found: !!img,
      cls,
      w: tryGet(() => img.contentwidth),
      h: tryGet(() => img.contentheight),
      name: tryGet(() => $.Localize(`{s:bonus_mod_name_${n}}`, card)),
    });
  }
  return out.length ? out : undefined;
}
/**
 * A card's bonus items for the advice: one entry per `hasBonusN` class. The name is kept only when the game hands a
 * script one that is an item's name (none has been seen: the bonus is a picture); the score then uses the average of
 * the items the bonus can be.
 */
function bonusRead(card: Panel): BonusRead[] | undefined {
  const out: BonusRead[] = [];
  for (const n of [1, 2]) {
    if (!has(card, `hasBonus${n}`)) continue;
    const img = find(card, `BonusItem${n}`);
    const loc = tryGet(() => $.Localize(`{s:bonus_mod_name_${n}}`, card));
    const name = typeof loc === 'string' && !/[{}#]/.test(loc) && itemByName(data.items as any, loc.trim()) ? loc.trim() : '';
    out.push({ name, active: has(img, 'isActiveItem') });
  }
  return out.length ? out : undefined;
}

// ---- the mod's own panels -------------------------------------------------------------------------------------
const ui = {
  root: find(ctx, 'SbhRoot'),
  slot: [1, 2, 3].map((i) => find(ctx, `SbhSlot${i}`)),
  plate: [1, 2, 3].map((i) => find(ctx, `SbhPlate${i}`)),
  tier: [1, 2, 3].map((i) => find(ctx, `SbhTier${i}`)),
  score: [1, 2, 3].map((i) => find(ctx, `SbhScore${i}`)),
  enh: [1, 2, 3].map((i) => find(ctx, `SbhEnh${i}`)),
  imb: [1, 2, 3].map((i) => find(ctx, `SbhImb${i}`)),
  bon: [1, 2, 3].map((i) => find(ctx, `SbhBon${i}`)),
  pip: Array.from({ length: 12 }, (_, i) => find(ctx, `SbhPip${i}`)),
  pipCost: Array.from({ length: 12 }, (_, i) => find(ctx, `SbhPipCost${i}`)),
  veil: [1, 2, 3].map((i) => find(ctx, `SbhVeil${i}`)),
  ring: [1, 2, 3].map((i) => find(ctx, `SbhRing${i}`)),
  rerollSlot: find(ctx, 'SbhRerollSlot'),
  rerollRing: find(ctx, 'SbhRerollRing'),
  line: find(ctx, 'SbhLine'),
  tip: find(ctx, 'SbhTip'),
  tipRows: Array.from({ length: 15 }, (_, i) => find(ctx, `SbhTipRow${i}`)),
};

interface Shown {
  key: string;
  sig: string;
  call: Call | null;
  line: string;
  n: number;
  imbue: (Imbue | null)[];
}
interface Imbue {
  item: string;
  bar: number;
  ability: string;
}
const abilityNames = new Map<string, string>();
for (const a of data.abilities as { class_name: string; name: string }[]) abilityNames.set(a.class_name, a.name);
/** The ability to put this card's item on, or null: not an imbue item, or no rows for the hero. */
function imbueFor(hero: number, name: string): Imbue | null {
  const item = itemByName(data.items as any, name);
  if (!item || data.imbueItems.indexOf(item.id) < 0) return null;
  const bar = suggestImbue(imbueStats(data.imbue[String(hero)]?.[String(item.id)]), data.imbueNonUlt.indexOf(item.id) >= 0);
  if (!bar) return null;
  const h = data.heroes.find((x) => x.id === hero);
  return { item: item.name, bar, ability: (h && abilityNames.get(h.abilities[bar - 1])) || '' };
}
function publishImbue(hero: number): void {
  const out: string[] = [];
  for (const id of data.imbueItems) {
    const s = imbueFor(hero, nameOf(id));
    if (s) out.push(`${s.item}=${s.bar}`);
  }
  tryGet(() => hud().SetAttributeString(IMBUE_ATTR, out.join('|')));
}
let shown: Shown | null = null;
let hovered = 0;
/** How the shown tip was raised: the plate's own mouse event, its hover style seen on a tick, or the mouse inside its box. */
let hoverVia = '';
/** Width of the shown tip in layout px. */
let tipW = 300;
const hoverLogged = new Set<string>();

function origin(): { x: number; y: number } {
  const b = relPos(ui.root);
  return b ? { x: b.x, y: b.y } : { x: 0, y: 0 };
}
function cardBox(cards: Panel[], i: number): Box {
  const b = relPos(cards[i]);
  return b && b.w > 50 && b.h > 50 ? b : CARD_BOX[i];
}
const SLOT_W = 800;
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
  const pitch = Math.abs(cardBox(cards, 1).x - cardBox(cards, 0).x) || SLOT_W;
  for (let i = 0; i < 3; i++) {
    const b = cardBox(cards, i);
    const d = Math.round(b.w * CIRCLE);
    const cx = b.x + (b.w - d) / 2 - o.x;
    const cy = b.y + (b.h - d) / 2 - o.y;
    // the slot is wider than the card so a plate with an imbue cell is not cut; the plate sits centred in it
    // The slot is as wide as the distance between cards: wider than the card, so an imbue cell fits, and never over
    // a neighbour's slot. The 800 px slots of the first 0.4.0 build lay over each other and no plate got a hover.
    const sw = Math.max(b.w, Math.min(SLOT_W, pitch));
    place(ui.slot[i], { x: b.x - o.x - Math.round((sw - b.w) / 2), y: Math.round(cy - PLATE_H - 6), w: sw, h: PLATE_H });
    place(ui.veil[i], { x: Math.round(cx), y: Math.round(cy), w: d, h: d });
    place(ui.ring[i], { x: Math.round(cx) - 3, y: Math.round(cy) - 3, w: d + 6, h: d + 6 });
    bottom = Math.max(bottom, b.y + b.h - o.y);
    if (hovered === i + 1)
      place(ui.tip, { x: b.x - o.x + Math.round((b.w - tipW) / 2), y: Math.round(cy), w: tipW, h: 26 * (1 + (shown.call?.plates[i].rows.length ?? 0)) + 12 });
  }
  const btn = relPos(find(ctx, 'ReRollButton'));
  if (btn) {
    place(ui.rerollSlot, { x: Math.round(btn.x + btn.w / 2 - 200 - o.x), y: btn.y - PLATE_H - 10 - o.y, w: 400, h: PLATE_H });
    place(ui.rerollRing, { x: btn.x - 4 - o.x, y: btn.y - 4 - o.y, w: btn.w + 8, h: btn.h + 8 });
    bottom = Math.max(bottom, btn.y + btn.h - o.y);
  }
  setClass(ui.rerollSlot, 'SbhOn', !!shown.call && shown.call.reroll && !!btn);
  setClass(ui.rerollRing, 'SbhOn', !!shown.call && shown.call.reroll && !!btn);
  place(ui.line, { x: 0, y: bottom + 8, w: Math.max(1920, o.x), h: 40 });
}
function draw(cards: Panel[]): void {
  if (!shown) return;
  const call = shown.call;
  // the imbue cell drops the ability name when two plates would touch
  const cells = [0, 1, 2].map((i) => {
    const p = call ? call.plates[i] : null;
    const im = shown!.imbue[i];
    return p
      ? [
          p.grade,
          scoreText(p.score),
          p.enhanced && p.score !== null ? enhancedText(p.enhancedBonus) : '',
          p.bonus !== null && p.score !== null ? bonusText(p.bonus, p.bonusCounted) : '',
          im ? imbueText(im.bar, im.ability, false) : '',
        ]
      : [];
  });
  const short = platesTouch(
    [0, 1, 2].map((i) => {
      const b = cardBox(cards, i);
      return { cx: b.x + b.w / 2, y: b.y, w: cells[i].length ? plateWidth(cells[i]) : 0 };
    }),
    PLATE_H,
  );
  for (let i = 0; i < 3; i++) {
    const p = call ? call.plates[i] : null;
    const im = p ? shown.imbue[i] : null;
    setText(ui.imb[i], im ? imbueText(im.bar, im.ability, short) : '');
    setClass(ui.imb[i], 'SbhOn', !!im);
    setClass(ui.slot[i], 'SbhOn', !!p);
    if (!p) {
      setClass(ui.bon[i], 'SbhOn', false);
      setClass(ui.veil[i], 'SbhOn', false);
      setClass(ui.ring[i], 'SbhOn', false);
      continue;
    }
    setText(ui.tier[i], p.grade);
    setText(ui.score[i], scoreText(p.score));
    setText(ui.enh[i], p.enhanced && p.score !== null ? enhancedText(p.enhancedBonus) : '');
    setClass(ui.enh[i], 'SbhOn', p.enhanced && p.score !== null);
    // a card with a bonus item: what the bonus adds net of the owned item the card uses up (the tooltip names both)
    setText(ui.bon[i], p.bonus !== null && p.score !== null ? bonusText(p.bonus, p.bonusCounted) : '');
    setClass(ui.bon[i], 'SbhOn', p.bonus !== null && p.score !== null);
    setClass(ui.plate[i], 'SbhTake', p.look === 'take');
    setClass(ui.plate[i], 'SbhDim', p.look === 'other');
    setClass(ui.veil[i], 'SbhOn', p.look === 'other');
    setClass(ui.ring[i], 'SbhOn', p.look === 'take');
  }
  setText(ui.line, shown.line);
  setClass(ui.line, 'SbhOn', !!shown.line);
  layout(cards);
}
function showTip(slot: number, via = 'event'): void {
  const p = shown && shown.call ? shown.call.plates[slot - 1] : null;
  if (!p || !ui.tip) return;
  hovered = slot;
  hoverVia = via;
  const rows = p.score === null ? ['Name not matched to an item'] : [`${p.name}  ${scoreText(p.score)}`, ...p.rows];
  // wide enough for its longest row (18 px text): the bonus rows are longer than the 300 px the other rows fit in
  tipW = Math.min(640, Math.max(300, Math.round(26 + 9.5 * Math.max(...rows.map((x) => x.length)))));
  ui.tipRows.forEach((l, k) => {
    setText(l, rows[k] ?? '');
    setClass(l, 'SbhOn', k < rows.length);
  });
  setClass(ui.tip, 'SbhOn', true);
  layout(cardPanels());
  const key = `${shown!.n}:${slot}:${via}`;
  if (!hoverLogged.has(key)) {
    hoverLogged.add(key);
    say('hover', { draft: shown!.n, slot, name: p.name, rows: rows.length, via, cursor: cursor() ?? undefined, tip: has(ui.tip, 'SbhOn') });
  }
}
function hideTip(slot: number): void {
  if (hovered !== slot) return;
  hovered = 0;
  setClass(ui.tip, 'SbhOn', false);
}
/**
 * The tip does not depend on the plate's mouse events alone (none fired in the 13:54 match): each tick the plates are
 * also asked for their hover style, and the mouse position, where the game gives one, is tested against their boxes.
 */
function pollHover(): void {
  if (!shown || !shown.call) return;
  const c = cursor();
  let want = 0;
  let via = '';
  for (let i = 0; i < 3 && !want; i++) {
    if (!has(ui.slot[i], 'SbhOn')) continue;
    if (hoverStyle(ui.plate[i])) {
      want = i + 1;
      via = 'style';
    } else if (c) {
      const b = absPos(ui.plate[i]);
      if (b && c[0] >= b.x && c[0] < b.x + b.w && c[1] >= b.y && c[1] < b.y + b.h) {
        want = i + 1;
        via = 'cursor';
      }
    }
  }
  if (want) {
    if (hovered !== want) showTip(want, via);
  } else if (hovered && hoverVia !== 'event') hideTip(hovered);
}
/** Where the plates, their slots and the cards are on screen, logged once per draft 300 ms after the plates are drawn. */
let plateLogAt = 0;
function logPlates(cards: Panel[]): void {
  plateLogAt = 0;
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
      visible: tryGet(() => ui.plate[i].visible),
      hittest: tryGet(() => ui.plate[i].hittest),
      enabled: tryGet(() => ui.plate[i].enabled),
    })),
  });
}
ui.plate.forEach((p, i) => {
  if (!p) return;
  tryGet(() => p.SetPanelEvent('onmouseover', () => showTip(i + 1)));
  tryGet(() => p.SetPanelEvent('onmouseout', () => hideTip(i + 1)));
});

// ---- pips -----------------------------------------------------------------------------------------------------
// A mark is the game's own pill restyled inline (teal fill, charcoal cost). When the pill is not found or the style
// call throws, one of the mod's own panels (SbhPip0..11, in SbhRoot) is drawn over the pill's place instead.
interface PipMark {
  ability: number;
  tier: number;
  how: 'style' | 'overlay';
  /** The game's AbilityUnlockN panel; null when only its place is known. */
  box: Panel;
  label: Panel;
  /** The mod's own pill and the game panel it follows. */
  over: Panel;
  anchor: Panel;
  /** The game's "can buy" classes last seen on the pill. */
  cls?: string;
}
let pipMarks: PipMark[] = [];
let pipRound = '';
function pipBought(box: Panel): boolean {
  if (!box) return false;
  if (has(box, 'hasAbilityUpgrade')) return true;
  return kids(box).some((k) => has(k, 'hasAbilityUpgrade'));
}
/** What the last pip walk met: panels walked, panels with id `abilities`, slots with pips. Logged with `SBH pips`. */
let pipWalk = { walked: 0, roots: 0, slots: 0, outside: 0, ms: 0 };
/**
 * The four `slot_signature_N` panels that hold the pips, found anew each time (nothing kept from an earlier draft).
 * The HUD holds more than one panel with id `abilities`, so every one is walked, each from its own top; only a
 * `slot_signature_N` with an `AbilityUpgradePips` child counts (the bar has a second set with these ids and no pips).
 */
let slotKeep: Panel[] = [];
function pipSlots(): Panel[] {
  const t0 = Date.now();
  // the four slots found by an earlier walk are used again while the game still has them: a walk costs 0.2 to 0.9 s
  if (slotKeep.length === 4 && slotKeep.every((p) => p && tryGet(() => p.IsValid()) !== false && find(p, 'AbilityUpgradePips'))) {
    pipWalk = { walked: 0, roots: 0, slots: 4, outside: 0, ms: Date.now() - t0 };
    return slotKeep;
  }
  slotKeep = [];
  const out: Panel[] = [null, null, null, null];
  const top = hud();
  const roots: Panel[] = [];
  let walked = 0;
  /** Slots with pips that sit under no `abilities` panel: used only when the walk from `abilities` finds none. */
  const stray: Panel[] = [];
  const all: Panel[] = [top];
  while (all.length && walked++ < 60000) {
    const p = all.pop();
    if (p === ctx) continue;
    const id = tryGet(() => p.id);
    if (id === 'abilities') {
      roots.push(p);
      continue;
    }
    if (typeof id === 'string' && /^slot_signature_[1-4]$/.test(id)) {
      if (find(p, 'AbilityUpgradePips')) stray.push(p);
      continue;
    }
    const ks = kids(p);
    for (let k = ks.length - 1; k >= 0; k--) all.push(ks[k]);
  }
  for (const root of roots) {
    const stack: Panel[] = [root];
    let seen = 0;
    while (stack.length && seen++ < 20000) {
      const p = stack.pop();
      walked++;
      const m = /^slot_signature_([1-4])$/.exec(String(tryGet(() => p.id) ?? ''));
      if (m) {
        if (!out[Number(m[1]) - 1] && find(p, 'AbilityUpgradePips')) out[Number(m[1]) - 1] = p;
        continue;
      }
      const ks = kids(p);
      for (let k = ks.length - 1; k >= 0; k--) stack.push(ks[k]);
    }
  }
  const under = out.filter(Boolean).length;
  if (!under) for (const p of stray) out[Number(String(p.id).slice(-1)) - 1] ??= p;
  pipWalk = { walked, roots: roots.length, slots: under, outside: stray.length, ms: Date.now() - t0 };
  if (out.every(Boolean)) slotKeep = out;
  return out;
}
/**
 * Every panel in the HUD whose id speaks of abilities or pips, with four parents, its child count and whether it is
 * shown and placed: logged on the first draft of a load and whenever a pip is not found (three times at most).
 */
let pipDumps = 0;
function pipDump(n: number): void {
  if (pipDumps >= 3) return;
  pipDumps++;
  const t = Date.now();
  const hits = new Map<string, number>();
  const stack: Panel[] = [hud()];
  let walked = 0;
  while (stack.length && walked++ < 60000) {
    const p = stack.pop();
    if (p === ctx) continue;
    const id = String(tryGet(() => p.id) ?? '');
    const ks = kids(p);
    if (/abilit|signature|AbilityUnlock|UpgradePips/i.test(id)) {
      let path = `${tryGet(() => p.paneltype) ?? ''}#${id}`;
      let q = parentOf(p);
      for (let i = 0; i < 4 && q; i++) {
        path += '<' + (tryGet(() => q.id) || tryGet(() => q.paneltype) || '?');
        q = parentOf(q);
      }
      path += ` k${ks.length}${tryGet(() => p.visible) === false ? ' hidden' : ''}${absPos(p) ? '' : ' unplaced'}`;
      hits.set(path, (hits.get(path) ?? 0) + 1);
    }
    for (let k = ks.length - 1; k >= 0; k--) stack.push(ks[k]);
  }
  say('pipdump', { draft: n, walked, ms: Date.now() - t, kinds: hits.size, hits: [...hits].slice(0, 80).map(([k, c]) => (c > 1 ? `${k} x${c}` : k)) });
}
function costLabel(box: Panel): Panel {
  const stack: Panel[] = kids(box);
  let seen = 0;
  while (stack.length && seen++ < 20) {
    const p = stack.pop();
    if (has(p, 'abilityUpgradeCostLabel')) return p;
    for (const k of kids(p)) stack.push(k);
  }
  return null;
}
/** A panel's box in screen px, summed up to the topmost panel. */
function absPos(p: Panel): Box | null {
  let x = 0;
  let y = 0;
  let q = p;
  for (let i = 0; i < 40 && q; i++) {
    const dx = tryGet(() => q.actualxoffset);
    const dy = tryGet(() => q.actualyoffset);
    if (typeof dx !== 'number' || typeof dy !== 'number' || !(Math.abs(dx) < 1e7) || !(Math.abs(dy) < 1e7)) return null;
    x += dx;
    y += dy;
    q = parentOf(q);
  }
  const w = tryGet(() => p.actuallayoutwidth);
  const h = tryGet(() => p.actuallayoutheight);
  if (typeof w !== 'number' || typeof h !== 'number' || !w || !h) return null;
  return { x, y, w, h };
}
/** Puts the mod's pill over the game's pill (or over its third of the pip column when the pill itself was not found). */
function placeOver(m: PipMark): boolean {
  const a = absPos(m.anchor);
  const r = absPos(ui.root);
  if (!a || !r) return false;
  let s = tryGet(() => ctx.actualuiscale_x);
  if (typeof s !== 'number' || !s) s = 1;
  const whole = m.anchor !== m.box;
  const h = whole ? a.h / 3 : a.h;
  const y = whole ? a.y + a.h - m.tier * h : a.y;
  const q = (n: number): number => Math.round(n / (s as number));
  place(m.over, { x: q(a.x - r.x), y: q(y - r.y), w: q(a.w), h: q(h) });
  return true;
}
/**
 * The look of a marked pill: teal fill, off-white edge, a teal glow outside it and drawn a third larger than the game's
 * pill. The edge, glow and size do not depend on the fill, which the game's own "can upgrade" look painted over.
 */
const PIP_STYLE: [string, string][] = [
  ['backgroundColor', TEAL],
  ['backgroundImage', 'none'],
  ['border', '2px solid #ece6da'],
  ['boxShadow', `fill ${TEAL} 0px 0px 8px 5px`],
  ['preTransformScale2d', '1.35'],
  ['zIndex', '50'],
  ['opacity', '1'],
];
/**
 * The game's `.upgradeReadyFlash` child fills the whole pill with a pulsing light green while the pill can be bought,
 * over the pill's own fill and edge: it is hidden on a marked pill so the teal shows.
 */
function flashOf(box: Panel): Panel {
  return kids(box).find((k) => has(k, 'upgradeReadyFlash')) ?? null;
}
/** Game classes a pill or its ability may carry while it can be bought: logged so the look that hid the mark gets a name. */
const UPGRADE_CLS = [
  'canAffordUpgrade',
  'canUnlock',
  'canUpgrade',
  'CanUpgrade',
  'can_upgrade',
  'canAfford',
  'CanAfford',
  'upgradeAvailable',
  'UpgradeAvailable',
  'canLevelUp',
  'CanLevelUp',
  'available',
  'Available',
  'purchasable',
  'canPurchase',
  'CanPurchase',
  'highlight',
  'Highlight',
  'pulse',
  'active',
  'unlockable',
  'Unlockable',
  'nextUpgrade',
  'NextUpgrade',
  'hasPoints',
  'HasPoints',
];
function upgradeCls(m: PipMark): string {
  const out: string[] = [];
  let q = m.box;
  for (let up = 0; up < 5 && q; up++) {
    for (const c of UPGRADE_CLS) if (has(q, c)) out.push(`${up}.${c}`);
    q = parentOf(q);
  }
  for (const k of kids(m.box)) for (const c of UPGRADE_CLS) if (has(k, c)) out.push(`k.${c}`);
  return out.join(' ');
}
function unmark(m: PipMark): void {
  if (m.how === 'style') {
    for (const [k] of PIP_STYLE) tryGet(() => (m.box.style[k] = null));
    const f = flashOf(m.box);
    if (f) tryGet(() => (f.style.visibility = null));
    if (m.label) {
      tryGet(() => (m.label.style.color = null));
      tryGet(() => (m.label.style.opacity = null));
    }
  } else setClass(m.over, 'SbhOn', false);
}
function clearPips(why: string): void {
  if (!pipMarks.length) return;
  for (const m of pipMarks) unmark(m);
  say('pips', { removed: pipMarks.length, why });
  pipMarks = [];
}
/** A draft whose pips were not all found is tried again 1, 3 and 8 s later: the bar may be built or placed after the draft. */
let pipRetry: { hero: number; round: number; n: number; due: number[]; k: number } | null = null;
function markPips(hero: number, round: number, n: number, retry = 0): void {
  const want = pillsFor(data.stats[String(hero)]?.pills ?? null, round);
  const outlined: { pip: string; how: string }[] = [];
  const bought: string[] = [];
  const missing: { pip: string; why: string }[] = [];
  /** Per pip not marked, how far the search got: slot, pip column, pill, a spare panel of the mod, and both places. */
  const diag: Record<string, unknown>[] = [];
  const refused: string[] = [];
  const slots = pipSlots();
  const next: PipMark[] = [];
  for (const w of want) {
    const pip = `${w.ability + 1}:${w.tier}`;
    const column = find(slots[w.ability], 'AbilityUpgradePips');
    const box = find(column, `AbilityUnlock${w.tier}`);
    const old = pipMarks.find((m) => m.ability === w.ability && m.tier === w.tier);
    if (box && pipBought(box)) {
      if (old) unmark(old);
      bought.push(pip);
      continue;
    }
    if (old && old.box === box && (old.how === 'style' || old.anchor === (box || column))) {
      next.push(old);
      outlined.push({ pip, how: old.how });
      continue;
    }
    if (old) unmark(old);
    const m: PipMark = { ability: w.ability, tier: w.tier, how: 'style', box, label: box ? costLabel(box) : null, over: null, anchor: null };
    let why = box ? '' : 'lookup';
    if (box) {
      try {
        box.style.backgroundColor = TEAL;
        // each extra is set on its own: one the game refuses must not cost the others
        for (const [k, v] of PIP_STYLE.slice(1)) {
          try {
            box.style[k] = v;
          } catch (e) {
            refused.push(k);
          }
        }
        const f = flashOf(box);
        if (f) {
          try {
            f.style.visibility = 'collapse';
          } catch (e) {
            refused.push('flash');
          }
        } else refused.push('noflash');
        if (m.label) {
          m.label.style.color = CHARCOAL;
          m.label.style.opacity = '1';
        }
      } catch (e) {
        why = 'style';
        unmark(m);
        fail('pip style', e);
      }
    }
    if (why) {
      m.how = 'overlay';
      m.anchor = box || column;
      const used = next.map((x) => x.over);
      const k = ui.pip.findIndex((p) => p && used.indexOf(p) < 0);
      m.over = k < 0 ? null : ui.pip[k];
      if (!m.anchor || !m.over || !placeOver(m)) {
        missing.push({ pip, why });
        diag.push({
          pip,
          slot: !!slots[w.ability],
          column: !!column,
          pill: !!box,
          spare: !!m.over,
          anchorAt: round1(m.anchor ? absPos(m.anchor) : null),
          rootAt: round1(absPos(ui.root)),
        });
        continue;
      }
      setText(ui.pipCost[k], String(PIP_COST[w.tier - 1]));
      setClass(m.over, 'SbhOn', true);
    }
    next.push(m);
    outlined.push({ pip, how: m.how });
  }
  for (const m of pipMarks) if (next.indexOf(m) < 0 && !want.some((w) => w.ability === m.ability && w.tier === m.tier)) unmark(m);
  pipMarks = next;
  const where = next.map((m) => ({
    pip: `${m.ability + 1}:${m.tier}`,
    at: round1(absPos(m.how === 'style' ? m.box : m.over)),
    fill: m.how === 'style' ? String(tryGet(() => m.box.style.backgroundColor) ?? '') : undefined,
    visible: tryGet(() => (m.how === 'style' ? m.box : m.over).visible),
    cls: upgradeCls(m) || undefined,
  }));
  say('pips', {
    draft: n,
    retry: retry || undefined,
    round,
    want: want.map((w) => `${w.ability + 1}:${w.tier}`),
    outlined,
    bought,
    missing,
    walk: pipWalk,
    where,
    refused: refused.length ? refused.filter((k, i) => refused.indexOf(k) === i) : undefined,
    diag: diag.length ? diag : undefined,
  });
  if (!retry) {
    pipRetry = missing.length ? { hero, round, n, due: [1000, 3000, 8000].map((ms) => Date.now() + ms), k: 0 } : null;
    if (missing.length) pipDump(n);
  } else if (!missing.length) pipRetry = null;
}
/** The pips of a new draft are marked two ticks after its plates are drawn, so the search never holds the plates back. */
let pipDue: { hero: number; round: number; n: number; at: number } | null = null;
function watchPips(rt: string): void {
  if (rt !== pipRound) {
    if (pipRound) clearPips('round label changed');
    pipRound = rt;
    pipRetry = null;
    pipDue = null;
  }
  if (pipDue && Date.now() >= pipDue.at) {
    const d = pipDue;
    pipDue = null;
    markPips(d.hero, d.round, d.n);
  }
  if (pipRetry && Date.now() >= pipRetry.due[0]) {
    const r = pipRetry;
    r.due.shift();
    r.k++;
    if (!r.due.length) pipRetry = null;
    markPips(r.hero, r.round, r.n, r.k);
  }
  if (!pipMarks.length) return;
  const keep: PipMark[] = [];
  for (const m of pipMarks) {
    if (pipBought(m.box)) {
      unmark(m);
      say('pips', { removed: 1, why: 'bought', pip: `${m.ability + 1}:${m.tier}` });
    } else {
      if (m.how === 'overlay') placeOver(m);
      const cls = upgradeCls(m);
      if (cls !== (m.cls ?? '')) {
        m.cls = cls;
        say('pips', { pip: `${m.ability + 1}:${m.tier}`, cls, at: round1(absPos(m.box)), fill: String(tryGet(() => m.box.style.backgroundColor) ?? '') });
      }
      keep.push(m);
    }
  }
  pipMarks = keep;
}

// ---- the draft ------------------------------------------------------------------------------------------------
let draftN = 0;
let lastKey = '';
let keyAt = 0;
let keyTicks = 0;
/**
 * Per card, when it was first seen landed: with `reveal`, or with none of `hidden`, `anticipation`, `dismiss` (the
 * game keeps `reveal` on a card for about 300 ms only, and deals the cards one after another, so the three never
 * carry it together). 0 while the card is away.
 */
const revealOn = [0, 0, 0];
/** When the third card landed; 0 until all three have. */
let revealAt = 0;
/** True once a card of this set was seen away (hidden or about to land): the set is being dealt, and its plates come with the third card. */
let sawAway = false;
let resumeChecked = false;
/** The set a pick or a dismiss was seen on: never advised again. */
let spentKey = '';
const stale = [false, false, false];
let loggedPick = '';
let lastSlotLog = '';
let iconProbed = 0;
const ATTR_TRY = [
  'abilityname',
  'ability_name',
  'itemname',
  'item_name',
  'ability',
  'item',
  'itemid',
  'item_id',
  'abilityid',
  'ability_id',
  'modname',
  'mod_name',
  'mod',
  'modid',
  'mod_id',
  'upgrade',
  'upgradeid',
  'upgrade_id',
  'name',
  'class',
  'classname',
  'subclass',
  'subclassid',
  'entindex',
  'slot',
  'src',
  'image',
  'tooltip',
  'token',
  'loc',
  'id',
];
const VAR_TRY = [
  'mod_name',
  'item_name',
  'ability_name',
  'name',
  'itemname',
  'abilityname',
  'upgrade_name',
  'mod',
  'item',
  'ability',
  'title',
  'desc',
  'description',
  'mod_desc',
  'item_id',
  'ability_id',
  'tier',
  'cost',
  'modName',
  'upgradeName',
  'upgradeTier',
  'upgrade_desc',
  'upgrade_stats',
  'recent_mod_name',
  'quick_buy_item_name',
  'quickbuy_item_name',
  'level_item_text',
  'mod_cost',
  'item_cost',
  'mod_level',
  'mods_value',
].flatMap((k) => [`{s:${k}}`, `{i:${k}}`, `{d:${k}}`]);
function iconTree(root: any): any[] {
  const out: any[] = [];
  const stack = [root];
  while (stack.length && out.length < 60) {
    const q = stack.pop();
    out.push(q);
    for (const k of kids(q)) stack.push(k);
  }
  return out;
}
let warmHero = 0;

/** True while the draft panel is up: the script then looks 20 times a second, else 10. */
let busy = false;
/** The card classes the script watches; each change is logged as `SBH card` with the ms since the names changed. */
const CARD_CLS = ['hidden', 'anticipation', 'reveal', 'selected', 'dismiss', 'isEnhanced'];
const cardState = ['', '', ''];
let cardLines = 0;
/** What a tick of this script costs the game, summed per round label and logged when the label changes. */
const perf = { steps: 0, sum: 0, max: 0, slow: 0 };
let perfRound: string | null = null;
function step(): void {
  const rt = roundText();
  watchPips(rt);
  const hero = localHero();
  if (rt !== perfRound) {
    if (perfRound !== null)
      say('perf', {
        round: perfRound,
        steps: perf.steps,
        avgMs: perf.steps ? Math.round((perf.sum / perf.steps) * 100) / 100 : 0,
        maxMs: perf.max,
        over8ms: perf.slow,
      });
    perf.steps = perf.sum = perf.max = perf.slow = 0;
    perfRound = rt;
    say('state', {
      round: rt,
      hero,
      enemies: enemyHeroes(),
      count: text(find(ctx, 'CountLabel')),
      rerolls: text(find(ctx, 'ReRollCount')),
      visible: tryGet(() => ctx.visible),
      noDrafts: has(ctx, 'NoDraftsAvailable'),
    });
  }
  if (hero && hero !== warmHero) {
    // build the hero's engine input before the first draft needs it
    warmHero = hero;
    const input = inputFor(data, hero);
    if (input) gradesOf(tierData(data), input.items);
    publishImbue(hero);
  }
  const cards = cardPanels();
  const names = cards.map((c) => text(find(c, 'ItemName')).trim());
  const key = cards.length === 3 && names.every(Boolean) ? names.join('|') : '';
  const open = tryGet(() => ctx.visible) !== false && !has(ctx, 'NoDraftsAvailable');
  busy = open && !!key;
  if (key !== lastKey) {
    // every change of the three names: a new set, a re-roll (names change while the plates are up) or the cards going
    say('set', {
      from: lastKey ? lastKey.split('|') : [],
      to: names,
      open,
      platesUp: !!shown,
      picked: !!lastKey && lastKey === spentKey,
      count: text(find(ctx, 'CountLabel')),
      rerolls: text(find(ctx, 'ReRollCount')),
      round: rt,
    });
    cardLines = 0;
    lastKey = key;
    keyAt = Date.now();
    keyTicks = 0;
    // a new set counts from here at the earliest, even if its cards were never seen away
    revealOn[0] = revealOn[1] = revealOn[2] = 0;
    sawAway = false;
    // plates of the old names go at once (a re-roll swaps the names under them) and the new set waits like any other
    if (shown) {
      shown = null;
      hideAll();
    }
    cards.forEach((c, i) => (stale[i] = has(c, 'selected') || has(c, 'dismiss')));
  } else keyTicks++;
  cards.forEach((c, i) => {
    const cls = CARD_CLS.filter((k) => has(c, k)).join(' ') + (hoverStyle(c) ? ' :hover' : '');
    if (cls === cardState[i]) return;
    cardState[i] = cls;
    if (cardLines++ < 60)
      say('card', {
        slot: i + 1,
        cls,
        name: names[i],
        ms: Date.now() - keyAt,
        plates: !!shown,
        cursor: cls.indexOf(':hover') >= 0 ? (cursor() ?? undefined) : undefined,
      });
  });
  cards.forEach((c, i) => {
    if (!has(c, 'reveal') && (has(c, 'hidden') || has(c, 'anticipation') || has(c, 'dismiss'))) {
      revealOn[i] = 0;
      if (!has(c, 'dismiss')) sawAway = true;
    } else if (!revealOn[i]) revealOn[i] = Date.now();
  });
  revealAt = cards.length === 3 && revealOn.every(Boolean) ? Math.max(revealOn[0], revealOn[1], revealOn[2]) : 0;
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
      const picks = pickedNames();
      if (names[i] && picks.indexOf(names[i]) < 0) tryGet(() => hud().SetAttributeString(PICKS_ATTR, [...picks, names[i]].slice(-60).join('|')));
      say('pick', {
        draft: draftN,
        name: names[i],
        slot: i + 1,
        enhanced: has(c, 'isEnhanced'),
        round: roundOf(rt),
        choice: choiceOf(text(find(ctx, 'CountLabel'))),
        bonus: bonusOf(c),
      });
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
  // Plates come the moment the third card lands (the user's ask after the 15:00 match). Only a set whose cards were
  // never seen away (names swapped under cards that stay up) still waits 400 ms, so no plate sits on an old card.
  if (!shown && (!revealAt || (!sawAway && Date.now() - revealAt < REVEAL_WAIT_MS))) return;
  const countText = text(find(ctx, 'CountLabel'));
  const rerollText = text(find(ctx, 'ReRollCount'));
  const depleted = has(find(ctx, 'ReRollPanel'), 'depleted');
  const enh = cards.map((c) => (has(c, 'isEnhanced') ? '+' : '-') + (has(c, 'hasBonus1') ? 'b' : '') + (has(c, 'hasBonus2') ? 'B' : '')).join('');
  if (!shown || Date.now() - slotsAt >= 250) {
    slotsCache = ownedSlots();
    slotsAt = Date.now();
  }
  const slots = slotsCache;
  const seen = seenNames();
  const picked = pickedNames();
  const sig = [
    key,
    enh,
    countText,
    rerollText,
    depleted,
    rt,
    hero,
    slots.map((s) => `${s.i}${s.cls}${s.type}${s.tier}${s.active}${s.enhanced}${s.localized}`).join(','),
    seen.join(','),
    picked.join(','),
  ].join('~');
  if (shown && shown.sig === sig) {
    layout(cards);
    pollHover();
    if (plateLogAt && Date.now() >= plateLogAt) logPlates(cards);
    return;
  }
  const isNew = !shown || shown.key !== key;
  const t = Date.now();
  const round = roundOf(rt);
  const choice = choiceOf(countText);
  if (isNew) {
    draftN++;
    if (round === 1 && choice === 1) {
      tryGet(() => hud().SetAttributeString(NAMES_ATTR, ''));
      tryGet(() => hud().SetAttributeString(PICKS_ATTR, ''));
    }
  }
  const named: SlotName[] = nameSlots(
    data.classes,
    nameOf,
    slots,
    round === 1 && choice === 1 && isNew ? [] : seen,
    round === 1 && choice === 1 && isNew ? [] : picked,
  );
  const slotLog = named.map((s) => `${s.i}:${s.cls || 'item_passive'}:${s.route}:${s.name}`).join(',');
  if (slotLog !== lastSlotLog) {
    lastSlotLog = slotLog;
    for (const s of named)
      say('slot', {
        draft: draftN,
        slot: s.i,
        cls: s.cls || 'item_passive',
        type: s.type,
        tier: s.tier,
        active: s.active,
        enhanced: s.enhanced,
        route: s.route,
        name: s.name,
        candidates: s.route === 'none' ? s.candidates : undefined,
        ...slotExtra(s.i),
      });
  }
  // Three items share the class bulletShield and differ only in the picture (#ModIconImage). Once per load, and once
  // more for the first slot with no name, log what a script can read of that picture.
  const iconFor = named.find((x) => x.route === 'none') ?? named[0];
  if (iconFor && (iconProbed === 0 || (iconProbed === 1 && iconFor.route === 'none'))) {
    iconProbed = iconFor.route === 'none' ? 2 : 1;
    const grid = hudPanel('ModPurchasedPanelUniversal');
    const icon: any = grid && find(grid, `ModIcon${iconFor.i}`);
    const img: any = icon && find(icon, 'ModIconImage');
    const base = keysOf(ctx, 400);
    const val = (o: any, k: string): string => {
      const v = tryGet(() => (typeof o[k] === 'function' ? o[k]() : o[k]));
      return v === undefined || v === null ? '' : String(v).slice(0, 120);
    };
    const tried = ['src', 'defaultsrc', 'image', 'GetImage', 'GetImageSrc', 'abilityname', 'itemname', 'itemid', 'abilityid', 'text', 'paneltype', 'type'];
    const styleOf = (q: any): Record<string, string> => {
      const o: Record<string, string> = {};
      for (const k of ['backgroundImage', 'backgroundColor', 'washColor']) o[k] = val(q?.style, k);
      return o;
    };
    say('icon', {
      slot: iconFor.i,
      cls: iconFor.cls,
      route: iconFor.route,
      imgFound: !!img,
      imgOnly: img ? keysOf(img, 400).filter((k) => base.indexOf(k) < 0) : [],
      iconOnly: icon ? keysOf(icon, 400).filter((k) => base.indexOf(k) < 0) : [],
      img: img ? Object.fromEntries(tried.map((k) => [k, val(img, k)]).filter((x) => x[1])) : {},
      icon: icon ? Object.fromEntries(tried.map((k) => [k, val(icon, k)]).filter((x) => x[1])) : {},
      imgStyle: styleOf(img),
      artStyle: styleOf(icon && find(icon, 'mod_icon')),
      attrs: icon
        ? ATTR_TRY.map(
            (k) =>
              `${k}=${val({ g: () => icon.GetAttributeString(k, '') }, 'g')}/${val({ g: () => icon.GetAttributeInt(k, 0) }, 'g')}/${val({ g: () => icon.GetAttributeUInt32(k, 0) }, 'g')}`,
          ).filter((x) => !/=\/0\/0$/.test(x))
        : [],
      // the game's own text fields, asked of the icon and of each panel under it
      vars: icon
        ? iconTree(icon)
            .flatMap((q: any) =>
              VAR_TRY.map((v) => [v, tryGet(() => $.Localize(v, q))])
                .filter((x) => typeof x[1] === 'string' && x[1] && !/[{}#]/.test(x[1] as string))
                .map((x) => `${q.id || q.paneltype}:${x[0]}=${String(x[1]).slice(0, 60)}`),
            )
            .slice(0, 40)
        : [],
      data: icon
        ? iconTree(icon)
            .map(
              (q: any) =>
                `${q.id || q.paneltype}:${keysOf(
                  tryGet(() => q.Data()),
                  20,
                ).join('+')}`,
            )
            .filter((x: string) => !/:$/.test(x))
        : [],
      tree: icon
        ? iconTree(icon)
            .map((q: any) => `${q.paneltype}#${q.id}${val(q, 'text') ? '=' + val(q, 'text') : ''}`)
            .slice(0, 40)
        : [],
    });
  }
  const reads: Reads = {
    hero,
    enemies: enemyHeroes(),
    cards: cards.map((c, i) => ({ name: names[i], enhanced: has(c, 'isEnhanced'), bonus: bonusRead(c) })),
    round,
    choice,
    rerolls: rerollsOf(rerollText, depleted),
    owned: named.filter((s) => s.id !== null).map((s) => s.id as number),
    ownedEnhanced: named.filter((s) => s.id !== null && s.enhanced).map((s) => s.id as number),
  };
  const input = hero ? inputFor(data, hero) : null;
  let line = !hero ? 'Hero not read' : !input ? 'No Street Brawl data for this hero' : '';
  let call: Call | null = null;
  // An owned slot with no name no longer stops the advice (it left rounds 3 to 5 of the 15:00 match with no plates):
  // the set is advised on the items that are named and the line under the cards says which slot is not.
  const note = unnamedLine(named);
  if (!line && input) {
    try {
      call = callFor(input, gradesOf(tierData(data), input.items), reads);
    } catch (e) {
      fail('engine', e);
      line = 'Advice failed. See console.log';
    }
  }
  if (!line) line = note;
  if (isNew && !resumeChecked) {
    // the first draft since the script loaded: past round 1 the game was restarted (or the HUD reloaded) mid-match
    resumeChecked = true;
    if (round > 1) say('resume', { round, named: named.filter((s) => s.id !== null).length, slots: named.length, saved: seen.length });
  }
  const imbue = cards.map((_, i) => (call && call.plates[i] && hero ? imbueFor(hero, names[i]) : null));
  shown = { key, sig, call, line, n: draftN, imbue };
  draw(cards);
  if (isNew) plateLogAt = Date.now() + 300;
  const now = Date.now();
  say('draft', {
    draft: draftN,
    redraw: isNew ? undefined : true,
    ...reads,
    call: call ? call.call : `none (${line})`,
    note: call && line ? line : undefined,
    scores: call ? call.plates.map((p) => (p.score === null ? null : Math.round(p.score * 100) / 100)) : [],
    grades: call ? call.plates.map((p) => p.grade) : [],
    // per card with a bonus item: its net points and the tooltip rows that explain them
    bonus:
      call && call.plates.some((p) => p.bonus !== null)
        ? call.plates.map((p) => (p.bonus === null ? null : { net: p.bonus, rows: p.rows.filter((x) => /^(Bonus|Replaces|Second bonus)/.test(x)) }))
        : undefined,
    ms: now - keyAt,
    revealMs: revealAt ? now - revealAt : null,
    // each card's own landing, ms before the plates
    landed: revealOn.map((r) => (r ? now - r : null)),
    engineMs: now - t,
  });
  if (call && call.reroll) say('reroll', { draft: draftN, plate: has(ui.rerollSlot, 'SbhOn') });
  if (isNew) imbue.forEach((im, i) => im && say('imbue', { draft: draftN, slot: i + 1, item: im.item, bar: im.bar, ability: im.ability, picker: false }));
  if (isNew && hero) pipDue = { hero, round, n: draftN, at: Date.now() + 120 };
}

function tick(): void {
  const s = Date.now();
  try {
    step();
  } catch (e) {
    fail('step', e);
  }
  const d = Date.now() - s;
  perf.steps++;
  perf.sum += d;
  if (d > perf.max) perf.max = d;
  if (d >= 8) perf.slow++;
  tryGet(() => $.Schedule(busy ? TICK_S : IDLE_S, tick));
}

say('start', {
  version: SBH_VERSION,
  built: SBH_STAMP,
  loadMs: Date.now() - t0,
  heroes: data.heroes.length,
  items: data.classes.length,
  panels: !!ui.root && ui.plate.every(Boolean),
});
// What the game's script API offers here: decides which hover route can work and what a later build may read.
const G: any = tryGet(() => globalThis) ?? {};
const JS_NAMES =
  /^(Object|Function|Array|Number|parseFloat|parseInt|Infinity|NaN|undefined|Boolean|String|Symbol|Date|Promise|RegExp|\w*Error|JSON|Math|Intl|ArrayBuffer|\w+Array|DataView|Map|BigInt|Set|WeakMap|WeakSet|WeakRef|Proxy|Reflect|FinalizationRegistry|decodeURI\w*|encodeURI\w*|escape|unescape|eval|isFinite|isNaN|globalThis|Atomics|SharedArrayBuffer|WebAssembly|console|Iterator)$/;
say('api', {
  dollar: keysOf($),
  globals: keysOf(G, 400)
    .filter((k) => !JS_NAMES.test(k))
    .slice(0, 80),
  gameui: keysOf(tryGet(() => GameUI)),
  panel: keysOf(ui.plate[0], 200),
  cursor: cursor(),
  hoverCall: typeof tryGet(() => ui.plate[0].BHasHoverStyle) === 'function',
});
hideAll();
tick();
