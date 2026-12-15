import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Call, Reads } from '../../src/draft/core/types.ts';
import { ROOT } from '../paths.ts';
import type { Line, LogValue } from './log.ts';

export interface Choice {
  log: string;
  version: string;
  at: string;
  draft: number;
  reads: Reads;
  did: string;
}

export function readsOf(v: LogValue): Reads {
  return {
    hero: v.hero,
    enemies: v.enemies ?? [],
    cards: v.cards ?? [],
    round: v.round,
    choice: v.choice,
    rerolls: v.rerolls ?? null,
    owned: v.owned ?? [],
    ownedEnhanced: v.ownedEnhanced ?? [],
    seq: Array.isArray(v.seq) ? (v.seq as Reads['seq']) : undefined,
  };
}

export function choicesOf(lines: Line[], log: string): Choice[] {
  const out: Choice[] = [];
  let version = '';
  let sets: { n: number; at: string; v: LogValue; pick: string | null }[] = [];
  const close = (): void => {
    sets.forEach((s, k) => {
      const next = sets[k + 1];
      const names = (v: LogValue): string => (v.cards ?? []).map((c) => c.name).join('|');
      const rerolled = !s.pick && !!next && next.v.round === s.v.round && next.v.choice === s.v.choice && names(next.v) !== names(s.v);
      if (!s.pick && !rerolled) return;
      const v = s.v;
      out.push({
        log,
        version,
        at: s.at,
        draft: s.n,
        reads: readsOf(v),
        did: s.pick ? `take ${s.pick}` : 're-roll',
      });
    });
    sets = [];
  };
  for (const l of lines) {
    const v = l.value;
    if (l.kind === 'start') {
      close();
      version = v?.version ?? version;
    }
    if (!v || typeof v !== 'object') continue;
    if (l.kind === 'draft' && v.hero && Array.isArray(v.cards) && v.cards.length === 3) {
      const last = sets[sets.length - 1];
      if (last && last.n === v.draft) last.v = { ...v, rerolls: last.v.rerolls ?? v.rerolls };
      else sets.push({ n: v.draft, at: l.at, v, pick: null });
    } else if (l.kind === 'pick') {
      const s = sets.find((x) => x.n === v.draft);
      if (s && (s.v.cards ?? []).some((c) => c.name === v.name)) s.pick = String(v.name);
    }
  }
  close();
  return out;
}

export type Replay = (reads: Reads) => Call | null;
export interface OldCall {
  call: string;
  scores: (number | null)[];
  tie?: string;
  gain?: number | null;
  hold?: number | null;
  chance?: number | null;
  rows?: string[][];
}
export type OldBuild = 6 | 7 | 8;
type ByBuild = Record<OldBuild, OldCall | null>;
export interface OldCalls {
  infernus: { one: number[]; half: number[] };
  logged: Record<string, OldCall | undefined>;
  played: Record<string, ByBuild | undefined>;
  detail: Record<string, ByBuild | undefined>;
}
let old: OldCalls | null = null;
export function oldCalls(): OldCalls {
  old ??= JSON.parse(readFileSync(join(ROOT, 'data', 'old-log-calls.json'), 'utf8')) as OldCalls;
  return old;
}

export function followed(c: OldCall, did: string, ties = true): boolean {
  return c.call === did || (ties && !!c.tie && did === `take ${c.tie}`);
}
export const callText = (c: OldCall): string => (c.tie ? `${c.call} or ${c.tie}` : c.call);

const cell = (s: string): string => s.replace(/\|/g, '/').replace(/\n/g, ' ');
const nums = (c: OldCall): string => c.scores.map((x) => (x === null ? '?' : x.toFixed(2))).join(', ');
export const cardNames = (r: Reads): string => r.cards.map((c) => c.name + (c.enhanced ? ' (enhanced)' : '')).join(', ');

const choiceKey = (c: Choice): string => `${c.at}|${c.reads.hero}|${cardNames(c.reads)}|${c.did}`;

export function withNamedLog(saved: Choice[], named: Choice[]): Choice[] {
  const byKey = new Map(named.map((c) => [choiceKey(c), c]));
  const have = new Set(saved.map(choiceKey));
  return [...saved.map((c) => byKey.get(choiceKey(c)) ?? c), ...named.filter((c) => !have.has(choiceKey(c)))];
}

export function savedChoices(dir: string, parse: (text: string) => Line[]): Choice[] {
  const out: Choice[] = [];
  const seen = new Set<string>();
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).sort()) {
    if (!/^console-.*\.log$/.test(f)) continue;
    for (const c of choicesOf(parse(readFileSync(join(dir, f), 'utf8')), f)) {
      const key = choiceKey(c);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(c);
    }
  }
  return out;
}

interface Played {
  rules: [OldBuild, OldBuild];
  choices: number;
  a: number;
  b: number;
  topA: number;
  topB: number;
  moved: { c: Choice; a: OldCall; b: OldCall }[];
  byLog: { log: string; version: string; hero: number; choices: number; a: number; b: number }[];
}
const buildName = (r: OldBuild): string => `0.5.${r}`;
export function asPlayed(all: Choice[], calls: OldCalls, rules: [OldBuild, OldBuild] = [6, 7]): Played {
  const p: Played = { rules, choices: 0, a: 0, b: 0, topA: 0, topB: 0, moved: [], byLog: [] };
  for (const c of all) {
    const frozen = calls.played[choiceKey(c)];
    const a = frozen?.[rules[0]];
    const b = frozen?.[rules[1]];
    if (!a || !b || a.call === 'none' || b.call === 'none') continue;
    let row = p.byLog.find((x) => x.log === c.log);
    if (!row) p.byLog.push((row = { log: c.log, version: c.version, hero: c.reads.hero, choices: 0, a: 0, b: 0 }));
    const fa = followed(a, c.did);
    const fb = followed(b, c.did);
    p.choices++;
    row.choices++;
    if (fa) {
      p.a++;
      row.a++;
    }
    if (fb) {
      p.b++;
      row.b++;
    }
    if (followed(a, c.did, false)) p.topA++;
    if (followed(b, c.did, false)) p.topB++;
    if (callText(a) !== callText(b)) p.moved.push({ c, a, b });
  }
  return p;
}

export function asPlayedMd(p: Played): string[] {
  if (!p.choices) return ['No saved log holds a choice with a known outcome.'];
  const [na, nb] = p.rules.map(buildName);
  const toPlayer = p.moved.filter((m) => !followed(m.a, m.c.did) && followed(m.b, m.c.did)).length;
  const away = p.moved.filter((m) => followed(m.a, m.c.did) && !followed(m.b, m.c.did)).length;
  const out = [
    `Every choice of the saved logs with a known outcome (a card taken, or a re-roll), scored once with the data of 0.5.15 by the ${na} rules and by the ${nb} rules. A call counts as played when it is what the player did; from 0.5.7 either card of a close call counts, and the second line counts the first card only.`,
    '',
    `| | ${na} | ${nb} |`,
    '| --- | --- | --- |',
    `| calls as played, of ${p.choices} | ${p.a} | ${p.b} |`,
    `| the same, first card only | ${p.topA} | ${p.topB} |`,
    '',
    `| log | written by | hero | choices | ${na} as played | ${nb} as played |`,
    '| --- | --- | --- | --- | --- | --- |',
    ...p.byLog.map((r) => `| ${r.log} | ${r.version || 'unknown'} | ${r.hero} | ${r.choices} | ${r.a} | ${r.b} |`),
    '',
    `Calls that moved: ${p.moved.length}. ${toPlayer} moved to what the player did, ${away} moved away from it, ${p.moved.length - toPlayer - away} changed without changing that.`,
    '',
  ];
  if (p.moved.length) {
    out.push(
      `| log | draft | cards | ${na} scores | ${na} call | ${nb} scores | ${nb} call | player did | as played |`,
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    );
    for (const m of p.moved) {
      const fa = followed(m.a, m.c.did);
      const fb = followed(m.b, m.c.did);
      out.push(
        `| ${m.c.log.replace(/^console-|\.log$/g, '')} | ${m.c.draft} | ${cell(cardNames(m.c.reads))} | ${nums(m.a)} | ${cell(callText(m.a))} | ${nums(m.b)} | ${cell(callText(m.b))} | ${cell(m.c.did)} | ${fa && fb ? 'both' : fb ? nb : fa ? na : 'neither'} |`,
      );
    }
  }
  return out;
}

export function draftMd(all: Choice[], at: { log: string; draft: number }, calls: OldCalls, rules: [OldBuild, OldBuild] = [6, 7]): string[] {
  const { log, draft } = at;
  const c = all.find((x) => x.log === log && x.draft === draft);
  if (!c) return [`Draft ${draft} of ${log} is not among the saved logs.`];
  const [na, nb] = rules.map(buildName);
  const frozen = calls.detail[`${log}|${draft}`];
  const a = frozen?.[rules[0]];
  const b = frozen?.[rules[1]];
  if (!a || !b) return [`Draft ${draft} of ${log}: no data for hero ${c.reads.hero}.`];
  const gain = (x: OldCall): string =>
    x.gain == null
      ? 'no re-roll left'
      : `re-roll gain ${x.gain.toFixed(2)}, hold value ${(x.hold ?? 0).toFixed(2)}${typeof x.chance === 'number' ? `, better card on a re-roll ${Math.round(x.chance * 100)}%` : ''}`;
  const out = [
    `Hero ${c.reads.hero}, round ${c.reads.round}, choice ${c.reads.choice}, re-rolls left ${c.reads.rerolls ?? 'unread'}. The player did: ${c.did}.`,
    '',
    '| build | ' + c.reads.cards.map((x) => cell(x.name + (x.enhanced ? ' (enhanced)' : ''))).join(' | ') + ' | call | re-roll |',
    '| --- | --- | --- | --- | --- | --- |',
    `| ${na} | ${a.scores.map((x) => x?.toFixed(2) ?? '?').join(' | ')} | ${cell(callText(a))} | ${gain(a)} |`,
    `| ${nb} | ${b.scores.map((x) => x?.toFixed(2) ?? '?').join(' | ')} | ${cell(callText(b))} | ${gain(b)} |`,
    '',
    `Rows of each card in ${nb}:`,
    '',
  ];
  c.reads.cards.forEach((p, i) =>
    out.push(`- ${p.name}${p.enhanced ? ' (enhanced)' : ''}, ${b.scores[i]?.toFixed(2) ?? '?'}: ${(b.rows?.[i] ?? []).join('; ')}`),
  );
  return out;
}
