import { callFor } from '../core/call.ts';
import { inputFor, tierData } from '../core/hero-input.ts';
import { gradesOf, itemByName } from '../core/items.ts';
import { draftLog } from '../core/plate-text.ts';
import { nameSlots, type SlotName, type SlotRead, unnamedLine } from '../core/slot-names.ts';
import type { Call, Reads } from '../core/types.ts';
import { winLetters } from '../core/win-table.ts';
import { askBonus, askEnd, bonusRead, tipsOf, watchBonusTip } from './bonus-tooltip.ts';
import { data, imbueFor, items, nameOf, tables, win } from './bundled-data.ts';
import {
  ATTR,
  cardPanels,
  choiceOf,
  enemyHeroes,
  localHero,
  ownedSlots,
  pushSeq,
  rerollsOf,
  roundOf,
  roundText,
  seqOf,
  setHudAttr,
  storedNames,
} from './hud.ts';
import { fail, say } from './log.ts';
import { ctx, cursor, find, has, hoverStyle, text, visible } from './panels.ts';
import { watchPips } from './pip-marks.ts';
import { newMatchWalk } from './pip-read.ts';
import { drawPlates, hideCall, layout, logPlates, pollHover, ui } from './plates.ts';
import { state } from './state.ts';

const REVEAL_MS = 400;
const REVEAL_WAIT_MS = 400;
const CARD_CLS = ['hidden', 'anticipation', 'reveal', 'selected', 'dismiss', 'isEnhanced'];

interface SetRead {
  cards: Panel[];
  names: string[];
  key: string;
  roundLabel: string;
  hero: number;
}
const seen = {
  key: '',
  keyAt: 0,
  keyTicks: 0,
  revealOn: [0, 0, 0],
  revealAt: 0,
  sawAway: false,
  spentKey: '',
  stale: [false, false, false],
  pickLogged: '',
  slotsLogged: '',
  resumeChecked: false,
  warmHero: 0,
  slots: [] as SlotRead[],
  slotsAt: 0,
  cardState: ['', '', ''],
  cardLines: 0,
  unreadBonus: null as { draft: number; slot: number; picked: number; owned: number[] } | null,
};

const countText = (): string => text(find(ctx, 'CountLabel'));
const rerollText = (): string => text(find(ctx, 'ReRollCount'));
const rerollsGone = (): boolean => has(find(ctx, 'ReRollPanel'), 'depleted');

function logRound(roundLabel: string, hero: number): void {
  const { perf } = state.tick;
  if (state.tick.perfRound !== null)
    say('perf', {
      round: state.tick.perfRound,
      steps: perf.steps,
      avgMs: perf.steps ? Math.round((perf.sum / perf.steps) * 100) / 100 : 0,
      maxMs: perf.max,
      over8ms: perf.slow,
      hiddenTicks: perf.hidden,
      hiddenMs: Math.round(perf.hiddenMs * 100) / 100,
      hiddenS: Math.round(perf.hiddenWall / 100) / 10,
    });
  perf.steps = perf.sum = perf.max = perf.slow = perf.hidden = perf.hiddenMs = perf.hiddenWall = 0;
  state.tick.perfRound = roundLabel;
  say('state', {
    round: roundLabel,
    hero,
    enemies: enemyHeroes(),
    count: countText(),
    rerolls: rerollText(),
    visible: visible(ctx),
    noDrafts: has(ctx, 'NoDraftsAvailable'),
  });
}
function logSet(names: string[], roundLabel: string, open: boolean): void {
  say('set', {
    from: seen.key ? seen.key.split('|') : [],
    to: names,
    open,
    platesUp: !!state.draft.shown,
    picked: !!seen.key && seen.key === seen.spentKey,
    count: countText(),
    rerolls: rerollText(),
    round: roundLabel,
  });
}
function logCard(i: number, cls: string, name: string): void {
  if (seen.cardLines++ >= 60) return;
  const hover = cls.indexOf(':hover') >= 0;
  say('card', { slot: i + 1, cls, name, ms: Date.now() - seen.keyAt, plates: !!state.draft.shown, cursor: hover ? (cursor() ?? undefined) : undefined });
}
function logSlots(named: SlotName[]): void {
  const line = named.map((s) => `${s.index}:${s.cls || 'item_passive'}:${s.route}:${s.name}`).join(',');
  if (line === seen.slotsLogged) return;
  seen.slotsLogged = line;
  for (const s of named) {
    const { index, type, tier, active, enhanced, route, name } = s;
    say('slot', {
      draft: state.draft.n,
      slot: index,
      cls: s.cls || 'item_passive',
      type,
      tier,
      active,
      enhanced,
      route,
      name,
      candidates: route === 'none' ? s.candidates : undefined,
    });
  }
}
function logDraft(reads: Reads, advice: Advice, isNew: boolean, startedAt: number): void {
  const { call, line } = advice;
  const now = Date.now();
  const bonus = (p: Call['plates'][number]): { net: number; rows: string[] } | null =>
    p.bonus === null ? null : { net: p.bonus, rows: p.rows.filter((x) => /^(Bonus|Uses up|Second bonus|Build fit)/.test(x)) };
  say('draft', {
    draft: state.draft.n,
    redraw: isNew ? undefined : true,
    ...reads,
    call: call ? call.call : `none (${line})`,
    note: call && line ? line : undefined,
    scores: call ? call.plates.map((p) => (p.score === null ? null : Math.round(p.score * 100) / 100)) : [],
    grades: call ? call.plates.map((p) => p.ruleGrade) : [],
    ...draftLog(call),
    bonus: call && call.plates.some((p) => p.bonus !== null) ? call.plates.map(bonus) : undefined,
    ms: now - seen.keyAt,
    revealMs: seen.revealAt ? now - seen.revealAt : null,
    landed: seen.revealOn.map((r) => (r ? now - r : null)),
    engineMs: now - startedAt,
  });
}

function warm(hero: number): void {
  seen.warmHero = hero;
  const input = inputFor(data, hero);
  if (input) gradesOf(tierData(data), input.items);
  if (win) winLetters(win, hero, 1);
  const out: string[] = [];
  for (const id of data.imbueItems) {
    const s = imbueFor(hero, nameOf(id));
    if (s) out.push(`${s.item}=${s.bar}`);
  }
  setHudAttr(ATTR.imbue, out.join('|'));
}
function newSet(cards: Panel[], key: string): void {
  seen.cardLines = 0;
  seen.key = key;
  seen.keyAt = Date.now();
  seen.keyTicks = 0;
  seen.revealOn = [0, 0, 0];
  seen.sawAway = false;
  hideCall();
  cards.forEach((c, i) => (seen.stale[i] = has(c, 'selected') || has(c, 'dismiss')));
}
function watchCards(cards: Panel[], names: string[]): void {
  cards.forEach((c, i) => {
    const cls = CARD_CLS.filter((k) => has(c, k)).join(' ') + (hoverStyle(c) ? ' :hover' : '');
    if (cls !== seen.cardState[i]) {
      seen.cardState[i] = cls;
      logCard(i, cls, names[i]);
    }
    if (!has(c, 'reveal') && (has(c, 'hidden') || has(c, 'anticipation') || has(c, 'dismiss'))) {
      seen.revealOn[i] = 0;
      if (!has(c, 'dismiss')) seen.sawAway = true;
    } else if (!seen.revealOn[i]) seen.revealOn[i] = Date.now();
  });
  seen.revealAt = cards.length === 3 && seen.revealOn.every(Boolean) ? Math.max(...seen.revealOn) : 0;
}
function keepPick(card: Panel, slot: number, name: string, key: string, roundLabel: string): void {
  seen.pickLogged = key;
  const picks = storedNames(ATTR.picks);
  if (name && picks.indexOf(name) < 0) setHudAttr(ATTR.picks, [...picks, name].slice(-60).join('|'));
  const it = name ? itemByName(items, name) : null;
  if (it) pushSeq(it.id);
  const bonus = bonusRead(card, key, slot)?.map((b) => b.name);
  const shown = state.draft.shown;
  if (it && shown && bonus && bonus.some((b) => !b)) seen.unreadBonus = { draft: state.draft.n, slot, picked: it.id, owned: shown.owned };
  say('pick', {
    draft: state.draft.n,
    name,
    slot,
    enhanced: has(card, 'isEnhanced'),
    round: roundOf(roundLabel),
    choice: choiceOf(countText()),
    bonus,
  });
}
function watchPicks({ cards, names, key, roundLabel }: SetRead): void {
  let gone = false;
  cards.forEach((c, i) => {
    const sel = has(c, 'selected');
    if (!sel && !has(c, 'dismiss')) {
      seen.stale[i] = false;
      return;
    }
    if (seen.stale[i]) return;
    gone = true;
    if (sel && key && seen.pickLogged !== key) keepPick(c, i + 1, names[i], key, roundLabel);
  });
  if (gone && key) seen.spentKey = key;
}

interface Advice {
  call: Call | null;
  line: string;
}
type OwnedSlot = SlotName & { id: number };
function adviceFor(hero: number, reads: Reads, named: SlotName[]): Advice {
  if (!hero) return { call: null, line: 'Hero not read' };
  const input = inputFor(data, hero);
  if (!input) return { call: null, line: 'No Street Brawl data for this hero' };
  try {
    const call = callFor(input, gradesOf(tierData(data), input.items), reads, { model: data.model, ...tables });
    return { call, line: unnamedLine(named) };
  } catch (e) {
    fail('engine', e);
    return { call: null, line: 'Advice failed. See console.log' };
  }
}
function readsOf({ cards, names, key, roundLabel, hero }: SetRead, owned: OwnedSlot[]): Reads {
  return {
    hero,
    enemies: enemyHeroes(),
    cards: cards.map((c, i) => ({ name: names[i], enhanced: has(c, 'isEnhanced'), bonus: bonusRead(c, key, i + 1) })),
    seq: seqOf(),
    round: roundOf(roundLabel),
    choice: choiceOf(countText()),
    rerolls: rerollsOf(rerollText(), rerollsGone()),
    owned: owned.map((s) => s.id),
    ownedEnhanced: owned.filter((s) => s.enhanced).map((s) => s.id),
  };
}
function matchStart(): void {
  setHudAttr(ATTR.names, '');
  setHudAttr(ATTR.picks, '');
  setHudAttr(ATTR.seq, '');
  newMatchWalk();
}
function logResume(round: number, named: number, slots: number): void {
  if (seen.resumeChecked) return;
  seen.resumeChecked = true;
  if (round > 1) say('resume', { round, named, slots, saved: storedNames(ATTR.names).length });
}
function logBonusOwned(owned: number[], isNew: boolean): void {
  const was = seen.unreadBonus;
  if (!was || was.draft >= state.draft.n) return;
  const gained = owned.filter((id) => id !== was.picked && was.owned.indexOf(id) < 0).map(nameOf);
  if (!gained.length && !(isNew && state.draft.n > was.draft + 1)) return;
  seen.unreadBonus = null;
  say('bonusowned', { draft: was.draft, slot: was.slot, name: gained.join(', ') });
}
function advise(set: SetRead, sig: string, revealed: boolean[]): void {
  const d = state.draft;
  const { cards, names, key, hero } = set;
  const isNew = !d.shown || d.shown.key !== key;
  const startedAt = Date.now();
  const round = roundOf(set.roundLabel);
  const fresh = isNew && round === 1 && choiceOf(countText()) === 1;
  if (isNew) d.n++;
  if (fresh) matchStart();
  const named = nameSlots(data.classes, nameOf, seen.slots, fresh ? [] : storedNames(ATTR.names), fresh ? [] : storedNames(ATTR.picks));
  logSlots(named);
  const owned = named.filter((s): s is OwnedSlot => s.id !== null);
  const reads = readsOf(set, owned);
  logBonusOwned(reads.owned, isNew);
  const advice = adviceFor(hero, reads, named);
  const { call } = advice;
  if (isNew) logResume(round, owned.length, named.length);
  const imbue = cards.map((_, i) => (call && call.plates[i] ? imbueFor(hero, names[i]) : null));
  d.shown = { key, sig, call, line: advice.line, n: d.n, revealed, owned: reads.owned };
  drawPlates(cards);
  if (isNew) d.plateLogAt = Date.now() + 300;
  logDraft(reads, advice, isNew, startedAt);
  if (call && call.reroll) say('reroll', { draft: d.n, plate: has(ui.rerollSlot, 'SbhOn') });
  if (!isNew) return;
  imbue.forEach((im, i) => im && say('imbue', { draft: d.n, slot: i + 1, item: im.item, bar: im.bar, ability: im.ability, picker: false }));
  if (hero) state.pips.due = { hero, round, n: d.n, at: Date.now() + 120 };
}
function screenSig({ cards, key, roundLabel, hero }: SetRead): string {
  const enh = cards.map((c) => (has(c, 'isEnhanced') ? '+' : '-') + (has(c, 'hasBonus1') ? 'b' : '') + (has(c, 'hasBonus2') ? 'B' : '')).join('');
  return [
    key,
    [1, 2, 3].map((n) => tipsOf(key, n).join('+')).join(','),
    enh,
    countText(),
    rerollText(),
    rerollsGone(),
    roundLabel,
    hero,
    seen.slots.map((s) => `${s.index}${s.cls}${s.type}${s.tier}${s.active}${s.enhanced}${s.localized}`).join(','),
    storedNames(ATTR.names).join(','),
    storedNames(ATTR.picks).join(','),
  ].join('~');
}
function readBonuses({ cards, names, key }: SetRead): void {
  const shown = state.draft.shown;
  if (!shown || shown.key !== key) return;
  try {
    watchBonusTip(cards, names, key, shown.owned);
  } catch (e) {
    fail('bonustip', e);
  }
}
function askNext({ cards, names, key }: SetRead, revealed: boolean[]): void {
  const shown = state.draft.shown;
  if (!shown || shown.key !== key) {
    if (state.ask.now) askEnd('new set');
    return;
  }
  try {
    askBonus(cards, names, key, shown.owned, revealed);
  } catch (e) {
    fail('bonusask', e);
    askEnd('error');
  }
}
function landed(): boolean {
  if (seen.keyTicks < 1) return false;
  if (state.draft.shown) return true;
  if (!seen.revealOn.some(Boolean)) return false;
  return seen.sawAway || (seen.revealAt > 0 && Date.now() - seen.revealAt >= REVEAL_WAIT_MS);
}
function showSet(set: SetRead): void {
  const d = state.draft;
  if (!landed()) return;
  if (!d.shown || Date.now() - seen.slotsAt >= 250) {
    seen.slots = ownedSlots();
    seen.slotsAt = Date.now();
  }
  const revealed = set.cards.map((_, i) => !seen.sawAway || (seen.revealOn[i] > 0 && Date.now() - seen.revealOn[i] >= REVEAL_MS));
  readBonuses(set);
  const sig = screenSig(set);
  askNext(set, revealed);
  const shown = d.shown;
  if (!shown || shown.sig !== sig) return advise(set, sig, revealed);
  if (revealed.some((r, i) => r !== shown.revealed[i])) {
    shown.revealed = revealed;
    drawPlates(set.cards);
  }
  layout(set.cards);
  pollHover();
  if (d.plateLogAt && Date.now() >= d.plateLogAt) logPlates(set.cards);
}
export function step(): void {
  const roundLabel = roundText();
  watchPips(roundLabel);
  const hero = localHero();
  if (roundLabel !== state.tick.perfRound) logRound(roundLabel, hero);
  if (hero && hero !== seen.warmHero) warm(hero);
  const cards = cardPanels();
  const names = cards.map((c) => text(find(c, 'ItemName')).trim());
  const key = cards.length === 3 && names.every(Boolean) ? names.join('|') : '';
  const open = visible(ctx) !== false && !has(ctx, 'NoDraftsAvailable');
  const set: SetRead = { cards, names, key, roundLabel, hero };
  state.tick.busy = open && !!key;
  if (key !== seen.key) {
    logSet(names, roundLabel, open);
    newSet(cards, key);
  } else seen.keyTicks++;
  watchCards(cards, names);
  watchPicks(set);
  if (open && key && key !== seen.spentKey) return showSet(set);
  if (state.ask.now) askEnd('closed');
  hideCall();
}
