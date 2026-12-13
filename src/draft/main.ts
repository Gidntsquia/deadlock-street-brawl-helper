// SB helper: the script of the item draft layout. Reads the draft off the game's own panels, runs the app's engine on
// it and draws the plates, the re-roll call, the imbue suggestion and the pip marks. It adds no listener and no panel
// to a card, never listens to a purchase event and never takes focus: everything it draws sits in its own panels.
import { ctx, fail, loadedAt, say, tryGet } from './panel.ts';
import { pipTrack } from './pip-marks.ts';
import { hideAll, hideCall, listenToPlates, lostPanels } from './plates.ts';
import { data } from './shipped.ts';
import { state } from './state.ts';
import { step } from './step.ts';

/** Seconds between looks while a set is dealt on the open draft panel. */
const TICK_S = 0.05;
/** While the draft panel is up but no set is dealt (buy phase). */
const IDLE_S = 0.1;
/** While the draft panel is hidden: one visibility read, 4 times a second, and nothing else. */
const HIDDEN_S = 0.25;

/** While the draft panel is hidden only its visibility is read, and the 12 pills while ability points are owed. */
function hiddenTick(s: number): void {
  const { perf } = state.tick;
  if (!state.tick.wasHidden) {
    state.tick.wasHidden = true;
    perf.hiddenFrom = s;
    hideCall();
  }
  // the marks stay after the draft closes
  if (state.pips.job)
    try {
      pipTrack(true);
    } catch (e) {
      fail('pips', e);
    }
  perf.hidden++;
  perf.hiddenMs += Date.now() - s;
}
function tick(): void {
  const s = Date.now();
  const { perf } = state.tick;
  if (tryGet(() => ctx.visible) === false) {
    hiddenTick(s);
    tryGet(() => $.Schedule(HIDDEN_S, tick));
    return;
  }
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
  tryGet(() => $.Schedule(state.tick.busy ? TICK_S : IDLE_S, tick));
}

say('start', {
  version: SBH_VERSION,
  built: SBH_STAMP,
  loadMs: Date.now() - loadedAt,
  heroes: data.heroes.length,
  items: data.classes.length,
  panels: !lostPanels.length,
});
if (lostPanels.length) say('panels', { missing: lostPanels, drawn: false });
listenToPlates();
hideAll();
tick();
