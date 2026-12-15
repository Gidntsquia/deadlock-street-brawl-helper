import type { PipState } from './pips.ts';
import type { SlotRead } from './slots.ts';
import type { Call } from './types.ts';

export interface Imbue {
  item: string;
  bar: number;
  ability: string;
}
export interface Shown {
  key: string;
  revealed: boolean[];
  sig: string;
  call: Call | null;
  line: string;
  n: number;
  imbue: (Imbue | null)[];
  owned: number[];
}
export interface PipMark {
  ability: number;
  tier: number;
  how: 'style' | 'overlay';
  box: Panel | null;
  label: Panel | null;
  over: Panel | null;
  anchor: Panel | null;
  cls?: string;
}
interface Ask {
  key: string;
  slot: number;
  n: number;
  idx: number;
  img: Panel;
  at: number;
  sent: boolean;
}
interface PipDraft {
  hero: number;
  round: number;
  n: number;
}

export const state = {
  draft: {
    n: 0,
    shown: null as Shown | null,
    lastKey: '',
    keyAt: 0,
    keyTicks: 0,
    revealOn: [0, 0, 0],
    revealAt: 0,
    sawAway: false,
    spentKey: '',
    stale: [false, false, false],
    loggedPick: '',
    lastSlotLog: '',
    resumeChecked: false,
    warmHero: 0,
    slots: [] as SlotRead[],
    slotsAt: 0,
    plateLogAt: 0,
  },
  tip: {
    hovered: 0,
    via: '',
    width: 300,
  },
  ask: {
    now: null as Ask | null,
    next: 0,
  },
  pips: {
    marks: [] as PipMark[],
    round: '',
    slots: [] as (Panel | null)[],
    walked: false,
    walk: { walked: 0, roots: 0, slots: 0, outside: 0, ms: 0 },
    last: null as PipState[] | null,
    sig: '',
    job: null as PipDraft | null,
    due: null as (PipDraft & { at: number }) | null,
    retry: null as (PipDraft & { due: number[]; k: number }) | null,
    readAt: 0,
  },
  tick: {
    busy: false,
    wasHidden: false,
    cardState: ['', '', ''],
    cardLines: 0,
    perf: { steps: 0, sum: 0, max: 0, slow: 0, hidden: 0, hiddenMs: 0, hiddenFrom: 0, hiddenWall: 0 },
    perfRound: null as string | null,
  },
};
