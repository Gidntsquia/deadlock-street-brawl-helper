// SB helper: the script of the imbue picker (the popup that asks which ability an item goes on). Fills the option
// of the suggested ability in the game's ability point colour. The draft script leaves the hero's suggestions, `item name=bar number` joined by
// `|`, in an attribute on the topmost panel: scripts of different layouts share no variables.
(function () {
  var ctx = $.GetContextPanel();
  var AP = '#d8b8ff';
  var filled = null;
  var said = '';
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
  function itemName() {
    var l = get(function () {
      return ctx.FindChildTraverse('modNameToPurchase');
    });
    var t = l
      ? String(
          get(function () {
            return l.text;
          }) || '',
        ).replace(/^\s+|\s+$/g, '')
      : '';
    return /[{}#|=]/.test(t) ? '' : t;
  }
  function barFor(name) {
    var raw = String(
      get(function () {
        return top().GetAttributeString('sbh_imbue', '');
      }) || '',
    );
    var list = raw ? raw.split('|') : [];
    for (var i = 0; i < list.length; i++) {
      var at = list[i].lastIndexOf('=');
      if (at > 0 && list[i].slice(0, at).toLowerCase() === name.toLowerCase()) return Number(list[i].slice(at + 1)) || 0;
    }
    return 0;
  }
  function option(bar) {
    var menu = get(function () {
      return ctx.FindChildTraverse('SignatureSlotMenu');
    });
    var box = menu
      ? get(function () {
          return menu.FindChildTraverse('abilitiesContainer');
        })
      : null;
    return box
      ? get(function () {
          return box.GetChild(bar - 1);
        })
      : null;
  }
  function clear() {
    if (filled)
      get(function () {
        filled.style.backgroundColor = null;
      });
    filled = null;
  }
  function tick() {
    var open =
      get(function () {
        return ctx.BHasClass('Hidden');
      }) !== true &&
      get(function () {
        return ctx.visible;
      }) !== false;
    var name = open ? itemName() : '';
    var bar = name ? barFor(name) : 0;
    var opt = bar ? option(bar) : null;
    if (opt !== filled) {
      clear();
      if (opt) {
        var ok =
          get(function () {
            opt.style.backgroundColor = AP;
            return true;
          }) === true;
        if (ok) filled = opt;
      }
    }
    var key = name ? name + ':' + bar + ':' + (filled ? 1 : 0) : '';
    // every popup, suggested or not: the item it names, how many options it shows, whether one was filled
    if (name && key !== said)
      get(function () {
        var menu = ctx.FindChildTraverse('SignatureSlotMenu');
        var box = menu ? menu.FindChildTraverse('abilitiesContainer') : null;
        $.Msg('SBH picker 1/1: ' + JSON.stringify({ item: name, bar: bar, options: box ? box.GetChildCount() : -1, menu: !!menu, filled: !!filled }));
      });
    if (bar && key !== said)
      get(function () {
        $.Msg('SBH imbue 1/1: ' + JSON.stringify({ item: name, bar: bar, picker: true, filled: !!filled }));
      });
    said = key;
    get(function () {
      $.Schedule(0.1, tick);
    });
  }
  tick();
})();
