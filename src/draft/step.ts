import { askBonus, askEnd, bonusRead, tipsOf, watchBonusTip } from './bonus-ask.ts';
import { callFor } from './call.ts';
import { tierData, inputFor } from './data.ts';
import { draftLog } from './display.ts';
import { ATTR, cardPanels, enemyHeroes, localHero, ownedSlots, pushSeq, roundText, seqOf, storedNames } from './hud.ts';
import { gradesOf, itemByName } from './items.ts';
import { ctx, cursor, fail, find, has, hoverStyle, say, setHudAttr, text, tryGet } from './panel.ts';
import { newMatchWalk } from './pip-find.ts';
import { watchPips } from './pip-marks.ts';
import { draw, hideCall, layout, logPlates, pollHover, ui } from './plates.ts';
import { data, fitted, imbueFor, items, nameOf } from './shipped.ts';
import { choiceOf, nameSlots, rerollsOf, roundOf, type SlotName, unnamedLine } from './slots.ts';
import { state } from './state.ts';
import { heroTiersOf } from './tiers.ts';
import type { Call, Reads } from './types.ts';

const REVEAL_MS = 400;
const REVEAL_WAIT_MS = 400;
const CARD_CLS = ['hidden', 'anticipation', 'reveal', 'selected', 'dismiss', 'isEnhanced'];

const countText = (): string => text(find(ctx, 'CountLabel'));
const rerollText = (): string => text(find(ctx, 'ReRollCount'));

function roundChange(rt: string, hero: number): void {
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
  state.tick.perfRound = rt;
  say('state', {
    round: rt,
    hero,
    enemies: enemyHeroes(),
    count: countText(),
    rerolls: rerollText(),
    visible: tryGet(() => ctx.visible),
    noDrafts: has(ctx, 'NoDraftsAvailable'),
  });
}
function warm(hero: number): void {
  state.draft.warmHero = hero;
  const input = inputFor(data, hero);
  if (input) gradesOf(tierData(data), input.items);
  if (input && fitted) heroTiersOf(input, fitted);
  const out: string[] = [];
  for (const id of data.imbueItems) {
    const s = imbueFor(hero, nameOf(id));
    if (s) out.push(`${s.item}=${s.bar}`);
  }
  setHudAttr(ATTR.imbue, out.join('|'));
}
function newNames(cards: Panel[], names: string[], key: string, open: boolean, rt: string): void {
  const d = state.draft;
  say('set', {
    from: d.lastKey ? d.lastKey.split('|') : [],
    to: names,
    open,
    platesUp: !!d.shown,
    picked: !!d.lastKey && d.lastKey === d.spentKey,
    count: countText(),
    rerolls: rerollText(),
    round: rt,
  });
  state.tick.cardLines = 0;
  d.lastKey = key;
  d.keyAt = Date.now();
  d.keyTicks = 0;
  d.revealOn = [0, 0, 0];
  d.sawAway = false;
  hideCall();
  cards.forEach((c, i) => (d.stale[i] = has(c, 'selected') || has(c, 'dismiss')));
}
function watchCards(cards: Panel[], names: string[]): void {
  const d = state.draft;
  const t = state.tick;
  cards.forEach((c, i) => {
    const cls = CARD_CLS.filter((k) => has(c, k)).join(' ') + (hoverStyle(c) ? ' :hover' : '');
    if (cls !== t.cardState[i]) {
      t.cardState[i] = cls;
      const hover = cls.indexOf(':hover') >= 0;
      if (t.cardLines++ < 60)
        say('card', { slot: i + 1, cls, name: names[i], ms: Date.now() - d.keyAt, plates: !!d.shown, cursor: hover ? (cursor() ?? undefined) : undefined });
    }
    if (!has(c, 'reveal') && (has(c, 'hidden') || has(c, 'anticipation') || has(c, 'dismiss'))) {
      d.revealOn[i] = 0;
      if (!has(c, 'dismiss')) d.sawAway = true;
    } else if (!d.revealOn[i]) d.revealOn[i] = Date.now();
  });
  d.revealAt = cards.length === 3 && d.revealOn.every(Boolean) ? Math.max(...d.revealOn) : 0;
}
function watchPicks(cards: Panel[], names: string[], key: string, rt: string): void {
  const d = state.draft;
  let gone = false;
  cards.forEach((c, i) => {
    const sel = has(c, 'selected');
    if (!sel && !has(c, 'dismiss')) {
      d.stale[i] = false;
      return;
    }
    if (d.stale[i]) return;
    gone = true;
    if (!sel || !key || d.loggedPick === key) return;
    d.loggedPick = key;
    const picks = storedNames(ATTR.picks);
    if (names[i] && picks.indexOf(names[i]) < 0) setHudAttr(ATTR.picks, [...picks, names[i]].slice(-60).join('|'));
    const it = names[i] ? itemByName(items, names[i]) : null;
    if (it) pushSeq(it.id);
    say('pick', {
      draft: d.n,
      name: names[i],
      slot: i + 1,
      enhanced: has(c, 'isEnhanced'),
      round: roundOf(rt),
      choice: choiceOf(countText()),
      bonus: bonusRead(c, key, i + 1)?.map((b) => b.name),
    });
  });
  if (gone && key) d.spentKey = key;
}
function namedSlots(fresh: boolean): SlotName[] {
  const d = state.draft;
  const named = nameSlots(data.classes, nameOf, d.slots, fresh ? [] : storedNames(ATTR.names), fresh ? [] : storedNames(ATTR.picks));
  const slotLog = named.map((s) => `${s.i}:${s.cls || 'item_passive'}:${s.route}:${s.name}`).join(',');
  if (slotLog === d.lastSlotLog) return named;
  d.lastSlotLog = slotLog;
  for (const s of named) {
    const { i, type, tier, active, enhanced, route, name } = s;
    say('slot', {
      draft: d.n,
      slot: i,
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
  return named;
}
function callOn(hero: number, reads: Reads, named: SlotName[]): { call: Call | null; line: string } {
  const input = hero ? inputFor(data, hero) : null;
  if (!hero) return { call: null, line: 'Hero not read' };
  if (!input) return { call: null, line: 'No Street Brawl data for this hero' };
  try {
    const call = callFor(input, gradesOf(tierData(data), input.items), reads, { model: data.model, fitted });
    return { call, line: unnamedLine(named) };
  } catch (e) {
    fail('engine', e);
    return { call: null, line: 'Advice failed. See console.log' };
  }
}
function logDraft(reads: Reads, call: Call | null, line: string, isNew: boolean, t: number): void {
  const d = state.draft;
  const now = Date.now();
  say('draft', {
    draft: d.n,
    redraw: isNew ? undefined : true,
    ...reads,
    call: call ? call.call : `none (${line})`,
    note: call && line ? line : undefined,
    scores: call ? call.plates.map((p) => (p.score === null ? null : Math.round(p.score * 100) / 100)) : [],
    grades: call ? call.plates.map((p) => p.general ?? p.grade) : [],
    ...draftLog(call),
    bonus:
      call && call.plates.some((p) => p.bonus !== null)
        ? call.plates.map((p) => (p.bonus === null ? null : { net: p.bonus, rows: p.rows.filter((x) => /^(Bonus|Uses up|Second bonus|Build fit)/.test(x)) }))
        : undefined,
    ms: now - d.keyAt,
    revealMs: d.revealAt ? now - d.revealAt : null,
    landed: d.revealOn.map((r) => (r ? now - r : null)),
    engineMs: now - t,
  });
}
interface SetRead {
  cards: Panel[];
  names: string[];
  key: string;
  rt: string;
  hero: number;
}
function advise({ cards, names, key, rt, hero }: SetRead, sig: string, revealed: boolean[]): void {
  const d = state.draft;
  const isNew = !d.shown || d.shown.key !== key;
  const t = Date.now();
  const round = roundOf(rt);
  const choice = choiceOf(countText());
  const fresh = isNew && round === 1 && choice === 1;
  if (isNew) d.n++;
  if (fresh) {
    setHudAttr(ATTR.names, '');
    setHudAttr(ATTR.picks, '');
    setHudAttr(ATTR.seq, '');
    newMatchWalk();
  }
  const named = namedSlots(fresh);
  const owned = named.filter((s) => s.id !== null);
  const reads: Reads = {
    hero,
    enemies: enemyHeroes(),
    cards: cards.map((c, i) => ({ name: names[i], enhanced: has(c, 'isEnhanced'), bonus: bonusRead(c, key, i + 1) })),
    seq: seqOf(),
    round,
    choice,
    rerolls: rerollsOf(rerollText(), has(find(ctx, 'ReRollPanel'), 'depleted')),
    owned: owned.map((s) => s.id as number),
    ownedEnhanced: owned.filter((s) => s.enhanced).map((s) => s.id as number),
  };
  const { call, line } = callOn(hero, reads, named);
  if (isNew && !d.resumeChecked) {
    d.resumeChecked = true;
    if (round > 1) say('resume', { round, named: owned.length, slots: named.length, saved: storedNames(ATTR.names).length });
  }
  const imbue = cards.map((_, i) => (call && call.plates[i] ? imbueFor(hero, names[i]) : null));
  d.shown = { key, sig, call, line, n: d.n, imbue, revealed, owned: reads.owned };
  draw(cards);
  if (isNew) d.plateLogAt = Date.now() + 300;
  logDraft(reads, call, line, isNew, t);
  if (call && call.reroll) say('reroll', { draft: d.n, plate: has(ui.rerollSlot, 'SbhOn') });
  if (!isNew) return;
  imbue.forEach((im, i) => im && say('imbue', { draft: d.n, slot: i + 1, item: im.item, bar: im.bar, ability: im.ability, picker: false }));
  if (hero) state.pips.due = { hero, round, n: d.n, at: Date.now() + 120 };
}
function sigOf(key: string, rt: string, hero: number, cards: Panel[]): string {
  const d = state.draft;
  const enh = cards.map((c) => (has(c, 'isEnhanced') ? '+' : '-') + (has(c, 'hasBonus1') ? 'b' : '') + (has(c, 'hasBonus2') ? 'B' : '')).join('');
  return [
    key,
    [1, 2, 3].map((n) => tipsOf(key, n).join('+')).join(','),
    enh,
    countText(),
    rerollText(),
    has(find(ctx, 'ReRollPanel'), 'depleted'),
    rt,
    hero,
    d.slots.map((s) => `${s.i}${s.cls}${s.type}${s.tier}${s.active}${s.enhanced}${s.localized}`).join(','),
    storedNames(ATTR.names).join(','),
    storedNames(ATTR.picks).join(','),
  ].join('~');
}
function watchTip(cards: Panel[], names: string[], key: string): void {
  const shown = state.draft.shown;
  if (!shown || shown.key !== key) return;
  try {
    watchBonusTip(cards, names, key, shown.owned);
  } catch (e) {
    fail('bonustip', e);
  }
}
function askNext(cards: Panel[], names: string[], key: string, revealed: boolean[]): void {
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
function showSet(set: SetRead): void {
  const { cards, names, key, rt, hero } = set;
  const d = state.draft;
  if (d.keyTicks < 1) return;
  const landed = d.revealOn.some(Boolean);
  if (!d.shown && (!landed || (!d.sawAway && (!d.revealAt || Date.now() - d.revealAt < REVEAL_WAIT_MS)))) return;
  if (!d.shown || Date.now() - d.slotsAt >= 250) {
    d.slots = ownedSlots();
    d.slotsAt = Date.now();
  }
  const revealed = cards.map((_, i) => !d.sawAway || (d.revealOn[i] > 0 && Date.now() - d.revealOn[i] >= REVEAL_MS));
  watchTip(cards, names, key);
  const sig = sigOf(key, rt, hero, cards);
  askNext(cards, names, key, revealed);
  const shown = d.shown;
  if (!shown || shown.sig !== sig) return advise(set, sig, revealed);
  if (revealed.some((r, i) => r !== shown.revealed[i])) {
    shown.revealed = revealed;
    draw(cards);
  }
  layout(cards);
  pollHover();
  if (d.plateLogAt && Date.now() >= d.plateLogAt) logPlates(cards);
}
export function step(): void {
  const d = state.draft;
  const rt = roundText();
  watchPips(rt);
  const hero = localHero();
  if (rt !== state.tick.perfRound) roundChange(rt, hero);
  if (hero && hero !== d.warmHero) warm(hero);
  const cards = cardPanels();
  const names = cards.map((c) => text(find(c, 'ItemName')).trim());
  const key = cards.length === 3 && names.every(Boolean) ? names.join('|') : '';
  const open = tryGet(() => ctx.visible) !== false && !has(ctx, 'NoDraftsAvailable');
  state.tick.busy = open && !!key;
  if (key !== d.lastKey) newNames(cards, names, key, open, rt);
  else d.keyTicks++;
  watchCards(cards, names);
  watchPicks(cards, names, key, rt);
  if (open && key && key !== d.spentKey) return showSet({ cards, names, key, rt, hero });
  if (state.ask.now) askEnd('closed');
  hideCall();
}
