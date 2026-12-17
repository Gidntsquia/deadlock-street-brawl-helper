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
interface OldCalls {
  logged: Record<string, OldCall | undefined>;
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
