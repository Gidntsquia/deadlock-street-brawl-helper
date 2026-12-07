// SB probe 2 (R9): the app's adviseDraft, bundled unchanged with Infernus's data, run once per draft on a fixed input.
// `@app` is the app repo (scripts/build.ts). Runs in the item draft panel's context, beside the probe script.
import { adviseDraft } from '@app/src/brawl/engine';
import items from '@app/public/data/items.json';
import heroes from '@app/public/data/heroes.json';
import abilities from '@app/public/data/abilities.json';
import config from '@app/public/data/brawl-config.json';
import analytics from '@app/public/data/analytics/brawl/1.json';

declare const $: any;
declare const SBP2_ENGINE_T0: number;

const HERO_CLASS = 'hero_inferno';
const ROUND = 3;
const SET: [string, boolean][] = [
  ['Disarming Hex', true],
  ['Superior Duration', false],
  ['Spirit Rend', false],
];

export const loadMs = Date.now() - SBP2_ENGINE_T0;

export function run(): { ms: number; best: string; score: number; reroll: boolean; hero: string } {
  const hero = (heroes as any[]).find((h) => h.class_name === HERO_CLASS);
  if (!hero) throw new Error(`${HERO_CLASS} is not in the bundled heroes`);
  const sets = [
    SET.map(([name, enhanced]) => {
      const item = (items as any[]).find((i) => i.name === name);
      if (!item) throw new Error(`${name} is not in the bundled items`);
      return { itemId: item.id, enhanced };
    }),
  ];
  const t = Date.now();
  const advice: any = adviseDraft({ hero, abilities, items, analytics, config } as any, { round: ROUND, owned: [], enemies: [], sets, rerollsLeft: 1 } as any);
  const ms = Date.now() - t;
  const pick = advice.picks && advice.picks[0];
  return {
    ms,
    best: pick ? pick.item.name + (pick.enhanced ? '+' : '') : 'no pick',
    score: pick ? Math.round(pick.score * 100) / 100 : 0,
    reroll: !!advice.reroll,
    hero: hero.name,
  };
}

function say(test: string, value: string): void {
  try {
    $.Msg(`SBP2 ${test} 1/1: ${value}`);
  } catch {
    /* no console: the label still carries it */
  }
}
function label(id: string, value: string): void {
  try {
    const l = $.GetContextPanel().FindChildTraverse(id);
    if (l) l.text = value;
  } catch {
    /* the line is in the log */
  }
}
function cardKey(): string {
  try {
    const ctx = $.GetContextPanel();
    let key = '';
    for (let i = 1; i <= 3; i++) {
      const c = ctx.FindChildTraverse('DraftOption' + i);
      const l = c && c.FindChildTraverse('ItemName');
      const t = l ? String(l.text || '') : '';
      if (!t) return '';
      key += t + '|';
    }
    const n = ctx.FindChildTraverse('CountLabel');
    return key + (n ? String(n.text || '') : '');
  } catch {
    return '';
  }
}

let drafts = 0;
let lastKey = '';
function tick(): void {
  const key = cardKey();
  if (key && key !== lastKey) {
    lastKey = key;
    drafts++;
    let line: string;
    try {
      const r = run();
      line = `d${drafts}: ${r.ms} ms, best ${r.best} (score ${r.score}), re-roll ${r.reroll ? 'yes' : 'no'}; fixed input ${r.hero} round ${ROUND}: ${SET.map(([n, e]) => n + (e ? '+' : '')).join(', ')}`;
    } catch (e: any) {
      line = `d${drafts}: threw ${String(e && e.message ? e.message : e).slice(0, 200)}`;
    }
    say('engine.run', line);
    label('SbProbeEngineOut', line);
  }
  try {
    $.Schedule(0.1, tick);
  } catch {
    /* no scheduler: one run only */
  }
}

if (typeof $ !== 'undefined') {
  const line = `engine script ran, ${loadMs} ms from its first line to its last (data of ${HERO_CLASS} built in)`;
  say('engine.load', line);
  label('SbProbeEngineLoad', line);
  tick();
}
