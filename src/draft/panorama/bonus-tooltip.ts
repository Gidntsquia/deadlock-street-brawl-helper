import { bonusFromTip, bonusTarget } from '../core/bonus-value.ts';
import { ATTR, hudAttr, setHudAttr } from './hud.ts';
import { fail, say } from './log.ts';
import { find, has, hoverStyle } from './panels.ts';
import { items } from './bundled-data.ts';
import { state } from './state.ts';
import type { BonusRead } from '../core/types.ts';

const bonusTips = new Map<string, string[]>();
const askTries = new Map<string, number>();
const ASK_MS = 400;
const ASK_GAP_MS = 450;
const ASK_TRIES = 6;

export const tipsOf = (key: string, slot: number): string[] => bonusTips.get(`${key}:${slot}`) ?? [];

export function watchBonusTip(cards: Panel[], names: string[], key: string, owned: number[]): void {
  if (state.ask.now) return;
  const i = cards.findIndex((c) => has(c, 'hasBonus1') && hoverStyle(c));
  if (i < 0) return;
  const tip = hudAttr(ATTR.tip);
  if (!tip) return;
  const name = bonusFromTip(items, names, owned, tip.trim());
  if (!name) return;
  const got = tipsOf(key, i + 1);
  const max = has(cards[i], 'hasBonus2') ? 2 : 1;
  if (got.indexOf(name) >= 0 || got.filter(Boolean).length >= max) return;
  const at = got.findIndex((g) => !g);
  const next = got.slice();
  next[at < 0 ? got.length : at] = name;
  bonusTips.set(`${key}:${i + 1}`, next);
  say('bonustip', { draft: state.draft.n, slot: i + 1, name });
}

function panelEvent(img: Panel, name: string): boolean {
  try {
    $.DispatchEvent('DispatchPanelEvent', img, name);
    return true;
  } catch (e) {
    fail('bonusask', e);
    return false;
  }
}
export function askEnd(why: string, name = ''): void {
  const w = state.ask.now;
  if (!w) return;
  state.ask.now = null;
  state.ask.next = Date.now() + (name ? 60 : ASK_GAP_MS);
  if (w.sent) panelEvent(w.img, 'onmouseout');
  setHudAttr(ATTR.ask, '');
  say('bonusask', {
    draft: state.draft.n,
    slot: w.slot,
    n: w.n,
    try: askTries.get(`${w.key}:${w.slot}:${w.n}`) ?? 0,
    ms: Date.now() - w.at,
    sent: w.sent,
    name,
    why,
  });
}
function askStep(w: NonNullable<typeof state.ask.now>, names: string[], key: string, owned: number[], tipNow: string): void {
  if (w.key !== key) return askEnd('new set');
  if (!w.sent) {
    w.sent = panelEvent(w.img, 'onmouseover');
    if (!w.sent) askEnd('event refused');
    return;
  }
  const name = tipNow ? bonusFromTip(items, names, owned, tipNow) : '';
  if (name) {
    const next = tipsOf(key, w.slot).slice();
    next[w.idx] = name;
    bonusTips.set(`${key}:${w.slot}`, next);
    return askEnd('read', name);
  }
  if (Date.now() - w.at >= ASK_MS) askEnd(tipNow ? `tooltip named ${tipNow}` : 'no tooltip');
}
export function askBonus(cards: Panel[], names: string[], key: string, owned: number[], revealed: boolean[]): void {
  const tipNow = hudAttr(ATTR.tip).trim();
  if (state.ask.now) return askStep(state.ask.now, names, key, owned, tipNow);
  if (Date.now() < state.ask.next || !revealed.every(Boolean) || tipNow) return;
  const target = bonusTarget(
    cards.map((card, i) => ({
      bonus: [1, 2].filter((n) => has(card, `hasBonus${n}`)),
      got: tipsOf(key, i + 1),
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
  say('bonusaskstart', { draft: state.draft.n, slot: target.slot, n: target.n, try: tries });
  state.ask.now = { key, slot: target.slot, n: target.n, idx: target.idx, img, at: Date.now(), sent: false };
  setHudAttr(ATTR.ask, '1');
}

export function bonusRead(card: Panel, key: string, slot: number): BonusRead[] | undefined {
  const out: BonusRead[] = [];
  for (const n of [1, 2]) {
    if (!has(card, `hasBonus${n}`)) continue;
    const img = find(card, `BonusItem${n}`);
    out.push({ name: tipsOf(key, slot)[out.length] || '', active: has(img, 'isActiveItem') });
  }
  return out.length ? out : undefined;
}
