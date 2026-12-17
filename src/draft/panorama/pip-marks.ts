import { pipsLog } from '../core/plate-text.ts';
import { seqOf } from './hud.ts';
import { abilityToken, modelHasAbilities, nextChances, type Token } from '../core/sequence-model.ts';
import { fail, say } from './log.ts';
import { absPos, find, has, kids, place, round1, setClass, setStyle, setText, styleOf, uiScale, visible } from './panels.ts';
import { costLabel, pipBought, pipSlots, pipSig, pipStates, readPips, walkPending } from './pip-read.ts';
import { orderPlan, PILL_COST, type PipPlan, pipPlan, type PipState } from '../core/pip-plan.ts';
import { lostPanels, ui } from './plates.ts';
import { data } from './bundled-data.ts';
import { type PipDraft, type PipMark, state } from './state.ts';

const AP = '#d8b8ff';
const CHARCOAL = '#10130D';
const PIP_STYLE: [string, string][] = [
  ['backgroundColor', AP],
  ['backgroundImage', 'none'],
  ['border', '2px solid #FFEFD7'],
  ['boxShadow', `fill ${AP} 0px 0px 8px 5px`],
  ['preTransformScale2d', '1.35'],
  ['zIndex', '50'],
  ['opacity', '1'],
];
const UPGRADE_CLS = ['canAffordUpgrade', 'canUnlock'];
const pipName = (m: { ability: number; tier: number }): string => `${m.ability + 1}:${m.tier}`;

function placeOver(m: PipMark): boolean {
  const a = absPos(m.anchor);
  const r = absPos(ui.root);
  if (!a || !r) return false;
  const s = uiScale();
  const whole = m.anchor !== m.box;
  const h = whole ? a.h / 3 : a.h;
  const y = whole ? a.y + a.h - m.tier * h : a.y;
  const q = (n: number): number => Math.round(n / s);
  place(m.over, { x: q(a.x - r.x), y: q(y - r.y), w: q(a.w), h: q(h) });
  return true;
}
const flashOf = (box: Panel | null): Panel | null => kids(box).find((k) => has(k, 'upgradeReadyFlash')) ?? null;
const upgradeCls = (m: PipMark): string => UPGRADE_CLS.filter((c) => has(m.box, c)).join(' ');
function unmark(m: PipMark): void {
  if (m.how === 'overlay') return setClass(m.over, 'SbhOn', false);
  const { box, label } = m;
  if (!box) return;
  for (const [k] of PIP_STYLE) setStyle(box, k, null);
  const f = flashOf(box);
  if (f) setStyle(f, 'visibility', null);
  if (label) {
    setStyle(label, 'color', null);
    setStyle(label, 'opacity', null);
  }
}
function clearPips(why: string): void {
  if (!state.pips.marks.length) return;
  for (const m of state.pips.marks) unmark(m);
  say('pips', { removed: state.pips.marks.length, why });
  state.pips.marks = [];
}
function stylePill(m: PipMark, box: Panel): string[] | null {
  try {
    box.style.backgroundColor = AP;
    if (m.label) {
      m.label.style.color = CHARCOAL;
      m.label.style.opacity = '1';
    }
  } catch (e) {
    unmark(m);
    fail('pip style', e);
    return null;
  }
  const refused = PIP_STYLE.slice(1)
    .filter(([k, v]) => !setStyle(box, k, v))
    .map(([k]) => k);
  const f = flashOf(box);
  if (!f) refused.push('noflash');
  else if (!setStyle(f, 'visibility', 'collapse')) refused.push('flash');
  return refused;
}
function pointRate(hero: number): ((ability: number, tier: number, planned: { ability: number; tier: number }[]) => number) | null {
  const model = data.model;
  if (!model || !modelHasAbilities(model, hero)) return null;
  const seq = seqOf();
  const toks: Token[] = [];
  for (let a = 0; a < 4; a++) for (let t = 1; t <= 3; t++) toks.push(abilityToken(a, t));
  const memo: (number[] | null)[] = [];
  const chances = (planned: { ability: number; tier: number }[]): number[] | null => {
    const n = planned.length;
    if (memo[n] === undefined) memo[n] = nextChances(model, hero, [...seq, ...planned.map((x) => abilityToken(x.ability, x.tier))], toks);
    return memo[n];
  };
  if (!chances([])) return null;
  return (a, t, planned) => chances(planned)?.[a * 3 + t - 1] ?? 0;
}

type Pip = { ability: number; tier: number };
interface Marked {
  pip: string;
  mark: PipMark | null;
  bought: boolean;
  missing: string;
  diag: Record<string, unknown> | null;
  refused: string[];
}
const marked = (pip: string, mark: PipMark | null, refused: string[] = []): Marked => ({ pip, mark, bought: false, missing: '', diag: null, refused });

function overlay(m: PipMark, used: (Panel | null)[]): boolean {
  const k = ui.pip.findIndex((p) => p && used.indexOf(p) < 0);
  m.how = 'overlay';
  m.over = k < 0 ? null : ui.pip[k];
  if (!m.anchor || !m.over || !placeOver(m)) return false;
  setText(ui.pipCost[k], String(PILL_COST[m.tier - 1]));
  setClass(m.over, 'SbhOn', true);
  return true;
}
const unplaced = (m: PipMark, pip: string, slot: boolean, column: boolean): Record<string, unknown> => ({
  pip,
  slot,
  column,
  pill: !!m.box,
  spare: !!m.over,
  anchorAt: round1(absPos(m.anchor)),
  rootAt: round1(absPos(ui.root)),
});
const stillOn = (old: PipMark, box: Panel | null, column: Panel | null): boolean => old.box === box && (old.how === 'style' || old.anchor === (box || column));
function markOne(slots: (Panel | null)[], used: (Panel | null)[], w: Pip): Marked {
  const pip = pipName(w);
  const column = find(slots[w.ability], 'AbilityUpgradePips');
  const box = find(column, `AbilityUnlock${w.tier}`);
  const old = state.pips.marks.find((m) => m.ability === w.ability && m.tier === w.tier);
  if (box && pipBought(box)) {
    if (old) unmark(old);
    return { ...marked(pip, null), bought: true };
  }
  if (old && stillOn(old, box, column)) return marked(pip, old);
  if (old) unmark(old);
  const m: PipMark = { ability: w.ability, tier: w.tier, how: 'style', box, label: box ? costLabel(box) : null, over: null, anchor: null };
  const refused = box ? stylePill(m, box) : null;
  if (refused) return marked(pip, m, refused);
  m.anchor = box || column;
  if (overlay(m, used)) return marked(pip, m);
  return { ...marked(pip, null), missing: box ? 'style' : 'lookup', diag: unplaced(m, pip, !!slots[w.ability], !!column) };
}
const whereOf = (m: PipMark): Record<string, unknown> => {
  const shown = m.how === 'style' ? m.box : m.over;
  return {
    pip: pipName(m),
    at: round1(absPos(shown)),
    fill: m.how === 'style' ? styleOf(m.box, 'backgroundColor') : undefined,
    visible: visible(shown),
    cls: upgradeCls(m) || undefined,
  };
};
const buyableOf = (states: PipState[] | null): string[] | null =>
  states ? states.map((x, i) => (x.buyable && !x.bought ? `${Math.floor(i / 3) + 1}:${(i % 3) + 1}` : '')).filter(Boolean) : null;

type MarkCause = { kind: 'draft' } | { kind: 'retry'; k: number } | { kind: 'change'; why: string };

function planFor(job: PipDraft, states: PipState[] | null): { plan: PipPlan; order: string } {
  const order = data.orders?.[String(job.hero)] ?? null;
  if (order) return { plan: orderPlan(order, job.round, states), order: 'high-elo' };
  const rate = pointRate(job.hero);
  return { plan: pipPlan(data.stats[String(job.hero)]?.pills ?? null, job.round, states, rate), order: rate ? 'model' : 'hero' };
}
function markAll(want: Pip[]): Marked[] {
  const p = state.pips;
  const slots = p.slots.length === 4 ? p.slots : pipSlots();
  const out: Marked[] = [];
  for (const w of want)
    out.push(
      markOne(
        slots,
        out.map((x) => x.mark?.over ?? null),
        w,
      ),
    );
  const next = out.flatMap((x) => (x.mark ? [x.mark] : []));
  for (const m of p.marks) if (next.indexOf(m) < 0 && !want.some((w) => w.ability === m.ability && w.tier === m.tier)) unmark(m);
  p.marks = next;
  return out;
}
function markPips(job: PipDraft, cause: MarkCause): void {
  const p = state.pips;
  const states = readPips(cause.kind === 'change' && p.slots.length === 4 ? p.slots : pipSlots());
  p.sig = pipSig(states);
  p.job = { hero: job.hero, round: job.round, n: job.n };
  const { plan, order } = planFor(job, states);
  const want = lostPanels.length ? [] : plan.marks.map((m) => ({ ability: m.ability, tier: m.tier }));
  const done = markAll(want);
  const refused = done.flatMap((x) => x.refused);
  const missing = done.filter((x) => x.missing);
  say('pips', {
    draft: job.n,
    retry: cause.kind === 'retry' ? cause.k : undefined,
    why: cause.kind === 'change' ? cause.why : undefined,
    state: p.sig || undefined,
    plan: true,
    round: job.round,
    ...pipsLog(plan),
    buyable: buyableOf(states),
    order,
    outlined: done.flatMap((x) => (x.mark ? [{ pip: x.pip, how: x.mark.how }] : [])),
    bought: done.filter((x) => x.bought).map((x) => x.pip),
    missing: missing.map((x) => ({ pip: x.pip, why: x.missing })),
    walk: { walked: p.walk.walked, roots: p.walk.roots, slots: p.walk.slots, outside: p.walk.outside, ms: p.walk.ms },
    slices: p.walk.slices,
    where: p.marks.map(whereOf),
    refused: refused.length ? refused.filter((k, i) => refused.indexOf(k) === i) : undefined,
    diag: missing.length ? missing.map((x) => x.diag) : undefined,
  });
  if (states && !want.length) p.job = null;
  if (cause.kind === 'draft') p.retry = missing.length ? { ...job, due: [1000, 3000, 8000].map((ms) => Date.now() + ms), k: 0 } : null;
  else if (cause.kind === 'retry' && !missing.length) p.retry = null;
}
export function pipTrack(hidden: boolean): void {
  const p = state.pips;
  if (p.slots.length !== 4 || Date.now() - p.readAt < 250) return;
  if (!p.job && (hidden || !p.last)) return;
  p.readAt = Date.now();
  if (!p.job) {
    readPips(p.slots);
    return;
  }
  const now = pipStates(p.slots);
  if (now && pipSig(now) !== p.sig) markPips(p.job, { kind: 'change', why: hidden ? 'pill changed, draft closed' : 'pill changed' });
}
function followMarks(): void {
  const keep: PipMark[] = [];
  for (const m of state.pips.marks) {
    if (pipBought(m.box)) {
      unmark(m);
      say('pips', { removed: 1, why: 'bought', pip: pipName(m) });
      continue;
    }
    if (m.how === 'overlay') placeOver(m);
    const cls = upgradeCls(m);
    if (cls !== (m.cls ?? '')) {
      m.cls = cls;
      say('pips', { pip: pipName(m), cls, at: round1(absPos(m.box)), fill: styleOf(m.box, 'backgroundColor') });
    }
    keep.push(m);
  }
  state.pips.marks = keep;
}
export function watchPips(roundLabel: string): void {
  const p = state.pips;
  if (roundLabel !== p.round) {
    if (p.round) clearPips('round label changed');
    p.round = roundLabel;
    p.retry = null;
    p.due = null;
    p.job = null;
  }
  if (p.due && Date.now() >= p.due.at && !walkPending()) {
    const d = p.due;
    p.due = null;
    markPips(d, { kind: 'draft' });
  }
  const r = p.retry;
  if (r && Date.now() >= r.due[0]) {
    r.due.shift();
    r.k++;
    if (!r.due.length) p.retry = null;
    markPips(r, { kind: 'retry', k: r.k });
  }
  pipTrack(false);
  if (p.marks.length) followMarks();
}
