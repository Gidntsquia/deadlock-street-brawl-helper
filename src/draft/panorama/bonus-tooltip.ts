import { ASK, type AskCard, bonusAsk, bonusFromTip } from '../core/bonus-value.ts';
import { ATTR, hudAttr, setHudAttr } from './hud.ts';
import { fail, say } from './log.ts';
import { find, has, hoverStyle } from './panels.ts';
import { items } from './bundled-data.ts';
import { state } from './state.ts';
import type { BonusRead } from '../core/types.ts';

const bonusTips = new Map<string, string[]>();
const askTries = new Map<string, number>();
const askRefunds = new Map<string, number>();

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
const count = (by: Map<string, number>, key: string): number => by.get(key) ?? 0;

export function askEnd(why: string, name = '', refund = false): void {
  const w = state.ask.now;
  if (!w) return;
  const tk = `${w.key}:${w.slot}:${w.n}`;
  const spent = refund ? askRefunds : askTries;
  spent.set(tk, count(spent, tk) + 1);
  state.ask.now = null;
  state.ask.next = Date.now() + ASK.gapMs;
  if (w.sent) panelEvent(w.img, 'onmouseout');
  setHudAttr(ATTR.ask, '');
  say('bonusask', {
    draft: state.draft.n,
    slot: w.slot,
    n: w.n,
    try: count(askTries, tk) + count(askRefunds, tk),
    ms: Date.now() - w.at,
    sent: w.sent,
    name,
    why,
  });
}
function askCards(cards: Panel[], key: string, revealed: boolean[]): AskCard[] {
  const per = (by: Map<string, number>, slot: number): number[] => [1, 2].map((n) => count(by, `${key}:${slot}:${n}`));
  return cards.map((card, i) => ({
    bonus: [1, 2].filter((n) => has(card, `hasBonus${n}`)),
    got: tipsOf(key, i + 1),
    tries: per(askTries, i + 1),
    refunds: per(askRefunds, i + 1),
    revealed: revealed[i],
  }));
}
export function askBonus(cards: Panel[], names: string[], key: string, owned: number[], revealed: boolean[]): void {
  const w = state.ask.now;
  if (w && w.key !== key) return askEnd('new set');
  const tip = hudAttr(ATTR.tip).trim();
  const now = Date.now();
  const set = { names, owned, cards: askCards(cards, key, revealed), restMs: state.ask.next - now };
  const move = bonusAsk(items, set, w && { sent: w.sent, tipBefore: w.tipBefore, ms: now - w.at }, tip);
  if (move.do === 'start') {
    const { slot, n, idx } = move.target;
    const img = find(cards[slot - 1], `BonusItem${n}`);
    if (!img) return;
    const tk = `${key}:${slot}:${n}`;
    say('bonusaskstart', { draft: state.draft.n, slot, n, try: count(askTries, tk) + count(askRefunds, tk) + 1 });
    state.ask.now = { key, slot, n, idx, img, at: now, sent: false, tipBefore: '' };
    setHudAttr(ATTR.ask, '1');
  } else if (w && move.do === 'send') {
    w.tipBefore = tip;
    w.sent = panelEvent(w.img, 'onmouseover');
    if (!w.sent) askEnd('event refused');
  } else if (w && move.do === 'read') {
    const next = tipsOf(key, w.slot).slice();
    next[w.idx] = move.name;
    bonusTips.set(`${key}:${w.slot}`, next);
    askEnd('read', move.name);
  } else if (move.do === 'fail') askEnd(move.why, '', move.refund);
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
