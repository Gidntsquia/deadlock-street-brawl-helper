export function get(fn) {
  try {
    var v = fn();
    return v === undefined ? null : v;
  } catch (e) {
    return null;
  }
}
export function top(ctx) {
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
export function kept(under, id) {
  var panel = null;
  function read(fn) {
    return panel
      ? get(function () {
          return fn(panel);
        })
      : null;
  }
  function find() {
    var from = typeof under === 'function' ? under() : under;
    panel = from
      ? get(function () {
          return from.FindChildTraverse(id);
        })
      : null;
    return panel;
  }
  function text() {
    var raw = read(function (p) {
      return p.text;
    });
    if (raw !== null || !find()) return raw;
    return read(function (p) {
      return p.text;
    });
  }
  function live() {
    var count = read(function (p) {
      return p.GetChildCount();
    });
    return count !== null || find() ? panel : null;
  }
  return { text: text, live: live };
}
