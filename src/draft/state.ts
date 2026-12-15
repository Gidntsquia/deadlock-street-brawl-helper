// What the draft script remembers between ticks, in one object the modules share. A reload of the script starts it
// afresh; what must outlive a reload is kept in attributes on the HUD's root (hud.ts).
import type { PipState } from './pips.ts';
import type { SlotRead } from './slots.ts';
import type { Call } from './types.ts';

export interface Imbue {
  item: string;
  bar: number;
  ability: string;
}
/** The call on screen and everything it was worked out on (`sig`). */
export interface Shown {
  key: string;
  /** Per card: its reveal has ended and its plate is up. */
  revealed: boolean[];
  sig: string;
  call: Call | null;
  line: string;
  n: number;
  imbue: (Imbue | null)[];
  owned: number[];
}
/** A marked pill: the game's pill restyled (`style`), or one of the mod's pills drawn over its place (`overlay`). */
export interface PipMark {
  ability: number;
  tier: number;
  how: 'style' | 'overlay';
  box: Panel | null;
  label: Panel | null;
  over: Panel | null;
  anchor: Panel | null;
  /** The game's "can buy" classes last seen on the pill. */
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
    /** The three card names last seen, `|`-joined; '' while not all three are named. */
    lastKey: '',
    keyAt: 0,
    keyTicks: 0,
    /** Per card, when it landed (the game keeps `reveal` on a card for about 300 ms only); 0 while it is away. */
    revealOn: [0, 0, 0],
    revealAt: 0,
    /** A card of this set was seen away: the set is being dealt and its plates come as its cards land. */
    sawAway: false,
    /** The set a pick or a dismiss was seen on: never advised again. */
    spentKey: '',
    /** Per card: already picked or dismissed when its names appeared. */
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
    /** 1 to 3 a card's plate, 4 the re-roll plate, 0 none. */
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
    /** The draft whose points are still owed: its marks follow the pills after the draft panel closes. */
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
