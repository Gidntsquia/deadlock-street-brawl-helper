// What the draft script reads off the game's HUD: the heroes, the round, the three cards and the owned item grid. The
// panel ids and classes are the game's own and undocumented, so each read checks what it gets.
import { find, has, hud, hudAttr, hudPanel, kids, setHudAttr, text, tryGet, ctx } from './panel.ts';
import type { Token } from './model.ts';
import { CLASS_NAMES } from './shipped.ts';
import type { SlotRead } from './slots.ts';

/** HUD attributes, on the topmost panel so they outlive a reload of this script. */
export const ATTR = {
  /** Item names the tooltip, sell popup and quickbuy scripts stored this match (sb_helper_names.js). */
  names: 'sbh_names',
  /** Names of the cards picked this match. */
  picks: 'sbh_picks',
  /** This match's picks in order as model tokens, `,`-joined. */
  seq: 'sbh_seq',
  /** The hero's imbue suggestions, `item name=bar number` joined by `|`, for the picker's script. */
  imbue: 'sbh_imbue',
  /** The item the game's tooltip shows now (sb_helper_names.js). */
  tip: 'sbh_tip',
  /** Set while this script asks a bonus picture for its tooltip, so the names script keeps that tooltip unseen. */
  ask: 'sbh_ask',
};
/** The item grid's category classes and the names the app's data gives them. */
export const TYPE_CLASS: [string, string][] = [
  ['isWeapon', 'weapon'],
  ['isArmor', 'vitality'],
  ['isTech', 'spirit'],
];

/** A top-bar player's hero, from the `heroid` property of its CitadelHeroBadge; 0 before the badge has one. */
function heroIdOf(entry: Panel): number {
  const badge = find(entry, 'HeroBadge');
  if (!badge) return 0;
  const v = tryGet(() => badge.heroid);
  const n = typeof v === 'number' || typeof v === 'string' ? Number(v) : 0;
  return n > 0 ? n : 0;
}
function players(teamId: string): Panel[] {
  const team = find(hudPanel('TopBar') || hud(), teamId);
  return team ? kids(find(team, 'PlayersContainer') || team) : [];
}
export function localHero(): number {
  for (const team of ['TeamFriendly', 'TeamEnemy']) for (const p of players(team)) if (has(p, 'LocalPlayer')) return heroIdOf(p);
  return 0;
}
/** The heroes of the team the local player is not in. */
export function enemyHeroes(): number[] {
  const friendly = players('TeamFriendly');
  const enemy = players('TeamEnemy');
  const mineIsEnemySide = enemy.some((p) => has(p, 'LocalPlayer'));
  return (mineIsEnemySide ? friendly : enemy).map(heroIdOf).filter((n) => n > 0);
}

let roundLabel: Panel | null = null;
/**
 * The top bar's round label ("ROUND 2"), kept once found. In citadel_hud_top_bar.xml it is a label of the Street Brawl
 * box with a class but no id, and the logs show its text as both "ROUND n" and "Round n", so the box's labels are
 * tested for a digit and the class or the word, last label first: the order the logged rounds were read in.
 */
export function roundText(): string {
  if (roundLabel) {
    const t = text(roundLabel);
    if (/\d/.test(t)) return t;
  }
  const box = find(hudPanel('TopBar') || hud(), 'StretBrawlContainer');
  if (!box) return '';
  for (const p of kids(box).reverse()) {
    const s = text(p);
    if (/\d/.test(s) && (has(p, 'roundTitle') || /round/i.test(s))) {
      roundLabel = p;
      return s;
    }
  }
  return '';
}

export function cardPanels(): Panel[] {
  const box = find(ctx, 'OptionsContainer') || ctx;
  const out: Panel[] = [];
  for (let i = 1; i <= 3; i++) {
    const c = find(box, `DraftOption${i}`);
    if (c) out.push(c);
  }
  return out;
}

/** The class each grid slot carried at the last read, tried first next time. */
const slotCls: string[] = [];
function classOf(i: number, box: Panel | null): string {
  const last = slotCls[i] || '';
  if (last && has(box, last)) return last;
  return CLASS_NAMES.find((c) => has(box, c)) ?? '';
}
/** Every filled slot of the player's own item grid. */
export function ownedSlots(): SlotRead[] {
  const grid = hudPanel('ModPurchasedPanelUniversal');
  const out: SlotRead[] = [];
  if (!grid) return out;
  for (let i = 0; i < 15; i++) {
    const icon = find(grid, `ModIcon${i}`);
    if (!icon || !has(icon, 'hasAbility')) continue;
    const box = find(icon, 'modIconContainer');
    const cls = classOf(i, box);
    slotCls[i] = cls;
    let type = '';
    for (const [c, t] of TYPE_CLASS) if (has(icon, c)) type = t;
    let tier = 0;
    for (const label of kids(find(icon, 'TierContainer') || box)) for (let t = 1; t <= 5; t++) if (has(label, `ModTierLevel${t}`)) tier = t;
    const loc = tryGet(() => $.Localize('{s:mod_name}', icon));
    out.push({
      i,
      cls,
      type,
      tier,
      active: has(icon, 'isActiveItem'),
      enhanced: has(icon, 'isEnhanced'),
      // an unresolved token comes back with its braces
      localized: typeof loc === 'string' && !/[{}#]/.test(loc) ? loc.trim() : '',
    });
  }
  return out;
}

/** A `|`-joined list of names kept in a HUD attribute. */
export function storedNames(attr: string): string[] {
  const raw = hudAttr(attr);
  return raw ? raw.split('|').filter(Boolean) : [];
}
export function seqOf(): Token[] {
  const raw = hudAttr(ATTR.seq);
  return raw
    ? raw
        .split(',')
        .map(Number)
        .filter((n) => n && isFinite(n))
    : [];
}
export function pushSeq(t: Token): void {
  setHudAttr(ATTR.seq, [...seqOf(), t].slice(-80).join(','));
}
