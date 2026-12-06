import {
  app,
  BrowserWindow,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  MessageChannelMain,
  screen,
  session,
  Tray,
  Menu,
  nativeImage,
  dialog,
} from 'electron';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { writeFileSync, readdirSync, readFileSync } from 'node:fs';
import {
  findGameWindow,
  gameWindowIsBorderless,
  grabScreenRegion,
  isGameForeground,
  isGameWindowTitle,
  resizeWindowPhysical,
  sendWindowToBottom,
  type Rect,
} from './gameWindow';
import { probeIsBlack, probeLoadingName, probeRound, probeShopScreen, type GrabRegion } from './shopProbe';
import { initialBlack, stepBlack, BLACK_MS } from '../src/brawl/blackProbe';
import { PROBLEM_TEXT, problemFor, type Env, type Problem } from '../src/brawl/problems';
import { CHANNELS, DEV_CHANNELS } from './channels';
import { SessionStore, type DraftPick, type DraftRecord, type FrameShot, type RegionShot } from './sessionStore';
import { debugDefault } from '../src/brawl/debugMode';
import { MIN_HEIGHT, MIN_WIDTH, isBounds, validBounds } from './windowBounds';
import { overlayHasContent } from '../src/brawl/overlayContent';
import { matchLabel, msLabel, type LabelFile, type LabelMatch } from '../src/brawl/footageMatch';
import { dotState, initialLobby, lobbyDotVisible, stepLobby, type DotState } from '../src/brawl/lobbyDot';
import { shouldRegisterDetectKey } from './detectKey';

// Not imported from draw.ts (the recogniser): main only needs the blank shape.
const BLANK_OVERLAY = {
  reads: [],
  bestId: null,
  reroll: false,
  frameW: 0,
  frameH: 0,
  advice: null,
  draft: false,
  panel: null,
};
import { log } from '../src/log';
import { startNameReader, type NameReader, type ReaderState } from './nameReader';
import { createPerf } from '../src/perf';
import {
  VIDEO_EXTENSIONS,
  isTestVideoAction,
  seekTarget,
  type TestVideo,
  type TestVideoAction,
} from '../src/brawl/testVideo';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL;
const GAME_WINDOW_TITLE = 'Deadlock'; // exact match only (electron/gameWindow.ts#isGameWindowTitle):
// the app's own control window is titled "Deadlock Street Brawl Helper" and must never match.
// Dev only (the Vite dev server is running): timing/CPU summaries every 10 s. A packaged or built app has no dev
// server, records nothing and starts no timer.
const perf = createPerf(!!DEV_SERVER_URL, 'electron-main');
// The helper must never compete with the game for CPU: run below normal priority. Child processes (renderers, GPU)
// inherit this class on Windows, so it is set before any of them start; applied to the existing ones again once up.
if (!process.env.BRAWL_E2E) {
  try {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch (err) {
    log('electron-main', 'warn', 'priority.fail', { message: String(err) });
  }
}
// Window poll cadence. Nothing here may wake the process more than once per 5 s while there is no game, or the game is
// open but in the background with nothing being read (0.6.0: the poll used to tick every 250 ms and act every 0.5 to 1 s
// in all of those states). The probe only runs while the game is the foreground window; the slow tick also notices the
// game coming to the front, at most IDLE_POLL_MS late, long before a draft can be on screen and read.
const IDLE_POLL_MS = 5000;
const ACTIVE_POLL_MS = 500; // game in front (or test mode / harness): looking for the draft
const SLOW_POLL_MS = 1000; // the same when a tick itself is slow (a loaded PC)
const POLL_TICK_SLOW_MS = 40;
// A plain build is idle until a game window shows up; the harness (BRAWL_E2E) keeps the old one-second lookup.
const NO_GAME_POLL_MS = process.env.BRAWL_E2E ? 1000 : IDLE_POLL_MS;

let control: BrowserWindow | null = null;
let overlay: BrowserWindow | null = null;
let tray: Tray | null = null;
let lastRect: Rect | null = null;

// Debug-mode recording (see sessionStore.ts): crops as PNG, written by main so the read path never waits on it.
const encodeRegion = (r: RegionShot): Buffer => {
  const bgra = Buffer.alloc(r.rgba.length);
  for (let i = 0; i < r.rgba.length; i += 4) {
    bgra[i] = r.rgba[i + 2]!;
    bgra[i + 1] = r.rgba[i + 1]!;
    bgra[i + 2] = r.rgba[i]!;
    bgra[i + 3] = 255;
  }
  return nativeImage.createFromBitmap(bgra, { width: r.width, height: r.height }).toPNG();
};
let sessionStore: SessionStore | null = null;
const sessions = () =>
  (sessionStore ??= (() => {
    const s = new SessionStore(path.join(app.getPath('userData'), 'sessions'), encodeRegion);
    s.enabled = debugDefault(app.getVersion(), !app.isPackaged);
    return s;
  })());
// Whether the control window should be capturing the game (see CHANNELS.captureState). With a real game this stays
// false until `probeShopScreen` sees the draft screen, and goes back to false when the control window says the draft
// and its tip are over. Test mode and the e2e harness (`probe` false) capture whenever the game window exists.
let captureWanted = false;
let lastCaptureStateJson = '';
// Detect now: after a miss, capture stays off even where it normally just follows the window (test mode, harness),
// until the next press, a window change or a test-frame switch.
let captureHeld = false;
// The last capture start failed or was denied (grey dot).
let captureFailed = false;
/** When the renderer last stopped an idle capture; until a probe miss (or PROBE_REARM_MS) a probe hit is ignored. */
let idleAt = 0;
const PROBE_REARM_MS = 30_000;
/** The loading screen's hero name is sent to the page at most this often, and this many times per screen: 12 sends at
 *  2.5 s cover a 30 s loading screen (the recordings show about 15 to 20 s), so one bad OCR read is not the last try. */
const LOADING_SEND_MS =
  process.env.BRAWL_E2E && Number(process.env.BRAWL_LOADING_SEND_MS) > 0
    ? Number(process.env.BRAWL_LOADING_SEND_MS)
    : 2_500;
const LOADING_SEND_MAX = 12;
let loadingSentAt = 0;
let loadingSent = 0;
/** The ROUND number the banner probe last read (0: none yet this game window). A new, different number is a round start. */
let probedRound = 0;
// Lobby status dot (see src/brawl/lobbyDot.ts) and the F8 hotkey, which exists only while a game window does.
let lobby = initialLobby();
let lastDot: DotState | null = null;
let f8Registered = false;
let f8InUse = false;
let problem: Problem | null = null;
let noticeText: string | null = null;
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
/** The black-capture hint (src/brawl/blackProbe.ts): 10 s unbroken, shorter only for the harness (`BRAWL_BLACK_MS`). */
let black = initialBlack();
let lastProbeBlack: boolean | null = null;
const blackMs =
  process.env.BRAWL_E2E && Number(process.env.BRAWL_BLACK_MS) > 0 ? Number(process.env.BRAWL_BLACK_MS) : BLACK_MS;
function clearBlack(why: string) {
  if (black.since === null && !black.black) return;
  const was = black.black;
  black = stepBlack(black, { type: 'clear' });
  if (was) log('electron-main', 'info', 'probe.black', { read: lastProbeBlack, hint: false, cleared: why });
}
let lastEnv: Env | null = null;
const NOTICE_MS = 5000;
const DETECT_KEY = 'F8';
const probeMode = () => process.platform === 'win32' && !process.env.BRAWL_E2E && !alive(testWindow);
function captureState() {
  return { wanted: captureWanted, probe: probeMode() };
}
function emitCaptureState() {
  const st = captureState();
  const json = JSON.stringify(st);
  if (json === lastCaptureStateJson) return;
  lastCaptureStateJson = json;
  log('electron-main', 'info', 'capture.state', st);
  sendControl(CHANNELS.captureState, st);
}
let pollTimer: ReturnType<typeof setTimeout> | null = null;
// Mirrors the value passed to the last setIgnoreMouseEvents() call, so the e2e harness can assert the
// *actual* live click-through state instead of the literal `true` createOverlayWindow() happens to pass
// today (electron/main.ts has no BrowserWindow getter to read this back).
let overlayIgnoresMouseEvents = false;
// The overlay window is on screen only while there is something to draw (the item draft screen or the ability points panel)
// and the game window exists: a transparent always-on-top window over a running game is what costs the game frames,
// so outside those moments it is hidden, not merely blank. `overlayEnabled` is the tray / shortcut toggle.
let overlayWanted = false;
let overlayEnabled = true;
// Last OverlayState relayed to the overlay window, kept only so the e2e harness's forceReroll() hook can
// resend a reroll:true clone of it -- real capture-derived reads, not a fabricated OverlayState -- for
// PLAN.md's item 3 forced reroll-box pass (both tracked frames' actual engine verdict is TAKE, so a natural
// RE-ROLL never occurs in the frames harness case). Unused outside BRAWL_E2E.
let lastOverlayState: import('../src/brawl/draw').OverlayState | null = null;
// Test mode: an app-owned dummy game window, titled exactly "Deadlock" so the normal find/capture/recognise/
// advise/overlay path treats it as the game, showing one of the shipped draft screenshots. A real "Deadlock" window
// may be open too: while test mode is on the game is found by the dummy's own handle (findTarget), and the
// display-media handler serves only this window's own source id, so the real game is never read or captured.
let testWindow: BrowserWindow | null = null;
let testFrame = 'choice1';
let testMessage: string | null = null;
// Manual check only (never in tests, check, win:e2e, win:demo or CI): the dummy can play a video file the person picks,
// such as an OBS recording of a match, at normal speed and muted, so the whole path can be watched live on it.
let testVideo: TestVideo | null = null;
let testVideoTimer: ReturnType<typeof setInterval> | null = null;
// Under BRAWL_E2E the harness must stay invisible to the person: the control window and overlay run at opacity 0,
// and the test-mode dummy stays fully opaque (a window with opacity < 1 is never offered to window capture) but
// is sent to the bottom of the z-order and shown without activating it. A person using test mode sees the
// dummy normally.

const alive = (w: BrowserWindow | null): w is BrowserWindow => !!w && !w.isDestroyed();

/** Send to the control window if it still exists (it can be gone during shutdown). */
function sendControl(channel: string, ...args: unknown[]) {
  if (alive(control) && !control.webContents.isDestroyed()) control.webContents.send(channel, ...args);
}

/** Directory of shipped draft screenshots: `public/demo/` in dev (relative to this file, same convention as
 *  the tray icon below), `dist/demo/` inside the asar once packaged (Vite copies `public/` into `dist/`). */
function demoDir(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar', 'dist', 'demo')
    : path.join(__dirname, '../public/demo');
}
const demoImagePath = (name: string) => path.join(demoDir(), `${name}.png`);

// ---- the name reader --------------------------------------------------------------------------------------------
// One hidden PowerShell child (electron/winocr-helper.ps1, shipped next to the asar via extraResources) reads the card
// names, the loading screen's hero name and the re-roll caption with Windows OCR. Started with the app so it is warm
// before the first draft; nameReader.ts restarts it once and then gives up. Off Windows it is never started.
let nameReader: NameReader | null = null;
let readerFailedLogged = false;
const helperScript = () =>
  app.isPackaged
    ? path.join(process.resourcesPath, 'winocr-helper.ps1')
    : path.join(__dirname, '../electron/winocr-helper.ps1');
const readerState = (): ReaderState => nameReader?.state() ?? 'failed';
function startReader() {
  if (process.platform !== 'win32') {
    if (!readerFailedLogged) log('name-reader', 'error', 'reader.failed', { why: 'not-windows' });
    readerFailedLogged = true;
    return;
  }
  nameReader = startNameReader({ script: helperScript() });
  nameReader.onState((st) => sendControl(CHANNELS.readerState, st));
}

/** Every draft screenshot test mode can show, by name (file name without .png), sorted. */
function testFrames(): string[] {
  try {
    return (
      readdirSync(demoDir())
        // names starting with `_` are the harness's in-between frames (a set with a card still landing): hidden from people
        .filter((f) => f.endsWith('.png') && (process.env.BRAWL_E2E || !f.startsWith('_')))
        .map((f) => f.slice(0, -4))
        .sort()
    );
  } catch {
    return [];
  }
}

// Electron's own setDisplayMediaRequestHandler implementation throws "Video was requested, but no video
// stream was provided" as an unhandled rejection *inside Electron*, not something our handler's try/catch
// can reach, whenever the request asked for video (it always does here) and we deny by calling callback({})
// with none — this is Electron's documented-by-behavior way of surfacing a denial, confirmed against
// Electron 33's actual runtime (not just its .d.ts, which allows callback({}) but doesn't say what happens
// next). Left unhandled, Node just warns by default, but log it instead of leaving a scary, unexplained
// trace on every deny so it doesn't look like a crash.
process.on('unhandledRejection', (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  if (err.message === 'Video was requested, but no video stream was provided') {
    log('electron-main', 'debug', 'capture.deny.artifact', { message: err.message });
    return;
  }
  log('electron-main', 'error', 'unhandled.rejection', { message: err.message, stack: err.stack });
});

function loadRoute(win: BrowserWindow, route: string) {
  if (DEV_SERVER_URL) win.loadURL(`${DEV_SERVER_URL}${route}`);
  else win.loadFile(path.join(__dirname, '../dist/index.html'), { hash: route.replace(/^#/, '') });
}

/** Logs a preload load failure instead of leaving `window.brawlAPI` silently undefined (the symptom
 *  a bad preload build — e.g. emitted as ESM — produces with no other visible error). */
function logPreloadErrors(win: BrowserWindow) {
  win.webContents.on('preload-error', (_event, preloadPath, error) => {
    log('electron-main', 'error', 'preload.error', { preloadPath, message: error.message, stack: error.stack });
  });
}

const WINDOW_BG = '#101314'; // charcoal: the window's colour before the page paints, so there is no white flash
const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');

function loadSavedBounds(): Electron.Rectangle {
  const displays = screen.getAllDisplays().map((d) => d.bounds);
  let saved: unknown = null;
  if (!process.env.BRAWL_E2E) {
    try {
      saved = JSON.parse(readFileSync(stateFile(), 'utf8'));
    } catch {
      /* first launch or unreadable: use the default */
    }
  }
  return validBounds(saved, displays, screen.getPrimaryDisplay().workArea);
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** Remembers the control window's size and position (debounced). Not while test mode has it parked beside the dummy. */
function scheduleSaveBounds() {
  if (process.env.BRAWL_E2E || controlBoundsBeforeTest) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (!alive(control) || control.isMinimized() || controlBoundsBeforeTest) return;
    const b = control.getNormalBounds();
    if (isBounds(b)) {
      try {
        writeFileSync(stateFile(), JSON.stringify(b));
      } catch (err) {
        log('electron-main', 'warn', 'window.state.save.fail', { message: String(err) });
      }
    }
  }, 500);
}

function createControlWindow() {
  control = new BrowserWindow({
    ...loadSavedBounds(),
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    frame: false, // the page draws its own title strip (src/components/TitleBar.tsx); no Windows title bar or menu
    backgroundColor: WINDOW_BG,
    title: 'Deadlock Street Brawl Helper',
    icon: appIconPath(),
    show: !process.env.BRAWL_E2E,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false, // the capture loop runs here while the game is in front of this window
    },
  });
  control.setMenuBarVisibility(false);
  control.removeMenu();
  control.on('resize', scheduleSaveBounds);
  control.on('move', scheduleSaveBounds);
  // A drag must only move the window: if the system changes its size mid-drag (display scaling rounding), put it back.
  let dragSize: [number, number] | null = null;
  control.on('will-move', () => {
    dragSize ??= control!.getSize() as [number, number];
  });
  control.on('moved', () => {
    if (dragSize && alive(control)) {
      const [w, h] = control.getSize();
      if (w !== dragSize[0] || h !== dragSize[1]) {
        log('electron-main', 'warn', 'window.drag.resized', { before: dragSize, after: [w, h] });
        control.setSize(dragSize[0], dragSize[1]);
      }
    }
    dragSize = null;
  });
  logPreloadErrors(control);
  if (process.env.BRAWL_E2E) {
    // Under the e2e/demo harness, this window is driven entirely via executeJavaScript, never actually
    // looked at by a person -- setOpacity(0) keeps it fully composited (real paint, real content) while
    // making it 100% invisible regardless of its z-order, instead of trying to keep it out of the way via
    // position or z-order (see the comment above DEMO_MS for why those don't work here).
    control.once('ready-to-show', () => {
      control?.setOpacity(0);
      control?.showInactive();
    });
  }
  loadRoute(control, '#/');
  control.on('closed', () => {
    control = null;
    app.quit();
  });
}

/** win:latency sets this: its overlay is invisible (opacity 0), and a topmost window would still list as on top of the
 *  person's desktop. win:e2e keeps the real topmost overlay and checks it. */
const overlayNotTop = !!process.env.BRAWL_OVERLAY_NOT_TOP;
function overlayOnTop(move = false) {
  if (!alive(overlay) || overlayNotTop) return;
  overlay.setAlwaysOnTop(true, 'screen-saver');
  if (move) overlay.moveTop();
}

function createOverlayWindow() {
  overlay = new BrowserWindow({
    frame: false,
    transparent: true,
    alwaysOnTop: !overlayNotTop,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    resizable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  logPreloadErrors(overlay);
  // Click-through, with no forwarded mouse messages: Electron implements `forward` with a system-wide low-level mouse
  // hook (WH_MOUSE_LL) whose callback runs on this process's main thread, so every mouse move on the PC passes through
  // a below-normal-priority process while the overlay exists (0.6.0: suspected cause of the changed aim feel). The plate
  // hover is fed from `overlayCursorTick` instead, only while a draft shows. The harness's synthetic moves reach the page
  // directly (sendInputEvent).
  overlay.setIgnoreMouseEvents(true);
  overlayIgnoresMouseEvents = true;
  overlayOnTop();
  // Under the harness nobody looks at the overlay (checks read it via capturePage/executeJavaScript), and it
  // is always-on-top: left visible it would draw over whatever the person is working in. Same opacity-0
  // approach as the control window above.
  if (process.env.BRAWL_E2E) overlay.setOpacity(0);
  loadRoute(overlay, '#/overlay');
  overlay.on('closed', () => {
    overlay = null;
  });
}

/** Sends the loading screen's hero name box to the page when it shows (every LOADING_SEND_MS, LOADING_SEND_MAX times). */
function sendLoadingName(found: Rect, grab: GrabRegion) {
  const crop = probeLoadingName(found, grab);
  if (!crop) {
    loadingSent = 0;
    return;
  }
  clearBlack('loading'); // the loading screen's probe region is black, but the screen is readable: not fullscreen
  probedRound = 0; // a new match: its round 1 banner is new even if the last match ended in round 1
  if (loadingSent >= LOADING_SEND_MAX || Date.now() - loadingSentAt < LOADING_SEND_MS) return;
  loadingSent++;
  loadingSentAt = Date.now();
  sendControl(CHANNELS.loadingName, crop);
  log('electron-main', 'info', 'loading.name.sent', { n: loadingSent });
}

/** True when the game window fills its monitor (physical px): exclusive fullscreen always does. */
function coversMonitor(found: Rect): boolean {
  const d = screen.getDisplayMatching(toDipBounds(found));
  const b = process.platform === 'win32' ? screen.dipToScreenRect(null, d.bounds) : d.bounds;
  return (
    Math.abs(b.x - found.x) <= 2 &&
    Math.abs(b.y - found.y) <= 2 &&
    Math.abs(b.width - found.width) <= 2 &&
    Math.abs(b.height - found.height) <= 2
  );
}

/** One poll of the black-capture rule. The screen is read only while the game is foreground (pixels of another window
 *  covering it are never read); test mode reads the dummy's picture and counts as foreground and full-monitor. */
function stepBlackProbe(found: Rect | null, testShot: GrabRegion | null) {
  const foreground = !!found && (!!testShot || isGameForeground());
  const read = !!found && foreground && probeIsBlack(found, testShot ?? grabScreenRegion);
  const fullMonitor = !!found && (!!testShot || coversMonitor(found));
  const was = black.black;
  black = stepBlack(black, { type: 'probe', now: Date.now(), black: read, foreground, fullMonitor }, blackMs);
  if (read !== lastProbeBlack || black.black !== was) {
    lastProbeBlack = read;
    log('electron-main', 'info', 'probe.black', { read, hint: black.black, foreground, fullMonitor });
  }
}

/** Test mode: a GrabRegion over the dummy's current screenshot, scaled to the dummy's size (BGRA like GDI). */
let testShotCache: { key: string; bgra: Buffer; width: number } | null = null;
function testGrab(found: Rect): GrabRegion | null {
  const key = `${testFrame} ${found.width}x${found.height}`;
  if (testShotCache?.key !== key) {
    const img = nativeImage.createFromPath(demoImagePath(testFrame));
    if (img.isEmpty()) return null;
    const scaled = img.resize({ width: found.width, height: found.height, quality: 'good' });
    testShotCache = { key, bgra: scaled.toBitmap(), width: found.width };
  }
  const { bgra, width } = testShotCache;
  return (x, y, w, h) => {
    const out = new Uint8Array(w * h * 4);
    const x0 = x - found.x,
      y0 = y - found.y;
    for (let j = 0; j < h; j++) {
      const from = ((y0 + j) * width + x0) * 4;
      if (from < 0 || from + w * 4 > bgra.length) return null;
      out.set(bgra.subarray(from, from + w * 4), j * w * 4);
    }
    return out;
  };
}

/** Snaps a physical-pixel screen rect to the DIPs `setBounds` expects on the display it's on. */
function toDipBounds(rect: Rect) {
  const display = screen.getDisplayMatching({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
  const scale = display.scaleFactor || 1;
  return {
    x: Math.round(rect.x / scale),
    y: Math.round(rect.y / scale),
    width: Math.round(rect.width / scale),
    height: Math.round(rect.height / scale),
  };
}

function rectsEqual(a: Rect | null, b: Rect | null) {
  if (!a || !b) return a === b;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** Native window handles for this app's own windows (except the test-mode dummy, which stands in for the game), so findGameWindow can never latch onto them even if
 *  a title match somehow slipped through. */
function ownWindowHandles(includeTest = false): Set<bigint> {
  const handles = new Set<bigint>();
  for (const w of BrowserWindow.getAllWindows()) {
    if (w === testWindow && !includeTest) continue; // the dummy game window must be findable as the game
    try {
      handles.add(w.getNativeWindowHandle().readBigUInt64LE());
    } catch {
      /* not on win32, or window already destroyed */
    }
  }
  return handles;
}

/** The window the app treats as the game. In test mode that is the dummy, matched by its own handle, so a real
 *  Deadlock that is also open is left alone (never found, captured, probed or covered by the overlay). Under
 *  BRAWL_E2E with no dummy there is no game at all: a harness run never reads a window it did not create. */
function findTarget(): Rect | null {
  if (alive(testWindow)) {
    let only: bigint;
    try {
      only = testWindow.getNativeWindowHandle().readBigUInt64LE();
    } catch {
      return null;
    }
    return findGameWindow(GAME_WINDOW_TITLE, ownWindowHandles(), only);
  }
  if (process.env.BRAWL_E2E) return null;
  return findGameWindow(GAME_WINDOW_TITLE, ownWindowHandles());
}

function currentDot(): DotState | null {
  const fg = !probeMode() || isGameForeground();
  if (!lobbyDotVisible(lobby, fg)) return null;
  return dotState({ captureFailed, capturing: captureWanted || !!lastOverlayState?.draft });
}
/** Sends the overlay the control window's last state plus the dot (which only the main process knows). */
function relayOverlay() {
  const state = { ...(lastOverlayState ?? BLANK_OVERLAY), dot: lastDot, notice: noticeText };
  overlayWanted = overlayHasContent(state);
  syncOverlay();
  if (alive(overlay) && !overlay.webContents.isDestroyed()) overlay.webContents.send(CHANNELS.overlayState, state);
}
/** Works out the one problem to show; a new one goes to the window and to the overlay for 5 s. */
function refreshProblem(found: Rect | null) {
  const env: Env = {
    found: !!found,
    width: found?.width ?? 0,
    height: found?.height ?? 0,
    borderless: found ? gameWindowIsBorderless() : null,
    black: black.black,
    denied: captureFailed,
    f8InUse,
  };
  if (JSON.stringify(env) !== JSON.stringify(lastEnv)) {
    lastEnv = env;
    sendControl(CHANNELS.env, env);
  }
  const next = problemFor(env);
  if (next === problem) return;
  problem = next;
  sendControl(CHANNELS.problem, next);
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeText = next ? PROBLEM_TEXT[next] : null;
  if (next) {
    noticeTimer = setTimeout(() => {
      noticeText = null;
      relayOverlay();
    }, NOTICE_MS);
  }
  relayOverlay();
}
/** Recomputes the dot; resends the overlay state only when it changed. */
function refreshDot() {
  const d = currentDot();
  if (d === lastDot) return;
  lastDot = d;
  relayOverlay();
}

// Probe diagnostics (requirement: why automatic detection misses): one line whenever the reason the probe is not
// hitting changes, never per tick. Reasons: not foreground, screen grab failed, glyph not read.
let lastProbeFact = '';
function logProbeMiss(foreground: boolean) {
  const fact = foreground ? 'glyph-not-read' : 'not-foreground';
  if (fact === lastProbeFact) return;
  lastProbeFact = fact;
  log('electron-main', 'info', 'draft.probe.miss', { reason: fact });
}

function syncDetectKey(gameExists: boolean) {
  const act = shouldRegisterDetectKey(gameExists, f8Registered);
  if (act === 'register') {
    f8Registered = globalShortcut.register(DETECT_KEY, () => detectNow('f8'));
    f8InUse = !f8Registered;
    log('electron-main', f8Registered ? 'info' : 'warn', f8Registered ? 'detect.key.registered' : 'detect.key.in-use');
    sendControl(CHANNELS.detectKeyState, f8InUse);
  } else if (act === 'unregister') {
    globalShortcut.unregister(DETECT_KEY);
    f8Registered = false;
    f8InUse = false;
    sendControl(CHANNELS.detectKeyState, false);
  } else if (gameExists && !f8Registered && f8InUse === false) {
    /* unreachable: register always sets one of the two */
  }
}

/** Detect now (F8, button, tray): capture of the game on at once (bypassing the screen probe and the foreground
 *  check); the control window reads the first frame and reports hit or miss. Returns false without a game window. */
function detectNow(source: string): boolean {
  if (!lastRect) {
    // the poll may not have found the window yet: look right now instead of refusing
    const found = findTarget();
    if (found) {
      lastRect = found;
      sendControl(CHANNELS.gameRect, found);
      if (alive(overlay)) overlay.setBounds(toDipBounds(found));
      syncOverlay();
      syncDetectKey(true);
    }
  }
  if (!lastRect) return false;
  log('electron-main', 'info', 'detect.request', { source });
  captureFailed = false;
  captureHeld = false;
  captureWanted = true;
  emitCaptureState();
  refreshDot();
  sendControl(CHANNELS.detectRun, source);
  return true;
}

// Plate hover without a mouse hook: while a draft shows (50 ms), or while the lobby dot shows with the game in front
// (400 ms), main reads the cursor and sends it in overlay pixels. Stopped otherwise, so nothing wakes up when idle.
let overlayCursorTimer: ReturnType<typeof setTimeout> | null = null;
let lastCursorKey = '';
function overlayCursorTick() {
  overlayCursorTimer = null;
  if (process.env.BRAWL_E2E || !alive(overlay) || !overlay.isVisible()) return;
  const draft = !!lastOverlayState?.draft;
  if (!draft && !(lastDot !== null && isGameForeground())) return;
  const pt = screen.getCursorScreenPoint();
  const b = overlay.getBounds();
  const inside = pt.x >= b.x && pt.y >= b.y && pt.x < b.x + b.width && pt.y < b.y + b.height;
  const key = inside ? `${pt.x - b.x},${pt.y - b.y}` : '';
  if (key !== lastCursorKey) {
    lastCursorKey = key;
    overlay.webContents.send(CHANNELS.overlayCursor, inside ? { x: pt.x - b.x, y: pt.y - b.y } : null);
  }
  overlayCursorTimer = setTimeout(overlayCursorTick, draft ? 50 : 400);
}
function syncOverlayCursor() {
  if (overlayCursorTimer || process.env.BRAWL_E2E) return;
  if (alive(overlay) && overlay.isVisible()) overlayCursorTimer = setTimeout(overlayCursorTick, 0);
}

/** Shows or hides the overlay window to match `overlayWanted`, the game window and the toggle. */
function syncOverlay() {
  if (!alive(overlay)) return;
  const rect = lastRect;
  const show = !!rect && (overlayWanted || lastDot !== null) && overlayEnabled;
  if (rect && show && !overlay.isVisible()) {
    overlay.setBounds(toDipBounds(rect));
    overlay.showInactive();
    overlayOnTop(true);
  } else if (!show && overlay.isVisible()) {
    overlay.hide();
  }
  syncOverlayCursor();
}

// How often the overlay is pushed back on top of the game while it is showing. It is also re-asserted at once when it
// is shown, when the game window moves, and when the game becomes the foreground window again.
const OVERLAY_REASSERT_MS = 2000;

function startRectPolling() {
  if (pollTimer) return;
  let lastReassert = 0;
  let gameWasForeground = false;
  let quiet = false;
  let tickEma = 0;
  const tick = () => {
    const t0 = performance.now();
    const found = findTarget();
    let reassert = false;
    if (!rectsEqual(found, lastRect)) {
      lastRect = found;
      log('electron-main', 'info', found ? 'window.found' : 'window.lost', found ?? undefined);
      if (__DEV_TOOLS__) sessions().endMatch(); // a window lost and found is a new match
      sendControl(CHANNELS.gameRect, found);
      if (found && alive(overlay)) overlay.setBounds(toDipBounds(found));
      syncOverlay();
      reassert = true;
      captureFailed = false;
      captureHeld = false;
    }
    syncDetectKey(!!found);
    // Test mode reads the dummy's own picture, never the screen: the same probes, run on the frame it shows.
    const testShot = found && alive(testWindow) && !testVideo ? testGrab(found) : null;
    stepBlackProbe(found, testShot);
    if (found && testShot) sendLoadingName(found, testShot);
    refreshProblem(found);
    lobby = stepLobby(lobby, { type: 'tick', found: !!found, now: Date.now() });
    refreshDot();
    // Real game: capture stays off until the draft screen shows up. Only sample the screen while the game is the
    // foreground window (so pixels of some other window covering it are never read), and only a few hundred pixels.
    if (!found) {
      captureWanted = false;
      captureHeld = false;
      probedRound = 0;
    } else if (!probeMode()) captureWanted = !captureHeld;
    else if (!captureWanted && isGameForeground()) {
      const hit = perf.time('probe', () => probeShopScreen(found, grabScreenRegion));
      if (!hit) {
        // The round banner shows before the first cards: the first sight of a new round number turns capture on and
        // warms the OCR engines, so the first card read does not pay for them.
        const round = perf.time('probe.round', () => probeRound(found, grabScreenRegion));
        if (round > 0 && round !== probedRound) {
          probedRound = round;
          captureWanted = true;
          idleAt = 0;
          sendControl(CHANNELS.roundStart, round);
          log('electron-main', 'info', 'round.probe', { round });
        }
        if (round > 0) clearBlack('round');
        sendLoadingName(found, grabScreenRegion);
      }
      if (!hit) idleAt = 0;
      else if (idleAt && Date.now() - idleAt < PROBE_REARM_MS) {
        // the screen the capture just gave up on (the probe sees a CHOICE glyph the full read does not): do not
        // start it again at once, or Start/Stop flips every few seconds
      } else {
        idleAt = 0;
        captureWanted = true;
        log('electron-main', 'info', 'draft.probe.hit');
      }
    }
    if (found && probeMode() && !captureWanted) logProbeMiss(isGameForeground());
    emitCaptureState();
    // The game re-focusing (e.g. after an alt-tab elsewhere, or a fullscreen toast) can cover the overlay even though
    // it's marked always-on-top, so push it back on top -- when the game regains the foreground and otherwise every
    // couple of seconds, not on every tick.
    if (found && alive(overlay) && overlay.isVisible()) {
      const fg = isGameForeground();
      const now = Date.now();
      if (reassert || (fg && !gameWasForeground) || now - lastReassert >= OVERLAY_REASSERT_MS) {
        overlayOnTop(true);
        lastReassert = now;
      }
      gameWasForeground = fg;
    } else gameWasForeground = false;
    quiet = !!found && !captureWanted && probeMode() && !isGameForeground();
    const took = performance.now() - t0;
    tickEma = tickEma === 0 ? took : tickEma * 0.8 + took * 0.2;
    if (__DEV_TOOLS__) perf.record('poll.tick', took);
    const idle = !found || (quiet && !alive(testWindow));
    pollTimer = setTimeout(
      tick,
      idle ? (found ? IDLE_POLL_MS : NO_GAME_POLL_MS) : tickEma > POLL_TICK_SLOW_MS ? SLOW_POLL_MS : ACTIVE_POLL_MS,
    );
  };
  pollTimer = setTimeout(tick, 0);
}

/** Dev only: CPU and memory of every Electron process, summarised with the other timings. */
function startProcessMetrics() {
  if (!perf.enabled) return;
  const t = setInterval(() => {
    const procs = app.getAppMetrics().map((m) => ({
      type: m.type,
      pid: m.pid,
      cpuPercent: Math.round(m.cpu.percentCPUUsage * 10) / 10,
      memoryMB: Math.round(m.memory.workingSetSize / 1024),
    }));
    const total = Math.round(procs.reduce((a, p) => a + p.cpuPercent, 0) * 10) / 10;
    log('electron-main', 'info', 'process.metrics', { totalCpuPercent: total, processes: procs });
  }, 10_000);
  t.unref();
}

/** Below-normal priority for every process this app has running (see the top of the file). */
function lowerAllPriorities() {
  if (process.env.BRAWL_E2E) return;
  for (const m of app.getAppMetrics()) {
    try {
      os.setPriority(m.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      /* already gone */
    }
  }
}

function testState() {
  return { on: alive(testWindow), frame: testFrame, frames: testFrames(), message: testMessage, video: testVideo };
}
function broadcastTestState() {
  sendControl(CHANNELS.testModeState, testState());
}

/** (Re)creates the overlay window if it was closed, so test mode and the shortcut keep working after the
 *  person closes it. */
function ensureOverlay() {
  if (!alive(overlay)) createOverlayWindow();
}

/** Points the dummy window at a draft screenshot and resolves once the image has decoded. */
async function showTestFrame(win: BrowserWindow, frame: string): Promise<boolean> {
  const url = pathToFileURL(demoImagePath(frame)).href;
  try {
    return await win.webContents.executeJavaScript(
      `(async () => { const v = document.getElementById('vid'); v.pause(); v.removeAttribute('src'); v.load();
        v.style.display = 'none'; const i = document.getElementById('shot'); i.style.display = 'block';
        i.src = ${JSON.stringify(url)};
        try { await i.decode(); } catch { return false; } return i.naturalWidth > 0; })()`,
    );
  } catch (err) {
    log('electron-main', 'warn', 'testmode.frame.fail', { frame, message: String(err) });
    return false;
  }
}

let controlBoundsBeforeTest: Electron.Rectangle | null = null;

/** Test mode on a real desktop: the dummy game window goes to the left edge of the work area and the control window
 *  fills what is left on the right, so both can be seen at once (the overlay follows the dummy on its own). */
function arrangeSideBySide(dummy: BrowserWindow) {
  const wa = screen.getDisplayMatching(dummy.getBounds()).workArea;
  dummy.setPosition(wa.x, wa.y);
  if (!alive(control)) return;
  const dw = dummy.getBounds().width;
  if (!controlBoundsBeforeTest) controlBoundsBeforeTest = control.getBounds();
  if (control.isMaximized() || control.isMinimized()) control.restore();
  control.setBounds({ x: wa.x + dw, y: wa.y, width: Math.max(360, wa.width - dw), height: wa.height });
}

/** Turns test mode on: opens a visible dummy game window (titled exactly "Deadlock", borderless, 16:9, showing
 *  a real draft screenshot) that the normal capture path then finds and reads like the real game. Works with a
 *  real "Deadlock" window open: while test mode is on only the dummy is the game (see findTarget). */
async function startTestMode(frame?: string) {
  if (alive(testWindow)) return testState();
  // A real Deadlock may be open: findTarget() then follows the dummy by its handle and leaves the game alone.
  testMessage = null;
  const frames = testFrames();
  if (frame && frames.includes(frame)) testFrame = frame;
  else if (!frames.includes(testFrame)) testFrame = frames[0] ?? testFrame;
  ensureOverlay();
  // 1920x1080 *physical* px whatever the display scaling: the recogniser needs roughly 1080p to read the
  // round/choice glyphs, like a real game window.
  const sf = screen.getPrimaryDisplay().scaleFactor || 1;
  const win = new BrowserWindow({
    width: Math.round(1920 / sf),
    height: Math.round(1080 / sf),
    useContentSize: true,
    frame: false, // borderless like the game: window capture includes any chrome, which would skew the layout
    resizable: false,
    show: false,
    title: GAME_WINDOW_TITLE,
    backgroundColor: '#000000',
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  testWindow = win;
  win.on('page-title-updated', (e) => e.preventDefault()); // keep the exact game title
  win.on('closed', () => {
    if (testWindow === win) testWindow = null;
    broadcastTestState();
  });
  // A real file:// page (not a data: URL): the screenshots are >1MB, past what data: URLs load reliably.
  const html = `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;overflow:hidden;background:#000">
    <img id="shot" style="width:100vw;height:100vh;object-fit:fill;display:block" />
    <video id="vid" muted playsinline style="width:100vw;height:100vh;object-fit:fill;display:none;background:#000"></video></body></html>`;
  const tmpHtmlPath = path.join(app.getPath('temp'), 'brawl-test-mode.html');
  writeFileSync(tmpHtmlPath, html);
  await win.loadFile(tmpHtmlPath);
  const decoded = await showTestFrame(win, testFrame);
  if (!alive(win)) return testState();
  win.setTitle(GAME_WINDOW_TITLE);
  win.showInactive();
  if (Math.round(win.getContentBounds().width * sf) < 1920)
    resizeWindowPhysical(win.getNativeWindowHandle(), 1920, 1080);
  // Harness only: a transparent (opacity < 1) window is not offered by window capture at all, so the dummy is
  // fully opaque but pushed to the bottom of the z-order so it never covers the person's other windows.
  if (process.env.BRAWL_E2E) sendWindowToBottom(win.getNativeWindowHandle());
  else arrangeSideBySide(win);
  log('electron-main', 'info', 'testmode.start', { frame: testFrame, decoded, bounds: win.getBounds() });
  broadcastTestState();
  return testState();
}

/** Turns test mode off: closes the dummy window (and only that) and hides the overlay it was driving. */
function stopTestMode(message: string | null = null) {
  endTestVideo();
  const win = testWindow;
  testWindow = null;
  testMessage = message;
  if (alive(win)) win.close();
  if (controlBoundsBeforeTest && alive(control)) control.setBounds(controlBoundsBeforeTest);
  controlBoundsBeforeTest = null;
  lobby = initialLobby();
  captureHeld = false;
  refreshDot();
  if (alive(overlay) && !lastRect) overlay.hide();
  log('electron-main', 'info', 'testmode.stop');
  broadcastTestState();
  return testState();
}

async function setTestFrame(frame: string) {
  if (!alive(testWindow) || !testFrames().includes(frame)) return testState();
  testFrame = frame;
  captureHeld = false;
  endTestVideo();
  await showTestFrame(testWindow, frame);
  log('electron-main', 'info', 'testmode.frame', { frame });
  broadcastTestState();
  return testState();
}

const lastVideoFile = () => path.join(app.getPath('userData'), 'test-video.json');

/** The labels of the OBS recording (dev copy of the repo only: `scripts/` is not packaged), or null. */
let videoLabels: LabelFile | null | undefined;
function loadVideoLabels(): LabelFile | null {
  if (videoLabels === undefined) {
    try {
      videoLabels = JSON.parse(
        readFileSync(path.join(__dirname, '..', 'scripts', 'video-truth', 'labels.json'), 'utf8'),
      ) as LabelFile;
    } catch {
      videoLabels = null;
    }
  }
  return videoLabels;
}
interface TimedSet {
  timing: import('../src/brawl/setTiming').SetTiming;
  names: string[];
  match: LabelMatch | null;
  msText: string;
  /** What the plates say: the card to take (name), a re-roll call, tier letters, the hero, how many `?` plates. */
  best: string | null;
  reroll: boolean;
  grades: string[];
  hero: string;
  unsure: number;
}
/** Per accepted set while a video plays: its labelled start mark and the `<n> ms` text, worked out once. */
const timedSets = new Map<string, { wall: number; p: Promise<TimedSet> }>();
/** The video's position at wall time `wall` (Date.now): the read is a round trip to the dummy while the video plays on,
 *  so the time it reports is wound back by how long after `wall` the dummy sampled it. */
async function videoNow(wall = Date.now()): Promise<number> {
  const w = testWindow;
  if (!alive(w)) throw new Error('no dummy');
  const v = await readTestVideo(w);
  return v.playing ? v.time - (v.wall - wall) / 1000 : v.time;
}
function timedSet(state: import('../src/brawl/draw').OverlayState): Promise<TimedSet> {
  const timing = state.timing!;
  // the same cards dealt again later (another run of the video) are a new accept: keyed by when it was first seen
  const had = timedSets.get(timing.setKey);
  let p = had && had.wall === timing.firstSeenWall ? had.p : undefined;
  if (!p) {
    p = (async () => {
      const videoAt = await videoNow(Date.now());
      const names = state.reads
        .filter((r) => r.present && !r.unsure)
        .map((r) => state.advice?.ranked.find((x) => x.itemId === r.itemId)?.name ?? '');
      const match = matchLabel(loadVideoLabels(), testVideo?.name ?? '', names, videoAt);
      // the plates print ms from the last card landing (the advice budget's start); `~` from the first card when no
      // landing was seen
      const last = timing.lastCardWall;
      const ms = last !== null ? Date.now() - last : Date.now() - timing.firstSeenWall;
      const card = (id: number | null) => state.advice?.ranked.find((x) => x.itemId === id);
      return {
        timing,
        names,
        match,
        msText: msLabel(ms, last === null),
        best: card(state.bestId)?.name ?? null,
        reroll: !!state.reroll,
        grades: state.reads.filter((r) => r.present && !r.unsure).map((r) => card(r.itemId)?.grade ?? '-'),
        hero: state.advice?.hero ?? '',
        unsure: state.reads.filter((r) => r.present && r.unsure).length,
      };
    })();
    timedSets.set(timing.setKey, { wall: timing.firstSeenWall, p });
  }
  return p;
}
const videoLatencyFile = () => path.join(app.getPath('userData'), 'video-latency.json');
/** Sets already logged: an overlay redraw of the same plates later (a dot change, a jump in the video) is not a new row. */
const loggedSets = new Set<string>();
async function logVideoAdvice(setKey: string) {
  const had = timedSets.get(setKey);
  const once = `${setKey}|${had?.wall}`;
  if (!had || !testVideo || loggedSets.has(once)) return;
  loggedSets.add(once);
  const p = had.p;
  const drawnWall = Date.now();
  try {
    const [info, videoAt, landAt] = await Promise.all([
      p,
      videoNow(drawnWall),
      had.p.then((i) => (i.timing.lastCardWall !== null ? videoNow(i.timing.lastCardWall) : null)),
    ]);
    const t = info.timing;
    const newMs = info.match
      ? Math.round((videoAt - info.match.appearAt) * 1000)
      : Math.round(drawnWall - t.firstSeenWall);
    const row = {
      at: new Date().toISOString(),
      file: testVideo.name,
      stretch: info.match?.stretch ?? null,
      draft: info.match?.draft ?? null,
      items: info.names,
      grades: info.grades,
      unsure: info.unsure,
      best: info.best,
      reroll: info.reroll,
      hero: info.hero,
      videoAt: Math.round(videoAt * 1000) / 1000,
      appearAt: info.match?.appearAt ?? null,
      approx: !info.match,
      newMs,
      // the last card landing, ms from the label's `appear` (the picture's video time), and advice ms after it
      lastCard: info.match && landAt !== null ? Math.round((landAt - info.match.appearAt) * 1000) : null,
      fromLast: t.lastCardWall !== null ? Math.round(drawnWall - t.lastCardWall) : null,
      capture: t.capture,
      read: t.read,
      ocr: t.ocr,
      settle: t.settle,
      draw: Math.max(0, drawnWall - (t.sentWall ?? drawnWall)),
    };
    log('electron-main', 'info', 'video.advice', row);
    let rows: unknown[] = [];
    try {
      rows = JSON.parse(readFileSync(videoLatencyFile(), 'utf8')) as unknown[];
    } catch {
      rows = [];
    }
    rows.push(row);
    writeFileSync(videoLatencyFile(), JSON.stringify(rows, null, 1));
  } catch {
    /* the dummy closed meanwhile */
  }
}

/** Stops the video poll and forgets the video (the dummy page itself is reset by showTestFrame or closed). */
function endTestVideo() {
  if (testVideoTimer) clearInterval(testVideoTimer);
  testVideoTimer = null;
  testVideo = null;
  timedSets.clear();
  loggedSets.clear();
  tintOverlayForVideo(false);
}

/** While a video plays the overlay draws in magenta, so it cannot be mistaken for the teal plates in the footage. */
function tintOverlayForVideo(on: boolean) {
  if (!alive(overlay)) return;
  const js = on
    ? `document.documentElement.style.setProperty('--teal','#ff4fd8');document.documentElement.style.setProperty('--teal-ink','#2a0624')`
    : `document.documentElement.style.removeProperty('--teal');document.documentElement.style.removeProperty('--teal-ink')`;
  void overlay.webContents.executeJavaScript(js).catch(() => undefined);
}

/** Reads the dummy's video element: time, length, playing, and an error if the file would not play. */
/** A video read without its sample time (the test state the control window gets has no use for it). */
const videoState = ({ wall: _wall, ...v }: Awaited<ReturnType<typeof readTestVideo>>) => v;
async function readTestVideo(
  win: BrowserWindow,
): Promise<{ time: number; duration: number; playing: boolean; error: string | null; wall: number }> {
  return win.webContents.executeJavaScript(
    `(() => { const v = document.getElementById('vid');
      return { time: v.currentTime, wall: Date.now(), duration: Number.isFinite(v.duration) ? v.duration : 0, playing: !v.paused && !v.ended,
        error: v.error ? 'This video will not play (code ' + v.error.code + ')' : null }; })()`,
  );
}

/** Puts a video file in the dummy window and starts it at normal speed, muted. Manual check only: nothing calls this
 *  but the person's own button, so no test, harness or CI run ever plays a video. */
async function playTestVideo(win: BrowserWindow, file: string): Promise<string | null> {
  const url = pathToFileURL(file).href;
  try {
    return await win.webContents.executeJavaScript(
      `(async () => { const i = document.getElementById('shot'); i.style.display = 'none';
        const v = document.getElementById('vid'); v.style.display = 'block'; v.muted = true; v.playbackRate = 1;
        v.src = ${JSON.stringify(url)};
        try { await v.play(); } catch (e) { return v.error ? 'This video will not play (code ' + v.error.code + ')' : String(e); }
        return null; })()`,
    );
  } catch (err) {
    return String(err);
  }
}

/** Plays `file` in the dummy and polls its time for the control window. */
async function openTestVideo(win: BrowserWindow, file: string) {
  endTestVideo();
  captureHeld = false;
  const error = await playTestVideo(win, file);
  testVideo = { name: path.basename(file), time: 0, duration: 0, playing: !error, error };
  tintOverlayForVideo(!error);
  log('electron-main', error ? 'warn' : 'info', 'testmode.video', { file: path.basename(file), error });
  testVideoTimer = setInterval(() => {
    const w = testWindow;
    if (!alive(w) || !testVideo) return endTestVideo();
    void readTestVideo(w)
      .then((r) => {
        if (!testVideo) return;
        testVideo = { ...testVideo, ...videoState(r), error: r.error ?? testVideo.error };
        broadcastTestState();
      })
      .catch(() => undefined);
  }, 500);
  broadcastTestState();
}

/** Test mode video controls from the control window: open (file picker), play, pause, seek (seconds), close
 *  (back to the screenshot). Returns the test-mode state with the video's time. */
async function testVideoAction(action: TestVideoAction) {
  const win = testWindow;
  if (!alive(win)) return testState();
  if (action.type === 'close') {
    endTestVideo();
    await showTestFrame(win, testFrame);
    log('electron-main', 'info', 'testmode.video.close');
    broadcastTestState();
    return testState();
  }
  if (action.type === 'open') {
    let last: string | undefined;
    try {
      last = (JSON.parse(readFileSync(lastVideoFile(), 'utf8')) as { file?: string }).file;
    } catch {
      last = undefined;
    }
    const opts: Electron.OpenDialogOptions = {
      title: 'Pick a video for test mode',
      defaultPath: last,
      properties: ['openFile'],
      filters: [{ name: 'Video', extensions: [...VIDEO_EXTENSIONS] }],
    };
    const picked = alive(control) ? await dialog.showOpenDialog(control, opts) : await dialog.showOpenDialog(opts);
    const file = picked.canceled ? undefined : picked.filePaths[0];
    if (!file || !alive(win)) return testState();
    try {
      writeFileSync(lastVideoFile(), JSON.stringify({ file }));
    } catch {
      /* only a convenience */
    }
    await openTestVideo(win, file);
    broadcastTestState();
    return testState();
  }
  if (!testVideo) return testState();
  const js =
    action.type === 'play'
      ? `document.getElementById('vid').play().catch(() => undefined)`
      : action.type === 'pause'
        ? `document.getElementById('vid').pause()`
        : `(() => { const v = document.getElementById('vid'); v.currentTime = ${seekTarget(action.to, testVideo.duration)}; })()`;
  try {
    await win.webContents.executeJavaScript(js);
    testVideo = { ...testVideo, ...videoState(await readTestVideo(win)) };
  } catch {
    /* the dummy closed */
  }
  broadcastTestState();
  return testState();
}

/** Composites the test-mode dummy window and overlay windows' own rendered pixels into one PNG, via
 *  webContents.capturePage() -- Electron's internal compositor output -- rather than an OS-level screen
 *  copy. Needed because the demo windows are deliberately opacity-0 (see the comment above alive()) so
 *  they never visibly cover the user's other work; an OS-level screenshot of that screen region would just
 *  show whatever's really behind them, but capturePage() reads each window's own buffer directly regardless
 *  of opacity or z-order, so it still proves the real recognise -> advise -> draw pipeline drew boxes.
 *  Composited via a throwaway <canvas> in the control window's own renderer (drawImage layers backdrop then
 *  the transparent overlay on top, preserving overlay alpha) since there's no Node-side image compositor
 *  available here. Returns null if test mode isn't currently running. */
async function captureTestComposite(): Promise<Buffer | null> {
  if (!alive(testWindow) || !alive(overlay) || !alive(control)) return null;
  const backdrop = testWindow;
  const ov = overlay;
  // Chromium suspends compositing an opacity-0 window (same as an occluded or offscreen one -- see the
  // comment above DEMO_MS), so capturePage() right after setOpacity(0) is set can return a stale/blank
  // frame from before it went invisible. Flip to visible just long enough to force one real frame (two
  // rAF callbacks guarantees a compositor frame actually landed, not just a script tick), capture, then
  // immediately flip back -- the visible window exists for at most a couple of frames (~30ms), not the
  // whole demo, so it reads as a capture artifact rather than something blocking the user's screen.
  backdrop.setOpacity(1);
  const forceFrame = 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))';
  await backdrop.webContents.executeJavaScript(forceFrame);
  const bgImage = await backdrop.webContents.capturePage();
  backdrop.setOpacity(0);
  const bgDataUrl = bgImage.toDataURL();
  // NOT ov.webContents.capturePage(): Electron's capturePage() flattens a transparent BrowserWindow to an
  // opaque RGB bitmap (confirmed via sharp: hasAlpha=false on the captured PNG even though the window is
  // `transparent: true`), so drawing that over the backdrop blotted out the whole draft screen with solid
  // near-black everywhere the overlay wasn't drawing a box. The overlay's own <canvas> element's own
  // toDataURL() is a real canvas rasterisation, not a window screenshot, so it keeps its real per-pixel
  // alpha -- only the stroked boxes/TAKE/RE-ROLL text are opaque, everywhere else is truly transparent.
  const fgDataUrl: string = await ov.webContents.executeJavaScript(
    "document.querySelector('canvas')?.toDataURL('image/png') ?? ''",
  );
  const composedDataUrl: string = await control.webContents.executeJavaScript(`
    (function () {
      return new Promise((resolve, reject) => {
        const bg = new Image();
        const fg = new Image();
        let loaded = 0;
        function onLoad() {
          loaded += 1;
          if (loaded < 2) return;
          const canvas = document.createElement('canvas');
          canvas.width = bg.naturalWidth;
          canvas.height = bg.naturalHeight;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(bg, 0, 0, canvas.width, canvas.height);
          ctx.drawImage(fg, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/png'));
        }
        bg.onerror = fg.onerror = () => reject(new Error('demo composite image failed to load'));
        bg.onload = onLoad;
        fg.onload = onLoad;
        bg.src = ${JSON.stringify(bgDataUrl)};
        fg.src = ${JSON.stringify(fgDataUrl)};
      });
    })()
  `);
  const base64 = composedDataUrl.slice(composedDataUrl.indexOf(',') + 1);
  return Buffer.from(base64, 'base64');
}

function setupDisplayMediaHandler() {
  // Serves the Deadlock window directly to getDisplayMedia in the renderer, so no picker dialog appears.
  // Never fall back to the first source in the list: capturing an arbitrary window when Deadlock isn't
  // running would silently show advice for whatever happened to be first instead of telling the user
  // the game isn't open.
  session.defaultSession.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      // In test mode only the dummy's own source qualifies, so nothing else can ever be captured. The app's own
      // windows are never listed by desktopCapturer, so the dummy is served by its media-source id directly.
      if (alive(testWindow)) {
        const id = testWindow.getMediaSourceId();
        log('electron-main', 'info', 'capture.chosen', { name: 'Deadlock (test dummy)' });
        callback({ video: { id, name: GAME_WINDOW_TITLE } as Electron.DesktopCapturerSource });
        return;
      }
      // A harness run (BRAWL_E2E) never captures a window it did not create, so with no dummy it denies.
      const sources = process.env.BRAWL_E2E ? [] : await desktopCapturer.getSources({ types: ['window'] });
      const ownIds = new Set(
        [alive(control) ? control.getMediaSourceId() : null, alive(overlay) ? overlay.getMediaSourceId() : null].filter(
          Boolean,
        ),
      );
      const match = sources.find((s) => !ownIds.has(s.id) && isGameWindowTitle(s.name, GAME_WINDOW_TITLE));
      log('electron-main', match ? 'info' : 'warn', match ? 'capture.chosen' : 'capture.denied', { name: match?.name });
      if (!match) {
        captureFailed = true;
        refreshDot();
        sendControl(CHANNELS.captureDenied);
        callback({}); // denies the request instead of falling back to an arbitrary window
        return;
      }
      callback({ video: match });
    },
    { useSystemPicker: false },
  );
}

/** Only real Windows electron.exe can find the game window or capture it (koffi's win32 calls and
 *  desktopCapturer's window matching both no-op elsewhere) — `npm run dev:electron` run inside WSL boots
 *  Linux Electron under WSLg instead, so warn loudly rather than let capture silently never find anything.
 *  `npm run win:dev` is what actually runs Windows Electron from WSL. */
function platformWarning(): string | null {
  if (process.platform === 'win32') return null;
  const msg = `platform.unsupported: process.platform=${process.platform}: run "npm run win:dev" from WSL (or "npm run dev:electron" from a Windows terminal in the synced Windows copy), not dev:electron inside WSL`;
  log('electron-main', 'warn', 'platform.unsupported', { platform: process.platform });
  return msg;
}

function setupIpc() {
  ipcMain.handle(CHANNELS.getGameRect, () => lastRect);
  ipcMain.handle(CHANNELS.readerStateGet, () => readerState());
  ipcMain.handle(CHANNELS.readText, async (_e, width: number, height: number, data: Uint8Array) => {
    if (!nameReader) return { text: '', ms: 0, error: 'reader-down' };
    const t0 = performance.now();
    try {
      const r = await nameReader.read(width, height, data);
      return { ...r, mainMs: Math.round(performance.now() - t0) };
    } catch (e) {
      return { text: '', ms: 0, error: (e as Error).message };
    }
  });
  ipcMain.on(CHANNELS.ocrPortGet, (e) => {
    const { port1, port2 } = new MessageChannelMain();
    port1.on('message', (m) => {
      const q = m.data as { id: number; width: number; height: number; data: Uint8Array; sentWall: number };
      const got = performance.timeOrigin + performance.now();
      const answer = (r: { text: string; ms: number; error?: string }) => {
        const now = performance.timeOrigin + performance.now();
        const hops = {
          toPage: Math.round(got - q.sentWall),
          ipc: 0,
          main: Math.round(now - got),
          helper: Math.round(r.ms),
          replyWall: now,
        };
        port1.postMessage({ type: 'ocrResult', id: q.id, text: r.text, ms: r.ms, error: r.error, hops });
      };
      if (!nameReader) return answer({ text: '', ms: 0, error: 'reader-down' });
      nameReader
        .read(q.width, q.height, q.data)
        .then(answer, (err: Error) => answer({ text: '', ms: 0, error: err.message }));
    });
    port1.start();
    e.sender.postMessage(CHANNELS.ocrPort, null, [port2]);
  });
  ipcMain.handle(CHANNELS.captureStateGet, () => captureState());
  ipcMain.on(CHANNELS.captureIdle, () => {
    if (!probeMode()) return; // test mode / harness: capture just follows the window
    captureWanted = false;
    idleAt = Date.now();
    emitCaptureState();
  });
  ipcMain.handle(CHANNELS.detectNow, () => detectNow('button'));
  ipcMain.handle(CHANNELS.detectKeyGet, () => f8InUse);
  ipcMain.handle(CHANNELS.problemGet, () => problem);
  ipcMain.handle(CHANNELS.envGet, () => lastEnv);
  ipcMain.on(CHANNELS.detectMiss, () => {
    captureWanted = false;
    captureHeld = true;
    emitCaptureState();
    refreshDot();
  });
  if (__DEV_TOOLS__) {
    ipcMain.on(DEV_CHANNELS.saveDebugFrame, (_e, dataUrl: string) => {
      try {
        const file = path.join(app.getPath('userData'), 'detect-frame.png');
        writeFileSync(file, Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64'));
        log('electron-main', 'info', 'detect.frame.saved', { file });
      } catch (e) {
        log('electron-main', 'warn', 'detect.frame.failed', { message: String(e) });
      }
    });
    ipcMain.on(DEV_CHANNELS.debugState, (_e, on: boolean) => {
      sessions().enabled = !!on;
      if (!on) sessions().discard();
    });
    ipcMain.on(DEV_CHANNELS.sessionFrame, (_e, frame: FrameShot) => sessions().addFrame(frame));
    ipcMain.on(DEV_CHANNELS.sessionDraft, (_e, rec: DraftRecord) => {
      sessions()
        .finishDraft(rec)
        .catch((e) => log('electron-main', 'warn', 'session.write.failed', { message: String(e) }));
    });
    ipcMain.on(DEV_CHANNELS.sessionPick, (_e, pick: DraftPick) => {
      sessions()
        .setPick(pick)
        .catch((e) => log('electron-main', 'warn', 'session.write.failed', { message: String(e) }));
    });
    ipcMain.handle(DEV_CHANNELS.sessionList, () => sessions().list());
    ipcMain.handle(DEV_CHANNELS.sessionMark, (_e, matchId: string, n: number, wrong: boolean) =>
      sessions().mark(matchId, n, wrong),
    );
  }
  ipcMain.on(CHANNELS.captureResult, (_e, ok: boolean) => {
    captureFailed = !ok;
    if (ok) clearBlack('capture');
    refreshDot();
  });
  ipcMain.on(CHANNELS.windowMinimize, () => alive(control) && control.minimize());
  ipcMain.on(CHANNELS.windowClose, () => alive(control) && control.close());
  ipcMain.handle(CHANNELS.platformWarning, () => platformWarning());
  ipcMain.handle(CHANNELS.testModeGet, () => testState());
  ipcMain.handle(CHANNELS.testModeSet, (_e, on: boolean) => (on ? startTestMode() : stopTestMode()));
  ipcMain.handle(CHANNELS.testModeFrame, (_e, frame: string) => setTestFrame(String(frame)));
  if (__DEV_TOOLS__) {
    ipcMain.handle(DEV_CHANNELS.testModeVideo, (_e, action: unknown) =>
      isTestVideoAction(action) ? testVideoAction(action) : testState(),
    );
    // The overlay says a set's plates are drawn: one `video.advice` line and row per set while a test-mode video plays.
    ipcMain.on(DEV_CHANNELS.overlayDrawn, (_event, setKey: unknown) => {
      if (typeof setKey === 'string') void logVideoAdvice(setKey);
    });
  }
  // Relay: the control window computes advice from its capture and forwards state for the overlay to draw.
  ipcMain.on(CHANNELS.overlayState, async (_event, incoming: import('../src/brawl/draw').OverlayState) => {
    lastOverlayState = incoming;
    if (incoming.draft) {
      lobby = stepLobby(lobby, { type: 'draft', now: Date.now() });
      clearBlack('draft');
    }
    lastDot = currentDot();
    relayOverlay();
    // test-mode video: print the ms on every plate (the start mark is the labelled `appear`, or the worker's first sight).
    // The plates are drawn first and the ms added after: reading the video's clock is a round trip to the dummy, which
    // must not hold the plates back.
    if (__DEV_TOOLS__ && incoming.timing && alive(testWindow) && testVideo) {
      const info = await timedSet(incoming).catch(() => null);
      if (info && lastOverlayState === incoming) {
        lastOverlayState = { ...incoming, msText: info.msText };
        relayOverlay();
      }
    }
  });
}

/** The app logo (public/favicon.svg rendered to PNG): tray and the control window's taskbar entry. */
function appIconPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar', 'dist', 'apple-touch-icon.png')
    : path.join(__dirname, '../public/apple-touch-icon.png');
}

function setupTray() {
  const icon = nativeImage.createFromPath(appIconPath());
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip('Deadlock Street Brawl Helper');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Toggle overlay', click: toggleOverlay },
      { label: 'Detect now (F8)', click: () => detectNow('tray') },
      ...(__DEV_TOOLS__ ? [{ label: 'Debug panel', click: toggleDebugPanel }] : []),
      { label: 'First-run check', click: () => sendControl(CHANNELS.firstRunOpen) },
      { label: 'Toggle test mode', click: () => (alive(testWindow) ? stopTestMode() : void startTestMode()) },
      { label: 'Quit', click: () => app.quit() },
    ]),
  );
}

function toggleDebugPanel() {
  if (alive(control) && !control.webContents.isDestroyed()) control.webContents.send(DEV_CHANNELS.debugToggle);
}

function toggleOverlay() {
  overlayEnabled = !overlayEnabled;
  syncOverlay();
}

// The demo backdrop window (triggerOverlayDemo) renders correctly inside Electron itself -- confirmed via
// webContents.capturePage(), which reads Electron's own compositor output -- but never actually reaches the
// physical screen: an OS-level screenshot (CopyFromScreen) and the user's own eyes both see solid black.
// The real "Deadlock" capture path never showed this because desktopCapturer/getUserMedia read frames
// straight from the GPU surface, bypassing DWM's window-to-screen composition entirely; this demo window has
// no such bypass and depends on that composition actually reaching the monitor, which fails in this
// environment (RDP/virtual-display sessions are a documented case where Chromium's GPU-accelerated surfaces
// never get composited to the real screen by DWM). Forcing software rendering (no GPU process) makes Chromium
// paint through the normal software/GDI path instead, which DWM does composite correctly.
// Only scoped to BRAWL_E2E (demo/e2e harness) runs, never a real game session: disabling hardware
// acceleration forces every window, including the real overlay, onto software/GDI rendering, which (a)
// is CPU-heavy enough to visibly lag a running game and (b) composites through DWM differently than the
// game's GPU flip-model surface, letting the game win the always-on-top fight and cover the overlay. The
// demo backdrop is the only window that actually needs this (see the comment above), and only when DWM
// isn't compositing GPU surfaces to the real screen (RDP/virtual-display sessions) -- real hardware runs
// must keep GPU acceleration on.
// scripts/win/demo-main.cjs and e2e-main.cjs both await app.whenReady() themselves before dynamically
// importing this module (so they can guard/instrument first), so app is already ready by the time this
// line runs under those harnesses -- disableHardwareAcceleration() throws in that case; it's a no-op we
// can safely skip since the harness process is short-lived and re-launched per run anyway.
if (process.env.BRAWL_E2E && !app.isReady()) app.disableHardwareAcceleration();

// Windows Graphics Capture draws a yellow border around whatever window it captures (Chromium does not ask for the
// borderless capture access that would remove it). Chromium's older GDI window capturer has no border, so switch the
// WGC window capturer off: the game window is read without any outline. The harnesses (which are already `ready`
// when this module loads) pass the same switch themselves; keep the two in sync (scripts/win/*-main.cjs).
if (!app.isReady())
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion,AllowWgcWindowCapturer');

app.whenReady().then(() => {
  setupDisplayMediaHandler();
  setupIpc();
  startReader();
  createControlWindow();
  createOverlayWindow();
  setupTray();
  startRectPolling();
  if (__DEV_TOOLS__) startProcessMetrics();
  setTimeout(lowerAllPriorities, 3000).unref();
  // Detect now / re-roll reads / capture diagnostics from the control window, so they reach the terminal too.
  if (alive(control))
    control.webContents.on('console-message', (_e, _level, message) => {
      if (/"msg":"(detect\.|rerolls\.|capture\.|draft\.read)/.test(message)) console.info(message);
    });
  // Dev only: surface the control window's own perf summaries (a production build never emits them).
  if (perf.enabled && alive(control))
    control.webContents.on('console-message', (_e, _level, message) => {
      if (message.includes('"msg":"perf"')) console.info(message);
    });
  globalShortcut.register('CommandOrControl+Shift+O', toggleOverlay);
  // Test-only hook: scripts/win/e2e-main.cjs requires this exact module (not a stub) so it needs a way to
  // reach the real windows/handlers it just created. Inert unless BRAWL_E2E is set.
  if (process.env.BRAWL_E2E) {
    (globalThis as Record<string, unknown>).__brawlE2E = {
      getControl: () => control,
      sessionsDir: () => sessions().dir,
      toggleDebugFromTray: toggleDebugPanel,
      getOverlay: () => overlay,
      get overlayIgnoresMouseEvents() {
        return overlayIgnoresMouseEvents;
      },
      // Forces a reroll:true resend of the *real*, capture-derived last OverlayState -- for PLAN.md item
      // 3's forced reroll-box check when no frame's natural engine verdict is RE-ROLL. Returns false (no
      // send) if no real state has been relayed yet.
      forceReroll: () => {
        if (!lastOverlayState) return false;
        if (alive(overlay))
          overlay.webContents.send(CHANNELS.overlayState, { ...lastOverlayState, reroll: true, bestId: null });
        return true;
      },
      getTestWindow: () => testWindow,
      // Plays a video file in the dummy without the file picker. Not used by win:e2e or win:demo: the video check is
      // manual only (see AGENTS.md "Test mode video").
      playTestVideo: (file: string) => (alive(testWindow) ? openTestVideo(testWindow, file) : Promise.resolve()),
      // The headless latency run (scripts/win/latency-main.cjs, started only by hand): test mode without the button,
      // and the dummy's video moved, paused, played and read directly.
      startTestMode: (frame?: string) => startTestMode(frame),
      videoControl: (js: string) =>
        alive(testWindow) ? testWindow.webContents.executeJavaScript(js) : Promise.resolve(null),
      testState,
      // Same code path as F8 / the button. forceCaptureOff() gives the "capture forced off" start state.
      detectNow: () => detectNow('e2e'),
      // The round banner probe is off under the harness: this sends what its hit would (OCR warm-up, round.start log).
      roundStart: (round: number) => sendControl(CHANNELS.roundStart, round),
      forceCaptureOff: () => {
        captureWanted = false;
        captureHeld = true;
        emitCaptureState();
      },
      getDot: () => lastDot,
      getF8: () => ({ registered: f8Registered, inUse: f8InUse }),
      captureTestComposite,
      // The name reader's helper: its process id and state, for the reader-down check.
      readerPid: () => nameReader?.pid(),
      getEnv: () => lastEnv,
      readerState,
    };
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  nameReader?.stop();
  if (pollTimer) clearTimeout(pollTimer);
});
