// SB probe 2, dashboard only: runs just before the 15 MB script and leaves the time for it.
var SBP2_PRE_T = Date.now();
(function () {
  try { $.Msg('SBP2 size.t0 1/1: small script before the big one ran, epoch ms ' + SBP2_PRE_T); } catch (e) { /* no console */ }
  try {
    var l = $.GetContextPanel().FindChildTraverse('SbProbeT0');
    if (l) l.text = String(SBP2_PRE_T);
  } catch (e2) { /* the big script then has no start time */ }
})();
