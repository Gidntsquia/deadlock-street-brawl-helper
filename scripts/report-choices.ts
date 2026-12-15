// Every saved log's choices replayed under an older scoring and under this build's, counted
// against what the player did, the calls that moved, and one draft printed row by row.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Call, Reads } from '../src/draft/types.ts';
import type { Rules } from './old-rules.ts';
import type { Line, LogValue } from './report-log.ts';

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

/** What a logged draft line read, in the shape the engine takes. */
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

/**
 * The choices of one log with a known outcome. A set's last `draft` line is its reads (a later redraw carries the
 * owned items and bonus names read since). The outcome is the `pick` line of that draft, or a re-roll when the next
 * draft is the same round and choice with other cards.
 */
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
      // a redraw after the re-roll button was pressed already shows one re-roll fewer: the set keeps the count it opened with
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

/** One choice the same in any log that holds it: its time, hero, cards and what was done. */
const choiceKey = (c: Choice): string => `${c.at}|${c.reads.hero}|${cards(c.reads)}|${c.did}`;

/**
 * The saved choices with a log kept elsewhere (the plan's, under plans/) added once: a choice both hold takes the named
 * log's name and draft number, so the named log's drafts are found by name even when a saved log is a longer copy of it.
 */
export function withNamedLog(saved: Choice[], named: Choice[]): Choice[] {
  const byKey = new Map(named.map((c) => [choiceKey(c), c]));
  const have = new Set(saved.map(choiceKey));
  return [...saved.map((c) => byKey.get(choiceKey(c)) ?? c), ...named.filter((c) => !have.has(choiceKey(c)))];
}

/** Every console log kept in `dir`, oldest first, as its choices; a choice two logs both hold counts once. */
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
  /** The two builds' rules, earlier first. */
  rules: [Rules, Rules];
  choices: number;
  /** Calls that were what the player did, per build (either card of a close call counts), and by the first card only. */
  a: number;
  b: number;
  topA: number;
  topB: number;
  moved: { c: Choice; a: Call; b: Call }[];
  byLog: { log: string; version: string; hero: number; choices: number; a: number; b: number }[];
}
/** A build's name by its rules number. */
const buildName = (r: Rules): string => `0.5.${r}`;
export function asPlayed(all: Choice[], callAs: CallAs, rules: [Rules, Rules] = [6, 7]): Played {
  const p: Played = { rules, choices: 0, a: 0, b: 0, topA: 0, topB: 0, moved: [], byLog: [] };
  for (const c of all) {
    const a = callAs(c.reads, rules[0]);
    const b = callAs(c.reads, rules[1]);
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
    `Every choice of the saved logs with a known outcome (a card taken, or a re-roll), scored again with today's data by the ${na} rules and by the ${nb} rules. A call counts as played when it is what the player did; from 0.5.7 either card of a close call counts, and the second line counts the first card only.`,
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
        `| ${m.c.log.replace(/^console-|\.log$/g, '')} | ${m.c.draft} | ${cell(cards(m.c.reads))} | ${nums(m.a)} | ${cell(callText(m.a))} | ${nums(m.b)} | ${cell(callText(m.b))} | ${cell(m.c.did)} | ${fa && fb ? 'both' : fb ? nb : fa ? na : 'neither'} |`,
      );
    }
  }
  return out;
}

/** One draft of one saved log, as both builds call it, with this build's rows for every card. */
export function draftMd(all: Choice[], log: string, draft: number, callAs: CallAs, rules: [Rules, Rules] = [6, 7]): string[] {
  const c = all.find((x) => x.log === log && x.draft === draft);
  if (!c) return [`Draft ${draft} of ${log} is not among the saved logs.`];
  const [na, nb] = rules.map(buildName);
  const a = callAs(c.reads, rules[0]);
  const b = callAs(c.reads, rules[1]);
  if (!a || !b) return [`Draft ${draft} of ${log}: no data for hero ${c.reads.hero}.`];
  const gain = (x: Call): string =>
    x.gain === null
      ? 'no re-roll left'
      : `re-roll gain ${x.gain.toFixed(2)}, hold value ${(x.hold ?? 0).toFixed(2)}${typeof x.chance === 'number' ? `, better card on a re-roll ${Math.round(x.chance * 100)}%` : ''}`;
  const out = [
    `Hero ${c.reads.hero}, round ${c.reads.round}, choice ${c.reads.choice}, re-rolls left ${c.reads.rerolls ?? 'unread'}. The player did: ${c.did}.`,
    '',
    '| build | ' + c.reads.cards.map((x) => cell(x.name + (x.enhanced ? ' (enhanced)' : ''))).join(' | ') + ' | call | re-roll |',
    '| --- | --- | --- | --- | --- | --- |',
    `| ${na} | ${a.plates.map((p) => p.score?.toFixed(2) ?? '?').join(' | ')} | ${cell(callText(a))} | ${gain(a)} |`,
    `| ${nb} | ${b.plates.map((p) => p.score?.toFixed(2) ?? '?').join(' | ')} | ${cell(callText(b))} | ${gain(b)} |`,
    '',
    `Rows of each card in ${nb}:`,
    '',
  ];
  for (const p of b.plates) out.push(`- ${p.name}${p.enhanced ? ' (enhanced)' : ''}, ${p.score?.toFixed(2) ?? '?'}: ${[...p.rows, ...p.notes].join('; ')}`);
  return out;
}
