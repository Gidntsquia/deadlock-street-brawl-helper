import { fail, loadedAt, say } from './panorama/log.ts';
import { ctx, visible } from './panorama/panels.ts';
import { pipTrack } from './panorama/pip-marks.ts';
import { hideAll, hideCall, listenToPlates, lostPanels } from './panorama/plates.ts';
import { data } from './panorama/bundled-data.ts';
import { cancelJob } from './panorama/sliced.ts';
import { state } from './panorama/state.ts';
import { step } from './panorama/draft-screen.ts';

const TICK_S = 0.05;
const IDLE_S = 0.1;
const WAIT_S = 0.1;
const HIDDEN_S = 0.25;
const WAIT_MS = 2000;
const OPENERS = ['CitadelOpenItemDraft', 'CitadelItemDraftEnterState'];
const EVENTS = [...OPENERS, 'CitadelExitItemDraft'];

const run = { ticking: false, sawVisible: false, from: 0, pipTimer: false, refused: false };

function trackPips(): void {
  try {
    pipTrack(true);
  } catch (e) {
    fail('pips', e);
  }
}
function pipTimer(): void {
  const s = Date.now();
  if (run.ticking || !state.pips.job) {
    run.pipTimer = false;
    return;
  }
  if (run.pipTimer) {
    trackPips();
    state.tick.perf.hidden++;
    state.tick.perf.hiddenMs += Date.now() - s;
  }
  run.pipTimer = true;
  $.Schedule(HIDDEN_S, pipTimer);
}
function hiddenTick(s: number): void {
  const { perf } = state.tick;
  if (!state.tick.wasHidden) {
    state.tick.wasHidden = true;
    perf.hiddenFrom = s;
    cancelJob();
    hideCall();
  }
  if (state.pips.job) trackPips();
  else perf.wait++;
  perf.hidden++;
  perf.hiddenMs += Date.now() - s;
}
function stop(): void {
  run.ticking = false;
  if (!run.pipTimer) pipTimer();
}
function tick(): void {
  const s = Date.now();
  const { perf } = state.tick;
  if (visible(ctx) === false) {
    hiddenTick(s);
    if (run.sawVisible || s - run.from >= WAIT_MS) return stop();
    $.Schedule(WAIT_S, tick);
    return;
  }
  run.sawVisible = true;
  if (state.tick.wasHidden) {
    state.tick.wasHidden = false;
    perf.hiddenWall += s - perf.hiddenFrom;
  }
  try {
    step();
  } catch (e) {
    fail('step', e);
  }
  const d = Date.now() - s;
  perf.steps++;
  perf.sum += d;
  if (d > perf.max) perf.max = d;
  if (d >= 8) perf.slow++;
  $.Schedule(state.tick.busy ? TICK_S : IDLE_S, tick);
}
function start(openedBy: string): void {
  if (run.ticking || run.refused) return;
  run.ticking = true;
  run.sawVisible = false;
  run.from = Date.now();
  state.tick.openedBy = openedBy;
  tick();
}
function listen(name: string): boolean {
  try {
    $.RegisterForUnhandledEvent(name, (argument) => {
      say('event', { name, argument: typeof argument === 'number' || typeof argument === 'string' ? argument : undefined, visible: visible(ctx) });
      try {
        if (OPENERS.indexOf(name) >= 0) start(name);
      } catch (e) {
        fail('event', e);
      }
    });
    return true;
  } catch (e) {
    run.refused = true;
    say('event', { name, refused: true });
    return false;
  }
}

const events = EVENTS.filter(listen);
say('start', {
  version: SBH_VERSION,
  built: SBH_STAMP,
  loadMs: Date.now() - loadedAt,
  heroes: data.heroes.length,
  items: data.classes.length,
  panels: !lostPanels.length,
  events,
});
if (lostPanels.length) say('panels', { missing: lostPanels, drawn: false });
listenToPlates();
hideAll();
if (visible(ctx) === true) start('load');
