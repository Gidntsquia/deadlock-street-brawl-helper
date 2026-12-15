// The mod's log lines as the report reads them: `SBH <kind> n/m: <json>` lines of the game's console.log.
import type { Reads } from '../src/draft/types.ts';

/** One logged JSON object. Which fields are present depends on the line's kind; only the ones the scripts read are named. */
export interface LogValue {
  version?: string;
  draft: number;
  redraw?: boolean;
  hero: number;
  enemies?: number[];
  cards?: Reads['cards'];
  round: number;
  choice: number;
  rerolls?: number | null;
  owned?: number[];
  ownedEnhanced?: number[];
  seq?: unknown;
  call?: string;
  tie?: unknown;
  scores?: (number | null)[];
  ms?: unknown;
  revealMs?: unknown;
  name?: string;
  slot: number;
  enhanced?: boolean;
  cls?: string;
  type?: unknown;
  tier?: unknown;
  route?: string;
  candidates?: string[];
  plate?: unknown;
  outlined?: unknown[];
  item?: string;
  bar?: number;
  /** An ability line's bar number, an imbue line's ability name. */
  ability?: number | string;
  level?: number;
  picker?: boolean;
  plan?: unknown;
  state?: string;
  where?: { pip?: string; cls?: string }[];
  want?: unknown[];
  retry?: unknown;
  buyable?: string[];
  bought?: string[];
  marked?: boolean;
  hiddenTicks?: number;
  hiddenMs?: number;
  hiddenS?: number;
  steps?: number;
  avgMs?: number;
}

export interface Line {
  kind: string;
  /** Clock text of the log line (`12/07 11:27:01`), '' when the line has none. */
  at: string;
  /** The line's JSON object, null when it did not parse or was no object (a chunk missing). */
  value: LogValue | null;
  /** The line as one diagnostic text: its JSON, or a note when it did not parse. */
  text: string;
  /** What an `error` line says, as text. */
  errorText: string;
}

interface Open {
  kind: string;
  at: string;
  of: number;
  parts: string[];
}

function finish(open: Open): Line {
  const joined = open.parts.join('');
  let parsed: unknown = null;
  let errorText = joined;
  try {
    parsed = JSON.parse(joined);
    errorText = String(parsed);
  } catch {
    parsed = null;
  }
  const value = parsed !== null && typeof parsed === 'object' ? (parsed as LogValue) : null;
  return {
    kind: open.kind,
    at: open.at,
    value,
    text: parsed === null ? 'line did not parse' : JSON.stringify(parsed),
    errorText: open.kind === 'error' ? errorText : '',
  };
}

/** The mod's lines, long values joined back from their chunks. */
export function parseLog(text: string): Line[] {
  const out: Line[] = [];
  let open: Open | null = null;
  const close = (): void => {
    if (open) out.push(finish(open));
    open = null;
  };
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = /SBH (\S+) (\d+)\/(\d+): (.*)$/.exec(raw);
    if (!m) continue;
    const at = /^(\d\d\/\d\d \d\d:\d\d:\d\d)/.exec(raw)?.[1] ?? '';
    if (m[2] === '1') {
      close();
      open = { kind: m[1], at, of: Number(m[3]), parts: [m[4]] };
    } else if (open && open.kind === m[1]) open.parts.push(m[4]);
    if (open && open.parts.length >= open.of) close();
  }
  close();
  return out;
}
