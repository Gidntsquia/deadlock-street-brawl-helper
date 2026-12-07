// SB probe 2: the script of the layout that the probe loads into a panel it made itself.
(function () {
  try { $.Msg('SBP2 lazy 1/1: ran'); } catch (e) { /* no console */ }
  try {
    var l = $.GetContextPanel().FindChildTraverse('SbProbeLazyLabel');
    if (l) l.text = 'lazy: ran';
  } catch (e2) { /* the line above is the result */ }
})();
