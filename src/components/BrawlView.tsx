import { TimingTracker } from '../brawl/setTiming';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { emptyStable, stabilise, type StableState } from '../brawl/stabilise';
import { createPortal } from 'react-dom';
import type { Ability, Hero, Item } from '../types';
import { j, img } from '../data/load';
import {
  adviseDraft,
  enemiesFrom,
  roundTiers,
  topItemsByTier,
  type BrawlAnalytics,
  type BrawlConfig,
  type BrawlInput,
  type CardRead,
  type IconIndex,
  type Offer,
  type RankedOffer,
  type RerollAdvice,
  brawlAbilityOrder,
  abilityStepIndex,
  abilityPanelFor,
  evidenceLine,
  standardCustom,
  ABILITY_KEYS,
  type CustomOrder,
  initialTip,
  stepTip,
  shopProbeRect,
  draftRegions,
  BRAWL_LAYOUT,
  REROLL_SEARCH,
  findRerollButton,
  TIP_MS,
  type AbilityPanelData,
  type TipState,
} from '../brawl';
import { createPerf } from '../perf';
import type { FrameRegion, WorkerIn, WorkerOut } from '../brawl/worker';
import type { TrackOut, TrackSummary } from '../brawl/tracker';
import {
  BLANK_OVERLAY,
  bonusesFromAdvice,
  drawReads,
  gradesFromAdvice,
  scoresFromAdvice,
  type OverlayAdvice,
  type OverlayState,
} from '../brawl/draw';
import { FirstRun } from './FirstRun';
import { SessionReport } from './SessionReport';
import { PROBLEM_TEXT, statusFor, type Env, type Problem } from '../brawl/problems';
import { breakdownRows } from '../brawl/breakdown';
import { HeroTracker } from '../brawl/heroChoice';
import { DraftLog } from '../brawl/draftLog';
import { pickFrom } from '../brawl/sessionStats';
import type { DraftRecord, RegionShot } from '../../electron/sessionStore';
import { unknownCeiling } from '../brawl/engine';
import { itemTiers, type BrawlTierListData } from '../brawl/tierlist';
import { AbilityPanel } from './AbilityPanel';
import { AbilityOrderEditor } from './AbilityOrderEditor';
import { AdvicePanel } from './AdvicePanel';
import { ItemTile } from './ItemTile';
import { log } from '../log';
import { ReaderDownError, setReaderDown, setTextReader, readHeroName } from '../brawl/ocr';
import { usePersisted, isNumber, isNumberArray } from '../hooks/usePersisted';
import { TestVideoControls } from './TestVideoControls';
import type { TestVideo } from '../brawl/testVideo';

const FRAME_WAIT_MS = 150; // longest wait for a new video frame before copying anyway
const CAPTURE_MS = 0; // pause between draft frames (the page now waits for a new video frame instead); the worker paces the loop (see worker.ts) so it keeps running while the tab is hidden
// Capture frame rate: the draft screen needs a look a few times a second, everything else barely at all.
// Switched on the fly with track.applyConstraints so a game window nobody is drafting in costs almost nothing.
const DRAFT_FPS = 15;
// Dev only (a production build records nothing): timing summaries every 10 s, see src/perf.ts.
const perf = createPerf(import.meta.env.DEV, 'brawl-view');
const WAITING_STATUS = 'waiting for the draft screen';
const NO_DRAFT_STATUS = 'No draft found';
const DETECT_MISSES = 3; // non-draft results in a row before Detect now says "No draft found" (the first frame is often blank)
const DETECT_TIMEOUT_MS = 4000; // a try that gets no frame at all in this long counts as failed
const CAPTURE_IDLE_MS = 4000; // no draft screen or tip for this long: stop capturing (real game only)
/** One loading screen sends its name box for up to 30 s: a read this long after the last warm-up is a new screen. */
const LOADING_WARM_GAP_MS = 45_000;
const IDLE_FPS = 4;
const SLOW_DRAFT_FPS = 8; // when the worker reports slow reads
const PREVIEW_MS = 200; // the debug preview redraws at most 5 times a second
const ENEMY_SLOTS = 4;
const isElectron = typeof window !== 'undefined' && !!window.brawlAPI;
/** Status line while the name reader (Windows OCR helper in main) is not running: cards show `?`, the hero falls back. */
export const READER_DOWN_TEXT = 'Name reader not running';
// The page's own reads (the loading screen's hero name) go to main's name reader too; the worker relays through here.
if (isElectron)
  setTextReader(async (img) => {
    const r = await window.brawlAPI!.readText(img.width, img.height, img.data);
    if (r.error) throw new ReaderDownError(r.error);
    return { text: r.text, ms: r.ms };
  });

interface Props {
  hero: Hero;
  heroes: Hero[];
  items: Item[];
  abilities: Ability[];
  onHero: (id: number, source?: 'detected' | 'manual') => void;
  /** The hero in use is a guess from the scoreboard portraits (no loading-screen name this match): the hero tag says so. */
  onGuessed?: (guessed: boolean) => void;
  /** The user picked the hero by hand: the scoreboard read does not override it. */
  pinned?: boolean;
  /** The hidden Debug panel (Ctrl+Shift+D) is open: shows the manual controls and the full advice list. */
  debug?: boolean;
}

/** Street Brawl draft advisor: the three cards on screen (read from a screen capture or typed in), ranked for this hero. */
/** Per-slot reads, re-rolls, resyncs and pick source for a draft, from the state machine's closed sets. */
function trackFieldsFor(t: TrackSummary | null, round: number, choice: number) {
  if (!t) return {};
  const sets = t.closed.filter((c) => c.round === round && c.choice === choice);
  const last = [...sets].reverse().find((c) => !c.rerolled) ?? sets[sets.length - 1];
  return {
    reads: last?.reads,
    rerolls: sets.filter((c) => c.rerolled).length,
    resyncs: t.resyncs,
    pickSource: last?.pickSource ?? null,
  };
}

/** How long `Resynced to round N choice M` stays in the status line. */
const RESYNC_NOTE_MS = 5000;
/** How long the overlay shows `Hero guessed: <name>` on the first draft of a guessed match. */
export const HERO_NOTE_MS = 5000;
export const heroGuessText = (name: string) => `Hero guessed from portraits: ${name}. Pick the hero to correct.`;
export const heroNoteText = (name: string) => `Hero guessed: ${name}`;

export function BrawlView({
  hero,
  heroes,
  items,
  abilities,
  onHero,
  onGuessed,
  pinned = false,
  debug: debugProp = false,
}: Props) {
  const debug = __DEV_TOOLS__ && debugProp; // a plain production build has no debug panel
  const [loaded, setLoaded] = useState<{ heroId: number; analytics: BrawlAnalytics } | null>(null);
  const [config, setConfig] = useState<BrawlConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = usePersisted('round', isNumber, 1);
  const [choice, setChoice] = useState(1);
  const [rerollUsed, setRerollUsed] = useState(false); // the state machine saw a re-roll this round: none is advised again until the next round
  const trackRef = useRef<TrackSummary | null>(null);
  const seenStatusSeqRef = useRef(0);
  const resyncNoteRef = useRef<{ text: string; until: number } | null>(null);
  const [resyncText, setResyncText] = useState<string | null>(null);
  const resyncTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [rerollsLeft, setRerollsLeft] = useState<number | null>(null); // null: this set's "N Re-Roll Remaining" caption is not read
  const rerollsLeftRef = useRef<number | null>(null);
  const isEnemies = (v: unknown): v is number[] => isNumberArray(v) && v.length === ENEMY_SLOTS;
  const isCustomOrders = (v: unknown): v is Record<string, CustomOrder> =>
    !!v && typeof v === 'object' && Object.values(v).every((o) => isNumberArray(o) && o.length === 12);
  const [enemies, setEnemies] = usePersisted('enemies', isEnemies, Array(ENEMY_SLOTS).fill(0));
  const [customOrders, setCustomOrders] = usePersisted<Record<string, CustomOrder>>('customOrders', isCustomOrders, {});
  const [owned, setOwned] = useState<number[]>([]);
  const [cards, setCards] = useState<Offer[]>([]);
  /** Cards of the accepted set the fallback could not read (shown as grey `?` plates, never ranked). */
  const [unsure, setUnsure] = useState(0);
  /** No sure hero read this match and none kept: the window's own hero is used and the panel stays away. */
  const [heroNotRead, setHeroNotRead] = useState(false);
  const heroNotReadRef = useRef(false);
  // Which hero the advice uses, per match (heroChoice.ts): hand pick > loading-screen name > scoreboard portrait.
  const heroTrackerRef = useRef(new HeroTracker());
  const loadingWarmAtRef = useRef(-Infinity);
  /** The hero comes from the portraits only this match: status line, hero tag and a 5 s overlay note say so. */
  const [heroGuessed, setHeroGuessed] = useState(false);
  const heroGuessedRef = useRef(false);
  /** The overlay's `Hero guessed: <name>` line, shown for `HERO_NOTE_MS` on the first draft of a guessed match. */
  const heroNoteRef = useRef<string | null>(null);
  const heroNoteTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onGuessedRef = useRef(onGuessed);
  onGuessedRef.current = onGuessed;
  /** Sets the guess sign; `noteName` (first draft of a guessed match) also starts the overlay's 5 s note. */
  const setGuessed = (guessed: boolean, noteName: string | null = null) => {
    if (guessed !== heroGuessedRef.current) {
      heroGuessedRef.current = guessed;
      setHeroGuessed(guessed);
      onGuessedRef.current?.(guessed);
      if (guessed) log('brawl-view', 'info', 'hero.guessed', { name: noteName });
    }
    const note = guessed && noteName ? heroNoteText(noteName) : guessed ? heroNoteRef.current : null;
    if (note === heroNoteRef.current) return;
    clearTimeout(heroNoteTimer.current);
    heroNoteRef.current = note;
    if (note && noteName)
      heroNoteTimer.current = setTimeout(() => {
        heroNoteRef.current = null;
        pushOverlayRef.current();
      }, HERO_NOTE_MS);
    pushOverlayRef.current();
  };
  const pushOverlayRef = useRef<() => void>(() => {});
  // A hand pick ends the guess at once.
  useEffect(() => {
    if (pinned) setGuessed(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setGuessed only touches refs and state setters
  }, [pinned]);
  /** The overlay state of the set on screen, held unchanged until that set is no longer live. */
  const frozenRef = useRef<{ key: string; state: OverlayState } | null>(null);
  /** Where each set's time went (test-mode video logs it); fed by the frame loop, the OCR relay and the results. */
  const timingRef = useRef(new TimingTracker());
  // Debug-mode recording: the page keeps the log of the draft on screen and hands crops and the record to main.
  const debugRef = useRef(debug);
  const draftLogRef = useRef(new DraftLog());
  const heroUsedRef = useRef<DraftRecord['hero']>({ id: 0, source: 'none' });
  const shownRef = useRef<DraftRecord['shown']>({ plates: [], takeId: null, reroll: false });
  useEffect(() => {
    debugRef.current = debug;
    window.brawlAPI?.setDebugState?.(debug);
  }, [debug]);
  const [capture, setCapture] = useState<'off' | 'starting' | 'on'>('off');
  const captureStateRef = useRef<'off' | 'starting' | 'on'>('off');
  captureStateRef.current = capture;
  const [status, setStatus] = useState('');
  // Debounced "the item draft screen is up" and the ability tip that follows its closing (see abilityPanelTimer.ts).
  // The overlay draws nothing unless one of them is set.
  const [draftOpen, setDraftOpen] = useState(false);
  const [tip, setTip] = useState<AbilityPanelData | null>(null);
  // Electron only: main.ts denied the last capture attempt (Deadlock isn't open). Blocks the auto-start
  // effect from retrying on every rect tick; cleared once the game window actually appears.
  const [denied, setDenied] = useState(false);
  const [pip, setPip] = useState<Window | null>(null);
  // Electron: Deadlock's window is on screen (from the game-rect feed); the person pressed Stop (blocks auto-start
  // until they press Start); a platform warning from main; a draft screen has been seen this session (hides the how-to).
  const [gameFound, setGameFound] = useState(false);
  const [, setManualStop] = useState(false);
  const manualStopRef = useRef(false);
  const [platformWarning, setPlatformWarning] = useState<string | null>(null);
  const [, setDraftSeen] = useState(false);
  const [, setF8InUse] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  // The name reader's state from main: 'failed' shows READER_DOWN_TEXT and turns every name read off.
  const [readerFailed, setReaderFailed] = useState(!isElectron);
  const readerFailedRef = useRef(!isElectron);
  const [env, setEnv] = useState<Env | null>(null);
  const [firstRunDone, setFirstRunDone] = usePersisted<boolean>(
    'firstRunDone',
    (v): v is boolean => typeof v === 'boolean',
    false,
  );
  const [firstRunOpen, setFirstRunOpen] = useState(false);
  // A running Detect now try: pressed-at time; the first frame result decides hit or miss.
  const detectMissesRef = useRef(0);
  const lastReadSigRef = useRef('');
  const framesSinceLogRef = useRef(0); // frames read since the last draft.read line
  const fullCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const detectRef = useRef<{ at: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const [took_, setTook] = useState<string>('');
  const workerRef = useRef<Worker | null>(null);
  const coveredRef = useRef<number[]>([]);
  const workerStartedRef = useRef(false); // the worker has been sent 'init' (capture loop running or resettable)
  const workerIndexRef = useRef<IconIndex | null>(null);
  const workerTiers = () => {
    const tiers: Record<number, number> = {};
    for (const i of items) tiers[i.id] = i.item_tier;
    return tiers;
  };
  const workerNames = () => {
    const names: Record<number, string> = {};
    for (const i of items) names[i.id] = i.name;
    return names;
  };
  /** Creates the recogniser worker and has it decode the icon index and warm its readers. Called when the app
   *  opens (so the first draft frame is not the one that pays for it) and again from startCapture if needed. */
  const makeWorker = async (): Promise<Worker | null> => {
    if (workerRef.current) return workerRef.current;
    workerIndexRef.current ??= await j<IconIndex>('brawl-icons.json');
    if (workerRef.current) return workerRef.current;
    const w = new Worker(new URL('../brawl/worker.ts', import.meta.url), { type: 'module' });
    // Text crops from the worker go to main's name reader and the answer goes back (a listener of its own: the frame
    // loop's listener exists only while capture is on, a read can land after it).
    w.addEventListener('message', (ev: MessageEvent<WorkerOut>) => {
      const m = ev.data;
      if (m.type !== 'ocr') return;
      const got = performance.now();
      const reply = (r: { text: string; ms: number; error?: string; mainMs?: number }) => {
        const now = performance.now();
        const hops = {
          toPage: Math.round(performance.timeOrigin + got - m.sentWall),
          ipc: Math.round(now - got),
          main: r.mainMs ?? 0,
          helper: Math.round(r.ms),
          replyWall: performance.timeOrigin + now,
        };
        w.postMessage({ type: 'ocrResult', id: m.id, text: r.text, ms: r.ms, error: r.error, hops } satisfies WorkerIn);
      };
      if (!isElectron) return reply({ text: '', ms: 0, error: 'reader-down' });
      window.brawlAPI!.readText(m.width, m.height, m.data).then(
        (r) => reply(r),
        (e: Error) => reply({ text: '', ms: 0, error: e.message }),
      );
    });
    w.postMessage({ type: 'readerState', down: readerFailedRef.current } satisfies WorkerIn);
    // Reads then go straight to main over a port of their own (see CHANNELS.ocrPort); the relay above stays for the
    // moment before the port lands.
    if (isElectron && typeof window.brawlAPI!.requestOcrPort === 'function') {
      const onPort = (ev: MessageEvent) => {
        if (ev.source !== window || !(ev.data as { brawlOcrPort?: boolean } | null)?.brawlOcrPort || !ev.ports[0])
          return;
        window.removeEventListener('message', onPort);
        w.postMessage({ type: 'ocrPort' } satisfies WorkerIn, [ev.ports[0]]);
      };
      window.addEventListener('message', onPort);
      window.brawlAPI!.requestOcrPort();
    }
    w.postMessage({
      type: 'warm',
      index: workerIndexRef.current,
      tiers: workerTiers(),
      names: workerNames(),
    } satisfies WorkerIn);
    workerRef.current = w;
    return w;
  };
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  // Set by the capture-denied IPC handler below, reset at the start of every startCapture() attempt.
  // main.ts sends this IPC synchronously before getDisplayMedia's promise rejects (see
  // BrawlView.electron.test.tsx's mock), so by the time the catch block below runs it reliably reflects
  // whether *this* attempt was actually denied by main.ts, rather than guessing from the rejection's
  // name/message (which Electron could change without warning).
  const deniedIpcRef = useRef(false);
  // Bumped by every startCapture()/stopCapture() call so a stale, still-in-flight attempt (e.g. the mount-time
  // real getDisplayMedia() call, which can take a while to be denied) can't clobber a newer one's state once it
  // finally settles.
  const captureGenRef = useRef(0);
  const offeredRef = useRef<Set<number>>(new Set()); // every card offered this game: settles inventory reads
  const ownedRef = useRef<number[]>([]);
  const gainedRef = useRef<number[]>([]); // items new in the owned list, not yet matched to a recorded draft
  const unpickedRef = useRef<number[] | null>(null); // cards of the last recorded draft while its pick is unread
  const cardsRef = useRef<Offer[]>([]);
  const prevCardsRef = useRef<Offer[]>([]); // the set on screen before the current one: the pick shows up in the grid after the screen has moved on
  const stableRef = useRef<StableState>(emptyStable());
  const readsRef = useRef<CardRead[]>([]); // latest card positions on screen, for the preview highlight
  const acceptedKeyRef = useRef(''); // last accepted card-set key, to discard a stale async 'rerolls' OCR result
  const rankedRef = useRef<RankedOffer[]>([]);
  const rerollRef = useRef<RerollAdvice | null>(null);
  const overlayAdviceRef = useRef<OverlayAdvice | null>(null);
  // Tier-list letter per item (S/A/B/C), shown in the badge on each plate.
  const [tierData, setTierData] = useState<BrawlTierListData | null>(null);
  useEffect(() => {
    j<BrawlTierListData>('analytics/brawl/tier-list.json')
      .then(setTierData)
      .catch((e) => log('brawl-view', 'warn', 'tierlist.load.fail', { message: String(e) }));
  }, []);
  const gradeById = useMemo(
    () => new Map(tierData ? itemTiers(tierData, items).map((r) => [r.subject.id, r.grade as string]) : []),
    [tierData, items],
  );
  const previewRef = useRef<HTMLCanvasElement | null>(null);
  const roundRef = useRef(round);
  const choiceRef = useRef(choice);
  const tipStateRef = useRef<TipState<AbilityPanelData>>(initialTip());
  const abilityTargetRef = useRef<AbilityPanelData | null>(null);
  const draftRef = useRef(false);
  const tipRef = useRef<AbilityPanelData | null>(null);
  const frameDimsRef = useRef({ w: 0, h: 0 });
  const rerollRectRef = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const rerollCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastOverlayJsonRef = useRef('');
  useEffect(() => {
    roundRef.current = round;
  }, [round]);
  useEffect(() => {
    choiceRef.current = choice;
  }, [choice]);
  useEffect(() => {
    ownedRef.current = owned;
  }, [owned]);
  useEffect(() => {
    cardsRef.current = cards;
  }, [cards]);

  useEffect(() => {
    j<BrawlConfig>('brawl-config.json')
      .then(setConfig)
      .catch((e) => setError(String(e)));
  }, []);
  useEffect(() => {
    j<BrawlAnalytics>(`analytics/brawl/${hero.id}.json`)
      .then((a) => setLoaded({ heroId: hero.id, analytics: a }))
      .catch((e) => setError(String(e)));
  }, [hero.id]);
  // tagged with the hero it was fetched for, so switching hero shows the loader again instead of the old hero's numbers
  const baseAnalytics = loaded?.heroId === hero.id ? loaded.analytics : null;
  const analytics = baseAnalytics;
  // Re-rolls left as the engine gets it: 0 once the state machine saw this round's re-roll, null (no re-roll call) while
  // this set's caption is unread or the name reader is down. In a plain browser (cards entered by hand, no caption) the
  // round's allowance stands until the field is changed.
  const rerollCount: number | null = rerollUsed
    ? 0
    : isElectron
      ? readerFailed
        ? null
        : rerollsLeft
      : (rerollsLeft ?? config?.item_draft_rerolls_per_round[round - 1] ?? 1);
  const rerolls = rerollCount ?? 0;

  const input: BrawlInput | null = useMemo(
    () => (analytics && config ? { hero, abilities, items, analytics, config } : null),
    [hero, abilities, items, analytics, config],
  );
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const catalog = useMemo(
    () =>
      items
        .filter((i) => !i.disabled && i.item_tier >= 1 && !/^upgrade_|Disabled/.test(i.name))
        .sort((a, b) => a.item_tier - b.item_tier || a.name.localeCompare(b.name)),
    [items],
  );
  const enemyIds = useMemo(() => enemies.filter(Boolean), [enemies]);
  const heroId = hero.id;
  const abilityOrder = useMemo(() => (input ? brawlAbilityOrder(input) : null), [input]);
  const customOrder = customOrders[String(hero.id)] ?? null;
  const advice = useMemo(() => {
    // advise only once all 3 cards are read, or (fallback) the sure ones with the others shown as `?`
    if (!input || cards.length === 0 || cards.length + unsure < 3) return null;
    const sets: Offer[][] = [[], [], []];
    sets[choice - 1] = cards;
    const a = adviseDraft(input, { round, owned, enemies: enemyIds, sets, rerollsLeft: rerollCount });
    // no re-roll call on a set with an unread card; otherwise the engine's gain math alone decides
    return unsure ? { ...a, reroll: null } : a;
  }, [input, cards, unsure, round, owned, choice, enemyIds, rerollCount]);
  /** With an unread card the best sure card is only taken when it beats anything that card could be. */
  const takeOk = useMemo(() => {
    if (!unsure || !input || !advice) return true;
    const sets: Offer[][] = [[], [], []];
    sets[choice - 1] = cards;
    const top = advice.sets[choice - 1]?.[0]?.score ?? -Infinity;
    return top > unknownCeiling(input, { round, owned, enemies: enemyIds, sets }, choice - 1);
  }, [unsure, input, advice, cards, round, owned, choice, enemyIds]);
  const unsureRef = useRef(0);
  unsureRef.current = unsure;
  const takeOkRef = useRef(true);
  takeOkRef.current = takeOk;
  const ranked: RankedOffer[] = useMemo(() => advice?.sets[choice - 1] ?? [], [advice, choice]);
  useEffect(() => {
    rankedRef.current = ranked;
  }, [ranked]);
  const reroll = advice?.reroll && rerolls > 0 ? advice.reroll : null;
  useEffect(() => {
    rerollRef.current = reroll;
  }, [reroll]);
  // The state machine needs the card the overlay tells the player to take: if the pick cannot be read, it is assumed.
  const advisedId = reroll || !takeOk ? null : (ranked[0]?.item.id ?? null);
  useEffect(() => {
    workerRef.current?.postMessage({ type: 'advised', itemId: advisedId } satisfies WorkerIn);
  }, [advisedId]);
  const tiers = input ? roundTiers(input, round) : [];
  const topItems = useMemo(() => (input ? topItemsByTier(input) : []), [input]);
  const abilityStepNow = abilityStepIndex(round, choice);
  // The standard point allocation for this round, shown ~15 s after the draft closes (latched then).
  const setCustomOrder = (next: CustomOrder | null) =>
    setCustomOrders((all) => {
      const { [String(hero.id)]: _, ...rest } = all;
      return next ? { ...rest, [String(hero.id)]: next } : rest;
    });
  const abilityTarget = useMemo(
    () =>
      abilityOrder && input && !heroNotRead
        ? abilityPanelFor(abilityOrder, hero, input.abilities, round, customOrder)
        : null,
    [abilityOrder, input, hero, round, heroNotRead, customOrder],
  );
  useEffect(() => {
    abilityTargetRef.current = abilityTarget;
  }, [abilityTarget]);
  /** Sends the overlay what it may draw, only when that changed since the last send (the overlay is blank unless a
   *  draft screen is up or the tip is running). */
  const pushOverlay = () => {
    const api = window.brawlAPI;
    if (!api) return;
    const draft = draftRef.current,
      tipNow = tipRef.current;
    let state: OverlayState = BLANK_OVERLAY;
    if (draft || tipNow) {
      // A newly accepted set's reads arrive before React has ranked it: sending them now would draw them with the
      // previous set's scores and pick for a frame. Wait for the advice effect, which pushes again once it has run.
      // The same goes for a late ENHANCED mark on a card already ranked: the old ranking scored it plain, and the plates
      // freeze on the first state sent for a set key.
      const ranked = overlayAdviceRef.current?.ranked ?? [];
      const rankedAs = (o: Offer) => ranked.some((x) => x.itemId === o.itemId && x.enhanced === !!o.enhanced);
      const stale = readsRef.current.some((r) => r.present && !r.unsure && !ranked.some((x) => x.itemId === r.itemId));
      if (draft && (stale || !cardsRef.current.every(rankedAs))) return;
      const rerollNow = !!rerollRef.current;
      const plates = draft && readsRef.current.some((r) => r.present);
      state = {
        reads: draft ? readsRef.current : [],
        reading: draft && !plates,
        bestId: rerollNow || !takeOkRef.current ? null : (rankedRef.current[0]?.item.id ?? null),
        reroll: rerollNow && draft,
        rerollRect: rerollNow && draft ? rerollRectRef.current : null,
        frameW: frameDimsRef.current.w,
        frameH: frameDimsRef.current.h,
        advice: draft ? overlayAdviceRef.current : null,
        draft,
        panel: tipNow,
      };
    }
    // Plates, take mark and re-roll call are shown as one step and then held: nothing about them changes until the set
    // does (a hover, a late re-roll read or an owned-list update must not move them).
    if (state.draft && state.reads.some((r) => r.present)) {
      const f = frozenRef.current;
      if (f && f.key === acceptedKeyRef.current) state = { ...f.state, rerollRect: state.rerollRect, panel: null };
      else {
        const timing = timingRef.current.get(acceptedKeyRef.current);
        if (timing) state = { ...state, timing: { ...timing, sentWall: Date.now() } };
        frozenRef.current = { key: acceptedKeyRef.current, state };
        const score = (id: number) => state.advice?.ranked.find((x) => x.itemId === id)?.score ?? null;
        shownRef.current = {
          plates: state.reads
            .filter((r) => r.present)
            .map((r) => ({ itemId: r.unsure ? 0 : r.itemId, tier: r.tier, score: r.unsure ? null : score(r.itemId) })),
          takeId: state.bestId,
          reroll: state.reroll,
        };
      }
    } else frozenRef.current = null;
    if (state.draft && heroNoteRef.current) state = { ...state, heroNote: heroNoteRef.current };
    const json = JSON.stringify(state);
    if (json === lastOverlayJsonRef.current) return;
    lastOverlayJsonRef.current = json;
    api.sendOverlayState(state);
  };
  pushOverlayRef.current = pushOverlay;
  useEffect(() => {
    draftRef.current = draftOpen;
    tipRef.current = tip;
  }, [draftOpen, tip]);
  useEffect(() => {
    overlayAdviceRef.current = input
      ? {
          hero: hero.name,
          round,
          choice,
          reroll: reroll ? { expectedBest: reroll.expectedBest, currentBest: reroll.currentBest } : null,
          ranked: ranked.map((r) => ({
            itemId: r.item.id,
            name: r.item.name,
            score: r.score,
            enhanced: r.enhanced,
            usage: r.usage,
            winRate: r.winRate,
            grade: gradeById.get(r.item.id) ?? '-',
            enhancedBonus: r.enhancedBonus,
            rows: breakdownRows(r.parts, r.score, r.known, r.enhancedBonus, r.enhancedNote),
          })),
        }
      : null;
    draftRef.current = draftOpen;
    tipRef.current = tip;
    pushOverlay();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pushOverlay only reads refs
  }, [input, hero, round, choice, reroll, ranked, draftOpen, tip, gradeById]);

  /** Ends a Detect now try and logs `detect.manual` with the outcome. */
  function finishDetect(outcome: 'hit' | 'miss' | 'failed') {
    const d = detectRef.current;
    if (!d) return;
    clearTimeout(d.timer);
    detectRef.current = null;
    log('brawl-view', 'info', 'detect.manual', { outcome, ms: Math.round(performance.now() - d.at) });
  }
  /** F8 / the button / the tray: main has already turned capture on; the first frame result decides (see onMessage). */
  const runDetect = () => {
    log('brawl-view', 'info', 'detect.run', {
      ignored: !isElectron || !!detectRef.current,
      capture: captureStateRef.current,
      draft: !!draftRef.current,
      worker: !!workerRef.current,
    });
    if (!isElectron) return;
    // a new press restarts everything, even while an earlier try is still running
    if (detectRef.current) clearTimeout(detectRef.current.timer);
    detectRef.current = null;
    cardsRef.current = [];
    prevCardsRef.current = [];
    acceptedKeyRef.current = '';
    lastReadSigRef.current = '';
    setCards([]);
    setRerollsLeft(null);
    const at = performance.now();
    detectMissesRef.current = 0;
    detectRef.current = {
      at,
      timer: setTimeout(() => {
        finishDetect('failed');
        setStatus('capture failed: no frame received');
      }, DETECT_TIMEOUT_MS),
    };
    setStatus('Detecting…');
    workerRef.current?.postMessage({ type: 'forceResync' } satisfies WorkerIn); // F8 starts from the next frame's labels again
    setTimeout(() => {
      const fc = fullCanvasRef.current;
      if (fc && fc.width) window.brawlAPI?.saveDebugFrame?.(fc.toDataURL('image/png'));
    }, 1500);
    // throw every old read away and start a fresh capture + worker, whatever state capture was in
    manualStopRef.current = false;
    setManualStop(false);
    setDenied(false);
    if (captureStateRef.current !== 'off') stopCapture();
    void startCapture();
  };
  const runDetectRef = useRef(runDetect);
  runDetectRef.current = runDetect;

  const stopCapture = useCallback(() => {
    captureGenRef.current += 1;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    // The worker stays alive but silent (it only ever ticks in reply to a message) so the next draft does not pay for
    // a new worker and icon index; its OCR engines are freed 10 min after 'stop' unless capture starts again.
    workerRef.current?.postMessage({ type: 'stop' } satisfies WorkerIn);
    tipStateRef.current = initialTip();
    setDraftOpen(false);
    setTip(null);
    setCapture('off');
    setStatus('');
    log('brawl-view', 'info', 'capture.stop', { gen: captureGenRef.current });
  }, []);
  const hasDpip = () => 'documentPictureInPicture' in window;
  /** Always-on-top overlay in Chrome/Edge (Document Picture-in-Picture); a plain popup window elsewhere (Firefox has no
   *  always-on-top web window, so put the popup on a second monitor or use the phone display). Must run inside a click. */
  const openPip = useCallback(async () => {
    const dpip = (
      window as { documentPictureInPicture?: { requestWindow(o: { width: number; height: number }): Promise<Window> } }
    ).documentPictureInPicture;
    let w: Window;
    if (dpip) w = await dpip.requestWindow({ width: 460, height: 320 });
    else {
      const popup = window.open('', 'brawl-overlay', 'popup,width=460,height=320');
      if (!popup) {
        setStatus('the browser blocked the overlay window; allow pop-ups for this site');
        return;
      }
      w = popup;
      w.document.title = 'Brawl advice';
      setStatus(
        'overlay opened as a window (this browser has no always-on-top web window: put it on a second monitor)',
      );
    }
    for (const s of Array.from(document.styleSheets)) {
      try {
        const el = document.createElement('style');
        el.textContent = Array.from(s.cssRules)
          .map((r) => r.cssText)
          .join('\n');
        w.document.head.appendChild(el);
      } catch {
        /* cross-origin sheet */
      }
    }
    w.document.body.className = 'pip-body';
    w.addEventListener('pagehide', () => setPip(null));
    setPip(w);
    return w;
  }, []);
  /** One click: start the screen capture (needs the click's user activation) and then open the always-on-top overlay.
   */
  const startCapture = async () => {
    deniedIpcRef.current = false;
    const gen = ++captureGenRef.current;
    try {
      setCapture('starting');
      if (!detectRef.current) setStatus('loading icon index…');
      if (workerRef.current && workerStartedRef.current)
        workerRef.current.postMessage({ type: 'reset' } satisfies WorkerIn);
      else {
        const w = workerRef.current ?? (await makeWorker());
        if (!w || gen !== captureGenRef.current) return;
        w.postMessage({
          type: 'init',
          index: workerIndexRef.current!,
          tiers: workerTiers(),
          names: workerNames(),
          intervalMs: CAPTURE_MS,
        } satisfies WorkerIn);
        workerStartedRef.current = true;
      }
      // Logged before the call, unlike capture.start below, so a denied/failed attempt still leaves a
      // trace — the e2e harness's retry-loop checks count this line, not capture.start, since a denial
      // never reaches capture.start at all.
      log('brawl-view', 'info', 'capture.attempt');
      {
        // Start at the draft rate: capture is mostly started because the probe just saw the draft screen, and the
        // first non-draft result lowers it to IDLE_FPS (setFps in the frame loop).
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: DRAFT_FPS }, audio: false });
        if (gen !== captureGenRef.current) {
          // superseded while this real getDisplayMedia() request was pending -- drop it
          // instead of adopting a stream nothing asked for, and don't touch state a newer attempt now owns.
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        stream.getVideoTracks()[0].addEventListener('ended', stopCapture);
        const v = videoRef.current!;
        v.srcObject = stream;
        await v.play();
      }
      if (gen !== captureGenRef.current) return; // superseded during the await above
      setCapture('on');
      window.brawlAPI?.captureResult?.(true);
      if (!detectRef.current) setStatus('watching for the draft screen');
      log('brawl-view', 'info', 'capture.start', { at: Math.round(performance.now()) });
      // Electron already draws its own always-on-top overlay window (electron/main.ts); the in-page
      // Document-PiP overlay is only for the browser path.
      if (!isElectron && !pip && hasDpip()) {
        try {
          await openPip();
        } catch {
          /* overlay is optional */
        }
      } // getDisplayMedia already consumed this click's activation, so requestWindow may need a second click here; that's fine since capture already started
    } catch (e) {
      if (gen !== captureGenRef.current) return; // superseded — a newer attempt owns state now, don't clobber it
      window.brawlAPI?.captureResult?.(false);
      finishDetect('failed');
      stopCapture(); // clears status to '' — always re-set it below, never leave it blank
      const err = e as Error;
      // Only treat this as "Deadlock window not found" when main.ts's capture-denied IPC actually arrived
      // for this attempt (see deniedIpcRef above); any other failure shows the real error message instead
      // of assuming it was a denial.
      const isDenyArtifact = isElectron && deniedIpcRef.current;
      if (isDenyArtifact) {
        setDenied(true);
        setStatus('Deadlock window not found');
        log('brawl-view', 'warn', 'capture.fail', { message: err.message, denyArtifact: true });
      } else {
        setStatus(`capture failed: ${err.message}`);
        log('brawl-view', 'error', 'capture.fail', { message: err.message, denyArtifact: false });
      }
    }
  };
  useEffect(
    () => () => {
      stopCapture();
      workerRef.current?.terminate();
      workerRef.current = null;
      workerStartedRef.current = false;
    },
    [stopCapture],
  );
  // Pre-bake: build and warm the recogniser worker as soon as the app opens (Electron only: the browser path
  // starts from a click), so the first draft frame does not wait for icon decoding and JIT warm-up.
  useEffect(() => {
    if (isElectron) void makeWorker().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Belt-and-braces: if the <video> element instance ever changes (React remounting it for any reason)
  // while a capture stream is live, re-attach it instead of leaving the new element with no srcObject.
  useEffect(() => {
    const v = videoRef.current;
    const stream = streamRef.current;
    if (!v || !stream) return;
    if (v.srcObject !== stream) {
      v.srcObject = stream;
      void v.play();
      log('brawl-view', 'info', 'capture.rebind');
    }
  });

  // Electron: no picker to click through (main.ts serves the Deadlock window via setDisplayMediaRequestHandler,
  // or denies the request if Deadlock isn't open) — attempt capture once on mount rather than waiting for the
  // game window to be found first; main.ts's own handler is what decides allow vs. deny.
  useEffect(() => {
    if (!isElectron) return;
    void window.brawlAPI!.getCaptureState().then((st) => {
      captureWantedRef.current = st.wanted;
      setWantedUi(st.wanted);
      probeModeRef.current = st.probe;
      setProbing(st.probe);
      if (!st.probe || st.wanted) void startCapture();
      else setStatus(WAITING_STATUS);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally mount-only: never re-attempt here
  }, []);

  // Surfaces main.ts's platform.unsupported warning (Electron not running on real win32, e.g. dev:electron
  // launched inside WSL under WSLg) in the status line, so it's visible instead of only in the log.
  useEffect(() => {
    if (!isElectron) return;
    void window.brawlAPI!.getPlatformWarning().then((warning) => {
      if (warning) {
        setStatus(warning);
        setPlatformWarning(warning);
      }
    });
  }, []);

  // Retry whenever the game window is present but capture isn't running -- covers both a denial (game
  // window wasn't found yet, `denied` set) and the window's capture handle going stale while the window
  // itself stays open (e.g. Windows Graphics Capture invalidates the session on certain window changes;
  // the video track fires "ended" and stopCapture() runs, but never touches `denied`). Retrying only on
  // rect ticks while capture === 'off' (not on every tick unconditionally) avoids a busy loop, since
  // startCapture() flips capture away from 'off' immediately.
  //
  // Whether capture should run at all is main.ts's call (`capture-state`): with a real game it stays off until a
  // cheap screen-region probe sees the draft screen (electron/main.ts), so the game window is not being captured the
  // whole session; under test mode / the harness (`probe: false`) it simply follows the game window.
  const captureWantedRef = useRef(false);
  // Mirrors captureWantedRef for the retry timer below, which must not run while nothing wants capture (idle cost).
  const [wantedUi, setWantedUi] = useState(false);
  const probeModeRef = useRef(false);
  // Mirrors probeModeRef for rendering: with a real game, capture being off is the normal "watching" state.
  const [, setProbing] = useState(false);
  useEffect(() => {
    if (!isElectron) return;
    return window.brawlAPI!.onCaptureState((st) => {
      captureWantedRef.current = st.wanted;
      setWantedUi(st.wanted);
      probeModeRef.current = st.probe;
      setProbing(st.probe);
      if (st.wanted && capture === 'off' && !manualStopRef.current) {
        setDenied(false);
        void startCapture();
      } else if (!st.wanted && capture !== 'off') {
        stopCapture();
        if (st.probe) setStatus(WAITING_STATUS);
      }
    });
  }, [capture, denied]);
  useEffect(() => {
    const apply = (failed: boolean) => {
      if (failed === readerFailedRef.current) return;
      readerFailedRef.current = failed;
      setReaderDown(failed);
      setReaderFailed(failed);
      workerRef.current?.postMessage({ type: 'readerState', down: failed } satisfies WorkerIn);
      if (failed) log('brawl-view', 'warn', 'reader.down', {});
    };
    if (!isElectron) {
      setReaderDown(true);
      return;
    }
    void window.brawlAPI!.getReaderState().then((st) => apply(st === 'failed'));
    return window.brawlAPI!.onReaderState((st) => apply(st === 'failed'));
  }, []);
  useEffect(() => {
    if (!isElectron) return;
    let busy = false;
    return window.brawlAPI!.onLoadingName((crop) => {
      if (busy) return;
      busy = true;
      void (async () => {
        try {
          const { matchHeroName, matchItemName, nameList } = await import('../brawl/names');
          const text = await readHeroName({
            width: crop.width,
            height: crop.height,
            data: new Uint8ClampedArray(crop.buffer),
            channels: 4,
          });
          const hs = loopCtxRef.current.heroes;
          const list = nameList(
            hs.map((h) => h.id),
            Object.fromEntries(hs.map((h) => [h.id, h.name])),
          );
          const m = matchHeroName(text, list);
          // matchHeroName returns roster names only, and only at score >= 0.85 (HERO_MIN_SCORE); the raw score is logged
          const best = matchItemName(text, list);
          log('brawl-view', 'info', 'hero.loading', {
            text,
            hero: m?.itemId ?? 0,
            score: best ? Math.round(best.score * 100) / 100 : 0,
          });
          if (m) {
            heroTrackerRef.current.onLoading(m.itemId, Date.now());
            // The name plate is followed at once by round 1's draft: warm the draft reader as a round start does
            // (new match, round 1, fresh line fingerprints), once per loading screen.
            const now = Date.now();
            if (now - loadingWarmAtRef.current > LOADING_WARM_GAP_MS) {
              loadingWarmAtRef.current = now;
              log('brawl-view', 'info', 'draft.warm', { from: 'loading', hero: m.itemId, round: 1 });
              workerRef.current?.postMessage({ type: 'roundStart', round: 1 } satisfies WorkerIn);
            }
            setGuessed(false);
            if (!pinnedRef.current && m.itemId !== loopCtxRef.current.heroId)
              loopCtxRef.current.onHero(m.itemId, 'detected');
          }
        } catch (e) {
          log('brawl-view', 'warn', 'hero.loading.failed', { error: String(e) });
        } finally {
          busy = false;
        }
      })();
    });
  }, []);
  // A window that was found a moment ago is sometimes not yet offered by desktopCapturer, so the first attempt
  // is denied and no further state change follows. While capture is wanted and off, retry every 2 s (never
  // otherwise: that would be a busy loop against a denial that cannot succeed).
  useEffect(() => {
    if (!isElectron || capture !== 'off' || !wantedUi) return;
    const t = setInterval(() => {
      if (captureWantedRef.current && !manualStopRef.current) void startCapture();
    }, 2000);
    return () => clearInterval(t);
  }, [capture, wantedUi]);
  // With a real game the stream is only for the draft: once neither the draft screen nor the ability tip is up for a
  // few seconds, stop capturing and tell main.ts to go back to probing.
  useEffect(() => {
    if (!isElectron || capture !== 'on' || draftOpen || tip || !probeModeRef.current) return;
    const t = setTimeout(() => {
      captureWantedRef.current = false;
      stopCapture();
      setStatus(WAITING_STATUS);
      window.brawlAPI!.captureIdle();
    }, CAPTURE_IDLE_MS);
    return () => clearTimeout(t);
  }, [capture, draftOpen, tip, stopCapture]);

  useEffect(() => {
    if (!isElectron) return;
    const api = window.brawlAPI!;
    void api.getGameRect().then((r) => setGameFound(!!r));
    return api.onGameRect((r) => setGameFound(!!r));
  }, []);
  useEffect(() => {
    if (!isElectron) return;
    const api = window.brawlAPI!;
    void api.getDetectKeyInUse?.().then(setF8InUse);
    const offKey = api.onDetectKeyState?.(setF8InUse);
    void api.getProblem?.().then(setProblem);
    void api.getEnv?.().then(setEnv);
    const offEnv = api.onEnv?.(setEnv);
    const offFirst = api.onFirstRunOpen?.(() => setFirstRunOpen(true));
    const offProblem = api.onProblem?.(setProblem);
    const offRun = api.onDetectRun?.(() => runDetectRef.current());
    // The banner probe hit: log it here (the capture loop's message listener may not be attached yet, so the worker's
    // own copy of the log can be lost), and let the worker's state machine know so it warms the OCR engines.
    const offRound = api.onRoundStart?.((round) => {
      log('brawl-view', 'info', 'round.start', { round, worker: !!workerRef.current });
      workerRef.current?.postMessage({ type: 'roundStart', round } satisfies WorkerIn);
    });
    return () => {
      offKey?.();
      offProblem?.();
      offEnv?.();
      offFirst?.();
      offRun?.();
      offRound?.();
    };
  }, []);
  useEffect(() => {
    if (draftOpen) setDraftSeen(true);
  }, [draftOpen]);

  // Test mode (Electron): main.ts opens a dummy "Deadlock" window showing a draft screenshot and the normal
  // capture path takes it from there; this just mirrors its state and sends the button/select changes.
  const [testMode, setTestMode] = useState<{
    on: boolean;
    frame: string;
    frames: string[];
    message: string | null;
    video?: TestVideo | null;
  }>({
    on: false,
    frame: '',
    frames: [],
    message: null,
    video: null,
  });
  useEffect(() => {
    if (!isElectron) return;
    const api = window.brawlAPI!;
    void api.getTestMode().then(setTestMode);
    return api.onTestMode(setTestMode);
  }, []);

  // Electron: main.ts denies getDisplayMedia (callback({})) instead of falling back to some other window
  // when Deadlock isn't found, so tell the user why capture never starts instead of leaving them guessing.
  // The startCapture catch above also sets this status directly (that promise-rejection path races this IPC
  // message), so both agree on the same text rather than one clobbering the other.
  useEffect(() => {
    if (!isElectron) return;
    return window.brawlAPI!.onCaptureDenied(() => {
      deniedIpcRef.current = true;
      finishDetect('failed');
      setDenied(true);
      setStatus('Deadlock window not found');
    });
  }, []);

  const pinnedRef = useRef(pinned);
  pinnedRef.current = pinned;
  const loopCtxRef = useRef({ byId, heroId, heroes, onHero, hero, pinned });
  useLayoutEffect(() => {
    loopCtxRef.current = { byId, heroId, heroes, onHero, hero, pinned };
  });
  // frame loop: the worker asks for a frame ('tick'), the page draws the video to a canvas and sends the pixels,
  // the worker answers with what it read and asks again after CAPTURE_MS. Nothing here depends on page timers.
  useEffect(() => {
    if (capture !== 'on') return;
    const w = workerRef.current;
    if (!w) return;
    const canvas = document.createElement('canvas'); // the probe crop
    // Video frames presented so far (a persistent requestVideoFrameCallback loop) vs. the count at the last copy.
    const vid = videoRef.current;
    const frames = {
      supported: !!vid && typeof vid.requestVideoFrameCallback === 'function',
      seen: 0,
      copied: 0,
      want: null as (() => void) | null,
      timer: undefined as ReturnType<typeof setTimeout> | undefined,
      run() {
        clearTimeout(this.timer);
        const f = this.want;
        this.want = null;
        if (f) {
          this.copied = this.seen;
          f();
        }
      },
    };
    let vfcId = 0;
    let lastVfcAt = performance.now();
    if (vid && frames.supported) {
      const loop = () => {
        lastVfcAt = performance.now();
        frames.seen++;
        if (frames.want) frames.run();
        vfcId = vid.requestVideoFrameCallback(loop);
      };
      vfcId = vid.requestVideoFrameCallback(loop);
    }
    let lastLoggedSource = '';
    let lastPreviewAt = 0;
    let fpsApplied = 0;
    let slowLoad = false;
    let lastShop = false;
    const setFps = (shop: boolean) => {
      lastShop = shop;
      const fps = shop ? (slowLoad ? SLOW_DRAFT_FPS : DRAFT_FPS) : IDLE_FPS;
      if (fpsApplied === fps) return;
      fpsApplied = fps;
      void streamRef.current
        ?.getVideoTracks()[0]
        ?.applyConstraints({ frameRate: fps })
        .catch(() => {});
    };
    let tipTimer: ReturnType<typeof setTimeout> | undefined;
    const tipMs = window.brawlAPI?.isE2E && window.brawlAPI.tipMs ? window.brawlAPI.tipMs : TIP_MS;
    // Feeds the debounced draft/tip tracker one frame result, and (re)arms the timer that ends the tip on its own.
    const stepTracker = (shop: boolean) => {
      const next = stepTip(tipStateRef.current, shop, Date.now(), abilityTargetRef.current, tipMs);
      tipStateRef.current = next;
      draftRef.current = next.draft;
      tipRef.current = next.tip?.value ?? null;
      setDraftOpen(next.draft);
      setTip(next.tip?.value ?? null);
      clearTimeout(tipTimer);
      if (next.tip) tipTimer = setTimeout(() => stepTracker(false), Math.max(0, next.tip.endsAt - Date.now()) + 5);
      pushOverlay();
    };
    const sendFrame = (full: boolean) => perf.time(full ? 'copy.draft' : 'copy.probe', () => copyFrame(full));
    const copyFrame = (full: boolean) => {
      const src: CanvasImageSource | null = videoRef.current;
      const srcW = videoRef.current?.videoWidth ?? 0;
      const srcH = videoRef.current?.videoHeight ?? 0;
      const sourceSig = `${videoRef.current ? 'video' : 'none'}:${srcW}x${srcH}:gen=${captureGenRef.current}`;
      if (sourceSig !== lastLoggedSource) {
        lastLoggedSource = sourceSig;
        log('brawl-view', 'debug', 'frame.source', { source: sourceSig });
      }
      if (!src || !srcW) {
        w.postMessage({ type: 'idle' } satisfies WorkerIn);
        return;
      }
      frameDimsRef.current = { w: srcW, h: srcH };
      if (!full) {
        // Not on the draft screen: copy only the "CHOICE n OF 3" crop, not the whole frame.
        const r = shopProbeRect(srcW, srcH);
        canvas.width = r.width;
        canvas.height = r.height;
        const pctx2 = canvas.getContext('2d', { willReadFrequently: true })!;
        pctx2.drawImage(src, r.x, r.y, r.width, r.height, 0, 0, r.width, r.height);
        const crop = pctx2.getImageData(0, 0, r.width, r.height);
        w.postMessage(
          {
            type: 'probe',
            frameW: srcW,
            frameH: srcH,
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
            buffer: crop.data.buffer,
          } satisfies WorkerIn,
          [crop.data.buffer],
        );
        return;
      }
      // Only the rectangles the recogniser reads (draftRegions) leave the video, one small canvas each.
      const regions: FrameRegion[] = [];
      const rects = draftRegions(srcW, srcH);
      // One draw of the video per frame, then a cheap read per region: every drawImage from the video costs ~10 ms
      // whatever its size (a GPU sync), so seven region draws were ~70 ms.
      const fc = (fullCanvasRef.current ??= document.createElement('canvas'));
      if (fc.width !== srcW) fc.width = srcW;
      if (fc.height !== srcH) fc.height = srcH;
      const fctx = fc.getContext('2d', { willReadFrequently: true })!;
      fctx.drawImage(src, 0, 0);
      for (const r of rects) {
        const d = fctx.getImageData(r.x, r.y, r.width, r.height);
        regions.push({ ...r, buffer: d.data.buffer });
      }
      if (rerollRef.current && draftRef.current) {
        // Where the "Use Re-Roll" pill really sits on this frame (layouts differ by a few %), so the box hugs it.
        const sx = srcW / BRAWL_LAYOUT.ref.width,
          sy = srcH / BRAWL_LAYOUT.ref.height;
        const x = Math.round(REROLL_SEARCH.x0 * sx),
          y = Math.round(REROLL_SEARCH.y0 * sy),
          w = Math.round((REROLL_SEARCH.x1 - REROLL_SEARCH.x0) * sx),
          h = Math.round((REROLL_SEARCH.y1 - REROLL_SEARCH.y0) * sy);
        const c = (rerollCanvasRef.current ??= document.createElement('canvas'));
        if (c.width !== w) c.width = w;
        if (c.height !== h) c.height = h;
        const rctx = c.getContext('2d', { willReadFrequently: true })!;
        rctx.drawImage(src, x, y, w, h, 0, 0, w, h);
        const found = findRerollButton(rctx.getImageData(0, 0, w, h).data, w, h, x, y, srcW);
        const old = rerollRectRef.current;
        if (found && (!old || Math.abs(old.y0 - found.y0) + Math.abs(old.x0 - found.x0) > 1.5)) {
          rerollRectRef.current = found;
          pushOverlay();
        }
      }
      const prefer = [...offeredRef.current, ...ownedRef.current];
      if (debugRef.current && window.brawlAPI?.sessionFrame) {
        const now = performance.now();
        const shot = draftLogRef.current.wantFrame(now);
        if (shot) {
          const n = rects.length;
          // the first frame keeps every region (the replay reuses the grid and hero bar); later ones only what changes
          const keep = (i: number) => shot === 'full' || i < 3 || i === 4 || i === 5 || i >= n - 6;
          const copy: RegionShot[] = regions
            .map((r, index) => ({
              index,
              x: r.x,
              y: r.y,
              width: r.width,
              height: r.height,
              rgba: new Uint8Array(r.buffer.slice(0)),
            }))
            .filter((r) => keep(r.index));
          setTimeout(() => window.brawlAPI?.sessionFrame?.({ t: now, regions: copy }), 0);
        }
      }
      const captureMs = frames.supported ? performance.now() - lastVfcAt : 0;
      timingRef.current.frameSent(performance.now(), captureMs);
      const at = Math.round(Date.now() - Math.max(0, captureMs));
      w.postMessage({ type: 'frame', width: srcW, height: srcH, regions, prefer, at } satisfies WorkerIn, [
        ...regions.map((r) => r.buffer),
      ]);
      const pv = previewRef.current;
      // the preview only matters while the control window can be seen: skip its full-frame scale-draw otherwise
      if (pv && !document.hidden && performance.now() - lastPreviewAt >= (slowLoad ? PREVIEW_MS * 3 : PREVIEW_MS)) {
        lastPreviewAt = performance.now();
        const rerollNow = !!rerollRef.current;
        const bestId = rerollNow ? null : (rankedRef.current[0]?.item.id ?? null);
        const pctx = pv.getContext('2d');
        if (pctx) {
          const scale = pv.width / srcW;
          pctx.drawImage(fc, 0, 0, pv.width, pv.height); // the copy just made: a canvas draw, not another video read
          drawReads(
            pctx,
            readsRef.current,
            bestId,
            scale,
            scale,
            srcW,
            srcH,
            rerollNow,
            scoresFromAdvice(overlayAdviceRef.current),
            null,
            gradesFromAdvice(overlayAdviceRef.current),
            undefined,
            bonusesFromAdvice(overlayAdviceRef.current),
          );
        }
      }
    };
    const applyTrack = (t: TrackOut) => {
      for (const l of t.logs) if (l.name !== 'round.start') log('brawl-view', 'info', l.name, l.data);
      const s = t.summary;
      trackRef.current = s;
      setRerollUsed(s.rerollUsedThisRound);
      if (s.statusSeq !== seenStatusSeqRef.current) {
        seenStatusSeqRef.current = s.statusSeq;
        if (s.status) {
          resyncNoteRef.current = { text: s.status, until: performance.now() + RESYNC_NOTE_MS };
          setStatus(s.status);
          setResyncText(s.status);
          clearTimeout(resyncTimer.current);
          resyncTimer.current = setTimeout(() => setResyncText(null), RESYNC_NOTE_MS);
        }
      }
    };
    const onMessage = (ev: MessageEvent<WorkerOut>) => {
      // read through a ref: a hero switch must not tear this loop down (it cleared the tip timer and frame wait)
      const { byId, heroId, heroes, onHero, hero, pinned } = loopCtxRef.current;
      if (ev.data.type === 'load') {
        slowLoad = ev.data.slow;
        log('brawl-view', 'info', 'load.slow', { slow: slowLoad });
        setFps(lastShop);
        return;
      }
      if (ev.data.type === 'tick') {
        if (ev.data.full) setFps(true); // the probe saw a draft screen: raise the frame rate before the first full read
        const full = ev.data.full;
        // A draft frame is only useful if it is a new picture: the worker accepts a card set when two frames agree, so
        // never copy the same video frame twice. Wait (briefly) for the next one instead of idling a fixed time.
        if (full && frames.copied >= frames.seen && frames.supported) {
          frames.want = () => sendFrame(true);
          clearTimeout(frames.timer);
          frames.timer = setTimeout(() => frames.run(), FRAME_WAIT_MS);
        } else {
          frames.copied = frames.seen;
          sendFrame(full);
        }
        return;
      }
      if (ev.data.type === 'track') {
        applyTrack(ev.data);
        return;
      }
      if (ev.data.type === 'seen') {
        stepTracker(true); // the draft screen is up: the overlay shows its `Reading` sign now
        return;
      }
      if (ev.data.type === 'rerolls') {
        // OCR runs off the hot path (see worker.ts); only apply it if the card set it was read for is
        // still the one on screen -- otherwise a slow OCR result from a since-superseded set would
        // overwrite a newer, already-correct count (or the next set's still-pending "-1 unread").
        const applied = ev.data.forKey === acceptedKeyRef.current;
        log('brawl-view', 'info', 'rerolls.read', {
          value: ev.data.rerollsRemaining,
          applied,
          at: Math.round(performance.now()),
        });
        if (applied) {
          const v = ev.data.rerollsRemaining >= 0 ? ev.data.rerollsRemaining : null;
          // a count that lands after the accept (a match's first set) may turn the take mark into a re-roll call, once
          if (v !== null && rerollsLeftRef.current === null) frozenRef.current = null;
          rerollsLeftRef.current = v;
          setRerollsLeft(v);
        }
        return;
      }
      if (ev.data.type === 'name') {
        const { slot, icon, text, itemId, ms, readerMs, score } = ev.data;
        log('brawl-view', 'info', 'card.name', {
          reader: 'winocr',
          slot,
          icon,
          text,
          itemId,
          score: Math.round(score * 1000) / 1000,
          fixed: itemId !== 0 && itemId !== icon,
          ms: readerMs,
          roundTripMs: Math.round(ms),
          at: Math.round(performance.now()),
        });
        return;
      }
      if (ev.data.type === 'namePost') {
        log('brawl-view', 'info', 'card.name.post', { slot: ev.data.slot, at: Math.round(performance.now()) });
        return;
      }
      if (ev.data.type === 'gridJob') {
        const { phase, restart, ms } = ev.data;
        log('brawl-view', 'info', 'grid.job', { phase, restart, ms, at: Math.round(performance.now()) });
        return;
      }
      if (ev.data.type === 'nameUnsure') {
        const { slot, reason, text } = ev.data;
        log('brawl-view', 'info', 'card.name.unsure', { slot, reason, text, at: Math.round(performance.now()) });
        return;
      }
      if (ev.data.type === 'ocr') return; // the reader relay in makeWorker answers it
      if (ev.data.type === 'ocrTrip') {
        timingRef.current.ocrTrip(ev.data.startWall, ev.data.ms);
        const h = ev.data.hops;
        if (h)
          log('brawl-view', 'info', 'ocr.hops', {
            ms: Math.round(ev.data.ms),
            toPage: h.toPage,
            ipc: h.ipc,
            main: h.main,
            helper: h.helper,
            back: h.back,
          });
        return;
      }
      const r = ev.data;
      // a slot that just became covered (a hovered card or its tooltip over the name line): logged once per cover
      const cov = r.covered ?? [];
      for (const slot of cov)
        if (!coveredRef.current.includes(slot))
          log('brawl-view', 'info', 'card.name.unsure', { slot, reason: 'covered', at: Math.round(performance.now()) });
      coveredRef.current = cov;
      if (r.track) applyTrack(r.track);
      if (perf.enabled) {
        perf.record(r.shop ? 'worker.draft' : 'worker.probe', r.ms);
        for (const [k, v] of Object.entries(r.stages ?? {})) perf.record(`worker.${k}`, v);
      }
      stableRef.current = r.shop ? stabilise(stableRef.current, r.reads, r.live) : emptyStable();
      // Cards are only drawn on while their set is accepted: nothing over a screen that is still changing or over
      // cards the player already picked from (see draftGate.ts).
      readsRef.current = r.live ? stableRef.current.reads : [];
      // a card counts from the frame its circle shows (its name may not be read yet)
      const seen = Math.max(r.shown ?? 0, r.reads.filter((x) => x.present).length);
      // the set's last card landed on this frame (all three circles show a card): the start of the advice budget
      if (r.land !== undefined) {
        const at = r.frameAt ?? Date.now();
        timingRef.current.land(at);
        log('brawl-view', 'info', 'card.land', { slot: r.land, at, round: r.round, choice: r.choice });
      }
      if (r.shop)
        timingRef.current.result(
          performance.now(),
          Date.now(),
          seen,
          r.reads.filter((x) => x.present && !x.unsure).length,
          !!r.accepted,
          r.key,
          r.live,
        );
      if (r.accepted) {
        const offers = r.reads.filter((x) => !x.unsure).map(toOffer);
        setUnsure(r.reads.filter((x) => x.unsure).length);
        for (const o of offers) offeredRef.current.add(o.itemId);
        if (cardsRef.current.length) prevCardsRef.current = cardsRef.current;
        cardsRef.current = offers;
        setCards(offers);
        const meta = r.meta!;
        log('brawl-view', 'info', 'worker.accept', {
          round: meta.round,
          choice: meta.choice,
          items: offers.map((o) => o.itemId),
          enhanced: offers.map((o) => !!o.enhanced),
        });
        // Round / choice come from the labels on this very frame. If the round label can't be read (small or
        // scaled windows), the round advances only when the choice wraps back to 1 (3 -> 1, or 2 -> 1 after a skipped frame); anything else keeps the old value.
        // Either way the cards and labels are set together, so the panel never mixes a new set with an old label.
        // Round 1, choice 1 is the first pick of a match: nothing is owned yet. The owned list is otherwise only reset
        // when the detected hero changes, and an empty inventory grid is never reported, so a new match on the same
        // hero kept the last match's items and scored any of them on offer with the "already held" penalty.
        if (meta.round === 1 && meta.choice === 1 && ownedRef.current.length) {
          log('brawl-view', 'info', 'owned.reset', { reason: 'new-match', had: ownedRef.current });
          gainedRef.current = [];
          ownedRef.current = [];
          setOwned([]);
          offeredRef.current.clear();
          for (const o of offers) offeredRef.current.add(o.itemId);
        }
        if (meta.round) {
          setRound(meta.round);
          roundRef.current = meta.round;
        } else if (meta.choice === 1 && choiceRef.current > 1) {
          roundRef.current = Math.min(5, roundRef.current + 1);
          setRound(roundRef.current);
        }
        if (meta.choice) {
          setChoice(meta.choice);
          choiceRef.current = meta.choice;
        }
        acceptedKeyRef.current = r.key;
        // read straight off the "N Re-Roll Remaining" caption instead of inferring a re-roll from a changed
        // card set, so a stale reroll suggestion clears the moment the game's own counter does. 0 here means
        // no glyph at all (confidently zero); -1 means this set's caption is not read (yet): the count is then
        // unread, never the last set's, and no re-roll is called until the worker's `rerolls` message brings it.
        rerollsLeftRef.current = meta.rerollsRemaining >= 0 ? meta.rerollsRemaining : null;
        setRerollsLeft(rerollsLeftRef.current);
        // the square-topped portrait is the player's: switch the app's hero to it (the enemies are then the other side)
        if (!meta.self) {
          log('brawl-view', 'debug', 'hero.detect.miss', { bar: meta.bar });
        }
        const portrait = meta.self && heroes.some((h) => h.id === meta.self) ? meta.self : 0;
        // The loading screen's name holds for the whole match; the portrait is used only when no loading name was read
        // this match (started mid-match), and then the app says it is a guess. A hand pick beats both.
        const tracker = heroTrackerRef.current;
        const pick = tracker.onDraft(
          { round: meta.round, choice: meta.choice, portrait, pinned, selected: heroId },
          Date.now(),
        );
        const newMatch = tracker.takeNewMatch();
        heroUsedRef.current = { id: pick.heroId, source: pick.source };
        const notRead = pick.source === 'selected';
        heroNotReadRef.current = notRead;
        setHeroNotRead(notRead);
        const guessName = heroes.find((h) => h.id === pick.heroId)?.name ?? '';
        setGuessed(pick.guessed, pick.guessed && newMatch ? guessName : null);
        const me = pick.heroId;
        if (me !== heroId) {
          const score = [...meta.bar.left, ...meta.bar.right].find((m) => m.heroId === me)?.score;
          log('brawl-view', 'info', 'hero.detect', { from: heroId, to: me, score });
          onHero(me, 'detected');
          setOwned([]);
          offeredRef.current.clear();
        }
        const foes = enemiesFrom(meta.bar, me);
        if (foes.length)
          setEnemies((prev) => {
            const n = [...prev];
            for (const f of foes)
              if (!n.includes(f)) {
                const k = n.indexOf(0);
                if (k < 0) break;
                n[k] = f;
              }
            return n.every((x, i) => x === prev[i]) ? prev : n;
          });
      }
      if (r.inventory) {
        // the grid is the truth for what is owned; a new entry that was on offer is the card just taken
        const before = ownedRef.current,
          after = r.inventory;
        const gained = after.filter((id) => !before.includes(id));
        // kept for the session record: the pick belongs to the draft that offered it, which may end on a later frame
        for (const id of gained) if (!gainedRef.current.includes(id)) gainedRef.current.push(id);
        const pick = gained.find((id) => [...prevCardsRef.current, ...cardsRef.current].some((c) => c.itemId === id));
        if (pick && !r.picked) setTook(byId.get(pick)?.name ?? '');
        if (after.length !== before.length || gained.length) setOwned(after);
      }
      if (!r.shop) {
        readsRef.current = [];
        const pv = previewRef.current;
        pv?.getContext('2d')?.clearRect(0, 0, pv.width, pv.height);
      }
      const readSig = `${r.shop}|${seen}|${r.round}|${r.choice}|${r.accepted}|${r.reads.map((x) => x.itemId).join(',')}`;
      framesSinceLogRef.current++;
      if (r.ms > 80 && r.stages) {
        const slow = Object.fromEntries(
          Object.entries(r.stages)
            .filter(([, v]) => v >= 20)
            .map(([k, v]) => [k, Math.round(v)]),
        );
        log('brawl-view', 'info', 'worker.slow', { ms: Math.round(r.ms), seen, stages: slow });
      }
      if (readSig !== lastReadSigRef.current) {
        lastReadSigRef.current = readSig;
        log('brawl-view', 'info', 'draft.read', {
          shop: r.shop,
          seen,
          round: r.round,
          choice: r.choice,
          accepted: r.accepted,
          items: r.reads.map((x) => x.itemId),
          at: Math.round(performance.now()),
          workerMs: Math.round(r.ms),
          frames: framesSinceLogRef.current,
        });
        framesSinceLogRef.current = 0;
      }
      if (debugRef.current && window.brawlAPI?.sessionDraft) {
        const now = performance.now();
        const end = draftLogRef.current.push(
          {
            t: now,
            shop: r.shop,
            live: r.live,
            accepted: r.accepted,
            picked: r.picked !== null,
            spent: r.spent,
            round: r.round,
            choice: r.choice,
            items: r.reads.map((x) => (x.present && !x.unsure ? x.itemId : 0)),
            unsure: r.reads.filter((x) => x.unsure).length,
            tiers: r.reads.map((x) => x.tier),
          },
          r.key,
          now,
        );
        const pickOf = (cards: number[]) => {
          const id = pickFrom(cards, gainedRef.current);
          if (!id) return null;
          gainedRef.current = [];
          return { id, name: byId.get(id)?.name ?? `#${id}` };
        };
        if (!end && unpickedRef.current && gainedRef.current.length) {
          // the last recorded draft had no pick yet: the owned list has now changed
          const pick = pickOf(unpickedRef.current);
          if (pick) {
            unpickedRef.current = null;
            log('brawl-view', 'info', 'session.pick', pick);
            window.brawlAPI.sessionPick?.(pick);
          }
        }
        const picked = end ? pickOf(end.stats.items) : null;
        if (end) unpickedRef.current = picked ? null : end.stats.items;
        if (end)
          window.brawlAPI.sessionDraft({
            picked,
            round: end.round,
            choice: end.choice,
            startedAt: end.startedAt,
            frameW: frameDimsRef.current.w,
            frameH: frameDimsRef.current.h,
            items: end.stats.items,
            unsure: end.stats.unsure,
            hero: heroUsedRef.current,
            shown: shownRef.current,
            adviceMs: end.stats.adviceMs === null ? null : Math.round(end.stats.adviceMs),
            changes: end.stats.changes,
            dropouts: end.stats.dropouts,
            fallback: end.stats.fallback,
            ...trackFieldsFor(trackRef.current, end.round, end.choice),
          });
      }
      setFps(r.shop);
      stepTracker(r.shop);
      if (detectRef.current) {
        if (r.shop) finishDetect('hit');
        else if (++detectMissesRef.current < DETECT_MISSES) {
          return;
        } else {
          // Not a draft: stop, say so, and tell main to hold capture off until the next press (AGENTS.md, Detect now).
          // Keeping capture on here let the next frame overwrite "No draft found" before anyone could read it.
          finishDetect('miss');
          captureWantedRef.current = false;
          stopCapture();
          setStatus(NO_DRAFT_STATUS);
          window.brawlAPI?.detectMiss?.();
          return;
        }
      }
      const heroDetected = r.accepted && r.meta!.self && r.meta!.self === heroId;
      // The worker's gate says when the accepted set no longer stands: a selection was made from it, the screen is
      // changing to the next set, or a card stayed hidden for a few frames. Its advice must not stay up meanwhile.
      if (r.shop && !r.live && (cardsRef.current.length || unsureRef.current)) {
        prevCardsRef.current = cardsRef.current;
        cardsRef.current = [];
        setCards([]);
        setUnsure(0);
      }
      if (r.picked) {
        const name = byId.get(r.picked)?.name ?? '';
        setTook(name);
        log('brawl-view', 'info', 'draft.picked', { item: r.picked, name });
      }
      const hidden = r.shop && seen < 3 ? ', move the mouse off the cards' : '';
      const names = !r.shop
        ? 'waiting for the shop'
        : r.spent || r.picked
          ? 'selection made, waiting for the next cards'
          : seen === 3 && !r.live
            ? 'reading the new cards…'
            : seen === 3
              ? r.reads.map((x) => byId.get(x.itemId)?.name ?? '?').join(' / ')
              : heroDetected
                ? `hero: ${hero.name}, ${seen}/3 cards found${hidden}`
                : `${seen}/3 cards found${hidden}`;
      const note = resyncNoteRef.current;
      setStatus(note && performance.now() < note.until ? note.text : names);
    };
    w.addEventListener('message', onMessage);
    sendFrame(false); // the worker's first tick may have arrived before this listener existed
    return () => {
      clearTimeout(tipTimer);
      clearTimeout(frames.timer);
      if (vid && frames.supported) vid.cancelVideoFrameCallback(vfcId);
      w.removeEventListener('message', onMessage);
    };
  }, [capture, setRound, setEnemies]);

  const took = (r: RankedOffer) => {
    setOwned((o) => [...o, r.item.id]);
    setCards([]);
    if (choice < 3) setChoice(choice + 1);
    else if (round < 5) {
      setRound(round + 1);
      setChoice(1);
    }
  };
  const rerolled = () => {
    setRerollsLeft(Math.max(0, rerolls - 1));
    setCards([]);
  };
  const setCard = (k: number, id: number, enhanced: boolean) =>
    setCards((c) => {
      const n = [...c];
      while (n.length < 3) n.push({ itemId: 0 });
      n[k] = { itemId: id, enhanced };
      return n.filter((o) => o.itemId).slice(0, 3);
    });

  // Never early-return before the <video>: doing so unmounts the hidden element holding the capture
  // stream, so the worker loop stops getting frames on any hero change (loaded.heroId !== hero.id
  // reopens this loading gap until the new hero's analytics resolve). Show the loading/error state
  // inside the advice area instead.
  const onStart = () => {
    manualStopRef.current = false;
    setManualStop(false);
    setDenied(false);
    void startCapture();
  };
  const onStop = () => {
    manualStopRef.current = true;
    setManualStop(true);
    captureWantedRef.current = false;
    stopCapture();
  };
  const statusLine = platformWarning
    ? platformWarning
    : resyncText
      ? resyncText
      : heroGuessed && !pinned
        ? heroGuessText(hero.name)
        : statusFor({ found: gameFound || testMode.on, draft: draftOpen, advising: draftOpen && ranked.length > 0 });
  const advicePanel = (
    <AdvicePanel
      input={input}
      error={error}
      cards={cards}
      capture={capture}
      status={status}
      lastTaken={took_}
      owned={owned}
      ranked={ranked}
      reroll={reroll}
      rerolls={rerolls}
      hero={hero}
      took={took}
      rerolled={rerolled}
    />
  );

  return (
    <div className="brawl">
      <video ref={videoRef} muted playsInline style={{ display: 'none' }} />
      {isElectron && (!firstRunDone || firstRunOpen) && (
        <FirstRun
          env={env}
          onShow={() => {
            void window.brawlAPI!.setTestMode(true).then((st) => {
              setTestMode(st);
              void window.brawlAPI!.setTestFrame('choice1').then(setTestMode);
            });
            setFirstRunDone(true);
            setFirstRunOpen(false);
          }}
          onDismiss={() => {
            setFirstRunDone(true);
            setFirstRunOpen(false);
          }}
        />
      )}
      <div className="panel brawl-controls">
        <div className="brawl-status" role="status" aria-live="polite">
          {statusLine}
        </div>
        {problem && (
          <div className="brawl-problem" role="alert">
            {PROBLEM_TEXT[problem]}
          </div>
        )}
        {readerFailed && (
          <div className="brawl-problem brawl-reader-down" role="alert">
            {READER_DOWN_TEXT}
          </div>
        )}
        {heroNotRead && draftOpen && <div className="muted brawl-hero-note">{`Hero not read. Using ${hero.name}`}</div>}
      </div>

      {abilityOrder && (
        <AbilityOrderEditor
          heroName={hero.name}
          abilities={hero.abilities.slice(0, 4).map((cls, i) => {
            const ab = abilities.find((a) => a.class_name === cls);
            return { name: ab?.name ?? cls, icon: ab?.image_webp ?? '', key: ABILITY_KEYS[i]! };
          })}
          round={round}
          standard={standardCustom(abilityOrder, hero)}
          defaultEvidence={evidenceLine(abilityOrder.support)}
          value={customOrder}
          onChange={setCustomOrder}
        />
      )}

      {debug && (
        <div className="panel brawl-debug" aria-label="Debug panel">
          <h2>Debug</h2>
          <div className="brawl-buttons">
            <button
              className="btn brawl-capture"
              onClick={capture === 'on' ? onStop : onStart}
              disabled={capture === 'starting'}
            >
              {capture === 'on' ? 'Stop capture' : capture === 'starting' ? 'Starting' : 'Start capture'}
            </button>
            {isElectron && (
              <button
                className="btn brawl-detect"
                onClick={() => void window.brawlAPI!.detectNow()}
                disabled={!gameFound || status === 'Detecting…'}
              >
                Detect now (F8)
              </button>
            )}
          </div>
          {isElectron && (
            <div className="row brawl-testmode">
              <button
                className={testMode.on ? 'btn' : 'btn primary'}
                aria-pressed={testMode.on}
                onClick={() => void window.brawlAPI!.setTestMode(!testMode.on).then(setTestMode)}
              >
                {testMode.on ? 'Turn test mode off' : 'Test mode (dummy Deadlock window)'}
              </button>
              {testMode.on && (
                <label>
                  Screenshot{' '}
                  <select
                    aria-label="Test screenshot"
                    value={testMode.frame}
                    onChange={(e) => void window.brawlAPI!.setTestFrame(e.target.value).then(setTestMode)}
                  >
                    {testMode.frames.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {testMode.on && (
                <TestVideoControls
                  video={testMode.video ?? null}
                  send={(action) => void window.brawlAPI!.testVideo(action).then(setTestMode)}
                />
              )}
              {isElectron && <SessionReport items={items} />}
              {testMode.message && (
                <span className="brawl-testmode-message" role="alert">
                  {testMode.message}
                </span>
              )}
            </div>
          )}
          <div className="row">
            <label>
              Round{' '}
              <select
                aria-label="Round"
                value={round}
                onChange={(e) => {
                  setRound(Number(e.target.value));
                  setChoice(1);
                  setCards([]);
                }}
              >
                {[1, 2, 3, 4, 5].map((r) => (
                  <option key={r} value={r}>
                    {r} ({config?.gold_per_round[r - 1] ?? '…'} souls)
                  </option>
                ))}
              </select>
            </label>
            <label>
              Choice{' '}
              <select
                aria-label="Choice"
                value={choice}
                onChange={(e) => {
                  setChoice(Number(e.target.value));
                  setCards([]);
                }}
              >
                {[1, 2, 3].map((c) => (
                  <option key={c} value={c}>
                    {c} of 3{tiers[c - 1] ? `, tier ${tiers[c - 1].normal} (rare ${tiers[c - 1].rare})` : ''}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Re-rolls left{' '}
              <input
                type="number"
                min={0}
                max={3}
                value={rerolls}
                onChange={(e) => setRerollsLeft(Number(e.target.value))}
              />
            </label>
          </div>
          <div className="row">
            {enemies.map((id, k) => (
              <select
                key={k}
                value={id}
                aria-label={`Enemy ${k + 1}`}
                onChange={(e) => setEnemies((es) => es.map((x, i) => (i === k ? Number(e.target.value) : x)))}
              >
                <option value={0}>enemy {k + 1}</option>
                {heroes.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
            ))}
          </div>
          {!isElectron && (
            <div className="row">
              <button className="btn" onClick={pip ? () => pip.close() : openPip}>
                {pip ? 'Close overlay' : hasDpip() ? 'Always-on-top overlay' : 'Advice window'}
              </button>
            </div>
          )}
        </div>
      )}

      {(debug || !isElectron) && (
        <>
          {pip ? (
            createPortal(
              <div className="pip">
                <h2>
                  {hero.name}, round {round}, choice {choice}
                </h2>
                {reroll && (
                  <div className="brawl-reroll-banner">
                    Re-roll this set: expected best {reroll.expectedBest.toFixed(2)} vs {reroll.currentBest.toFixed(2)}{' '}
                    on screen
                    <button className="btn" onClick={rerolled}>
                      I re-rolled
                    </button>
                  </div>
                )}
                {tip && <AbilityPanel panel={tip} className="ap-pip" />}
                {capture === 'on' && (
                  <canvas
                    ref={previewRef}
                    width={320}
                    height={180}
                    className="brawl-preview"
                    aria-label="Draft screen with the recommended card boxed"
                  />
                )}
                {advicePanel}
              </div>,
              pip.document.body,
            )
          ) : (
            <>
              {/* Electron already draws the box on the real game window via its own overlay; showing this
              preview here too would just duplicate it in the control window. */}
              {!isElectron && capture === 'on' && (
                <canvas
                  ref={previewRef}
                  width={320}
                  height={180}
                  className="brawl-preview"
                  aria-label="Draft screen with the recommended card boxed"
                />
              )}
              {advicePanel}
            </>
          )}

          <div className="panel">
            <h2>Cards on screen</h2>
            <div className="muted">Filled in by the capture, or pick them here. Tick "enh." for an ENHANCED card.</div>
            <div className="row">
              {[0, 1, 2].map((k) => (
                <span key={k} className="brawl-pick">
                  <select
                    value={cards[k]?.itemId ?? 0}
                    onChange={(e) => setCard(k, Number(e.target.value), !!cards[k]?.enhanced)}
                  >
                    <option value={0}>card {k + 1}</option>
                    {catalog.map((i) => (
                      <option key={i.id} value={i.id}>
                        T{i.item_tier} {i.name}
                      </option>
                    ))}
                  </select>
                  <label>
                    <input
                      type="checkbox"
                      checked={!!cards[k]?.enhanced}
                      onChange={(e) => cards[k] && setCard(k, cards[k].itemId, e.target.checked)}
                    />{' '}
                    enh.
                  </label>
                </span>
              ))}
            </div>
          </div>

          {abilityOrder && abilityOrder.steps.length > 0 && (
            <div className="panel">
              <h2>Ability order</h2>
              {abilityOrder.support ? (
                <div className="muted">
                  seen in {abilityOrder.support.matches} brawls, wins {(abilityOrder.support.winRate * 100).toFixed(0)}%
                </div>
              ) : (
                <div className="muted">no Street Brawl ability data for {hero.name} yet; fallback order shown</div>
              )}
              {abilityTarget && <AbilityPanel panel={abilityTarget} className="ap-control" />}
              <ol className="brawl-ability-order">
                {abilityOrder.steps.map((s, k) => (
                  <li key={k} className={k === abilityStepNow ? 'now' : ''}>
                    {s.ability.name} <small>({s.kind})</small>
                  </li>
                ))}
              </ol>
            </div>
          )}

          <div className="panel">
            <h2>{hero.name}'s top items</h2>
            <div className="muted">Best pick in each tier, relative to the other items of that tier.</div>
            <div className="top-items">
              {topItems.map(({ tier, items }) => (
                <div key={tier} className="top-items-tier">
                  <h3>Tier {tier}</h3>
                  <div className="tiles">
                    {items.map((b, k) => (
                      <ItemTile key={b.item.id} item={b.item} order={k + 1} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="panel">
            <h2>Owned ({owned.length})</h2>
            <div className="muted">
              {capture === 'on'
                ? 'Read from the inventory grid on the draft screen; tap to remove a mistake.'
                : 'Tap a card above when you take it; tap here to remove a mistake.'}
            </div>
            <div className="chips">
              {owned.map((id, k) => (
                <button key={k} className="chip" onClick={() => setOwned((o) => o.filter((_, i) => i !== k))}>
                  {byId.get(id)?.name}
                </button>
              ))}
            </div>
            <div className="row">
              <button
                className="btn"
                onClick={() => {
                  setOwned([]);
                  setCards([]);
                  setTook('');
                  offeredRef.current = new Set();
                  setRound(1);
                  setChoice(1);
                  setEnemies(Array<number>(ENEMY_SLOTS).fill(0));
                }}
              >
                New game
              </button>
            </div>
          </div>
        </>
      )}
      {debug && (
        <div className="muted brawl-foot">
          <img src={img(hero.images.small)} alt="" /> Layout anchors are for 2560×1440; other 16:9 sizes scale. The
          capture only reads pixels. Run Deadlock in borderless windowed mode so the overlay stays on top of it
          (Chrome/Edge).
        </div>
      )}
    </div>
  );
}

const toOffer = (r: CardRead): Offer => ({ itemId: r.itemId, enhanced: r.enhanced });
