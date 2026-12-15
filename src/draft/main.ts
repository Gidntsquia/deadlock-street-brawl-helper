import { fail, loadedAt, say } from './panorama/log.ts';
import { ctx, visible } from './panorama/panels.ts';
import { pipTrack } from './panorama/pip-marks.ts';
import { hideAll, hideCall, listenToPlates, lostPanels } from './panorama/plates.ts';
import { data } from './panorama/bundled-data.ts';
import { state } from './panorama/state.ts';
import { step } from './panorama/draft-screen.ts';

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
  if (visible(ctx) === false) {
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
