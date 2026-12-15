import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TIE_MARGIN } from '../../src/draft/core/call.ts';
import type { Call } from '../../src/draft/core/types.ts';
import { FIT_TABLE, fullData } from '../build/bundle-data.ts';
import { ROOT, etStamp } from '../paths.ts';
import { cardNames, followed, readsOf as loggedReads, savedChoices, type OldCall } from '../report/choices.ts';
import { parseLog } from '../report/log.ts';
import { replayCall } from '../report/replay.ts';
import type { FitFile } from './fit-tables.ts';
import { proofText, type Before, type LoggedDraft, type LogReplay, type Proof, type WindowRates } from './proof-text.ts';
import { calibration, hitOfPacked, rerollAgreement, sampleOf, SLICES, type Packed, type ProofSet } from './proof-stats.ts';
import { gameFactsOf, readWindows, readsOf, rowsOf, type GameFacts, type SetRow } from './sets.ts';
import { fromWorkers, partOf, servePart, workerCount } from './workers.ts';
import { scored } from './yardstick-full.ts';
import { firstCard } from './yardstick.ts';

const BEFORE = join(ROOT, 'data', 'calls-before.json');
const OUT = join(ROOT, 'report', 'calls-proof.md');
const LOGS = join(ROOT, 'logs');
const REROLL_SETS = 1000;
const SAMPLE_SEED = 14;
const FIRST_OWN_BUILD = 5;
const ROUNDING = 0.005;

interface Rows {
  rows: SetRow[];
  windows: string[];
  hash: string;
}
function proofRows(g: GameFacts): Rows {
  const w = readWindows();
  const parts: [string, typeof w.frozen][] = [
    ['Frozen Test', w.frozen],
    ['Fresh Test', w.fresh],
    ['New Test', w.newTest],
  ];
  const all = parts.flatMap(([name, ds]) => ds.flatMap((d) => rowsOf(d, g)).map((row) => ({ name, row })));
  const keys = all.map(({ row: r }) => `${r.m}:${r.p}:${r.round}:${r.choice}:${r.cards.map((c) => c.id).join(',')}:${r.kept}`);
  return { rows: all.map((x) => x.row), windows: all.map((x) => x.name), hash: createHash('sha1').update(keys.join('\n')).digest('hex') };
}

function packedOf(c: Call | null, r: SetRow): Packed | null {
  const f = firstCard(c);
  if (!c || !f) return null;
  const ids = c.plates.map((p) => p.itemId);
  if (ids.length !== r.cards.length || ids.some((id, i) => id !== r.cards[i].id)) throw new Error(`plates out of card order in match ${r.m}`);
  return [
    f.tied.map((id) => ids.indexOf(id)),
    f.second === null ? -1 : ids.indexOf(f.second),
    c.reroll ? 1 : 0,
    c.plates.map((p) => Math.round((p.score ?? 0) * 100)),
  ];
}

function proofSets(rows: SetRow[], full: ReturnType<typeof fullData>): ProofSet[] {
  const items = new Map(full.items.map((i) => [i.id, i]));
  return rows.map((r) => ({
    m: r.m,
    round: r.round,
    rerolls: r.rerolls,
    rerolled: r.rer === 'yes',
    kept: r.cards.findIndex((c) => c.id === r.kept),
    cards: r.cards.map((c) => {
      const i = items.get(c.id);
      return { active: !!i?.is_active_item, slot: String(i?.item_slot_type ?? '?'), tier: i?.item_tier ?? 0, enhanced: c.enhanced };
    }),
  }));
}

function ratesOf(sets: ProofSet[], calls: (Packed | null)[], picks: number[]): ReturnType<typeof scored> {
  return scored(
    picks.flatMap((i) => {
      const c = calls[i];
      return c && sets[i].kept >= 0 ? [{ m: sets[i].m, ...hitOfPacked(c, sets[i].kept) }] : [];
    }),
  );
}

function windowRates(r: Rows, sets: ProofSet[], before: (Packed | null)[], after: (Packed | null)[]): WindowRates[] {
  const names = [...new Set(r.windows)];
  const all = sets.map((_, i) => i);
  const within = (name: string, has: (c: Packed) => boolean): number[] =>
    all.filter((i) => r.windows[i] === name && after[i] !== null && has(after[i] as Packed));
  return names.flatMap((name) =>
    [{ name: 'All sets', has: () => true }, ...SLICES].map((slice) => {
      const picks = within(name, slice.has);
      return { window: name, slice: slice.name, before: ratesOf(sets, before, picks), after: ratesOf(sets, after, picks) };
    }),
  );
}

const ownBuild = (version: string): boolean => {
  const m = /^0\.5\.(\d+)$/.exec(version);
  return !!m && Number(m[1]) >= FIRST_OWN_BUILD;
};

function loggedDrafts(before: Before['logged']): LoggedDraft[] {
  return savedChoices(LOGS, parseLog)
    .filter((c) => ownBuild(c.version))
    .flatMap((c) => {
      const now = replayCall(c.reads);
      if (!now) return [];
      const key = [c.log, c.draft, c.reads.round, c.reads.choice, c.reads.rerolls, cardNames(c.reads)].join('|');
      const was = before[key];
      if (!was) throw new Error(`${BEFORE} has no call for the logged draft ${key}`);
      const after: OldCall = { call: now.call, scores: now.plates.map((p) => p.score), tie: now.tie ? now.plates[now.tie - 1].name : undefined };
      const earlier: OldCall = { call: was.call, scores: [], tie: was.tie };
      return [
        {
          log: c.log,
          version: c.version,
          draft: c.draft,
          cards: cardNames(c.reads),
          did: c.did,
          before: earlier,
          after,
          followedBefore: followed(earlier, c.did),
          followedAfter: followed(after, c.did),
        },
      ];
    });
}

function noteDraft(out: LogReplay, at: string, c: Call): void {
  out.drafts++;
  if (c.expected !== null && c.best !== null) {
    out.withOdds++;
    if (c.take && c.expected > c.best) out.takeBelowExpected.push(at);
  }
  const [first, second] = c.plates.map((p) => p.score as number).sort((a, b) => b - a);
  if (c.reroll || second === undefined || first - second >= TIE_MARGIN - ROUNDING) return;
  out.close++;
  if (!c.tie) out.closeNotTied.push(at);
  else
    out.example ??= {
      at,
      cards: c.plates.map((p) => `${p.name} ${(p.score as number).toFixed(2)}`).join(', '),
      call: `${c.call} or ${c.plates[c.tie - 1].name}`,
    };
}

function logReplay(): LogReplay {
  const out: LogReplay = { logs: 0, drafts: 0, withOdds: 0, takeBelowExpected: [], close: 0, closeNotTied: [], example: null };
  for (const f of readdirSync(LOGS).sort()) {
    if (!/^console-.*\.log$/.test(f)) continue;
    out.logs++;
    for (const l of parseLog(readFileSync(join(LOGS, f), 'utf8'))) {
      if (l.kind !== 'draft' || !l.value || !Array.isArray(l.value.cards)) continue;
      const c = replayCall(loggedReads(l.value));
      if (c && c.plates.every((p) => p.box !== null && p.score !== null)) noteDraft(out, `${f} draft ${l.value.draft}`, c);
    }
  }
  return out;
}

async function afterCalls(r: Rows, g: GameFacts): Promise<(Packed | null)[]> {
  const n = workerCount();
  if (n) return fromWorkers<Packed>(fileURLToPath(import.meta.url), n, r.rows.length);
  return r.rows.map((row) => {
    const reads = readsOf(row, g);
    return reads ? packedOf(replayCall(reads), row) : null;
  });
}

async function main(args: string[]): Promise<void> {
  const t = Date.now();
  const full = fullData();
  const g = gameFactsOf(full);
  const r = proofRows(g);
  if (args[0] === '--reads') {
    writeFileSync(args[1], JSON.stringify({ hash: r.hash, reads: r.rows.map((row) => readsOf(row, g)) }));
    console.log(`${r.rows.length} sets written to ${args[1]}`);
    return;
  }
  const before = JSON.parse(readFileSync(BEFORE, 'utf8')) as Before;
  if (before.hash !== r.hash || before.calls.length !== r.rows.length)
    throw new Error(`${BEFORE} holds ${before.calls.length} sets of another reading of the replays: make it again (Code-Notes, scripts/train/calls-proof.ts)`);
  const sets = proofSets(r.rows, full);
  const after = await afterCalls(r, g);
  const tested = sets.map((_, i) => i).filter((i) => r.windows[i] !== 'New Test');
  const picks = sampleOf(
    tested.filter((i) => sets[i].rerolls > 0),
    REROLL_SETS,
    SAMPLE_SEED,
  );
  const kept = tested.filter((i) => sets[i].kept >= 0);
  const at = (xs: (Packed | null)[]): (Packed | null)[] => kept.map((i) => xs[i]);
  const proof: Proof = {
    made: etStamp(new Date()),
    tie: TIE_MARGIN,
    beforeCode: before.code,
    facts: (JSON.parse(readFileSync(FIT_TABLE, 'utf8')) as Partial<FitFile>).facts ?? null,
    windows: windowRates(r, sets, before.calls, after),
    calibration: {
      before: calibration(
        kept.map((i) => sets[i]),
        at(before.calls),
      ),
      after: calibration(
        kept.map((i) => sets[i]),
        at(after),
      ),
    },
    rerolls: { before: rerollAgreement(sets, before.calls, picks), after: rerollAgreement(sets, after, picks) },
    logged: loggedDrafts(before.logged),
    replay: logReplay(),
  };
  const { text, failed } = proofText(proof);
  mkdirSync(join(ROOT, 'report'), { recursive: true });
  writeFileSync(OUT, text);
  console.log(`${OUT} written in ${Math.round((Date.now() - t) / 1000)} s from ${r.rows.length} replay sets and ${proof.logged.length} logged drafts`);
  for (const f of failed) console.log(`not met: ${f}`);
  process.exit(failed.length ? 1 : 0);
}

async function workPart(at: { part: number; of: number }): Promise<void> {
  const g = gameFactsOf(fullData());
  const { rows } = proofRows(g);
  await servePart(at, rows.length, (i) => {
    const reads = readsOf(rows[i], g);
    return reads ? packedOf(replayCall(reads), rows[i]) : null;
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const at = partOf(process.argv.slice(2));
  (at ? workPart(at) : main(process.argv.slice(2))).catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
