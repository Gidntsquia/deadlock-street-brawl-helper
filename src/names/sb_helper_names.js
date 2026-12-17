import { get, kept, top } from '../shared/panel_walk.js';

(function () {
  var ctx = $.GetContextPanel();
  var IDS = ['ModName', 'modNameToPurchase'];
  var root = top(ctx);
  var isTip =
    get(function () {
      return ctx.paneltype;
    }) === 'CitadelTooltipModDetails';
  var labels = IDS.map(function (id) {
    return kept(ctx, id);
  });
  var last = '';
  var wasVisible = false;
  var tipNow = '';
  var hiddenForAsk = false;
  var AWAY_TICKS = 10;
  var awayTicks = 0;
  var heldName = '';
  function shown() {
    for (var i = 0; i < labels.length; i++) {
      var t = String(labels[i].text() || '').replace(/^\s+|\s+$/g, '');
      if (t && !/[{}#|]/.test(t)) return t;
    }
    return '';
  }
  function hideForAsk(visible, t) {
    var asking =
      get(function () {
        return root.GetAttributeString('sbh_ask', '');
      }) === '1';
    if (asking) heldName = t || heldName;
    awayTicks = asking || visible ? 0 : awayTicks + 1;
    var hide = asking || (hiddenForAsk && awayTicks < AWAY_TICKS && (!t || t === heldName));
    if (hide !== hiddenForAsk) {
      hiddenForAsk = hide;
      if (!hide) heldName = '';
      get(function () {
        ctx.style.opacity = hide ? '0' : null;
      });
    }
  }
  function tick() {
    var visible =
      !isTip ||
      get(function () {
        return ctx.BHasClass('TooltipVisible');
      }) === true;
    var t = visible ? shown() : '';
    if (t && (t !== last || !wasVisible)) {
      last = t;
      var cur = String(
        get(function () {
          return root.GetAttributeString('sbh_names', '');
        }) || '',
      );
      var list = cur ? cur.split('|') : [];
      if (list.indexOf(t) < 0) {
        list.push(t);
        get(function () {
          root.SetAttributeString('sbh_names', list.slice(-80).join('|'));
        });
        get(function () {
          $.Msg('SBH name 1/1: ' + JSON.stringify({ name: t, from: String(ctx.paneltype || ''), top: String(root.id || root.paneltype || '') }));
        });
      }
    }
    if (isTip && t !== tipNow) {
      tipNow = t;
      get(function () {
        root.SetAttributeString('sbh_tip', t);
      });
    }
    if (isTip) hideForAsk(visible, t);
    wasVisible = visible;
    get(function () {
      $.Schedule(isTip ? 0.03 : 0.2, tick);
    });
  }
  tick();
})();
