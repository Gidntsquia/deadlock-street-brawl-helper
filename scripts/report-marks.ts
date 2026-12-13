// The report's mark parts: bonus pictures read, ability points marked that were buyable, what a tick costs
// outside drafts, the build model's held-out agreement, Infernus's tier-4 ranks at both popularity weights and the
// list of items the advice ranks far from where winners pick them.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { baseScores } from '@app/src/brawl/engine';
import { itemByImage } from '../src/draft/items.ts';
import { POPULARITY_WEIGHT, UNBACKED_SHARE, unbackedPopularity, withPopularity } from '../src/draft/scoring.ts';
import { ROOT } from './lib.ts';
import { fullInput, type FullData } from './slim.ts';
import type { Line } from './report.ts';

const json = (rel: string): any => (existsSync(join(ROOT, rel)) ? JSON.parse(readFileSync(join(ROOT, rel), 'utf8')) : null);

/** True for logs written before the ability marks existed. */
export const beforeMarks = (v: string | undefined | null): boolean => {
  const [a, b] = String(v || '0.0.0')
    .split('.')
    .map(Number);
  return a === 0 && b < 5;
};

const clock = (at: string): number | null => {
  const m = /^(\d\d)\/(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(at);
  return m ? Date.UTC(2026, Number(m[1]) - 1, Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])) : null;
};

export interface MarkExtras {
  /** Per card with a bonus picture: the item it names, or 'not read'. */
  bonus: { draft: number; slot: number; n: number; name: string }[];
  /** Pills marked (first pips line of each draft) and how many of them the game showed as buyable. */
  marked: number;
  buyable: number;
  /** How buyable was told: the game's pill classes or the unlock order (older logs carry no class). */
  buyableBy: string;
  /** Points bought (`SBH ability` lines) that were marked when bought. */
  boughtMarked: number;
  /** `SBH ability` lines: points bought. */
  bought: number;
  /** Outside drafts: ticks per second and ms of script per second; null when the log does not tell. */
  idle: { ticksPerS: number; msPerS: number; seconds: number; how: string } | null;
}

const BUYABLE = /canAffordUpgrade|canUnlock/;

export function markExtras(lines: Line[], images: Record<string, number[]>, items: any[]): MarkExtras {
  const out: MarkExtras = { bonus: [], marked: 0, buyable: 0, buyableBy: 'none marked', bought: 0, boughtMarked: 0, idle: null };
  let byClass = 0;
  let byOrder = 0;
  let byOpen = 0;
  const counted = new Set<number>();
  let version = '';
  let lastAt: number | null = null;
  let oldTicks = 0;
  let oldMs = 0;
  let oldS = 0;
  let newTicks = 0;
  let newMs = 0;
  let newS = 0;
  for (const l of lines) {
    const v = l.value;
    const t = clock(l.at);
    if (l.kind === 'start') {
      version = v?.version ?? '';
      lastAt = t;
      continue;
    }
    if (!v || typeof v !== 'object') continue;
    if (l.kind === 'draft' && Array.isArray(v.cards))
      // a redraw of the same draft counts too: the tooltip names a bonus item only once the cursor is on its picture
      v.cards.forEach((c: any, i: number) =>
        (c.bonus ?? []).forEach((b: any, k: number) => {
          const it = b.src ? itemByImage(images, items, b.src) : null;
          const name = it ? it.name : b.name || 'not read';
          const row = out.bonus.find((x) => x.draft === v.draft && x.slot === i + 1 && x.n === k + 1);
          if (!row) out.bonus.push({ draft: v.draft, slot: i + 1, n: k + 1, name });
          else if (row.name === 'not read') row.name = name;
        }),
      );
    else if (l.kind === 'pips' && Array.isArray(v.where) && Array.isArray(v.want) && !v.retry && !counted.has(v.draft)) {
      counted.add(v.draft);
      out.marked += v.where.length;
      // at a draft the game shows no pill as buyable yet, and the marks are the whole round's plan, so the marks are the next
      // open points in order and a pill above a marked one counts the same way
      const openOnly = typeof v.state === 'string' && Array.isArray(v.buyable) && (!v.buyable.length || v.plan === true);
      for (const w of v.where) {
        if (openOnly) {
          byOpen++;
          const [ab, tier] = String(w.pip).split(':').map(Number);
          if (tier === 1 || v.state[(ab - 1) * 3 + tier - 2] === 'b' || v.where.some((x: any) => x.pip === `${ab}:${tier - 1}`)) out.buyable++;
        } else if (w.cls !== undefined || Array.isArray(v.buyable)) {
          byClass++;
          if (BUYABLE.test(String(w.cls ?? '')) || (Array.isArray(v.buyable) && v.buyable.includes(w.pip))) out.buyable++;
        } else {
          // no class logged: a pill can be bought only when the one below it is bought (tier 1 always can)
          byOrder++;
          const [ab, tier] = String(w.pip).split(':').map(Number);
          if (tier === 1 || (v.bought ?? []).includes(`${ab}:${tier - 1}`)) out.buyable++;
        }
      }
    } else if (l.kind === 'ability') {
      out.bought++;
      if (v.marked) out.boughtMarked++;
    } else if (l.kind === 'perf') {
      if (typeof v.hiddenTicks === 'number') {
        newTicks += v.hiddenTicks;
        newMs += v.hiddenMs ?? 0;
        newS += v.hiddenS ?? 0;
      } else if (v.round === '' && t !== null && lastAt !== null && beforeMarks(version)) {
        // old logs have no hidden count; the span before the first round label is all outside drafts (panel hidden)
        oldTicks += v.steps;
        oldMs += v.steps * v.avgMs;
        oldS += (t - lastAt) / 1000;
      }
    }
    if (t !== null && l.kind === 'perf') lastAt = t;
  }
  if (byOpen && !byClass && !byOrder) out.buyableBy = 'open in unlock order (the game showed no pill as buyable at the draft)';
  else if (byClass || byOrder)
    out.buyableBy = byOrder ? (byClass ? 'pill classes and unlock order' : 'unlock order (this log has no pill classes)') : "the game's pill classes";
  if (newS > 0) out.idle = { ticksPerS: newTicks / newS, msPerS: newMs / newS, seconds: newS, how: 'hidden ticks of the perf lines' };
  else if (oldS > 0) out.idle = { ticksPerS: oldTicks / oldS, msPerS: oldMs / oldS, seconds: oldS, how: 'the perf line before the first round' };
  return out;
}

export function markExtraLines(e: MarkExtras): string[] {
  const out = [
    `Advised points buyable: ${e.buyable} of ${e.marked}`,
    `Buyable told by: ${e.buyableBy}`,
    `Points bought: ${e.bought}`,
    `Points bought that carried a mark: ${e.boughtMarked} of ${e.bought}`,
  ];
  out.push(
    e.idle
      ? `Outside drafts: ${e.idle.ticksPerS.toFixed(1)} ticks per second, ${e.idle.msPerS.toFixed(2)} ms per second, over ${Math.round(e.idle.seconds)} s (${e.idle.how})`
      : 'Outside drafts: not logged',
  );
  const read = e.bonus.filter((b) => b.name !== 'not read').length;
  out.push(`Bonus pictures named: ${read} of ${e.bonus.length}`);
  return out;
}

/** The build model's held-out agreement, from data/model-eval.json. */
export function modelLines(): string[] {
  const ev = json('data/model-eval.json');
  if (!ev) return ['Build model: not trained (data/model-eval.json missing)'];
  const f = (x: any): string => (x ? `top-1 ${(100 * x.top1).toFixed(1)} percent, top-3 ${(100 * x.top3).toFixed(1)} percent over ${x.n} picks` : 'none');
  const day = (s: number): string => new Date(s * 1000).toISOString().slice(0, 10);
  return [
    `Build model held out: picks from ${day(ev.cutoff)} to ${day(ev.newest)}, ${Object.keys(ev.heroes).length} heroes`,
    `All picks: ${f(ev.total?.all)}`,
    `Items: ${f(ev.total?.items)}`,
    `Ability points: ${f(ev.total?.abilities)}`,
  ];
}

/**
 * Items of one tier for a hero, best first, by the engine's base score at popularity weight `w`, less `share` of the
 * popularity that neither wins nor the kit back (0: no such rule).
 */
export function advisedRanks(full: FullData, hero: number, tier: number, w: number, share = 0): { id: number; name: string; base: number }[] {
  const input = fullInput(full, hero);
  if (!input) return [];
  return withPopularity(
    w,
    () =>
      [...baseScores(input).values()]
        .filter((b) => b.item.item_tier === tier)
        .map((b) => ({ id: b.item.id, name: b.item.name, base: b.base - unbackedPopularity(input, b.item.id) }))
        .sort((a, b) => b.base - a.base),
    share,
  );
}
/** The ranks the current build advises by. */
export const currentRanks = (full: FullData, hero: number, tier: number) => advisedRanks(full, hero, tier, POPULARITY_WEIGHT, UNBACKED_SHARE);

export const INFERNUS = 1;
/** Infernus's tier-4 items ranked at full popularity weight, at half of it and as the current build ranks them (a fifth, less unbacked popularity), side by side. */
export function infernusTable(full: FullData): string[] {
  const one = advisedRanks(full, INFERNUS, 4, 1.0);
  const half = advisedRanks(full, INFERNUS, 4, 0.5);
  const now = currentRanks(full, INFERNUS, 4);
  if (!one.length) return ['Infernus: no Street Brawl data'];
  const out = ['| item | rank at 1.0 | rank at 0.5 | rank now | moved since 0.4.0 |', '| --- | --- | --- | --- | --- |'];
  for (const [k, r] of one.entries()) {
    const mid = half.findIndex((x) => x.id === r.id) + 1;
    const at = now.findIndex((x) => x.id === r.id) + 1;
    out.push(`| ${r.name} | ${k + 1} | ${mid} | ${at} | ${at === k + 1 ? 'same' : at < k + 1 ? `up ${k + 1 - at}` : `down ${at - k - 1}`} |`);
  }
  return out;
}

export interface Gap {
  hero: string;
  tier: number;
  item: string;
  advised: number;
  winners: number;
}
/**
 * Per hero and tier, the items whose advised rank (the current build's) and winners' pick rank differ by 5 places or
 * more. Winners in the top quarter by badge when the data has a badge, else every winner.
 */
export function gapList(full: FullData): { gaps: Gap[]; basis: string } {
  const wp = json('data/winner-picks.json');
  if (!wp) return { gaps: [], basis: 'data/winner-picks.json missing (npm run train)' };
  const useTop = wp.q75 !== null && wp.q75 !== undefined;
  const gaps: Gap[] = [];
  for (const h of full.heroes) {
    const row = wp.heroes[String(h.id)];
    if (!row) continue;
    const counts: Record<string, number> = useTop ? row.top : row.picks;
    for (const tier of [1, 2, 3, 4, 5]) {
      const adv = currentRanks(full, h.id, tier);
      if (adv.length < 6) continue;
      const won = [...adv].sort((a, b) => (counts[String(b.id)] ?? 0) - (counts[String(a.id)] ?? 0) || a.name.localeCompare(b.name));
      adv.forEach((a, k) => {
        const w = won.findIndex((x) => x.id === a.id);
        if (Math.abs(w - k) >= 5) gaps.push({ hero: h.name, tier, item: a.name, advised: k + 1, winners: w + 1 });
      });
    }
  }
  return {
    gaps,
    basis: useTop ? `winners in the top quarter by average badge (${wp.q75} or more)` : 'all winners (the API gives Street Brawl matches no badge)',
  };
}

export function gapMd(full: FullData): string[] {
  const { gaps, basis } = gapList(full);
  const out = [`Basis: ${basis}. Items whose advised rank and winners' pick rank differ by 5 places or more: ${gaps.length}.`, ''];
  if (!gaps.length) return out;
  out.push('| hero | tier | item | advised rank | winners rank |', '| --- | --- | --- | --- | --- |');
  for (const g of gaps) out.push(`| ${g.hero} | ${g.tier} | ${g.item} | ${g.advised} | ${g.winners} |`);
  return out;
}
