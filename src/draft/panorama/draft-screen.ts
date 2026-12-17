import { callSteps } from '../core/call.ts';
import { inputFor, tierData } from '../core/hero-input.ts';
import { gradesOf, itemByName } from '../core/items.ts';
import { nameSlots, type SlotName, unnamedLine } from '../core/slot-names.ts';
import type { Reads } from '../core/types.ts';
import { winLetters } from '../core/win-table.ts';
import { askBonus, askEnd, bonusRead, tipsOf, watchBonusTip } from './bonus-tooltip.ts';
import { data, imbueFor, items, nameOf, tables, win } from './bundled-data.ts';
import { type Advice, countText, logCard, logDraft, logRound, logSet, logSlots, rerollsGone, rerollText, seen } from './draft-log.ts';
import {
  ATTR,
  cardNames,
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
import { ctx, forgetPanels, has, hoverStyle, visible } from './panels.ts';
import { watchPips } from './pip-marks.ts';
import { newMatchWalk } from './pip-read.ts';
import { drawPlates, hideCall, logPlates, pollHover, ui } from './plates.ts';
import { cancelJob, jobRunning, type Ran, runJob } from './sliced.ts';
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
function imbueBars(hero: number): void {
  const out: string[] = [];
  for (const id of data.imbueItems) {
    const s = imbueFor(hero, nameOf(id));
    if (s) out.push(`${s.item}=${s.bar}`);
  }
  setHudAttr(ATTR.imbue, out.join('|'));
}
const WARM: ((hero: number) => void)[] = [
  imbueBars,
  (hero) => void inputFor(data, hero),
  (hero) => {
    const input = inputFor(data, hero);
    if (input) gradesOf(tierData(data), input.items);
  },
  (hero) => void (win && winLetters(win, hero, 1)),
];
function warm(hero: number): void {
  if (hero !== seen.warmHero) {
    seen.warmHero = hero;
    seen.warmed = 0;
  }
  if (seen.warmed < WARM.length) WARM[seen.warmed++](hero);
}
function newSet(cards: Panel[], key: string): void {
  seen.cardLines = 0;
  seen.key = key;
  seen.keyAt = Date.now();
  seen.keyTicks = 0;
  seen.revealOn = [0, 0, 0];
  seen.sawAway = false;
  seen.aheadReads = '';
  seen.aheadMs = 0;
  forgetPanels();
  endJob();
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

type OwnedSlot = SlotName & { id: number };
function endJob(): void {
  cancelJob();
  seen.pending = null;
  asking = null;
}
const isFresh = (set: SetRead): boolean => roundOf(set.roundLabel) === 1 && choiceOf(countText()) === 1;
const namedSlots = (fresh: boolean): SlotName[] =>
  nameSlots(data.classes, nameOf, seen.slots, fresh ? [] : storedNames(ATTR.names), fresh ? [] : storedNames(ATTR.picks));
const ownedOf = (named: SlotName[]): OwnedSlot[] => named.filter((s): s is OwnedSlot => s.id !== null);
const tablesOf = (): Parameters<typeof callSteps>[3] => ({ model: data.model, ...tables });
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
interface Asked {
  set: SetRead;
  sig: string;
  revealed: boolean[];
  reads: Reads;
  text: string;
  isNew: boolean;
  startedAt: number;
  jobAt: number;
}
let asking: Asked | null = null;
function showAdvice(asked: Asked, advice: Advice, ran: Ran): void {
  const d = state.draft;
  const { set, reads, isNew } = asked;
  const { cards, names, key, hero } = set;
  const { call } = advice;
  const backAt = Date.now();
  seen.pending = null;
  asking = null;
  const imbue = cards.map((_, i) => (call && call.plates[i] ? imbueFor(hero, names[i]) : null));
  d.shown = { key, sig: asked.sig, reads: asked.text, call, line: advice.line, n: d.n, revealed: asked.revealed, owned: reads.owned };
  drawPlates(cards);
  if (isNew) d.plateLogAt = Date.now() + 300;
  logDraft(reads, advice, isNew, { ...ran, startedAt: asked.startedAt, idleMs: backAt - asked.jobAt - ran.workMs });
  if (call && call.reroll) say('reroll', { draft: d.n, plate: has(ui.rerollSlot, 'SbhOn') });
  if (!isNew) return;
  imbue.forEach((im, i) => im && say('imbue', { draft: d.n, slot: i + 1, item: im.item, bar: im.bar, ability: im.ability, picker: false }));
  if (hero) state.pips.due = { hero, round: reads.round, n: d.n, at: Date.now() + 120 };
}
function unchanged(text: string, sig: string): boolean {
  const shown = state.draft.shown;
  if (asking && seen.pending && seen.pending.reads === text && jobRunning()) {
    asking.sig = seen.pending.sig = sig;
    return true;
  }
  if (!shown || shown.reads !== text) return false;
  endJob();
  shown.sig = sig;
  return true;
}
function ahead(set: SetRead): void {
  const input = set.hero ? inputFor(data, set.hero) : null;
  if (!input || seen.keyTicks < 1 || Date.now() - seen.slotsAt < 250) return;
  seen.slots = ownedSlots();
  seen.slotsAt = Date.now();
  const reads = readsOf(set, ownedOf(namedSlots(isFresh(set))));
  const text = JSON.stringify({ ...reads, cards: reads.cards.map((card) => [card.name, card.enhanced]) });
  if (text === seen.aheadReads) return;
  seen.aheadReads = text;
  runJob(
    callSteps(input, gradesOf(tierData(data), input.items), reads, tablesOf()),
    (_, ran) => void (seen.aheadMs += ran.workMs),
    (e) => fail('engine', e),
  );
}
function advise(set: SetRead, sig: string, revealed: boolean[]): void {
  const d = state.draft;
  const { key, hero } = set;
  const isNew = !d.shown || d.shown.key !== key;
  const first = isNew && seen.pending?.key !== key;
  const startedAt = Date.now();
  const fresh = isNew && isFresh(set);
  if (first) d.n++;
  if (fresh && first) matchStart();
  forgetPanels();
  const named = namedSlots(fresh);
  logSlots(named);
  const owned = ownedOf(named);
  const reads = readsOf(set, owned);
  const line = unnamedLine(named);
  const text = JSON.stringify([reads, line]);
  logBonusOwned(reads.owned, isNew);
  if (first) logResume(reads.round, owned.length, named.length);
  if (unchanged(text, sig)) return;
  seen.pending = { key, sig, reads: text };
  const asked: Asked = { set, sig, revealed, reads, text, isNew, startedAt, jobAt: Date.now() };
  asking = asked;
  const none = (shownLine: string): void => showAdvice(asked, { call: null, line: shownLine }, { slices: 0, workMs: 0 });
  const input = hero ? inputFor(data, hero) : null;
  if (!input) return none(hero ? 'No Street Brawl data for this hero' : 'Hero not read');
  runJob(
    callSteps(input, gradesOf(tierData(data), input.items), reads, tablesOf()),
    (call, ran) => showAdvice(asked, { call, line }, ran),
    (e) => {
      fail('engine', e);
      none('Advice failed. See console.log');
    },
  );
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
  if (!landed()) return ahead(set);
  if (!seen.pending && jobRunning()) return;
  if (!d.shown || Date.now() - seen.slotsAt >= 250) {
    seen.slots = ownedSlots();
    seen.slotsAt = Date.now();
  }
  const revealed = set.cards.map((_, i) => !seen.sawAway || (seen.revealOn[i] > 0 && Date.now() - seen.revealOn[i] >= REVEAL_MS));
  readBonuses(set);
  const sig = screenSig(set);
  askNext(set, revealed);
  const shown = d.shown;
  if (seen.pending?.sig === sig && jobRunning()) return;
  if (!shown || shown.sig !== sig) return advise(set, sig, revealed);
  if (revealed.some((r, i) => r !== shown.revealed[i])) {
    shown.revealed = revealed;
    drawPlates(set.cards);
  }
  pollHover();
  if (d.plateLogAt && Date.now() >= d.plateLogAt) logPlates(set.cards);
}
export function step(): void {
  const roundLabel = roundText();
  watchPips(roundLabel);
  const hero = localHero();
  if (roundLabel !== state.tick.perfRound) logRound(roundLabel, hero);
  if (hero) warm(hero);
  const cards = cardPanels();
  const names = cardNames(cards);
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
  endJob();
  hideCall();
}
