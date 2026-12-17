import { attrOf, ctx, ctxPanel, find, forgetPanels, has, heroIdAttr, keep, kids, localized, parentOf, setAttr, text } from './panels.ts';
import type { Token } from '../core/sequence-model.ts';
import { CLASS_NAMES } from './bundled-data.ts';
import type { SlotRead } from '../core/slot-names.ts';

export const ATTR = {
  names: 'sbh_names',
  picks: 'sbh_picks',
  seq: 'sbh_seq',
  imbue: 'sbh_imbue',
  tip: 'sbh_tip',
  ask: 'sbh_ask',
};
export const TYPE_CLASS: [string, string][] = [
  ['isWeapon', 'weapon'],
  ['isArmor', 'vitality'],
  ['isTech', 'spirit'],
];

let hudRoot: Panel | null = null;
export function hud(): Panel {
  if (hudRoot) return hudRoot;
  let p = ctx;
  for (let i = 0; i < 40; i++) {
    const up = parentOf(p);
    if (!up) break;
    p = up;
  }
  hudRoot = p;
  return p;
}
const kept = new Map<string, Panel>();
function hudPanel(id: string): Panel | null {
  const p = kept.get(id) ?? find(hud(), id);
  if (p) kept.set(id, p);
  return p;
}
export const hudAttr = (name: string): string => attrOf(hud(), name);
export const setHudAttr = (name: string, value: string): void => setAttr(hud(), name, value);

function badgeHero(badge: Panel | null): number {
  if (!badge) return 0;
  const v = heroIdAttr(badge);
  const n = typeof v === 'number' || typeof v === 'string' ? Number(v) : 0;
  return n > 0 ? n : 0;
}
const heroIdOf = (entry: Panel): number => badgeHero(find(entry, 'HeroBadge'));
function players(teamId: string): Panel[] {
  const team = find(hudPanel('TopBar') || hud(), teamId);
  return team ? kids(find(team, 'PlayersContainer') || team) : [];
}
function localPlayer(): Panel | null {
  for (const team of ['TeamFriendly', 'TeamEnemy']) for (const p of players(team)) if (has(p, 'LocalPlayer')) return p;
  return null;
}
export function localHero(): number {
  const entry = keep('LocalPlayer', localPlayer);
  const hero = entry ? badgeHero(keep('LocalBadge', () => find(entry, 'HeroBadge'))) : 0;
  if (!hero) forgetPanels();
  return hero;
}
export function enemyHeroes(): number[] {
  const friendly = players('TeamFriendly');
  const enemy = players('TeamEnemy');
  const mineIsEnemySide = enemy.some((p) => has(p, 'LocalPlayer'));
  return (mineIsEnemySide ? friendly : enemy).map(heroIdOf).filter((n) => n > 0);
}

let roundLabel: Panel | null = null;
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

export const roundOf = (label: string): number => {
  const m = /(\d+)/.exec(label);
  return m ? Number(m[1]) : 0;
};
export const choiceOf = (label: string): number => {
  const m = /(\d+)\s+OF\s+\d+/i.exec(label);
  return m ? Number(m[1]) : 0;
};
export const rerollsOf = (label: string, depleted: boolean): number | null => {
  const m = /^\s*(\d+)\b/.exec(label);
  if (m) return Number(m[1]);
  return depleted ? 0 : null;
};

export function cardPanels(): Panel[] {
  const out: Panel[] = [];
  for (let i = 1; i <= 3; i++) {
    const c = keep(`DraftOption${i}`, () => find(ctxPanel('OptionsContainer') || ctx, `DraftOption${i}`));
    if (c) out.push(c);
  }
  return out;
}
export const cardNames = (cards: Panel[]): string[] => cards.map((c, i) => text(keep(`ItemName${i}`, () => find(c, 'ItemName'))).trim());

const slotCls: string[] = [];
function classOf(i: number, box: Panel | null): string {
  const last = slotCls[i] || '';
  if (last && has(box, last)) return last;
  return CLASS_NAMES.find((c) => has(box, c)) ?? '';
}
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
    const loc = localized('{s:mod_name}', icon);
    out.push({
      index: i,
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
