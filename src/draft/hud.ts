import { find, has, hud, hudAttr, hudPanel, kids, setHudAttr, text, tryGet, ctx } from './panel.ts';
import type { Token } from './model.ts';
import { CLASS_NAMES } from './shipped.ts';
import type { SlotRead } from './slots.ts';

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

export function cardPanels(): Panel[] {
  const box = find(ctx, 'OptionsContainer') || ctx;
  const out: Panel[] = [];
  for (let i = 1; i <= 3; i++) {
    const c = find(box, `DraftOption${i}`);
    if (c) out.push(c);
  }
  return out;
}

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
