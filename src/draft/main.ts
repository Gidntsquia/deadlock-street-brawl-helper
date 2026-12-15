import { ctx, fail, loadedAt, say, tryGet } from './panel.ts';
import { pipTrack } from './pip-marks.ts';
import { hideAll, hideCall, listenToPlates, lostPanels } from './plates.ts';
import { data } from './shipped.ts';
import { state } from './state.ts';
import { step } from './step.ts';

const TICK_S = 0.05;
const IDLE_S = 0.1;
const HIDDEN_S = 0.25;

function hiddenTick(s: number): void {
  const { perf } = state.tick;
  if (!state.tick.wasHidden) {
    state.tick.wasHidden = true;
    perf.hiddenFrom = s;
    hideCall();
  }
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
    $.Schedule(HIDDEN_S, tick);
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
  $.Schedule(state.tick.busy ? TICK_S : IDLE_S, tick);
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
