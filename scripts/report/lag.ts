import type { Line } from './log.ts';

export interface LagMatch {
  at: string;
  version: string;
  fresh: number[];
  redraws: number[];
  wall: number[];
  maxMs: number;
  over8ms: number;
  waitTicks: number | null;
  walkMs: number | null;
  walkSlices: number | null;
  byEvent: number;
}
const BEFORE =
  '| 0.5.20 baseline, calls with a re-roll left, three logged rounds | 784.5 / 1,179 | 725 | not logged | 226, 794, 873 | 1 + 8 + 8 = 17 | not logged | 724 ms in 1 slice | not logged |';

const num = (value: unknown): number | null => (typeof value === 'number' && isFinite(value) ? value : null);
function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
const shown = (value: number | null): string => (value === null ? 'none' : value.toLocaleString('en-US', { maximumFractionDigits: 1 }));
const midAndMax = (values: number[]): string => (values.length ? `${shown(median(values))} / ${shown(Math.max(...values))}` : 'none');

function takeDraft(match: LagMatch, value: Record<string, unknown>): void {
  const engine = num(value.engineMs);
  if (engine !== null) (value.redraw ? match.redraws : match.fresh).push(engine);
  const wall = num(value.wallMs);
  if (wall !== null) match.wall.push(wall);
  if (!value.redraw && typeof value.openedBy === 'string' && value.openedBy !== 'load') match.byEvent++;
}
function takePerf(match: LagMatch, value: Record<string, unknown>): void {
  match.maxMs = Math.max(match.maxMs, num(value.maxMs) ?? 0);
  match.over8ms += num(value.over8ms) ?? 0;
  const wait = num(value.waitTicks);
  if (wait !== null) match.waitTicks = (match.waitTicks ?? 0) + wait;
}
function takePips(match: LagMatch, value: Record<string, unknown>): void {
  const walk = value.walk && typeof value.walk === 'object' ? (value.walk as Record<string, unknown>) : {};
  const ms = num(walk.ms);
  if (ms === null || (num(walk.walked) ?? 0) === 0 || ms <= (match.walkMs ?? -1)) return;
  match.walkMs = ms;
  match.walkSlices = num(value.slices);
}

export function lagMatches(lines: Line[]): LagMatch[] {
  const out: LagMatch[] = [];
  let match: LagMatch | null = null;
  let version = '';
  for (const line of lines) {
    const value = line.value as Record<string, unknown> | null;
    const opens = line.kind === 'draft' && !value?.redraw && value?.round === 1 && value?.choice === 1;
    if (line.kind === 'start') version = typeof value?.version === 'string' ? value.version : '';
    if (line.kind === 'start' || !match || (opens && match.fresh.length + match.redraws.length > 0)) {
      match = { at: line.at, version, fresh: [], redraws: [], wall: [], maxMs: 0, over8ms: 0, waitTicks: null, walkMs: null, walkSlices: null, byEvent: 0 };
      out.push(match);
    }
    if (!value) continue;
    if (line.kind === 'draft') takeDraft(match, value);
    else if (line.kind === 'perf') takePerf(match, value);
    else if (line.kind === 'pips') takePips(match, value);
  }
  return out.filter((one) => one.fresh.length + one.redraws.length > 0);
}

export function lagMd(matches: LagMatch[]): string[] {
  const out = [
    '',
    '## Lag',
    '',
    'One row a match: a match starts where the mod loads or a first draft of round 1 is logged. Times are ms. `engineMs` is the work of one call summed over its slices, `wallMs` the time from the start of a call to its plates.',
    '',
    '| Match | New sets: engineMs median / max | Redraws: engineMs median | wallMs median | Largest maxMs | over8ms sum | waitTicks per draft | Pill walk | Opened by an event |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const match of matches) {
    const sets = match.fresh.length;
    const wait = match.waitTicks === null ? 'not logged' : sets ? shown(match.waitTicks / sets) : 'no new set';
    const walk = match.walkMs === null ? 'none' : `${shown(match.walkMs)} ms${match.walkSlices === null ? '' : ` in ${match.walkSlices} slices`}`;
    out.push(
      `| ${[
        `${match.version || 'version not logged'} at ${match.at || 'time not logged'}`,
        midAndMax(match.fresh),
        shown(median(match.redraws)),
        match.wall.length ? shown(median(match.wall)) : 'not logged',
        match.maxMs,
        match.over8ms,
        wait,
        walk,
        `${match.byEvent} of ${sets} drafts`,
      ].join(' | ')} |`,
    );
  }
  out.push(BEFORE, '');
  return out;
}
