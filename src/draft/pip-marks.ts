// The pip marks: the pills the plan says to buy next wear the game's ability point colour. The game's own pill is
// restyled inline; where it is not found, or refuses the style, one of the mod's own pills is drawn over its place.
import { pipsLog } from './display.ts';
import { seqOf } from './hud.ts';
import { abilityToken, modelHasAbilities, nextChances, type Token } from './model.ts';
import { absPos, fail, find, has, kids, parentOf, place, round1, say, setClass, setText, tryGet, uiScale } from './panel.ts';
import { costLabel, pipBought, pipSlots, pipStates, readPips, sigOf } from './pip-find.ts';
import { orderPlan, PILL_COST, pipPlan, type PipState } from './pips.ts';
import { lostPanels, ui } from './plates.ts';
import { data } from './shipped.ts';
import { type PipMark, state } from './state.ts';

/** The game's ability point colour (apCurrencyColor) and its off-black, for a marked pill. */
const AP = '#d8b8ff';
const CHARCOAL = '#10130D';
/**
 * The look of a marked pill: the game's ability point colour, an off-white edge, a glow of that colour outside it,
 * drawn a third larger than the game's pill. The edge, glow and size do not depend on the fill, which the game's own
 * "can upgrade" look painted over.
 */
const PIP_STYLE: [string, string][] = [
  ['backgroundColor', AP],
  ['backgroundImage', 'none'],
  ['border', '2px solid #FFEFD7'],
  ['boxShadow', `fill ${AP} 0px 0px 8px 5px`],
  ['preTransformScale2d', '1.35'],
  ['zIndex', '50'],
  ['opacity', '1'],
];
/** Game classes a pill or its ability may carry while it can be bought: logged so the look that hid a mark gets a name. */
const UPGRADE_CLS = [
  'canAffordUpgrade',
  'canUnlock',
  'canUpgrade',
  'CanUpgrade',
  'can_upgrade',
  'canAfford',
  'CanAfford',
  'upgradeAvailable',
  'UpgradeAvailable',
  'canLevelUp',
  'CanLevelUp',
  'available',
  'Available',
  'purchasable',
  'canPurchase',
  'CanPurchase',
  'highlight',
  'Highlight',
  'pulse',
  'active',
  'unlockable',
  'Unlockable',
  'nextUpgrade',
  'NextUpgrade',
  'hasPoints',
  'HasPoints',
];
const pipName = (m: { ability: number; tier: number }): string => `${m.ability + 1}:${m.tier}`;

/** Puts the mod's pill over the game's pill (or over its third of the pip column when the pill itself was not found). */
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
/**
 * The game's `.upgradeReadyFlash` child fills the whole pill with a pulsing light green while the pill can be bought,
 * over the pill's own fill and edge: it is hidden on a marked pill so the mark shows.
 */
const flashOf = (box: Panel | null): Panel | null => kids(box).find((k) => has(k, 'upgradeReadyFlash')) ?? null;
function upgradeCls(m: PipMark): string {
  const out: string[] = [];
  let q = m.box;
  for (let up = 0; up < 5 && q; up++) {
    for (const c of UPGRADE_CLS) if (has(q, c)) out.push(`${up}.${c}`);
    q = parentOf(q);
  }
  for (const k of kids(m.box)) for (const c of UPGRADE_CLS) if (has(k, c)) out.push(`k.${c}`);
  return out.join(' ');
}
function unmark(m: PipMark): void {
  if (m.how === 'overlay') return setClass(m.over, 'SbhOn', false);
  const { box, label } = m;
  if (!box) return;
  for (const [k] of PIP_STYLE) tryGet(() => (box.style[k] = null));
  const f = flashOf(box);
  if (f) tryGet(() => (f.style.visibility = null));
  if (label) {
    tryGet(() => (label.style.color = null));
    tryGet(() => (label.style.opacity = null));
  }
}
function clearPips(why: string): void {
  if (!state.pips.marks.length) return;
  for (const m of state.pips.marks) unmark(m);
  say('pips', { removed: state.pips.marks.length, why });
  state.pips.marks = [];
}
/**
 * Restyles the game's pill. The fill is set first and its refusal means the pill keeps none of the look (the mark
 * then goes to an overlay); each extra is set on its own so one the game refuses does not cost the others, and its
 * name goes into `refused`.
 */
function stylePill(m: PipMark, box: Panel, refused: string[]): boolean {
  try {
    box.style.backgroundColor = AP;
    if (m.label) {
      m.label.style.color = CHARCOAL;
      m.label.style.opacity = '1';
    }
  } catch (e) {
    unmark(m);
    fail('pip style', e);
    return false;
  }
  const set = (name: string, fn: () => void): void => {
    if (tryGet(() => (fn(), true)) === null) refused.push(name);
  };
  for (const [k, v] of PIP_STYLE.slice(1)) set(k, () => (box.style[k] = v));
  const f = flashOf(box);
  if (f) set('flash', () => (f.style.visibility = 'collapse'));
  else refused.push('noflash');
  return true;
}
/** The model's chance for an ability point next, or null when the hero's model has no ability points. */
function pointRate(hero: number): ((ability: number, tier: number, planned: { ability: number; tier: number }[]) => number) | null {
  const model = data.model;
  if (!model || !modelHasAbilities(model, hero)) return null;
  const seq = seqOf();
  const toks: Token[] = [];
  for (let a = 0; a < 4; a++) for (let t = 1; t <= 3; t++) toks.push(abilityToken(a, t));
  // asked once per length of the plan: each planned point goes on the end of the picks, as if bought
  const memo: (number[] | null)[] = [];
  const chances = (planned: { ability: number; tier: number }[]): number[] | null => {
    const n = planned.length;
    if (memo[n] === undefined) memo[n] = tryGet(() => nextChances(model, hero, [...seq, ...planned.map((x) => abilityToken(x.ability, x.tier))], toks));
    return memo[n];
  };
  if (!chances([])) return null;
  return (a, t, planned) => chances(planned)?.[a * 3 + t - 1] ?? 0;
}

interface MarkRun {
  slots: (Panel | null)[];
  next: PipMark[];
  outlined: { pip: string; how: string }[];
  bought: string[];
  missing: { pip: string; why: string }[];
  /** Per pip not marked, how far the search got: slot, pip column, pill, a spare panel of the mod, and both places. */
  diag: Record<string, unknown>[];
  refused: string[];
}
/** Marks one wanted pill, keeping its mark from the last pass when the pill and its look have not changed. */
function markOne(run: MarkRun, w: { ability: number; tier: number }): void {
  const pip = pipName(w);
  const column = find(run.slots[w.ability], 'AbilityUpgradePips');
  const box = find(column, `AbilityUnlock${w.tier}`);
  const old = state.pips.marks.find((m) => m.ability === w.ability && m.tier === w.tier);
  if (box && pipBought(box)) {
    if (old) unmark(old);
    run.bought.push(pip);
    return;
  }
  if (old && old.box === box && (old.how === 'style' || old.anchor === (box || column))) {
    run.next.push(old);
    run.outlined.push({ pip, how: old.how });
    return;
  }
  if (old) unmark(old);
  const m: PipMark = { ability: w.ability, tier: w.tier, how: 'style', box, label: box ? costLabel(box) : null, over: null, anchor: null };
  const why = !box ? 'lookup' : stylePill(m, box, run.refused) ? '' : 'style';
  if (why) {
    m.how = 'overlay';
    m.anchor = box || column;
    const used = run.next.map((x) => x.over);
    const k = ui.pip.findIndex((p) => p && used.indexOf(p) < 0);
    m.over = k < 0 ? null : ui.pip[k];
    if (!m.anchor || !m.over || !placeOver(m)) {
      run.missing.push({ pip, why });
      const anchorAt = round1(absPos(m.anchor));
      run.diag.push({ pip, slot: !!run.slots[w.ability], column: !!column, pill: !!box, spare: !!m.over, anchorAt, rootAt: round1(absPos(ui.root)) });
      return;
    }
    setText(ui.pipCost[k], String(PILL_COST[w.tier - 1]));
    setClass(m.over, 'SbhOn', true);
  }
  run.next.push(m);
  run.outlined.push({ pip, how: m.how });
}
/** Where each mark sits and what the game shows on it, for the `SBH pips` line. */
const whereOf = (m: PipMark): Record<string, unknown> => {
  const shown = m.how === 'style' ? m.box : m.over;
  return {
    pip: pipName(m),
    at: round1(absPos(shown)),
    fill: m.how === 'style' ? String(tryGet(() => m.box?.style.backgroundColor) ?? '') : undefined,
    visible: tryGet(() => shown?.visible),
    cls: upgradeCls(m) || undefined,
  };
};
const buyableOf = (states: PipState[] | null): string[] | null =>
  states ? states.map((x, i) => (x.buyable && !x.bought ? `${Math.floor(i / 3) + 1}:${(i % 3) + 1}` : '')).filter(Boolean) : null;

/**
 * Works out which pills to buy by this round and marks them. `retry` counts the passes of a draft whose pips were not
 * all found; `why` names what redid the marks of a draft already marked (a pill changed).
 */
function markPips(hero: number, round: number, n: number, retry = 0, why = ''): void {
  const p = state.pips;
  const states = readPips(why && p.slots.length === 4 ? p.slots : pipSlots());
  p.sig = sigOf(states);
  p.job = { hero, round, n };
  // the hero's most common high-elo order where the data carries one, else the model's marking
  const order = data.orders?.[String(hero)] ?? null;
  const rate = pointRate(hero);
  const plan = order ? orderPlan(order, round, states) : pipPlan(data.stats[String(hero)]?.pills ?? null, round, states, rate);
  // no marks without the mod's panels: the plan is still logged
  const want = lostPanels.length ? [] : plan.marks.map((m) => ({ ability: m.ability, tier: m.tier }));
  const run: MarkRun = { slots: p.slots.length === 4 ? p.slots : pipSlots(), next: [], outlined: [], bought: [], missing: [], diag: [], refused: [] };
  for (const w of want) markOne(run, w);
  for (const m of p.marks) if (run.next.indexOf(m) < 0 && !want.some((w) => w.ability === m.ability && w.tier === m.tier)) unmark(m);
  p.marks = run.next;
  say('pips', {
    draft: n,
    retry: retry || undefined,
    why: why || undefined,
    state: p.sig || undefined,
    plan: true,
    round,
    // the plan: points handed out by this round, points spent, the budget the marks share, the marks and each one's cost
    ...pipsLog(plan),
    buyable: buyableOf(states),
    order: order ? 'high-elo' : rate ? 'model' : 'hero',
    outlined: run.outlined,
    bought: run.bought,
    missing: run.missing,
    walk: p.walk,
    where: run.next.map(whereOf),
    refused: run.refused.length ? run.refused.filter((k, i) => run.refused.indexOf(k) === i) : undefined,
    diag: run.diag.length ? run.diag : undefined,
  });
  // nothing owed any more: the pills are not read again until the next draft
  if (states && !want.length) p.job = null;
  if (why) return;
  if (!retry) p.retry = run.missing.length ? { hero, round, n, due: [1000, 3000, 8000].map((ms) => Date.now() + ms), k: 0 } : null;
  else if (!run.missing.length) p.retry = null;
}
/**
 * 4 times a second: with points owed, the pills are read and the marks redone when a pill changed (bought, or now
 * buyable). With none owed the pills are read only while the draft panel is up, for the points bought.
 */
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
  if (now && sigOf(now) !== p.sig) markPips(p.job.hero, p.job.round, p.job.n, 0, hidden ? 'pill changed, draft closed' : 'pill changed');
}
/** Drops the marks of pills bought since, follows the overlays, and logs a change in a pill's "can buy" classes. */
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
      say('pips', { pip: pipName(m), cls, at: round1(absPos(m.box)), fill: String(tryGet(() => m.box?.style.backgroundColor) ?? '') });
    }
    keep.push(m);
  }
  state.pips.marks = keep;
}
/** Each tick the draft panel is up: a new round clears the marks; due marks and retries run; the marks follow the pills. */
export function watchPips(rt: string): void {
  const p = state.pips;
  if (rt !== p.round) {
    if (p.round) clearPips('round label changed');
    p.round = rt;
    p.retry = null;
    p.due = null;
    p.job = null;
  }
  if (p.due && Date.now() >= p.due.at) {
    const d = p.due;
    p.due = null;
    markPips(d.hero, d.round, d.n);
  }
  const r = p.retry;
  if (r && Date.now() >= r.due[0]) {
    r.due.shift();
    r.k++;
    if (!r.due.length) p.retry = null;
    markPips(r.hero, r.round, r.n, r.k);
  }
  pipTrack(false);
  if (p.marks.length) followMarks();
}
