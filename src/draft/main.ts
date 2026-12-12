// SB helper: the script of the item draft layout. Reads the draft off the game's own panels, runs the app's engine on
// it and draws the plates, the re-roll call, the imbue suggestion and the pip marks. It adds no listener and no panel to a card, never
// listens to a purchase event and never takes focus: everything it draws sits in its own panel beside the cards.
import slim from '@slim';
import {
  callFor,
  unpackFit,
  choiceOf,
  gradesOf,
  heroTiersOf,
  imbueStats,
  imbueText,
  itemByName,
  nameSlots,
  plateWidth,
  platesTouch,
  suggestImbue,
  rerollsOf,
  roundOf,
  plateCells,
  tipLines,
  unnamedLine,
  draftLog,
  missingPanels,
  pipPlan,
  pipsLog,
  orderPlan,
  rerollLines,
  bonusFromTip,
  bonusTarget,
  imageSrcOf,
  bonusProbe,
  type BonusRead,
  type PipState,
  type Call,
  type Reads,
  type SlotName,
  type SlotRead,
} from './core.ts';
import { inputFor, tierData, type SlimData } from './data.ts';
import { abilityToken, modelHasAbilities, nextChances, type Token } from './model.ts';

declare const $: any;
declare const SBH_VERSION: string;
declare const SBH_STAMP: string;
declare const GameUI: any;

const data = slim as unknown as SlimData;
/** The fitted table (0.5.10's, with pair terms), read once. */
const fitted = data.fitted ? unpackFit(data.fitted) : null;
/** The game's ability point colour (apCurrencyColor) and its off-black, for a marked pill. */
const AP = '#d8b8ff';
const TICK_S = 0.05;
/** While the draft panel is up but no set is dealt (buy phase). */
const IDLE_S = 0.1;
/** While the draft panel is hidden: one visibility read, 4 times a second, and nothing else. */
const HIDDEN_S = 0.25;
/**
 * The game's reveal of one card (DraftOptionRevealDuration): a card's plate fades in this long after the card takes
 * the `reveal` class, so the cards finish at about 0.6, 1.0 and 1.4 s (rare and legendary later by their
 * anticipation, which the card spends before it takes `reveal`).
 */
const REVEAL_MS = 400;
/** Layout px of the three cards at 1920x1080 (11:06 match), used until the game has sized them. */
const CARD_BOX = [
  { x: 334, y: 475, w: 400, h: 400 },
  { x: 760, y: 229, w: 400, h: 400 },
  { x: 1186, y: 475, w: 400, h: 400 },
];
/** The card's circle inside its 400 px box: 350 px across, centred (measured on the recording). */
const CIRCLE = 0.875;
const PLATE_H = 40;
/** The re-roll plate is taller than a card's (0.5.2: the call was easy to miss). */
const REROLL_H = 48;
const NAMES_ATTR = 'sbh_names';
/** Names of the cards picked this match, kept on the topmost panel like the seen names (it outlives a script reload). */
const PICKS_ATTR = 'sbh_picks';
/** The hero's imbue suggestions, `item name=bar number` joined by `|`, on the topmost panel for the picker's script. */
const IMBUE_ATTR = 'sbh_imbue';
const CHARCOAL = '#10130D';
/** This match's picks in order as model tokens, `,`-joined, on the topmost panel (outlives a script reload). */
const SEQ_ATTR = 'sbh_seq';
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
    const read = imageSrcOf(img);
    out.push({
      n,
      found: !!img,
      cls,
      w: tryGet(() => img.contentwidth),
      h: tryGet(() => img.contentheight),
      name: tryGet(() => $.Localize(`{s:bonus_mod_name_${n}}`, card)),
      src: read.src || undefined,
      via: read.via || undefined,
    });
  }
  return out.length ? out : undefined;
}
/**
 * A card's bonus items for the advice: one entry per `hasBonusN` class. The name is kept only when the game hands a
 * script one that is an item's name (none has been seen: the bonus is a picture); the score then uses the average of
 * the items the bonus can be.
 */
const probed = new Set<string>();
/** Per card of a set (`key:slot`): the bonus item names the game's tooltip showed while that card was hovered. */
const bonusTips = new Map<string, string[]>();
const TIP_ATTR = 'sbh_tip';
/**
 * The bonus picture gives a script nothing, but the game's item tooltip names the bonus item while the cursor is on
 * the picture (the card keeps its hover style meanwhile). So: a card with a bonus is hovered and the tooltip shows an
 * item that is none of the three cards and not owned: that is the card's bonus item, and the set is scored again.
 */
function watchBonusTip(cards: Panel[], names: string[], key: string, owned: number[]): void {
  if (ask) return;
  const i = cards.findIndex((c) => has(c, 'hasBonus1') && hoverStyle(c));
  if (i < 0) return;
  const tip = tryGet(() => hud().GetAttributeString(TIP_ATTR, ''));
  if (typeof tip !== 'string' || !tip) return;
  const name = bonusFromTip(data.items as any, names, owned, tip.trim());
  if (!name) return;
  const k = `${key}:${i + 1}`;
  const got = bonusTips.get(k) ?? [];
  const max = has(cards[i], 'hasBonus2') ? 2 : 1;
  if (got.indexOf(name) >= 0 || got.filter(Boolean).length >= max) return;
  const at = got.findIndex((g) => !g);
  const next = got.slice();
  next[at < 0 ? got.length : at] = name;
  bonusTips.set(k, next);
  say('bonustip', { draft: draftN, slot: i + 1, name });
}

/**
 * 0.5.5: reading the bonus item with no mouse. The game's code (client.dll, the function that fills a card) keeps the
 * bonus item's id in the card and gives the script nothing but the picture; when the card's tooltips are switched on
 * it stores an `onmouseover` action with that id on each bonus picture, which opens the item tooltip. The UI library
 * has an event, `DispatchPanelEvent`, that runs a panel's stored action by name. So the script sends that event to the
 * picture: the game opens its own tooltip for the bonus item (kept unseen), the script reads the name, and sends
 * `onmouseout` to close it. The cursor, the picture and the card are not touched.
 */
interface Ask {
  key: string;
  slot: number;
  n: number;
  idx: number;
  img: Panel;
  at: number;
  sent: boolean;
}
let ask: Ask | null = null;
let askNext = 0;
const askTries = new Map<string, number>();
const ASK_ATTR = 'sbh_ask';
const ASK_MS = 400;
const ASK_GAP_MS = 450;
const ASK_TRIES = 6;
function panelEvent(img: Panel, name: string): boolean {
  try {
    ($ as any).DispatchEvent('DispatchPanelEvent', img, name);
    return true;
  } catch (e) {
    fail('bonusask', e);
    return false;
  }
}
function askEnd(why: string, name = ''): void {
  const w = ask;
  if (!w) return;
  ask = null;
  askNext = Date.now() + (name ? 60 : ASK_GAP_MS);
  if (w.sent) panelEvent(w.img, 'onmouseout');
  tryGet(() => hud().SetAttributeString(ASK_ATTR, ''));
  say('bonusask', {
    draft: draftN,
    slot: w.slot,
    n: w.n,
    try: askTries.get(`${w.key}:${w.slot}:${w.n}`) ?? 0,
    ms: Date.now() - w.at,
    sent: w.sent,
    name,
    why,
  });
}
function askBonus(cards: Panel[], names: string[], key: string, owned: number[], revealed: boolean[]): void {
  const now = Date.now();
  const tipNow = String(tryGet(() => hud().GetAttributeString(TIP_ATTR, '')) ?? '').trim();
  if (ask) {
    const w = ask;
    if (w.key !== key) return askEnd('new set');
    // one tick after the tooltip was told to stay unseen: run the picture's own mouse-over action
    if (!w.sent) {
      w.sent = panelEvent(w.img, 'onmouseover');
      if (!w.sent) askEnd('event refused');
      return;
    }
    const name = tipNow ? bonusFromTip(data.items as any, names, owned, tipNow) : '';
    if (name) {
      const k = `${key}:${w.slot}`;
      const next = (bonusTips.get(k) ?? []).slice();
      next[w.idx] = name;
      bonusTips.set(k, next);
      return askEnd('read', name);
    }
    if (now - w.at >= ASK_MS) askEnd(tipNow ? `tooltip named ${tipNow}` : 'no tooltip');
    return;
  }
  if (now < askNext || !revealed.every(Boolean)) return;
  // a tooltip is open (the user points at an item): wait until it closes
  if (tipNow) return;
  const target = bonusTarget(
    cards.map((card, i) => ({
      bonus: [1, 2].filter((n) => has(card, `hasBonus${n}`)),
      got: bonusTips.get(`${key}:${i + 1}`) ?? [],
      tries: [1, 2].map((n) => askTries.get(`${key}:${i + 1}:${n}`) ?? 0),
    })),
    ASK_TRIES,
  );
  if (!target) return;
  const img = find(cards[target.slot - 1], `BonusItem${target.n}`);
  if (!img) return;
  const tk = `${key}:${target.slot}:${target.n}`;
  const tries = (askTries.get(tk) ?? 0) + 1;
  askTries.set(tk, tries);
  say('bonusaskstart', { draft: draftN, slot: target.slot, n: target.n, try: tries });
  ask = { key, slot: target.slot, n: target.n, idx: target.idx, img, at: now, sent: false };
  tryGet(() => hud().SetAttributeString(ASK_ATTR, '1'));
}
function bonusRead(card: Panel, key: string, slot: number): BonusRead[] | undefined {
  const out: BonusRead[] = [];
  for (const n of [1, 2]) {
    if (!has(card, `hasBonus${n}`)) continue;
    const img = find(card, `BonusItem${n}`);
    const loc = tryGet(() => $.Localize(`{s:bonus_mod_name_${n}}`, card));
    const own = typeof loc === 'string' && !/[{}#]/.test(loc) && itemByName(data.items as any, loc.trim()) ? loc.trim() : '';
    // 0.5.3: else the name the game's tooltip showed while the cursor was on this card's bonus picture
    const name = own || (bonusTips.get(`${key}:${slot}`) ?? [])[out.length] || '';
    const src = imageSrcOf(img).src;
    out.push({ name, active: has(img, 'isActiveItem'), src: src || undefined });
    // no source names a file: everything a script can read of the picture goes to the log, once per card of a set
    if (!src && !probed.has(`${key}:${slot}:${n}`)) {
      probed.add(`${key}:${slot}:${n}`);
      say('bonusprobe', { slot, n, ...bonusProbe(img, ATTR_TRY, BONUS_CLS) });
      bonusWide(card, img, slot, n);
    }
  }
  return out.length ? out : undefined;
}

/**
 * 0.5.2: the 0.5.1 match's probe read nothing off the picture (no source, no attribute, size 0). One more line per
 * bonus card with everything else a script can list: the members the picture and the card answer to, every value
 * among them that is not a function, their `Data()`, and a few attribute names from the game's own code.
 */
function bonusWide(card: any, img: any, slot: number, n: number): void {
  const vals = (o: any): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const k of keysOf(o, 300)) {
      const v = tryGet(() => o[k]);
      if (v === undefined || v === null || typeof v === 'function' || v === '') continue;
      out[k] = typeof v === 'object' ? `{${keysOf(v, 12).join(',')}}` : String(v).slice(0, 80);
    }
    return out;
  };
  const dataOf = (o: any): string => {
    const d = tryGet(() => o.Data());
    return d ? `{${keysOf(d, 40).join(',')}} ${String(tryGet(() => JSON.stringify(d)) ?? '').slice(0, 300)}` : '';
  };
  const attrs = (o: any): string[] => {
    const out: string[] = [];
    for (const k of [
      'itemType',
      'ItemType',
      'item',
      'itemname',
      'item_name',
      'bonus_item',
      'BonusItem',
      'ability',
      'abilityname',
      'AbilityName',
      'modname',
      'tooltip',
      'src',
    ]) {
      const str = tryGet(() => o.GetAttributeString(k, ''));
      const num = tryGet(() => o.GetAttributeInt(k, 0));
      const u = tryGet(() => o.GetAttributeUInt32(k, 0));
      if ((typeof str === 'string' && str) || num || u) out.push(`${k}=${str}/${num}/${u}`);
    }
    return out;
  };
  const dialog = (k: string): string => String(tryGet(() => $.Localize(`{${k}}`, card)) ?? '').slice(0, 60);
  say('bonuswide', {
    slot,
    n,
    img: vals(img),
    imgFns: keysOf(img, 300).filter(
      (k) =>
        typeof tryGet(() => img[k]) === 'function' &&
        !/^(Set|Add|Remove|Toggle|Move|Delete|Scroll|Apply|Clear|Trigger|Switch|Update|Load|Create|Play|Register)/.test(k),
    ),
    imgData: dataOf(img) || undefined,
    imgAttrs: attrs(img),
    card: vals(card),
    cardData: dataOf(card) || undefined,
    cardAttrs: attrs(card),
    vars: ['s:bonus_mod_name_1', 's:bonus_item_name', 's:bonus_name', 's:bonus_item', 's:item_name', 's:mod_name', 'd:bonus_item_id', 'd:bonus_mod_id']
      .map((k) => `${k}=${dialog(k)}`)
      .filter((x) => !/=$|=\{/.test(x)),
    up: [1, 2, 3].map((d) => {
      let q = img;
      for (let i = 0; i < d && q; i++) q = parentOf(q);
      return q ? `${String(tryGet(() => q.paneltype))}#${String(tryGet(() => q.id))}` : '';
    }),
  });
}

const BONUS_CLS = [
  'BonusItem',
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
  'IconEnhanced',
];

// ---- this match's picks, for the build-fit model -------------------------------------------------------------
function seqOf(): Token[] {
  const raw = tryGet(() => hud().GetAttributeString(SEQ_ATTR, ''));
  return typeof raw === 'string' && raw
    ? raw
        .split(',')
        .map(Number)
        .filter((n) => n && isFinite(n))
    : [];
}
function pushSeq(t: Token): void {
  tryGet(() => hud().SetAttributeString(SEQ_ATTR, [...seqOf(), t].slice(-80).join(',')));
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
  glow: [1, 2, 3].map((i) => find(ctx, `SbhGlow${i}`)),
  rerollSlot: find(ctx, 'SbhRerollSlot'),
  rerollPlate: find(ctx, 'SbhRerollPlate'),
  rerollGlow: find(ctx, 'SbhRerollGlow'),
  line: find(ctx, 'SbhLine'),
  tip: find(ctx, 'SbhTip'),
  tipRows: Array.from({ length: 15 }, (_, i) => find(ctx, `SbhTipRow${i}`)),
};
/** Panels of the mod the layout did not give it (a game update that renamed the draft panel, a broken install). With any missing nothing is drawn: the advice is still worked out and logged. */
const lostPanels = missingPanels(ui);

interface Shown {
  key: string;
  /** Per card: its reveal has ended and its plate is up. */
  revealed: boolean[];
  sig: string;
  call: Call | null;
  line: string;
  n: number;
  imbue: (Imbue | null)[];
  /** Owned item ids the advice was worked out on. */
  owned?: number[];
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
/** The hover slot of the RE-ROLL THIS SET plate (the cards are 1 to 3). */
const REROLL_SLOT = 4;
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
    setClass(ui.glow[i], 'SbhOn', false);
  }
  setClass(ui.rerollSlot, 'SbhOn', false);
  setClass(ui.rerollGlow, 'SbhOn', false);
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
    place(ui.glow[i], { x: Math.round(cx), y: Math.round(cy), w: d, h: d });
    bottom = Math.max(bottom, b.y + b.h - o.y);
    if (hovered === i + 1)
      place(ui.tip, {
        x: b.x - o.x + Math.round((b.w - tipW) / 2),
        y: Math.round(cy),
        w: tipW,
        h: 26 * Math.min(ui.tipRows.length, shown.call ? tipLines(shown.call.plates[i]).length : 1) + 12,
      });
  }
  const btn = relPos(find(ctx, 'ReRollButton'));
  if (btn) {
    place(ui.rerollSlot, { x: Math.round(btn.x + btn.w / 2 - 200 - o.x), y: btn.y - REROLL_H - 12 - o.y, w: 400, h: REROLL_H });
    place(ui.rerollGlow, { x: btn.x - o.x, y: btn.y - o.y, w: btn.w, h: btn.h });
    bottom = Math.max(bottom, btn.y + btn.h - o.y);
    // 0.5.13: the re-roll plate's box sits beside the plate, to its right, its foot level with the plate's
    if (hovered === REROLL_SLOT) {
      const pl = relPos(ui.rerollPlate);
      const h = 26 * Math.min(ui.tipRows.length, rerollLines(shown.call).length) + 12;
      const right = pl && pl.w > 20 ? pl.x + pl.w - o.x : Math.round(btn.x + btn.w / 2 + 200 - o.x);
      place(ui.tip, { x: Math.round(right + 10), y: btn.y - 12 - o.y - h, w: tipW, h });
    }
  }
  // the re-roll call shows with the third card, like the plates
  const rr = !!shown.call && shown.call.reroll && !!btn && shown.revealed.every(Boolean);
  setClass(ui.rerollSlot, 'SbhOn', rr);
  setClass(ui.rerollGlow, 'SbhOn', rr);
  if (!rr && hovered === REROLL_SLOT) hideTip(REROLL_SLOT);
  place(ui.line, { x: 0, y: bottom + 8, w: Math.max(1920, o.x), h: 40 });
}
function draw(cards: Panel[]): void {
  if (!shown) return;
  if (lostPanels.length) {
    hideAll();
    return;
  }
  const call = shown.call;
  // the imbue cell drops the ability name when two plates would touch
  const cells = [0, 1, 2].map((i) => {
    const p = call ? call.plates[i] : null;
    const im = shown!.imbue[i];
    return p ? [p.grade, plateCells(p).score, plateCells(p).enh, plateCells(p).bon, im ? imbueText(im.bar, im.ability, false) : ''] : [];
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
    // each card's plate, ring and veil come when that card's reveal ends, and ease in (sb_helper.css)
    const on = !!p && shown.revealed[i];
    setClass(ui.slot[i], 'SbhOn', on);
    if (!p || !on) {
      setClass(ui.bon[i], 'SbhOn', false);
      setClass(ui.veil[i], 'SbhOn', false);
      setClass(ui.glow[i], 'SbhOn', false);
      continue;
    }
    setText(ui.tier[i], p.grade);
    const cell = plateCells(p);
    setText(ui.score[i], cell.score);
    setText(ui.enh[i], cell.enh);
    setClass(ui.enh[i], 'SbhOn', p.enhanced && p.score !== null);
    // a card with a bonus item: what the bonus adds net of the owned item the card uses up (the tooltip names both)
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
  setText(ui.line, shown.line);
  setClass(ui.line, 'SbhOn', !!shown.line);
  layout(cards);
}
function showTip(slot: number, via = 'event'): void {
  const re = slot === REROLL_SLOT;
  const p = shown && shown.call && !re ? shown.call.plates[slot - 1] : null;
  // the re-roll plate's box only while the plate is up, which is only on a called re-roll
  const lines = re ? (shown && has(ui.rerollSlot, 'SbhOn') ? rerollLines(shown.call) : []) : p ? tipLines(p) : [];
  if (!lines.length || !ui.tip) return;
  hovered = slot;
  hoverVia = via;
  const rows = lines.slice(0, ui.tipRows.length);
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
    say('hover', {
      draft: shown!.n,
      slot: re ? 'reroll' : slot,
      name: p ? p.name : 'RE-ROLL THIS SET',
      rows: rows.length,
      via,
      cursor: cursor() ?? undefined,
      tip: has(ui.tip, 'SbhOn'),
    });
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
  // the three card plates, then the re-roll plate
  const plates = [ui.plate[0], ui.plate[1], ui.plate[2], ui.rerollPlate];
  const slots = [ui.slot[0], ui.slot[1], ui.slot[2], ui.rerollSlot];
  for (let i = 0; i < plates.length && !want; i++) {
    if (!has(slots[i], 'SbhOn')) continue;
    if (hoverStyle(plates[i])) {
      want = i + 1;
      via = 'style';
    } else if (c) {
      const b = absPos(plates[i]);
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
// the mod's own plates only (the cards' three and, from 0.5.13, the re-roll plate): no listener on a panel of the game
[...ui.plate, ui.rerollPlate].forEach((p, i) => {
  if (!p) return;
  tryGet(() => p.SetPanelEvent('onmouseover', () => showTip(i + 1)));
  tryGet(() => p.SetPanelEvent('onmouseout', () => hideTip(i + 1)));
});

// ---- pips -----------------------------------------------------------------------------------------------------
// A mark is the game's own pill restyled inline (ability point fill, off-black cost). When the pill is not found or the style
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
/** The HUD walk runs once per match (0.5.0): set on the walk, cleared at round 1 choice 1. Its ability-panel census is kept for pipDump. */
let walkedThisMatch = false;
let walkHits = new Map<string, number>();
function newMatchWalk(): void {
  walkedThisMatch = false;
  pipDumps = 0;
}
function pipSlots(): Panel[] {
  const t0 = Date.now();
  // the four slots found by an earlier walk are used again while the game still has them: a walk costs 0.2 to 0.9 s
  if (slotKeep.length === 4 && slotKeep.every((p) => p && tryGet(() => p.IsValid()) !== false && find(p, 'AbilityUpgradePips'))) {
    pipWalk = { walked: 0, roots: 0, slots: 4, outside: 0, ms: Date.now() - t0 };
    return slotKeep;
  }
  // slots found earlier in the match but no longer valid: looked up again under their own `abilities` roots only
  const out: Panel[] = [null, null, null, null];
  if (walkedThisMatch) {
    pipWalk = { walked: 0, roots: 0, slots: 0, outside: 0, ms: Date.now() - t0 };
    const again = slotKeep.map((p, i) => {
      const up = p ? parentOf(p) : null;
      return up ? find(up, `slot_signature_${i + 1}`) : null;
    });
    if (again.length === 4 && again.every((p) => p && find(p, 'AbilityUpgradePips'))) slotKeep = again;
    return slotKeep.length === 4 ? slotKeep : out;
  }
  walkedThisMatch = true;
  walkHits = new Map();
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
    if (typeof id === 'string' && /abilit|signature|AbilityUnlock|UpgradePips/i.test(id)) census(p, id);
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
      const rid = String(tryGet(() => p.id) ?? '');
      if (p !== root && /abilit|signature|AbilityUnlock|UpgradePips/i.test(rid)) census(p, rid);
      const m = /^slot_signature_([1-4])$/.exec(rid);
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
function census(p: Panel, id: string): void {
  if (walkHits.size >= 200) return;
  let path = `${tryGet(() => p.paneltype) ?? ''}#${id}`;
  let q = parentOf(p);
  for (let i = 0; i < 4 && q; i++) {
    path += '<' + (tryGet(() => q.id) || tryGet(() => q.paneltype) || '?');
    q = parentOf(q);
  }
  path += ` k${kids(p).length}${tryGet(() => p.visible) === false ? ' hidden' : ''}`;
  walkHits.set(path, (walkHits.get(path) ?? 0) + 1);
}
/** Logs the census the match's one HUD walk took (0.5.0: no walk of its own), once per match. */
function pipDump(n: number): void {
  if (pipDumps >= 1) return;
  pipDumps++;
  say('pipdump', { draft: n, walked: pipWalk.walked, kinds: walkHits.size, hits: [...walkHits].slice(0, 80).map(([k, c]) => (c > 1 ? `${k} x${c}` : k)) });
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
 * The look of a marked pill: the game's ability point colour, off-white edge, a glow of that colour outside it and drawn a third larger than the game's
 * pill. The edge, glow and size do not depend on the fill, which the game's own "can upgrade" look painted over.
 */
const PIP_STYLE: [string, string][] = [
  ['backgroundColor', AP],
  ['backgroundImage', 'none'],
  ['border', '2px solid #FFEFD7'],
  ['boxShadow', `fill ${AP} 0px 0px 8px 5px`],
  ['preTransformScale2d', '1.35'],
  ['zIndex', '50'],
  ['opacity', '1'],
];
/**
 * The game's `.upgradeReadyFlash` child fills the whole pill with a pulsing light green while the pill can be bought,
 * over the pill's own fill and edge: it is hidden on a marked pill so the mark shows.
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
/** Bought and buyable for the 12 pills, ability * 3 + tier - 1; null when a pill was not found. */
function pipStates(slots: Panel[]): PipState[] | null {
  const out: PipState[] = [];
  for (let a = 0; a < 4; a++)
    for (let t = 1; t <= 3; t++) {
      const box = find(find(slots[a], 'AbilityUpgradePips'), `AbilityUnlock${t}`);
      if (!box) return null;
      // `canUnlock` is not "buyable": the 0.5.1 match had it on 2:2 while 2:1 was not bought
      out.push({ bought: pipBought(box), buyable: has(box, 'canAffordUpgrade') || kids(box).some((k) => has(k, 'canAffordUpgrade')) });
    }
  return out;
}
/** The model's chance for an ability point next, or null when the hero's model has no ability points. */
function pointRate(hero: number): ((ability: number, tier: number, planned: { ability: number; tier: number }[]) => number) | null {
  if (!data.model || !modelHasAbilities(data.model, hero)) return null;
  const seq = seqOf();
  const toks = [] as Token[];
  for (let a = 0; a < 4; a++) for (let t = 1; t <= 3; t++) toks.push(abilityToken(a, t));
  // asked once per length of the plan: each planned point goes on the end of the picks, as if bought
  const memo: (number[] | null)[] = [];
  const chances = (planned: { ability: number; tier: number }[]): number[] | null => {
    const n = planned.length;
    if (memo[n] === undefined)
      memo[n] = tryGet(() => nextChances(data.model!, hero, [...seq, ...planned.map((x) => abilityToken(x.ability, x.tier))], toks)) ?? null;
    return memo[n];
  };
  if (!chances([])) return null;
  return (a, t, planned) => chances(planned)?.[a * 3 + t - 1] ?? 0;
}
/** The 12 pill states at the last read, to log the point bought when one turns bought. */
let lastPipStates: PipState[] | null = null;
/**
 * The draft whose points are still owed. Its marks stay after the draft panel closes, and the 12 pills are read 4
 * times a second until the points are bought: at a draft the game shows no pill as buyable yet (0.5.1 match), so the
 * marks have to follow the pills as points arrive and are spent.
 */
let pipJob: { hero: number; round: number; n: number } | null = null;
let pipSig = '';
const sigOf = (s: PipState[] | null): string => (s ? s.map((x) => (x.bought ? 'b' : x.buyable ? 'a' : '-')).join('') : '');
/** Reads the 12 pills; each point bought since the last read gets an `SBH ability` line and a token in the pick order. */
function readPips(slots: Panel[]): PipState[] | null {
  const now = pipStates(slots);
  if (!now) return null;
  if (lastPipStates)
    now.forEach((x, i) => {
      if (x.bought && !lastPipStates![i].bought) {
        const ability = Math.floor(i / 3);
        const level = (i % 3) + 1;
        say('ability', { ability: ability + 1, level, marked: pipMarks.some((m) => m.ability === ability && m.tier === level) });
        pushSeq(abilityToken(ability, level));
      }
    });
  lastPipStates = now;
  return now;
}
function markPips(hero: number, round: number, n: number, retry = 0, why = ''): void {
  const states = readPips(why && slotKeep.length === 4 ? slotKeep : pipSlots());
  pipSig = sigOf(states);
  pipJob = { hero, round, n };
  // 0.5.13: the hero's most common high-elo order where the data carries one, else the model's marking as before
  const order = data.orders?.[String(hero)] ?? null;
  const plan = order ? orderPlan(order, round, states) : pipPlan(data.stats[String(hero)]?.pills ?? null, round, states, pointRate(hero));
  // no marks without the mod's panels: the plan is still logged
  const want = lostPanels.length ? [] : plan.marks.map((m) => ({ ability: m.ability, tier: m.tier }));
  const outlined: { pip: string; how: string }[] = [];
  const bought: string[] = [];
  const missing: { pip: string; why: string }[] = [];
  /** Per pip not marked, how far the search got: slot, pip column, pill, a spare panel of the mod, and both places. */
  const diag: Record<string, unknown>[] = [];
  const refused: string[] = [];
  const slots = slotKeep.length === 4 ? slotKeep : pipSlots();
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
        box.style.backgroundColor = AP;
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
    why: why || undefined,
    state: pipSig || undefined,
    plan: true,
    round,
    // the plan: points handed out by this round, points spent, the budget the marks share, the marks and each one's cost
    ...pipsLog(plan),
    buyable: states ? states.map((x, i) => (x.buyable && !x.bought ? `${Math.floor(i / 3) + 1}:${(i % 3) + 1}` : '')).filter(Boolean) : null,
    order: order ? 'high-elo' : pointRate(hero) ? 'model' : 'hero',
    outlined,
    bought,
    missing,
    walk: pipWalk,
    where,
    refused: refused.length ? refused.filter((k, i) => refused.indexOf(k) === i) : undefined,
    diag: diag.length ? diag : undefined,
  });
  // nothing owed any more: the pills are not read again until the next draft
  if (states && !want.length) pipJob = null;
  if (why) return;
  if (!retry) {
    pipRetry = missing.length ? { hero, round, n, due: [1000, 3000, 8000].map((ms) => Date.now() + ms), k: 0 } : null;
    if (missing.length) pipDump(n);
  } else if (!missing.length) pipRetry = null;
}
/**
 * 4 times a second: with points owed, the pills are read and the marks redone when a pill changed (bought, or now
 * buyable). With none owed the pills are read only while the draft panel is up, for the points bought.
 */
let abilityAt = 0;
function pipTrack(hidden: boolean): void {
  if (slotKeep.length !== 4 || Date.now() - abilityAt < 250) return;
  if (!pipJob && (hidden || !lastPipStates)) return;
  abilityAt = Date.now();
  if (!pipJob) {
    readPips(slotKeep);
    return;
  }
  const now = pipStates(slotKeep);
  if (now && sigOf(now) !== pipSig) markPips(pipJob.hero, pipJob.round, pipJob.n, 0, hidden ? 'pill changed, draft closed' : 'pill changed');
}
/** The pips of a new draft are marked two ticks after its plates are drawn, so the search never holds the plates back. */
let pipDue: { hero: number; round: number; n: number; at: number } | null = null;
function watchPips(rt: string): void {
  if (rt !== pipRound) {
    if (pipRound) clearPips('round label changed');
    pipRound = rt;
    pipRetry = null;
    pipDue = null;
    pipJob = null;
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
  pipTrack(false);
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
const perf = { steps: 0, sum: 0, max: 0, slow: 0, hidden: 0, hiddenMs: 0, hiddenFrom: 0, hiddenWall: 0 };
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
        // ticks while the draft panel was hidden: one visibility read each (0.5.0)
        hiddenTicks: perf.hidden,
        hiddenMs: Math.round(perf.hiddenMs * 100) / 100,
        hiddenS: Math.round(perf.hiddenWall / 100) / 10,
      });
    perf.steps = perf.sum = perf.max = perf.slow = perf.hidden = perf.hiddenMs = perf.hiddenWall = 0;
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
    // 0.5.12: the hero's letters, worked out once from the fitted table (no letter table is shipped)
    if (input && fitted) tryGet(() => heroTiersOf(input, fitted));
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
      const it = names[i] ? itemByName(data.items as any, names[i]) : null;
      if (it) pushSeq((it as any).id);
      say('pick', {
        draft: draftN,
        name: names[i],
        slot: i + 1,
        enhanced: has(c, 'isEnhanced'),
        round: roundOf(rt),
        choice: choiceOf(text(find(ctx, 'CountLabel'))),
        // the name the tooltip gave for the picture (0.5.5 logged the picture only, so the name stayed '')
        bonus: (bonusOf(c) as any[] | undefined)?.map((b, k) => ({ ...b, name: b.name || (bonusTips.get(`${key || lastKey}:${i + 1}`) ?? [])[k] || '' })),
      });
    }
  });
  if (gone && key) spentKey = key;
  if (!open || !key || key === spentKey) {
    if (ask) askEnd('closed');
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
  // Each card's plate fades in when that card lands (0.5.0): the advice is worked out at the first landing.
  const landed = revealOn.some(Boolean);
  if (!shown && (!landed || (!sawAway && (!revealAt || Date.now() - revealAt < REVEAL_WAIT_MS)))) return;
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
  if (shown && shown.key === key && shown.owned)
    try {
      watchBonusTip(cards, names, key, shown.owned);
    } catch (e) {
      fail('bonustip', e);
    }
  const sig = [
    key,
    [1, 2, 3].map((n) => (bonusTips.get(`${key}:${n}`) ?? []).join('+')).join(','),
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
  const revealed = cards.map((_, i) => !sawAway || (revealOn[i] > 0 && Date.now() - revealOn[i] >= REVEAL_MS));
  if (shown && shown.key === key && shown.owned)
    try {
      askBonus(cards, names, key, shown.owned, revealed);
    } catch (e) {
      fail('bonusask', e);
      askEnd('error');
    }
  else if (ask) askEnd('new set');
  if (shown && shown.sig === sig) {
    if (revealed.some((r, i) => r !== shown!.revealed[i])) {
      shown.revealed = revealed;
      draw(cards);
    }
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
      tryGet(() => hud().SetAttributeString(SEQ_ATTR, ''));
      newMatchWalk();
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
    cards: cards.map((c, i) => ({ name: names[i], enhanced: has(c, 'isEnhanced'), bonus: bonusRead(c, key, i + 1) })),
    seq: seqOf(),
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
      call = callFor(input, gradesOf(tierData(data), input.items), reads, { model: data.model, images: data.images, fitted });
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
  shown = { key, sig, call, line, n: draftN, imbue, revealed, owned: reads.owned };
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
    grades: call ? call.plates.map((p) => p.general ?? p.grade) : [],
    // per card every hover row with its value, the close call's other card, the re-roll's gain and what holding it is worth
    ...draftLog(call),
    // per card with a bonus item: its net points and the tooltip rows that explain them
    bonus:
      call && call.plates.some((p) => p.bonus !== null)
        ? call.plates.map((p) => (p.bonus === null ? null : { net: p.bonus, rows: p.rows.filter((x) => /^(Bonus|Uses up|Second bonus|Build fit)/.test(x)) }))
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

let wasHidden = false;
function tick(): void {
  const s = Date.now();
  // While no draft is showing the tick reads the panel's visibility, 4 times a second, and the 12 pills while ability
  // points are owed (0.5.0: the 0.4.0 idle tick read the round, the hero, the cards and the pips 10 times a second).
  if (tryGet(() => ctx.visible) === false) {
    if (!wasHidden) {
      wasHidden = true;
      perf.hiddenFrom = s;
      if (shown) {
        shown = null;
        hideAll();
      }
    }
    // 0.5.2: the marks stay after the draft closes, and while points are owed the 12 pills are read here
    if (pipJob)
      try {
        pipTrack(true);
      } catch (e) {
        fail('pips', e);
      }
    perf.hidden++;
    perf.hiddenMs += Date.now() - s;
    tryGet(() => $.Schedule(HIDDEN_S, tick));
    return;
  }
  if (wasHidden) {
    wasHidden = false;
    perf.hiddenWall += s - perf.hiddenFrom;
  }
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
  panels: !lostPanels.length,
});
if (lostPanels.length) say('panels', { missing: lostPanels, drawn: false });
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
