import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fullData } from '../build/bundle-data.ts';
import { ROOT } from '../paths.ts';
import { table } from '../train/proof-text.ts';
import { callText, cardNames, readsOf as loggedReads, type OldCall } from './choices.ts';
import { parseLog } from './log.ts';
import { replayCall } from './replay.ts';

const BEFORE = join(ROOT, 'data', 'calls-before.json');
const LOGS = join(ROOT, 'logs');

interface Differing {
  log: string;
  draft: number;
  hero: string;
  round: number;
  rerolls: number | null;
  cards: string;
  before: OldCall;
  after: OldCall;
}
export function differing(): { rows: Differing[]; drafts: number; code: string } {
  const before = JSON.parse(readFileSync(BEFORE, 'utf8')) as { code: string; drafts: Record<string, OldCall | undefined> };
  const names = new Map(fullData().heroes.map((h: { id: number; name: string }) => [h.id, h.name]));
  const rows: Differing[] = [];
  const seen = new Set<string>();
  let drafts = 0;
  for (const f of readdirSync(LOGS).sort()) {
    if (!/^console-.*\.log$/.test(f)) continue;
    for (const l of parseLog(readFileSync(join(LOGS, f), 'utf8'))) {
      if (l.kind !== 'draft' || !l.value || !Array.isArray(l.value.cards)) continue;
      const reads = loggedReads(l.value);
      const now = replayCall(reads);
      const key = [f, l.value.draft, reads.round, reads.choice, reads.rerolls, cardNames(reads)].join('|');
      const was = before.drafts[key];
      if (!now || !was || seen.has(key)) continue;
      seen.add(key);
      drafts++;
      const after: OldCall = { call: now.call, scores: now.plates.map((p) => p.score), tie: now.tie ? now.plates[now.tie - 1].name : undefined };
      if (after.call !== was.call)
        rows.push({
          log: f.replace(/^console-|\.log$/g, ''),
          draft: l.value.draft,
          hero: names.get(reads.hero) ?? String(reads.hero),
          round: reads.round,
          rerolls: reads.rerolls,
          cards: cardNames(reads),
          before: was,
          after,
        });
    }
  }
  return { rows, drafts, code: before.code };
}

const nums = (c: OldCall, digits: number): string => c.scores.map((x) => (x === null ? '?' : x.toFixed(digits))).join(', ');

export function differingLines(d: ReturnType<typeof differing>): string[] {
  const head = [`## Logged drafts where the call differs from ${d.code}`, '', `${d.drafts} logged drafts replayed with both builds, each set once.`, ''];
  if (!d.rows.length) return [...head, 'none', ''];
  return [
    ...head,
    `${d.rows.length} differ. Scores are each build's win values.`,
    '',
    ...table(
      ['Log', 'Draft', 'Hero', 'Round', 'Re-rolls left', 'Cards', `Call of ${d.code}`, `Scores of ${d.code}`, 'Call now', 'Scores now'],
      d.rows.map((r) => [
        r.log,
        r.draft,
        r.hero,
        r.round,
        r.rerolls ?? '',
        r.cards,
        callText(r.before),
        nums(r.before, 2),
        callText(r.after),
        nums(r.after, 2),
      ]),
    ),
  ];
}
