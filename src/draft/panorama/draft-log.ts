import { draftLog } from '../core/plate-text.ts';
import type { SlotName, SlotRead } from '../core/slot-names.ts';
import type { Call, Reads } from '../core/types.ts';
import { enemyHeroes } from './hud.ts';
import { say } from './log.ts';
import { ctx, ctxPanel, cursor, has, text, visible } from './panels.ts';
import type { Ran } from './sliced.ts';
import { state } from './state.ts';

export interface Advice {
  call: Call | null;
  line: string;
}
export const seen = {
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
  warmed: 0,
  aheadReads: '',
  aheadMs: 0,
  slots: [] as SlotRead[],
  slotsAt: 0,
  cardState: ['', '', ''],
  cardLines: 0,
  unreadBonus: null as { draft: number; slot: number; picked: number; owned: number[] } | null,
  pending: null as { key: string; sig: string; reads: string } | null,
};

export const countText = (): string => text(ctxPanel('CountLabel'));
export const rerollText = (): string => text(ctxPanel('ReRollCount'));
export const rerollsGone = (): boolean => has(ctxPanel('ReRollPanel'), 'depleted');

export function logRound(roundLabel: string, hero: number): void {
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
      waitTicks: perf.wait,
    });
  perf.steps = perf.sum = perf.max = perf.slow = perf.hidden = perf.hiddenMs = perf.hiddenWall = perf.wait = 0;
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
export function logSet(names: string[], roundLabel: string, open: boolean): void {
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
export function logCard(i: number, cls: string, name: string): void {
  if (seen.cardLines++ >= 60) return;
  const hover = cls.indexOf(':hover') >= 0;
  say('card', { slot: i + 1, cls, name, ms: Date.now() - seen.keyAt, plates: !!state.draft.shown, cursor: hover ? (cursor() ?? undefined) : undefined });
}
export function logSlots(named: SlotName[]): void {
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
export function logDraft(reads: Reads, advice: Advice, isNew: boolean, timed: Ran & { startedAt: number; idleMs: number }): void {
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
    engineMs: now - timed.startedAt - timed.idleMs,
    slices: timed.slices,
    aheadMs: isNew ? seen.aheadMs : undefined,
    wallMs: now - timed.startedAt,
    openedBy: state.tick.openedBy,
  });
}
