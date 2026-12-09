// 0.5.7 in the report: every saved log's choices replayed under the 0.5.6 scoring and under this build's, counted
// against what the player did, the calls that moved, and one draft printed row by row.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Call, Reads, Rules } from '../src/draft/core.ts';
import type { Line } from './report.ts';

/** One set of three cards the player answered: by taking a card or by re-rolling. */
export interface Choice {
  log: string;
  version: string;
  at: string;
  draft: number;
  reads: Reads;
  /** `take <card>` or `re-roll`. */
  did: string;
}

/**
 * The choices of one log with a known outcome. A set's last `draft` line is its reads (a later redraw carries the
 * owned items and bonus names read since). The outcome is the `pick` line of that draft, or a re-roll when the next
 * draft is the same round and choice with other cards.
 */
export function choicesOf(lines: Line[], log: string): Choice[] {
  const out: Choice[] = [];
  let version = '';
  let sets: { n: number; at: string; v: any; pick: string | null }[] = [];
  const close = (): void => {
    sets.forEach((s, k) => {
      const next = sets[k + 1];
      const names = (v: any): string => (v.cards ?? []).map((c: any) => c.name).join('|');
      const rerolled = !s.pick && !!next && next.v.round === s.v.round && next.v.choice === s.v.choice && names(next.v) !== names(s.v);
      if (!s.pick && !rerolled) return;
      const v = s.v;
      out.push({
        log,
        version,
        at: s.at,
        draft: s.n,
        reads: {
          hero: v.hero,
          enemies: v.enemies ?? [],
          cards: v.cards ?? [],
          round: v.round,
          choice: v.choice,
          rerolls: v.rerolls ?? null,
          owned: v.owned ?? [],
          ownedEnhanced: v.ownedEnhanced ?? [],
          seq: Array.isArray(v.seq) ? v.seq : undefined,
        },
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
      // a redraw after the re-roll button was pressed already shows one re-roll fewer: the set keeps the count it opened with
      if (last && last.n === v.draft) last.v = { ...v, rerolls: last.v.rerolls ?? v.rerolls };
      else sets.push({ n: v.draft, at: l.at, v, pick: null });
    } else if (l.kind === 'pick') {
      const s = sets.find((x) => x.n === v.draft);
      if (s && s.v.cards.some((c: any) => c.name === v.name)) s.pick = String(v.name);
    }
  }
  close();
  return out;
}

/** True when the call is what the player did: the card to take, the card marked beside it as a close call, or the re-roll. */
export function followed(c: Call, did: string, ties = true): boolean {
  if (c.call === did) return true;
  return ties && !!c.tie && did === `take ${c.plates[c.tie - 1].name}`;
}
/** The call as the report prints it: both cards of a close call. */
export const callText = (c: Call): string => (c.tie ? `${c.call} or ${c.plates[c.tie - 1].name}` : c.call);

export type CallAs = (reads: Reads, rules: Rules) => Call | null;
const cell = (s: string): string => s.replace(/\|/g, '/').replace(/\n/g, ' ');
const nums = (c: Call): string => c.plates.map((p) => (p.score === null ? '?' : p.score.toFixed(2))).join(', ');
const cards = (r: Reads): string => r.cards.map((c) => c.name + (c.enhanced ? ' (enhanced)' : '')).join(', ');

/** Every console log kept in `dir`, oldest first, as its choices; a choice two logs both hold counts once. */
export function savedChoices(dir: string, parse: (text: string) => Line[]): Choice[] {
  const out: Choice[] = [];
  const seen = new Set<string>();
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).sort()) {
    if (!/^console-.*\.log$/.test(f)) continue;
    for (const c of choicesOf(parse(readFileSync(join(dir, f), 'utf8')), f)) {
      const key = `${c.at}|${c.reads.hero}|${cards(c.reads)}|${c.did}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(c);
    }
  }
  return out;
}

export interface Played {
  choices: number;
  /** Calls that were what the player did, per build; `top57` counts 0.5.7 by its first card only. */
  v56: number;
  v57: number;
  top57: number;
  moved: { c: Choice; a: Call; b: Call }[];
  byLog: { log: string; version: string; hero: number; choices: number; v56: number; v57: number }[];
}
export function asPlayed(all: Choice[], callAs: CallAs): Played {
  const p: Played = { choices: 0, v56: 0, v57: 0, top57: 0, moved: [], byLog: [] };
  for (const c of all) {
    const a = callAs(c.reads, 6);
    const b = callAs(c.reads, 7);
    if (!a || !b || a.call === 'none' || b.call === 'none') continue;
    let row = p.byLog.find((x) => x.log === c.log);
    if (!row) p.byLog.push((row = { log: c.log, version: c.version, hero: c.reads.hero, choices: 0, v56: 0, v57: 0 }));
    const fa = followed(a, c.did);
    const fb = followed(b, c.did);
    p.choices++;
    row.choices++;
    if (fa) {
      p.v56++;
      row.v56++;
    }
    if (fb) {
      p.v57++;
      row.v57++;
    }
    if (followed(b, c.did, false)) p.top57++;
    if (callText(a) !== callText(b)) p.moved.push({ c, a, b });
  }
  return p;
}

export function asPlayedMd(p: Played): string[] {
  if (!p.choices) return ['No saved log holds a choice with a known outcome.'];
  const toPlayer = p.moved.filter((m) => !followed(m.a, m.c.did) && followed(m.b, m.c.did)).length;
  const away = p.moved.filter((m) => followed(m.a, m.c.did) && !followed(m.b, m.c.did)).length;
  const out = [
    `Every choice of the saved logs with a known outcome (a card taken, or a re-roll), scored again with today's data by the 0.5.6 rules and by the 0.5.7 rules. A call counts as played when it is what the player did; for 0.5.7 either card of a close call counts.`,
    '',
    '| | 0.5.6 | 0.5.7 |',
    '| --- | --- | --- |',
    `| calls as played, of ${p.choices} | ${p.v56} | ${p.v57} |`,
    `| the same, first card only | ${p.v56} | ${p.top57} |`,
    '',
    '| log | written by | hero | choices | 0.5.6 as played | 0.5.7 as played |',
    '| --- | --- | --- | --- | --- | --- |',
    ...p.byLog.map((r) => `| ${r.log} | ${r.version || 'unknown'} | ${r.hero} | ${r.choices} | ${r.v56} | ${r.v57} |`),
    '',
    `Calls that moved: ${p.moved.length}. ${toPlayer} moved to what the player did, ${away} moved away from it, ${p.moved.length - toPlayer - away} changed without changing that.`,
    '',
  ];
  if (p.moved.length) {
    out.push(
      '| log | draft | cards | 0.5.6 scores | 0.5.6 call | 0.5.7 scores | 0.5.7 call | player did | as played |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    );
    for (const m of p.moved) {
      const fa = followed(m.a, m.c.did);
      const fb = followed(m.b, m.c.did);
      out.push(
        `| ${m.c.log.replace(/^console-|\.log$/g, '')} | ${m.c.draft} | ${cell(cards(m.c.reads))} | ${nums(m.a)} | ${cell(callText(m.a))} | ${nums(m.b)} | ${cell(callText(m.b))} | ${cell(m.c.did)} | ${fa && fb ? 'both' : fb ? '0.5.7' : fa ? '0.5.6' : 'neither'} |`,
      );
    }
  }
  return out;
}

/** One draft of one saved log, as both builds call it, with this build's rows for every card. */
export function draftMd(all: Choice[], log: string, draft: number, callAs: CallAs): string[] {
  const c = all.find((x) => x.log === log && x.draft === draft);
  if (!c) return [`Draft ${draft} of ${log} is not among the saved logs.`];
  const a = callAs(c.reads, 6);
  const b = callAs(c.reads, 7);
  if (!a || !b) return [`Draft ${draft} of ${log}: no data for hero ${c.reads.hero}.`];
  const gain = (x: Call): string => (x.gain === null ? 'no re-roll left' : `re-roll gain ${x.gain.toFixed(2)}, hold value ${(x.hold ?? 0).toFixed(2)}`);
  const out = [
    `Hero ${c.reads.hero}, round ${c.reads.round}, choice ${c.reads.choice}, re-rolls left ${c.reads.rerolls ?? 'unread'}. The player did: ${c.did}.`,
    '',
    '| build | ' + c.reads.cards.map((x) => cell(x.name + (x.enhanced ? ' (enhanced)' : ''))).join(' | ') + ' | call | re-roll |',
    '| --- | --- | --- | --- | --- | --- |',
    `| 0.5.6 | ${a.plates.map((p) => p.score?.toFixed(2) ?? '?').join(' | ')} | ${cell(callText(a))} | ${gain(a)} |`,
    `| 0.5.7 | ${b.plates.map((p) => p.score?.toFixed(2) ?? '?').join(' | ')} | ${cell(callText(b))} | ${gain(b)} |`,
    '',
    'Rows of each card in 0.5.7:',
    '',
  ];
  for (const p of b.plates) out.push(`- ${p.name}${p.enhanced ? ' (enhanced)' : ''}, ${p.score?.toFixed(2) ?? '?'}: ${[...p.rows, ...p.notes].join('; ')}`);
  return out;
}
