import type { PipState } from '../core/pip-plan.ts';
import type { Call } from '../core/types.ts';

export interface Imbue {
  item: string;
  bar: number;
  ability: string;
}
export interface Shown {
  key: string;
  revealed: boolean[];
  sig: string;
  reads: string;
  call: Call | null;
  line: string;
  n: number;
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
  tipBefore: string;
}
export interface PipDraft {
  hero: number;
  round: number;
  n: number;
}

export const state = {
  draft: {
    n: 0,
    shown: null as Shown | null,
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
    walk: { walked: 0, roots: 0, slots: 0, outside: 0, ms: 0, slices: 0 },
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
    openedBy: '',
    perf: { steps: 0, sum: 0, max: 0, slow: 0, hidden: 0, hiddenMs: 0, hiddenFrom: 0, hiddenWall: 0, wait: 0 },
    perfRound: null as string | null,
  },
};
