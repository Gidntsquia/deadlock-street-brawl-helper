import { get, kept, top } from '../shared/panel_walk.js';

(function () {
  var ctx = $.GetContextPanel();
  var AP = '#d8b8ff';
  var root = top(ctx);
  var label = kept(ctx, 'modNameToPurchase');
  var menu = kept(ctx, 'SignatureSlotMenu');
  var box = kept(menu.live, 'abilitiesContainer');
  var filled = null;
  var said = '';
  var wasOpen = false;
  var bars = '';
  function itemName() {
    var t = String(label.text() || '').replace(/^\s+|\s+$/g, '');
    return /[{}#|=]/.test(t) ? '' : t;
  }
  function barFor(name) {
    var list = bars ? bars.split('|') : [];
    for (var i = 0; i < list.length; i++) {
      var at = list[i].lastIndexOf('=');
      if (at > 0 && list[i].slice(0, at).toLowerCase() === name.toLowerCase()) return Number(list[i].slice(at + 1)) || 0;
    }
    return 0;
  }
  function option(bar) {
    var options = box.live();
    return options
      ? get(function () {
          return options.GetChild(bar - 1);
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
  function isOpen() {
    return (
      get(function () {
        return ctx.BHasClass('Hidden');
      }) !== true &&
      get(function () {
        return ctx.visible;
      }) !== false
    );
  }
  function fill(opt) {
    if (opt === filled) return;
    clear();
    if (!opt) return;
    var ok =
      get(function () {
        opt.style.backgroundColor = AP;
        return true;
      }) === true;
    if (ok) filled = opt;
  }
  function tell(name, bar) {
    var key = name ? name + ':' + bar + ':' + (filled ? 1 : 0) : '';
    if (name && key !== said)
      get(function () {
        var options = box.live();
        $.Msg(
          'SBH picker 1/1: ' + JSON.stringify({ item: name, bar: bar, options: options ? options.GetChildCount() : -1, menu: !!menu.live(), filled: !!filled }),
        );
      });
    if (bar && key !== said)
      get(function () {
        $.Msg('SBH imbue 1/1: ' + JSON.stringify({ item: name, bar: bar, picker: true, filled: !!filled }));
      });
    said = key;
  }
  function tick() {
    var open = isOpen();
    if (open && !wasOpen)
      bars = String(
        get(function () {
          return root.GetAttributeString('sbh_imbue', '');
        }) || '',
      );
    wasOpen = open;
    var name = open ? itemName() : '';
    var bar = name ? barFor(name) : 0;
    fill(bar ? option(bar) : null);
    tell(name, bar);
    get(function () {
      $.Schedule(0.1, tick);
    });
  }
  tick();
})();
