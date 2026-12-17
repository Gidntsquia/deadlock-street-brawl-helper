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
  function shown() {
    for (var i = 0; i < labels.length; i++) {
      var t = String(labels[i].text() || '').replace(/^\s+|\s+$/g, '');
      if (t && !/[{}#|]/.test(t)) return t;
    }
    return '';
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
    if (isTip) {
      var asking =
        get(function () {
          return root.GetAttributeString('sbh_ask', '');
        }) === '1';
      if (asking !== hiddenForAsk) {
        hiddenForAsk = asking;
        get(function () {
          ctx.style.opacity = asking ? '0' : null;
        });
      }
    }
    wasVisible = visible;
    get(function () {
      $.Schedule(isTip ? 0.03 : 0.2, tick);
    });
  }
  tick();
})();
