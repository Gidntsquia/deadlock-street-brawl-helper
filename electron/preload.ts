import { contextBridge, ipcRenderer } from 'electron';
import type { Rect } from './gameWindow';
import type { OverlayState } from '../src/brawl/draw';
import { CHANNELS, DEV_CHANNELS } from './channels';
import type { TestVideo, TestVideoAction } from '../src/brawl/testVideo';
import type { ReaderState } from './nameReader';
import type { DraftPick, DraftRecord, FrameShot, SessionSummary } from './sessionStore';
import type { Env, Problem } from '../src/brawl/problems';

export interface TestModeState {
  on: boolean;
  frame: string;
  frames: string[];
  message: string | null;
  video: TestVideo | null;
}

export interface CaptureState {
  wanted: boolean; // capture the game window now
  probe: boolean; // main.ts is probing for the draft screen (a real game); false: capture simply follows the window
}

const devApi = {
  overlayDrawn: (setKey: string) => ipcRenderer.send(DEV_CHANNELS.overlayDrawn, setKey),
  saveDebugFrame: (dataUrl: string) => ipcRenderer.send(DEV_CHANNELS.saveDebugFrame, dataUrl),
  testVideo: (action: TestVideoAction): Promise<TestModeState> =>
    ipcRenderer.invoke(DEV_CHANNELS.testModeVideo, action),
  setDebugState: (on: boolean) => ipcRenderer.send(DEV_CHANNELS.debugState, on),
  sessionFrame: (frame: FrameShot) => ipcRenderer.send(DEV_CHANNELS.sessionFrame, frame),
  sessionDraft: (rec: DraftRecord) => ipcRenderer.send(DEV_CHANNELS.sessionDraft, rec),
  sessionPick: (pick: DraftPick) => ipcRenderer.send(DEV_CHANNELS.sessionPick, pick),
  sessionList: (): Promise<SessionSummary[]> => ipcRenderer.invoke(DEV_CHANNELS.sessionList),
  sessionMark: (matchId: string, n: number, wrong: boolean): Promise<void> =>
    ipcRenderer.invoke(DEV_CHANNELS.sessionMark, matchId, n, wrong),
  onDebugToggle: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on(DEV_CHANNELS.debugToggle, listener);
    return () => {
      ipcRenderer.removeListener(DEV_CHANNELS.debugToggle, listener);
    };
  },
};

const api = {
  // Dev tooling methods exist only when the build has it (`__DEV_TOOLS__`); the type always lists them.
  ...(__DEV_TOOLS__ ? devApi : ({} as typeof devApi)),
  isElectron: true as const,
  isE2E: process.env.BRAWL_E2E === '1',
  // e2e only: shortens the ability tip so a full harness run fits its time budget (the real default is 15 s).
  tipMs: process.env.BRAWL_E2E === '1' ? Number(process.env.BRAWL_TIP_MS) || 0 : 0,
  getGameRect: (): Promise<Rect | null> => ipcRenderer.invoke(CHANNELS.getGameRect),
  onGameRect: (cb: (rect: Rect | null) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, rect: Rect | null) => cb(rect);
    ipcRenderer.on(CHANNELS.gameRect, listener);
    return () => {
      ipcRenderer.removeListener(CHANNELS.gameRect, listener);
    };
  },
  sendOverlayState: (state: OverlayState) => ipcRenderer.send(CHANNELS.overlayState, state),
  onOverlayState: (cb: (state: OverlayState) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, state: OverlayState) => cb(state);
    ipcRenderer.on(CHANNELS.overlayState, listener);
    return () => {
      ipcRenderer.removeListener(CHANNELS.overlayState, listener);
    };
  },
  onOverlayCursor: (cb: (p: { x: number; y: number } | null) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, p: { x: number; y: number } | null) => cb(p);
    ipcRenderer.on(CHANNELS.overlayCursor, listener);
    return () => {
      ipcRenderer.removeListener(CHANNELS.overlayCursor, listener);
    };
  },
  onCaptureDenied: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on(CHANNELS.captureDenied, listener);
    return () => {
      ipcRenderer.removeListener(CHANNELS.captureDenied, listener);
    };
  },
  onProblem: (cb: (p: Problem | null) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, p: Problem | null) => cb(p);
    ipcRenderer.on(CHANNELS.problem, listener);
    return () => {
      ipcRenderer.removeListener(CHANNELS.problem, listener);
    };
  },
  onEnv: (cb: (e: Env) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, e: Env) => cb(e);
    ipcRenderer.on(CHANNELS.env, listener);
    return () => {
      ipcRenderer.removeListener(CHANNELS.env, listener);
    };
  },
  getEnv: (): Promise<Env | null> => ipcRenderer.invoke(CHANNELS.envGet),
  onFirstRunOpen: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on(CHANNELS.firstRunOpen, listener);
    return () => {
      ipcRenderer.removeListener(CHANNELS.firstRunOpen, listener);
    };
  },
  getProblem: (): Promise<Problem | null> => ipcRenderer.invoke(CHANNELS.problemGet),
  getCaptureState: (): Promise<CaptureState> => ipcRenderer.invoke(CHANNELS.captureStateGet),
  onCaptureState: (cb: (state: CaptureState) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, state: CaptureState) => cb(state);
    ipcRenderer.on(CHANNELS.captureState, listener);
    return () => {
      ipcRenderer.removeListener(CHANNELS.captureState, listener);
    };
  },
  onLoadingName: (cb: (crop: { width: number; height: number; buffer: ArrayBuffer }) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, crop: { width: number; height: number; buffer: ArrayBuffer }) =>
      cb(crop);
    ipcRenderer.on(CHANNELS.loadingName, listener);
    return () => {
      ipcRenderer.removeListener(CHANNELS.loadingName, listener);
    };
  },
  /** Reads a prepared text crop (src/brawl/ocr.ts) with the name reader; `error` when it is not running. */
  readText: (
    width: number,
    height: number,
    data: Uint8Array,
  ): Promise<{ text: string; ms: number; error?: string; mainMs?: number }> =>
    ipcRenderer.invoke(CHANNELS.readText, width, height, data),
  /** Asks main for a MessagePort to the name reader; it arrives as a window message `{ brawlOcrPort: true }`. */
  requestOcrPort: () => ipcRenderer.send(CHANNELS.ocrPortGet),
  getReaderState: (): Promise<ReaderState> => ipcRenderer.invoke(CHANNELS.readerStateGet),
  onReaderState: (cb: (s: ReaderState) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, s: ReaderState) => cb(s);
    ipcRenderer.on(CHANNELS.readerState, listener);
    return () => {
      ipcRenderer.removeListener(CHANNELS.readerState, listener);
    };
  },
  onRoundStart: (cb: (round: number) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, round: number) => cb(round);
    ipcRenderer.on(CHANNELS.roundStart, listener);
    return () => {
      ipcRenderer.removeListener(CHANNELS.roundStart, listener);
    };
  },
  detectNow: (): Promise<boolean> => ipcRenderer.invoke(CHANNELS.detectNow),
  onDetectRun: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on(CHANNELS.detectRun, listener);
    return () => {
      ipcRenderer.removeListener(CHANNELS.detectRun, listener);
    };
  },
  detectMiss: () => ipcRenderer.send(CHANNELS.detectMiss),
  captureResult: (ok: boolean) => ipcRenderer.send(CHANNELS.captureResult, ok),
  getDetectKeyInUse: (): Promise<boolean> => ipcRenderer.invoke(CHANNELS.detectKeyGet),
  onDetectKeyState: (cb: (inUse: boolean) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, inUse: boolean) => cb(inUse);
    ipcRenderer.on(CHANNELS.detectKeyState, listener);
    return () => {
      ipcRenderer.removeListener(CHANNELS.detectKeyState, listener);
    };
  },
  /** The draft (and its ability tip) is over: capture stopped, go back to probing. */
  captureIdle: () => ipcRenderer.send(CHANNELS.captureIdle),
  minimizeWindow: () => ipcRenderer.send(CHANNELS.windowMinimize),
  closeWindow: () => ipcRenderer.send(CHANNELS.windowClose),
  getPlatformWarning: (): Promise<string | null> => ipcRenderer.invoke(CHANNELS.platformWarning),
  getTestMode: (): Promise<TestModeState> => ipcRenderer.invoke(CHANNELS.testModeGet),
  setTestMode: (on: boolean): Promise<TestModeState> => ipcRenderer.invoke(CHANNELS.testModeSet, on),
  setTestFrame: (frame: string): Promise<TestModeState> => ipcRenderer.invoke(CHANNELS.testModeFrame, frame),
  onTestMode: (cb: (state: TestModeState) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, state: TestModeState) => cb(state);
    ipcRenderer.on(CHANNELS.testModeState, listener);
    return () => {
      ipcRenderer.removeListener(CHANNELS.testModeState, listener);
    };
  },
};

export type BrawlApi = typeof api;
contextBridge.exposeInMainWorld('brawlAPI', api);
// The name reader's port (see requestOcrPort) cannot cross the context bridge as a value: it is posted to the page.
ipcRenderer.on(CHANNELS.ocrPort, (e) => window.postMessage({ brawlOcrPort: true }, '*', e.ports));
