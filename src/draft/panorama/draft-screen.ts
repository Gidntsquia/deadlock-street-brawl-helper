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
interface Asked {
  set: SetRead;
  sig: string;
  revealed: boolean[];
  reads: Reads;
  isNew: boolean;
  startedAt: number;
  jobAt: number;
}
function showAdvice(asked: Asked, advice: Advice, ran: Ran): void {
  const d = state.draft;
  const { set, reads, isNew } = asked;
  const { cards, names, key, hero } = set;
  const { call } = advice;
  const backAt = Date.now();
  seen.pending = null;
  const imbue = cards.map((_, i) => (call && call.plates[i] ? imbueFor(hero, names[i]) : null));
  d.shown = { key, sig: asked.sig, call, line: advice.line, n: d.n, revealed: asked.revealed, owned: reads.owned };
  drawPlates(cards);
  if (isNew) d.plateLogAt = Date.now() + 300;
  logDraft(reads, advice, isNew, { ...ran, startedAt: asked.startedAt, idleMs: backAt - asked.jobAt - ran.workMs });
  if (call && call.reroll) say('reroll', { draft: d.n, plate: has(ui.rerollSlot, 'SbhOn') });
  if (!isNew) return;
  imbue.forEach((im, i) => im && say('imbue', { draft: d.n, slot: i + 1, item: im.item, bar: im.bar, ability: im.ability, picker: false }));
  if (hero) state.pips.due = { hero, round: reads.round, n: d.n, at: Date.now() + 120 };
}
function advise(set: SetRead, sig: string, revealed: boolean[]): void {
  const d = state.draft;
  const { key, hero } = set;
  const isNew = !d.shown || d.shown.key !== key;
  const first = isNew && seen.pending?.key !== key;
  const startedAt = Date.now();
  const round = roundOf(set.roundLabel);
  const fresh = isNew && round === 1 && choiceOf(countText()) === 1;
  if (first) d.n++;
  if (fresh && first) matchStart();
  forgetPanels();
  seen.pending = { key, sig };
  const named = nameSlots(data.classes, nameOf, seen.slots, fresh ? [] : storedNames(ATTR.names), fresh ? [] : storedNames(ATTR.picks));
  logSlots(named);
  const owned = named.filter((s): s is OwnedSlot => s.id !== null);
  const reads = readsOf(set, owned);
  logBonusOwned(reads.owned, isNew);
  if (first) logResume(round, owned.length, named.length);
  const asked: Asked = { set, sig, revealed, reads, isNew, startedAt, jobAt: Date.now() };
  const none = (line: string): void => showAdvice(asked, { call: null, line }, { slices: 0, workMs: 0 });
  const input = hero ? inputFor(data, hero) : null;
  if (!input) return none(hero ? 'No Street Brawl data for this hero' : 'Hero not read');
  runJob(
    callSteps(input, gradesOf(tierData(data), input.items), reads, { model: data.model, ...tables }),
    (call, ran) => showAdvice(asked, { call, line: unnamedLine(named) }, ran),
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
  if (hero && hero !== seen.warmHero) warm(hero);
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
