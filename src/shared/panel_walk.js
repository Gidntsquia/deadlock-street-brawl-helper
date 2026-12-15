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
