(function () {
  var ctx = $.GetContextPanel();
  var IDS = ['ModName', 'modNameToPurchase'];
  var last = '';
  var wasVisible = false;
  var tipNow = '';
  var hiddenForAsk = false;
  function get(fn) {
    try {
      var v = fn();
      return v === undefined ? null : v;
    } catch (e) {
      return null;
    }
  }
  function top() {
    var p = ctx;
    for (var i = 0; i < 40; i++) {
      var up = get(function () {
        return p.GetParent();
      });
      if (!up) break;
      p = up;
    }
    return p;
  }
  function shown() {
    for (var i = 0; i < IDS.length; i++) {
      var l = get(function () {
        return ctx.FindChildTraverse(IDS[i]);
      });
      var t = l
        ? String(
            get(function () {
              return l.text;
            }) || '',
          ).replace(/^\s+|\s+$/g, '')
        : '';
      if (t && !/[{}#|]/.test(t)) return t;
    }
    return '';
  }
  function tick() {
    var isTip =
      get(function () {
        return ctx.paneltype;
      }) === 'CitadelTooltipModDetails';
    var visible =
      !isTip ||
      get(function () {
        return ctx.BHasClass('TooltipVisible');
      }) === true;
    var t = visible ? shown() : '';
    if (t && (t !== last || !wasVisible)) {
      last = t;
      var root = top();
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
      var r2 = top();
      get(function () {
        r2.SetAttributeString('sbh_tip', t);
      });
    }
    if (isTip) {
      var asking =
        get(function () {
          return top().GetAttributeString('sbh_ask', '');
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
