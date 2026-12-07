// SB probe 2: tries every read the Street Brawl advice mod would depend on and prints each result as
// "SBP2 <test> <n>/<of>: <value>" with $.Msg and on the probe panel (one test group per page, 4 s a page).
// Runs in the item draft panel's context. Every read is wrapped: a failed read prints its failure, never throws.
// The GEN blocks are filled by scripts/build.ts (lists made from the user's own extracted game files).
var SBP2_TOP = typeof SBP2_TOP === 'number' ? SBP2_TOP : 0;
// The right-card cover test is off in the shipped build: in the live match of 2026-12-07 00:52 ET the cover blocked the
// pick. Only the unit tests turn it on. The shipped build puts one read-only Activated listener on each card instead.
var SBP2_CLICK_TESTS = typeof SBP2_CLICK_TESTS === 'boolean' ? SBP2_CLICK_TESTS : false;
(function () {
  'use strict';
  var VERSION = '{VERSION}';
  var STAMP = '{STAMP}';
  var GROUPS = /*GEN:GROUPS*/[]/*END*/;
  var LOG_TESTS = /*GEN:LOG_TESTS*/[]/*END*/;
  var EVENTS = /*GEN:EVENTS*/[]/*END*/;
  var ICON_CLASSES = /*GEN:ICON_CLASSES*/[]/*END*/;
  var ICON_ITEMS = /*GEN:ICON_ITEMS*/{}/*END*/;
  var CLS = /*GEN:CLASSES*/{}/*END*/;
  var ROWS = /*GEN:ROWS*/34/*END*/;
  // Events no script may listen to. Picking a card sends CitadelPurchaseModItem with the item as a CUtlStringToken; the
  // game's code that builds the script arguments for that type leaves the slot empty, and V8 crashes on the empty
  // argument (v8.dll+0x409821, read of 0) before the handler runs. Both live-match crashes of 2026-12-07 (00:52 and
  // 01:15 ET) were this event reaching the probe's handler. The shop icon click event carries the same type.
  var CRASH_EVENTS = ['CitadelPurchaseModItem', 'CitadelShopModIconClickedInPurchasePanel'];
  var COLS = 38;
  var TICK_S = 0.05;
  var PAGE_MS = 4000;
  var LINE_MAX = 500;
  var VALUE_MAX = 60000;
  var WALK_SLICE = 500;
  var WALK_MAX = 60000;
  var WATCH = ['hidden', 'anticipation', 'reveal', 'selected', 'dismiss'];
  var ATTRS4 = ['itemname', 'abilityname', 'mod_name', 'itemid'];
  var ATTRS_MORE = ['recent_mod_name', 'item_id', 'itemID', 'abilityid', 'ability_id', 'ability_slot', 'mod_id', 'modid', 'upgrade_id', 'mod_category', 'slot', 'player_slot', 'playerslot', 'account_id', 'steamid'];
  var HERO_PROPS = ['heroname', 'heroid', 'hero_id', 'hero_name', 'heroID', 'heroName', 'hero'];
  // Class names a top-bar entry might carry for the player's own hero, beyond the ones in the game's stylesheet.
  var HERO_CLASSES_MORE = ['LocalPlayer', 'SpectatorTarget', 'IsInLocalPlayerLane', 'IsLocalPlayer', 'IsLocal', 'Local', 'local', 'localplayer', 'local_player', 'LocalHero', 'IsSelf', 'Self', 'self', 'IsMe', 'me', 'Controlled', 'IsControlled', 'Spectated', 'IsSpectated', 'Selected', 'selected', 'Highlighted', 'IsLocalTeam', 'LocalTeam', 'Friendly', 'Enemy'];
  // Members every panel has: left out of the short property lists.
  var BORING = /^(paneltype|rememberchildfocus|style|actual\w+|scrolloffset_\w|desiredlayout\w+|content(width|height)|layoutfile|id|type|selectionpos_\w|tabindex|hittestchildren|hittest|inputnamespace|defaultfocus|checked|enabled|visible)$/;
  var SNAP_PER_TICK = 12;
  var SNAP_WAIT_MS = 10000;
  var LATE_MS = 2500;
  var GEO = ['actuallayoutwidth', 'actuallayoutheight', 'actualxoffset', 'actualyoffset', 'actualuiscale_x', 'actualuiscale_y', 'contentwidth', 'contentheight', 'desiredlayoutwidth', 'desiredlayoutheight'];

  var ctx = null;
  try { ctx = $.GetContextPanel(); } catch (e) { ctx = null; }
  var T0 = Date.now();
  function now() { return Date.now(); }

  // ---- small helpers -------------------------------------------------------------------------------------------
  function tryGet(fn) {
    try { var v = fn(); return v === undefined || v === null ? null : v; } catch (e) { return null; }
  }
  function str(v) {
    if (v === null || v === undefined) return '';
    var s;
    try { s = String(v); } catch (e) { return ''; }
    return s === 'undefined' || s === 'null' ? '' : s;
  }
  function clean(v) {
    return str(v).replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  }
  function short(s, n) {
    s = clean(s);
    return s.length > n ? s.slice(0, n - 2) + '..' : s;
  }
  function err(e) {
    return short(e && e.message ? e.message : e, 120);
  }
  function fnOf(o, name) {
    return o && tryGet(function () { return typeof o[name] === 'function'; }) === true;
  }
  function baseName(src) {
    var s = str(src).replace(/\\/g, '/');
    s = s.slice(s.lastIndexOf('/') + 1);
    return s.replace(/["')]+$/, '').replace(/\.(vtex|vsvg|png|psd|svg|webp)(_c)?$/i, '').replace(/_(psd|png)$/i, '');
  }

  // ---- output: $.Msg lines and the panel's page store ----------------------------------------------------------
  var vals = {};
  var order = [];
  var dirty = true;
  function isLog(test) {
    for (var i = 0; i < LOG_TESTS.length; i++) {
      var p = LOG_TESTS[i];
      if (p.charAt(p.length - 1) === '*' ? test.indexOf(p.slice(0, -1)) === 0 : p === test) return true;
    }
    return false;
  }
  function msg(line) {
    try { $.Msg(line); } catch (e) { /* no console: the panel still shows it */ }
  }
  function store(test, value, log) {
    if (!Object.prototype.hasOwnProperty.call(vals, test)) order.push(test);
    if (log) {
      var list = vals[test] instanceof Array ? vals[test] : [];
      list.push(value);
      if (list.length > 30) list.shift();
      vals[test] = list;
    } else vals[test] = value;
    dirty = true;
  }
  /** Shows a value on the panel without printing a line (the line was printed by another script). */
  function show(test, value) {
    value = clean(value);
    if (vals[test] !== value) store(test, value, false);
  }
  /** Prints one value as lines of at most LINE_MAX characters. */
  function put(test, value) {
    var head = 'SBP2 ' + test + ' ';
    var room = LINE_MAX - head.length - 9;
    if (room < 40) room = 40;
    var of = Math.max(1, Math.ceil(value.length / room));
    for (var i = 0; i < of; i++) msg(head + (i + 1) + '/' + of + ': ' + value.substr(i * room, room));
  }
  var counts = {};
  function emit(test, value) {
    value = clean(value);
    if (value.length > VALUE_MAX) value = value.slice(0, VALUE_MAX) + ' ..cut';
    if (!value) value = '(empty)';
    var log = isLog(test);
    if (!log && vals[test] === value) return;
    counts[test] = (counts[test] || 0) + 1;
    store(test, value, log);
    put(test, value);
  }
  function two(n) {
    return (n < 10 ? '0' : '') + n;
  }
  /** The PC's local time as HH:MM:SS: the clock the game stamps on console.log lines. */
  function clock(t) {
    var d = tryGet(function () { return new Date(t); });
    var h = d ? tryGet(function () { return d.getHours(); }) : null;
    if (typeof h !== 'number' || h !== h) return '--:--:--';
    return two(h) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds());
  }

  // ---- panel tree ----------------------------------------------------------------------------------------------
  var misses = {};
  function find(from, id) {
    if (!from) return null;
    var p = tryGet(function () { return from.FindChildTraverse(id); });
    var m = misses[id];
    if (!p) { if (!m) m = misses[id] = { n: 0, found: false }; if (!m.found) m.n++; }
    else if (m) m.found = true;
    return p;
  }
  function parentOf(p) {
    return tryGet(function () { return p.GetParent(); });
  }
  function kids(p) {
    var out = [];
    if (!p) return out;
    var n = tryGet(function () { return p.GetChildCount(); }) || 0;
    for (var i = 0; i < n; i++) {
      var c = tryGet(function () { return p.GetChild(i); });
      if (c) out.push(c);
    }
    return out;
  }
  function walk(from, max, visit) {
    var stack = [from], seen = 0;
    while (stack.length && seen < max) {
      var p = stack.pop();
      seen++;
      if (visit(p) === false) continue;
      var ks = kids(p);
      for (var i = ks.length - 1; i >= 0; i--) stack.push(ks[i]);
    }
    return seen;
  }
  function has(p, cls) {
    return tryGet(function () { return p.BHasClass(cls); }) === true;
  }
  function ptype(p) {
    return str(tryGet(function () { return p.paneltype; }));
  }
  function pid(p) {
    return str(tryGet(function () { return p.id; }));
  }
  function text(p) {
    if (!p) return '';
    return clean(tryGet(function () { return p.text; }));
  }
  function classesOf(p, list) {
    var out = [];
    for (var i = 0; i < list.length; i++) if (has(p, list[i])) out.push(list[i]);
    return out;
  }
  function describe(p, list) {
    if (!p) return 'no panel';
    var c = list ? classesOf(p, list) : [];
    return (ptype(p) || '?') + '#' + (pid(p) || '-') + (c.length ? '.' + c.join('.') : '');
  }
  function findByClass(from, cls, max) {
    var out = [];
    if (!from) return out;
    walk(from, max, function (q) { if (has(q, cls)) out.push(q); return true; });
    return out;
  }
  function labelTexts(from, max, limit) {
    var out = [];
    walk(from, max, function (q) {
      var t = text(q);
      if (t && out.length < limit && out.indexOf(t) < 0) out.push(short(t, 60));
      return true;
    });
    return out;
  }
  function attr1(p, n) {
    var bits = [];
    var raw = tryGet(function () { return p[n]; });
    if (raw !== null && typeof raw !== 'function' && str(raw)) bits.push('prop ' + short(raw, 60));
    var s = str(tryGet(function () { return p.GetAttributeString(n, ''); }));
    if (s) bits.push('str ' + short(s, 60));
    var i = tryGet(function () { return p.GetAttributeInt(n, -7777); });
    if (i !== null && i !== -7777 && str(i) !== s) bits.push('int ' + i);
    return bits.join('|');
  }
  /** The four attributes of R1 always (a dash when empty), the wider list only where something came back. */
  function attrsOf(p) {
    var out = [], i, v;
    for (i = 0; i < ATTRS4.length; i++) out.push(ATTRS4[i] + '=' + (attr1(p, ATTRS4[i]) || '-'));
    for (i = 0; i < ATTRS_MORE.length; i++) {
      v = attr1(p, ATTRS_MORE[i]);
      if (v) out.push(ATTRS_MORE[i] + '=' + v);
    }
    return out.join(' ');
  }
  function imageSrc(p) {
    if (!p) return '';
    var names = ['src', 'itemname', 'heroname', 'abilityname', 'defaultsrc'];
    for (var i = 0; i < names.length; i++) {
      var n = names[i];
      var raw = tryGet(function () { return p[n]; });
      var v = typeof raw === 'function' ? '' : str(raw);
      if (v) return n + ':' + v;
      v = str(tryGet(function () { return p.GetAttributeString(n, ''); }));
      if (v) return n + '@' + v;
    }
    var bg = str(tryGet(function () { return p.style.backgroundImage; }));
    return bg ? 'bg:' + bg : '';
  }
  /** Property names of a panel object with their types, and the values of the ones that are not functions. */
  function keysOf(p) {
    if (!p) return 'no panel';
    var fns = [], props = [];
    try {
      for (var k in p) {
        var t = 'unreadable', v = null;
        try { v = p[k]; t = typeof v; } catch (e) { t = 'throws'; }
        if (t === 'function') fns.push(k);
        else props.push(k + '=' + (t === 'object' ? (v === null ? 'null' : 'object') : short(v, 40)));
      }
    } catch (e2) { return 'cannot list: ' + err(e2); }
    if (!fns.length && !props.length) return 'no enumerable members';
    return 'props: ' + (props.join(', ') || 'none') + '; functions: ' + (fns.join(' ') || 'none');
  }
  /** The members of a panel that are not on every panel, with their values: what this panel type adds. */
  function propsOf(p) {
    if (!p) return '';
    var out = [];
    try {
      for (var k in p) {
        if (BORING.test(k)) continue;
        var v = null, t = 'throws';
        try { v = p[k]; t = typeof v; } catch (e) { t = 'throws'; }
        if (t === 'function') continue;
        out.push(k + '=' + (t === 'object' ? (v === null ? 'null' : 'object') : t === 'throws' ? 'throws' : short(v, 40)));
        if (out.length >= 20) break;
      }
    } catch (e2) { return ''; }
    return out.join(', ');
  }
  var hudRoot = null;
  function hud() {
    if (hudRoot) return hudRoot;
    var p = ctx;
    for (var i = 0; i < 40 && p; i++) {
      var up = parentOf(p);
      if (!up) break;
      p = up;
    }
    hudRoot = p;
    return p;
  }
  /** A hero property set on this panel itself (no walk down). */
  function heroProp(p) {
    for (var i = 0; i < HERO_PROPS.length; i++) {
      var raw = tryGet(function () { return p[HERO_PROPS[i]]; });
      if (raw === null || typeof raw === 'function' || typeof raw === 'object') continue;
      var v = str(raw);
      if (v && v !== '0' && v !== '-1') return HERO_PROPS[i] + '=' + short(v, 30);
    }
    return '';
  }
  function heroOf(p) {
    var found = '';
    walk(p, 400, function (q) {
      if (found) return false;
      for (var i = 0; i < HERO_PROPS.length; i++) {
        var n = HERO_PROPS[i], how = 'prop';
        var raw = tryGet(function () { return q[n]; });
        var v = typeof raw === 'function' ? '' : str(raw);
        if (!v || v === '0' || v === '-1') { v = str(tryGet(function () { return q.GetAttributeString(n, ''); })); how = 'str'; }
        if (!v || v === '0' || v === '-1') {
          var num = tryGet(function () { return q.GetAttributeInt(n, 0); });
          v = num ? String(num) : '';
          how = 'int';
        }
        if (v && v !== '0' && v !== '-1') { found = v + ' (' + n + ' ' + how + ' on ' + describe(q) + ')'; return false; }
      }
      var src = imageSrc(q);
      if (/heroes?\//i.test(src)) { found = baseName(src) + ' (image on ' + describe(q) + ')'; return false; }
      return true;
    });
    return found;
  }

  // ---- draft screen reads --------------------------------------------------------------------------------------
  function cardPanels() {
    var box = tryGet(function () { return ctx.FindChildTraverse('OptionsContainer'); });
    var out = [];
    if (!box) return out;
    for (var i = 1; i <= 3; i++) {
      var c = tryGet(function () { return box.FindChildTraverse('DraftOption' + i); });
      if (c) out.push(c);
    }
    return out.length ? out : kids(box);
  }
  function cardName(c) {
    return text(tryGet(function () { return c.FindChildTraverse('ItemName'); }));
  }
  function countText() {
    return text(tryGet(function () { return ctx.FindChildTraverse('CountLabel'); }));
  }
  function rerollText() {
    var t = text(tryGet(function () { return ctx.FindChildTraverse('ReRollCount'); }));
    var panel = tryGet(function () { return ctx.FindChildTraverse('ReRollPanel'); });
    return t + (panel && has(panel, 'depleted') ? ' (depleted)' : '');
  }
  var roundBox = null;
  function roundText() {
    if (!roundBox) roundBox = find(find(hud(), 'TopBar') || hud(), 'StretBrawlContainer');
    if (!roundBox) return '';
    var t = '';
    walk(roundBox, 60, function (p) {
      if (t) return false;
      var s = text(p);
      if (/\d/.test(s) && (has(p, 'roundTitle') || /round/i.test(s))) t = s;
      return true;
    });
    return t;
  }
  /** The round the round label reads, 0 when it does not read. */
  function roundNo() {
    var m = /(\d+)/.exec(roundText());
    return m ? Number(m[1]) : 0;
  }
  function choiceNo() {
    var m = /(\d+)/.exec(countText());
    return m ? Number(m[1]) : 0;
  }

  // ---- state ---------------------------------------------------------------------------------------------------
  var draftNo = 0;
  var lastKey = '';
  var lastCount = '';
  var lastReroll = '';
  var revealT = T0;
  var anyReveal = false;
  var cardState = [{}, {}, {}];
  var lastPick = null;
  var draftT = T0;
  var jobs = [];
  var onceDone = {};
  function queue(name, fn) {
    jobs.push({ name: name, fn: fn });
  }
  function where() {
    return 'round=' + (roundNo() || '?') + ' choice=' + (choiceNo() || '?') + ' d' + draftNo;
  }

  // ---- R12: tags and state times; R4: pick log ------------------------------------------------------------------
  function readTag(c) {
    return str(tryGet(function () { return c.GetAttributeString('sbp2tag', ''); }));
  }
  function tagCards(cards, rerolled) {
    var before = [], i;
    for (i = 0; i < cards.length; i++) before.push(readTag(cards[i]));
    for (i = 0; i < cards.length; i++) {
      emit('tag.card' + (i + 1), 'd' + draftNo + ': ' + (before[i] ? 'panel still carried tag ' + before[i] : 'no tag (new panel, or the tag did not stay)'));
    }
    if (rerolled) {
      var bits = [];
      for (i = 0; i < cards.length; i++) bits.push('slot ' + (i + 1) + ' ' + (before[i] ? 'kept ' + before[i] : 'lost its tag'));
      emit('tag.reroll', 'd' + draftNo + ' after a re-roll: ' + bits.join(', '));
    }
    var res = [];
    for (i = 0; i < cards.length; i++) {
      var c = cards[i], want = 'd' + draftNo + 's' + (i + 1);
      if (!fnOf(c, 'SetAttributeString')) { res.push('slot ' + (i + 1) + ' SetAttributeString missing'); continue; }
      try { c.SetAttributeString('sbp2tag', want); } catch (e) { res.push('slot ' + (i + 1) + ' threw ' + err(e)); continue; }
      var back = readTag(c);
      res.push('slot ' + (i + 1) + (back === want ? ' set and read back ' + want : ' set, read back "' + back + '"'));
    }
    emit('tag.set', res.join('; '));
  }
  function watchCards(cards, t) {
    var wave = false, i, k;
    for (i = 0; i < cards.length && i < 3; i++) {
      var st = cardState[i], c = cards[i];
      for (k = 0; k < WATCH.length; k++) {
        var cls = WATCH[k], on = has(c, cls), prev = st[cls];
        if (on === prev) continue;
        st[cls] = on;
        if (cls === 'reveal' && on && !anyReveal) wave = true;
        if (prev === undefined && !on) continue;
        if (wave && cls === 'reveal') { revealT = t; }
        emit('time.card' + (i + 1), '+' + (t - revealT) + ' ms ' + cls + (on ? ' on' : ' off') + ' d' + draftNo + (prev === undefined ? ' (first look)' : ''));
        if (cls === 'selected' && on) {
          lastPick = { slot: i + 1, name: cardName(c), t: t };
          emit('pick', 'slot ' + (i + 1) + ' "' + lastPick.name + '" +' + (t - revealT) + ' ms after reveal; ' + where() + '; ' + countText());
          clickPicked(i + 1, t);
        }
      }
    }
    anyReveal = false;
    for (i = 0; i < 3; i++) if (cardState[i].reveal) anyReveal = true;
  }

  // ---- R11: right card, round 1 only ---------------------------------------------------------------------------
  var click = { live: false, draft: 0, kind: '', cover: null, card: null, handle: null, how: '', activatedAt: 0, lastOver: 0, fired: false, noted: 0, place: '', placedAt: 0 };
  function relPos(p) {
    var x = 0, y = 0, q = p;
    for (var i = 0; i < 30 && q && q !== ctx; i++) {
      var dx = tryGet(function () { return q.actualxoffset; }), dy = tryGet(function () { return q.actualyoffset; });
      if (typeof dx !== 'number' || typeof dy !== 'number' || dx > 1e7 || dy > 1e7 || dx < -1e7 || dy < -1e7) return null;
      x += dx;
      y += dy;
      q = parentOf(q);
    }
    var w = tryGet(function () { return p.actuallayoutwidth; }), h = tryGet(function () { return p.actuallayoutheight; });
    if (typeof w !== 'number' || typeof h !== 'number' || !w || !h) return null;
    var s = tryGet(function () { return ctx.actualuiscale_x; });
    if (typeof s !== 'number' || !s) s = 1;
    return { x: Math.round(x / s), y: Math.round(y / s), w: Math.round(w / s), h: Math.round(h / s), scale: s };
  }
  function setEvent(p, name, fn) {
    if (!fnOf(p, 'SetPanelEvent')) return 'SetPanelEvent missing';
    try { p.SetPanelEvent(name, fn); return 'ok'; } catch (e) { return 'threw ' + err(e); }
  }
  function clearEvent(p, name) {
    if (fnOf(p, 'ClearPanelEvent')) { try { p.ClearPanelEvent(name); return 'cleared'; } catch (e) { /* fall through */ } }
    try { p.SetPanelEvent(name, function () {}); return 'replaced by an empty handler'; } catch (e2) { return 'could not clear: ' + err(e2); }
  }
  function onOver() {
    if (!click.live) return;
    var t = now();
    if (t - click.lastOver < 500) return;
    click.lastOver = t;
    emit('click.over', 'round=1 ' + where() + ' mouse over the ' + click.kind + ' cover, +' + (t - revealT) + ' ms');
  }
  function onActivate() {
    if (!click.live) return;
    click.activatedAt = now();
    click.fired = true;
    emit('click.activate', 'round=1 ' + where() + ' activate on the ' + click.kind + ' cover, +' + (click.activatedAt - revealT) + ' ms');
  }
  function onCardActivated() {
    if (!click.live) return false;
    emit('click.listener', 'round=1 ' + where() + ' ' + click.how + ' fired on the right card, +' + (now() - revealT) + ' ms');
    return false;
  }
  function removeCover(why) {
    var c = click.cover;
    if (!c) return;
    click.cover = null;
    var bits = [];
    bits.push('mouseover ' + clearEvent(c, 'onmouseover'));
    bits.push('activate ' + clearEvent(c, 'onactivate'));
    if (click.kind === 'child') {
      if (fnOf(c, 'DeleteAsync')) { try { c.DeleteAsync(0); bits.push('deleted'); } catch (e) { bits.push('delete threw ' + err(e)); } }
      else { try { c.style.visibility = 'collapse'; c.hittest = false; bits.push('collapsed (no DeleteAsync)'); } catch (e2) { bits.push('could not hide: ' + err(e2)); } }
    } else {
      try { c.RemoveClass('SbProbeCoverOn'); bits.push('hidden'); } catch (e3) { bits.push('could not hide: ' + err(e3)); }
    }
    emit('click.removed', 'd' + draftNo + ' ' + click.kind + ' cover: ' + bits.join(', ') + ' (' + why + ')');
  }
  function removeClick(why) {
    if (!click.live && !click.cover && !click.card) return;
    removeCover(why);
    if (click.card) {
      var r = '';
      if (click.how === 'RegisterEventHandler(Activated)') {
        if (fnOf($, 'UnregisterEventHandler')) { try { $.UnregisterEventHandler('Activated', click.card, click.handle); r = 'unregistered'; } catch (e) { r = 'unregister threw ' + err(e); } }
        else r = '$.UnregisterEventHandler missing, handler left in place and silenced';
      } else if (click.how) r = clearEvent(click.card, 'onactivate');
      emit('click.removed', 'd' + draftNo + ' listener: ' + (r || 'none was set') + ' (' + why + ')');
    }
    click.live = false;
    click.card = null;
    click.handle = null;
    click.how = '';
    click.activatedAt = 0;
    click.fired = false;
  }
  function setupClick(card) {
    removeClick('new draft');
    click.draft = draftNo;
    click.live = true;
    click.card = card;
    click.fired = false;
    click.activatedAt = 0;
    var bits = [], cover = null, kind = choiceNo() === 1 ? 'sibling' : 'child';
    var pos = relPos(card);
    if (kind === 'sibling' && !pos) { bits.push('card position not readable, child cover used'); kind = 'child'; }
    if (kind === 'child') {
      if (fnOf($, 'CreatePanel')) {
        try { cover = $.CreatePanel('Panel', card, 'SbProbeCoverChild'); } catch (e) { bits.push('$.CreatePanel threw ' + err(e)); }
        if (cover) { try { cover.AddClass('SbProbeCoverChild'); } catch (e2) { bits.push('AddClass threw ' + err(e2)); } }
      } else bits.push('$.CreatePanel missing');
      if (!cover && pos) kind = 'sibling';
    }
    if (kind === 'sibling' && !cover) {
      cover = find(ctx, 'SbProbeCover');
      if (cover && pos) {
        try {
          cover.style.marginLeft = pos.x + 'px';
          cover.style.marginTop = pos.y + 'px';
          cover.style.width = pos.w + 'px';
          cover.style.height = pos.h + 'px';
          cover.AddClass('SbProbeCoverOn');
          click.place = pos.x + ',' + pos.y + ' ' + pos.w + 'x' + pos.h;
          click.placedAt = now();
          bits.push('at ' + click.place);
        } catch (e3) { bits.push('placing threw ' + err(e3)); cover = null; }
      } else cover = null;
    }
    click.kind = kind;
    click.cover = cover;
    if (cover) {
      bits.push('cover=' + kind + ' mouseover ' + setEvent(cover, 'onmouseover', onOver) + ', activate ' + setEvent(cover, 'onactivate', onActivate));
    } else bits.push('cover not placed');
    if (fnOf($, 'RegisterEventHandler')) {
      try {
        click.handle = $.RegisterEventHandler('Activated', card, onCardActivated);
        click.how = 'RegisterEventHandler(Activated)';
        bits.push('listener=$.RegisterEventHandler Activated, handle ' + str(click.handle));
      } catch (e4) { bits.push('$.RegisterEventHandler threw ' + err(e4)); }
    } else bits.push('$.RegisterEventHandler missing');
    if (!click.how) {
      var r = setEvent(card, 'onactivate', onCardActivated);
      if (r === 'ok') click.how = 'SetPanelEvent(onactivate)';
      bits.push('listener=SetPanelEvent onactivate ' + r);
    }
    emit('click.setup', 'round=1 ' + where() + ' ' + bits.join('; ') + '; set up +' + (now() - draftT) + ' ms after the draft line');
  }
  /** The card slides in after it gets its size: the sibling cover follows it, checked 5 times a second. */
  function followCover(t) {
    if (click.kind !== 'sibling' || !click.cover || !click.card || t - click.placedAt < 200) return;
    click.placedAt = t;
    var pos = relPos(click.card);
    if (!pos) return;
    var key = pos.x + ',' + pos.y + ' ' + pos.w + 'x' + pos.h;
    if (key === click.place) return;
    try {
      click.cover.style.marginLeft = pos.x + 'px';
      click.cover.style.marginTop = pos.y + 'px';
      click.cover.style.width = pos.w + 'px';
      click.cover.style.height = pos.h + 'px';
    } catch (e) { return; }
    click.place = key;
    emit('click.place', 'round=1 ' + where() + ' sibling cover moved with the card to ' + key + ', +' + (t - draftT) + ' ms after the draft line');
  }
  function clickPicked(slot, t) {
    if (!click.live || slot !== 3) return;
    emit('click.result', 'round=1 ' + where() + ' right card picked; ' + click.kind + ' cover ' +
      (click.cover ? (click.fired ? 'saw the click ' + (t - click.activatedAt) + ' ms before and the pick went through' : 'did not see the click, the pick went through') : 'was not in place'));
    click.activatedAt = 0;
  }
  /**
   * Shipped build: one Activated listener per card panel, set once (the game reuses the three panels for every draft,
   * so the attribute keeps a second listener off). No cover, nothing in the way of the click. It prints which card was
   * clicked, which is what CitadelPurchaseModItem would have told.
   */
  var listenNoted = {};
  function listenCards(cards) {
    if (draftNo < 1 || !fnOf($, 'RegisterEventHandler')) return;
    for (var i = 0; i < cards.length; i++) (function (card, slot) {
      if (tryGet(function () { return card.GetAttributeInt('sbp2act', 0); }) === 1) return;
      var kept = false;
      try { card.SetAttributeInt('sbp2act', 1); kept = card.GetAttributeInt('sbp2act', 0) === 1; } catch (e) { kept = false; }
      if (!kept) {
        // No mark, no listener: without the mark a listener would be added on every tick.
        if (listenNoted[slot] !== draftNo) { listenNoted[slot] = draftNo; emit('click.setup', 'd' + draftNo + ' card ' + slot + ': no listener set, the once-only mark did not stay on the card'); }
        return;
      }
      var r;
      try {
        r = 'handle ' + str($.RegisterEventHandler('Activated', card, function () {
          emit('click.listener', where() + ' card ' + slot + ' "' + cardName(card) + '" clicked, +' + (now() - revealT) + ' ms after reveal');
          return false;
        }));
      } catch (e2) { r = 'threw ' + err(e2); }
      emit('click.setup', 'd' + draftNo + ' card ' + slot + ': no cover; Activated listener set once, ' + r);
    })(cards[i], i + 1);
  }
  function clickTick(cards, t) {
    if (!SBP2_CLICK_TESTS) { listenCards(cards); return; }
    var r = roundNo();
    if (r === 1 && cards.length === 3 && draftNo > 0) {
      // A card still hidden has no size: wait for it (at most LATE_MS), or the sibling cover cannot be placed.
      if (click.draft !== draftNo && (relPos(cards[2]) || t - draftT > LATE_MS)) setupClick(cards[2]);
      if (click.draft === draftNo) followCover(t);
      if (click.cover && click.activatedAt && t - click.activatedAt > 1000) {
        emit('click.result', 'round=1 ' + where() + ' ' + click.kind + ' cover saw the click and no pick followed in 1 s: the cover blocks the card');
        click.activatedAt = 0;
        removeCover('it blocked the pick, click the card again');
      }
    } else if (click.live || click.cover) {
      removeClick(r ? 'the round label reads ' + r : 'the round label no longer reads round 1');
    }
    if (r === 0 && draftNo > 0 && click.noted !== draftNo) {
      click.noted = draftNo;
      emit('click.setup', 'd' + draftNo + ' not set up: the round label did not read a round ("' + roundText() + '")');
    }
  }

  // ---- R1, R2: owned grid --------------------------------------------------------------------------------------
  // The grid holds columns (class ModIconColumn) and the icons sit inside them: seen in the first live run, where the
  // columns themselves were listed as icons.
  function iconsOf(panel) {
    if (!panel) return [];
    var out = [];
    walk(panel, 600, function (q) { if (ptype(q) === 'CitadelModIcon') { out.push(q); return false; } return true; });
    if (out.length) return out;
    var box = tryGet(function () { return panel.FindChildTraverse('ModIconsContainer'); }) || panel;
    var ks = kids(box);
    for (var i = 0; i < ks.length; i++) {
      if (has(ks[i], 'ModIconColumn')) { var inner = kids(ks[i]); for (var j = 0; j < inner.length; j++) out.push(inner[j]); }
      else out.push(ks[i]);
    }
    return out;
  }
  /** Every panel under the grid, one entry each (depth, type, id, known classes, attributes): the answer if the icons are not where we look. */
  function gridTree(panel) {
    var out = [], stack = [[panel, 0]], seen = 0;
    while (stack.length && seen < 150) {
      var e = stack.pop(), q = e[0], d = e[1];
      seen++;
      var at = attrsOf(q).replace(/\S+=-\s?/g, '').replace(/\s+$/, '');
      out.push(d + ':' + describe(q, CLS.icon || []) + (at ? ' ' + at : ''));
      var ks = kids(q);
      for (var i = ks.length - 1; i >= 0; i--) stack.push([ks[i], d + 1]);
    }
    return seen + ' panels | ' + out.join(' | ');
  }
  function iconLine(icon) {
    var bits = [describe(icon, CLS.icon || []), attrsOf(icon)];
    var img = imageSrc(tryGet(function () { return icon.FindChildTraverse('ModIconImage'); }));
    var bg = imageSrc(tryGet(function () { return icon.FindChildTraverse('mod_icon'); }));
    if (img) bits.push('img=' + short(baseName(img) ? img : img, 90));
    if (bg) bits.push('icon=' + short(bg, 90));
    var lv = text(tryGet(function () { return icon.FindChildTraverse('UpgradeLevel'); }));
    if (lv) bits.push('level=' + lv);
    return bits.join(' ');
  }
  /** Which of the icon style classes are set on the icon, on the panels down to #mod_icon, and on each ancestor up to the grid. */
  function iconClassLine(icon, panel) {
    var levels = [['self', icon]], names = ['modIconContainer', 'mod_icon_background', 'mod_icon'], i;
    for (i = 0; i < names.length; i++) {
      var d = tryGet(function () { return icon.FindChildTraverse(names[i]); });
      if (d) levels.push([names[i], d]);
    }
    var q = parentOf(icon);
    for (i = 1; i <= 6 && q; i++) {
      levels.push(['up' + i + ' ' + (pid(q) || ptype(q) || '?'), q]);
      if (q === panel) break;
      q = parentOf(q);
    }
    var out = [];
    iconClassSeen = [];
    for (i = 0; i < levels.length; i++) {
      var c = classesOf(levels[i][1], ICON_CLASSES);
      if (c.length) { out.push(levels[i][0] + ': ' + c.join(',')); iconClassSeen = iconClassSeen.concat(c); }
    }
    return out.length ? out.join('; ') : 'none of ' + ICON_CLASSES.length;
  }
  var iconClassSeen = [];
  // The icon classes of each grid read this draft, sorted: equal lists on the player's own grid and one top-bar entry name the player.
  var gridSigs = {};
  function gridJob(name, panel, withKeys) {
    if (!panel) {
      emit('owned.grid.' + name, 'panel not found');
      emit('owned.classes.' + name, 'panel not found');
      return;
    }
    var icons = iconsOf(panel), a = [], b = [];
    var sig = [];
    for (var i = 0; i < icons.length && i < 40; i++) {
      a.push('[' + i + '] ' + iconLine(icons[i]));
      b.push('[' + i + '] ' + iconClassLine(icons[i], panel));
      if (iconClassSeen.length) sig.push(iconClassSeen.join('+'));
    }
    sig.sort();
    gridSigs[name] = sig;
    emit('owned.grid.' + name, icons.length + ' icons in ' + describe(panel, CLS.grid || []) + (a.length ? ' | ' + a.join(' | ') : ''));
    emit('owned.classes.' + name, icons.length + ' icons' + (b.length ? ' | ' + b.join(' | ') : ''));
    if (withKeys && icons.length && !onceDone.keysIcon) { onceDone.keysIcon = true; emit('keys.icon', describe(icons[0]) + ' ' + keysOf(icons[0])); }
  }
  var selfGrid = null, lastGridCount = -1, lastGridPoll = 0;
  function gridSelfJob() {
    selfGrid = find(hud(), 'ModPurchasedPanelUniversal');
    gridJob('self', selfGrid, true);
    emit('owned.grid.tree', selfGrid ? gridTree(selfGrid) : 'panel not found');
    gridJob('locked', find(hud(), 'ModPurchasedPanelUniversalLocked'), true);
  }
  function gridPoll(t) {
    if (t - lastGridPoll < 1000) return;
    lastGridPoll = t;
    if (!selfGrid) selfGrid = tryGet(function () { return hud().FindChildTraverse('ModPurchasedPanelUniversal'); });
    if (!selfGrid) return;
    var n = iconsOf(selfGrid).length;
    if (n === lastGridCount) return;
    lastGridCount = n;
    emit('owned.grid.count', n + ' icons at +' + (t - T0) + ' ms' + (lastPick ? ', ' + (t - lastPick.t) + ' ms after the pick of "' + lastPick.name + '"' : ''));
    queue('grid', gridSelfJob);
  }

  // ---- R6: hero ------------------------------------------------------------------------------------------------
  function playersOf(teamId) {
    var team = find(find(hud(), 'TopBar') || hud(), teamId);
    if (!team) return null;
    return kids(find(team, 'PlayersContainer') || team);
  }
  function playerLine(p) {
    var bits = [describe(p, CLS.player || [])];
    bits.push('hero=' + (heroOf(p) || 'not read'));
    var names = findByClass(p, 'HeroName', 300);
    if (names.length) bits.push('HeroName label "' + text(names[0]) + '"');
    var badge = tryGet(function () { return p.FindChildTraverse('HeroBadge'); });
    if (badge) {
      var a = [];
      for (var i = 0; i < HERO_PROPS.length; i++) { var v = attr1(badge, HERO_PROPS[i]); if (v) a.push(HERO_PROPS[i] + '=' + v); }
      var src = imageSrc(badge);
      bits.push('badge ' + describe(badge) + (a.length ? ' ' + a.join(' ') : '') + (src ? ' ' + short(src, 80) : ''));
    }
    return bits.join('; ');
  }
  var topEntries = [];
  function entryWith(cls) {
    var out = [];
    for (var i = 0; i < topEntries.length; i++) if (has(topEntries[i].panel, cls)) out.push(topEntries[i].tag + ': ' + (topEntries[i].hero || 'heroOf read nothing') + (topEntries[i].name ? ' "' + topEntries[i].name + '"' : ''));
    return out.length ? 'class ' + cls + ' on ' + out.join(' and ') : 'class ' + cls + ' on none of ' + topEntries.length + ' top-bar entries';
  }
  /** R6: every way to the player's own hero, each printed by name whether it read or not. */
  function heroRoutes() {
    var i, k;
    emit('hero.route.localclass', entryWith('LocalPlayer'));
    emit('hero.route.spectator', entryWith('SpectatorTarget') + ' (set on the watched player in a replay or while spectating)');
    var list = (CLS.player || []).slice();
    for (i = 0; i < HERO_CLASSES_MORE.length; i++) if (list.indexOf(HERO_CLASSES_MORE[i]) < 0) list.push(HERO_CLASSES_MORE[i]);
    var per = [], on = {};
    for (i = 0; i < topEntries.length; i++) {
      var c = classesOf(topEntries[i].panel, list);
      per.push(topEntries[i].tag + ': ' + (c.join('.') || 'none'));
      for (k = 0; k < c.length; k++) (on[c[k]] = on[c[k]] || []).push(topEntries[i].tag);
    }
    var one = [];
    for (var cls in on) if (on[cls].length === 1) one.push(cls + ' (' + on[cls][0] + ')');
    emit('hero.route.classes', list.length + ' class names tried on ' + topEntries.length + ' entries; on one entry only: ' + (one.join(', ') || 'none') + ' | ' + per.join(' | '));
    var level = find(hud(), 'LevelAmount') || find(hud(), 'PlayerLevel');
    var img = level ? tryGet(function () { return level.FindChildTraverse('HeroImage'); }) : null;
    emit('hero.route.levelimage', !level ? 'no panel LevelAmount or PlayerLevel' : !img ? describe(level) + ' has no HeroImage below it' :
      describe(img) + ' in ' + chain(img, 3) + ': ' + (heroOf(img) || 'no hero read') + '; own members: ' + (propsOf(img) || 'none') + '; image ' + (short(imageSrc(img), 80) || 'no source'));
    if (img && !onceDone.keysHeroImage) { onceDone.keysHeroImage = true; emit('keys.heroimage', describe(img) + ' ' + keysOf(img)); }
    // The first match's pips sat under a panel with id abilities; the other ids are the layout files' names for it.
    var boxIds = ['AbilitiesContainer', 'abilities', 'slot_signature_1'], box = null, icons = [], seen = 0;
    for (i = 0; i < boxIds.length && !box; i++) box = find(hud(), boxIds[i]);
    if (box) seen = walk(box, 600, function (q) { if (ptype(q) === 'CitadelAbilityIcon') { if (icons.length < 4) icons.push(q); return false; } return true; });
    var ab = [];
    for (i = 0; i < icons.length; i++) {
      var at = [];
      for (k = 0; k < ATTRS4.length; k++) { var v = attr1(icons[i], ATTRS4[k]); if (v) at.push(ATTRS4[k] + '=' + v); }
      var src = '';
      walk(icons[i], 40, function (q) { if (src) return false; var x = imageSrc(q); if (x) src = short(x, 70) + ' on ' + describe(q); return true; });
      ab.push('[' + i + '] ' + describe(icons[i]) + ' ' + (heroProp(icons[i]) || 'no hero member') + '; attributes ' + (at.join(' ') || 'none') + '; own members: ' + (propsOf(icons[i]) || 'none') + '; image ' + (src || 'no source'));
    }
    emit('hero.route.abilities', !box ? 'no panel with id ' + boxIds.join(', ') + ' (the walk lists every CitadelAbilityIcon place in hero.route.abilityicons)' :
      icons.length ? 'under ' + describe(box) + ': ' + ab.join(' | ') : 'no CitadelAbilityIcon among ' + seen + ' panels under ' + describe(box));
    if (icons.length && !onceDone.keysAbility) { onceDone.keysAbility = true; emit('keys.abilityicon', keysOf(icons[0])); }
  }
  function gridMatchJob() {
    var mine = gridSigs.self || [];
    if (!mine.length) { emit('hero.route.gridmatch', 'the own grid has no icon with a picture class yet (nothing owned, or the classes did not read)'); return; }
    var key = mine.join(' '), same = [], n = 0;
    for (var i = 0; i < topEntries.length; i++) {
      var s = gridSigs['top.' + topEntries[i].tag];
      if (!s) continue;
      n++;
      if (s.join(' ') === key) same.push(topEntries[i].tag + ': ' + (topEntries[i].hero || 'heroOf read nothing') + (topEntries[i].name ? ' "' + topEntries[i].name + '"' : ''));
    }
    emit('hero.route.gridmatch', 'own grid: ' + mine.length + ' icons with a class (' + short(key, 160) + '); ' + (same.length === 1 ? 'the same list on one top-bar entry, ' + same[0] : same.length ? 'the same list on ' + same.length + ' entries (' + same.join(', ') + ')' : 'the same list on none of ' + n + ' top-bar grids'));
  }
  function heroJob() {
    var friendly = playersOf('TeamFriendly'), enemy = playersOf('TeamEnemy'), i, local = -1;
    topEntries = [];
    for (i = 0; friendly && i < friendly.length; i++) topEntries.push({ tag: 'F' + i, panel: friendly[i] });
    for (i = 0; enemy && i < enemy.length; i++) topEntries.push({ tag: 'E' + i, panel: enemy[i] });
    for (i = 0; i < topEntries.length; i++) {
      topEntries[i].hero = heroOf(topEntries[i].panel);
      var nm = findByClass(topEntries[i].panel, 'HeroName', 300);
      topEntries[i].name = nm.length ? text(nm[0]) : '';
    }
    if (!friendly) emit('hero.local', 'TeamFriendly not found');
    else {
      for (i = 0; i < friendly.length; i++) {
        if (has(friendly[i], 'LocalPlayer')) local = i;
        emit('hero.friendly.' + i, playerLine(friendly[i]));
      }
      if (local < 0) emit('hero.local', 'no entry with class LocalPlayer among ' + friendly.length + ' friendly entries; ' + entryWith('SpectatorTarget') + '; the other routes are in hero.route.*');
      else emit('hero.local', 'friendly entry ' + local + ' of ' + friendly.length + ': ' + (heroOf(friendly[local]) || 'heroOf read nothing'));
      if (friendly.length && !onceDone.keysPlayer) {
        onceDone.keysPlayer = true;
        emit('keys.player', keysOf(friendly[local < 0 ? 0 : local]));
        emit('keys.badge', keysOf(tryGet(function () { return friendly[local < 0 ? 0 : local].FindChildTraverse('HeroBadge'); })));
      }
    }
    if (!enemy) emit('hero.enemy.0', 'TeamEnemy not found');
    else for (i = 0; i < enemy.length; i++) emit('hero.enemy.' + i, playerLine(enemy[i]));
    var all = [];
    if (friendly) for (i = 0; i < friendly.length; i++) all.push(['F' + i, friendly[i]]);
    if (enemy) for (i = 0; i < enemy.length; i++) all.push(['E' + i, enemy[i]]);
    for (i = 0; i < all.length; i++) queueTop(all[i][0], all[i][1]);
    queue('heroRoutes', heroRoutes);
    queue('gridMatch', gridMatchJob);
  }
  function queueTop(name, player) {
    queue('top.' + name, function () {
      var a = tryGet(function () { return player.FindChildTraverse('mod_universal'); });
      var b = tryGet(function () { return player.FindChildTraverse('mod_universal_locked'); });
      gridJob('top.' + name, a, false);
      if (b && iconsOf(b).length) gridJob('top.' + name + '.locked', b, false);
    });
  }

  // ---- R7: item identity ---------------------------------------------------------------------------------------
  function localize(token) {
    if (!fnOf($, 'Localize')) return '$.Localize missing';
    var bits = [];
    try { bits.push('"' + short($.Localize(token), 60) + '"'); } catch (e) { bits.push('threw ' + err(e)); }
    try { bits.push('with panel "' + short($.Localize(token, ctx), 60) + '"'); } catch (e2) { bits.push('with panel threw ' + err(e2)); }
    return bits.join(', ');
  }
  function cardsJob(cards) {
    for (var i = 0; i < cards.length && i < 3; i++) {
      var c = cards[i];
      var bits = ['"' + cardName(c) + '"', describe(c, CLS.card || []), attrsOf(c)];
      var tier = [];
      for (var k = 1; k <= 5; k++) if (has(c, 'ModTier' + k)) tier.push('ModTier' + k);
      var rar = classesOf(c, ['isEnhanced', 'isIconEnhanced', 'isRare', 'isLegendary', 'hasBonusItems', 'isBonus']);
      bits.push('tier=' + (tier.join(',') || 'none') + ' rarity=' + (rar.join(',') || 'plain'));
      var item = tryGet(function () { return c.FindChildTraverse('Item'); });
      bits.push('Item=' + (short(imageSrc(item), 110) || 'no source read' + (item ? ' (own members: ' + (propsOf(item) || 'none') + ')' : ' (no panel Item)')));
      bits.push('own members of the card: ' + (propsOf(c) || 'none'));
      bits.push('BonusItem1=' + (short(imageSrc(tryGet(function () { return c.FindChildTraverse('BonusItem1'); })), 90) || 'none'));
      bits.push('BonusItem2=' + (short(imageSrc(tryGet(function () { return c.FindChildTraverse('BonusItem2'); })), 90) || 'none'));
      emit('id.card' + (i + 1), bits.join('; '));
    }
    if (cards.length && !onceDone.keysCard) {
      onceDone.keysCard = true;
      emit('keys.card', keysOf(cards[0]));
      emit('keys.image', keysOf(tryGet(function () { return cards[0].FindChildTraverse('Item'); })));
    }
    emit('id.localize.mod', '#SBP2_Token (file resource/localization/sb_probe/sb_probe_english.txt): $.Localize ' + localize('#SBP2_Token') + '; label text "' + text(find(ctx, 'SbProbeLocMod')) + '"');
    emit('id.localize.mod2', '#SBP2_Token2 (file resource/localization/citadel_vdata/econ_items/econ_items_english.txt, which the game asks for at start and does not ship): $.Localize ' + localize('#SBP2_Token2') + '; label text "' + text(find(ctx, 'SbProbeLocMod2')) + '"');
    emit('id.localize.game', '#upgrade_clip_size: $.Localize ' + localize('#upgrade_clip_size') + '; label text "' + text(find(ctx, 'SbProbeLocGame')) + '"');
  }

  /** Every panel inside one card: type, id, state and picture classes, label text, attributes, own members. */
  function cardTreeJob(c, n) {
    var out = [], stack = [[c, 0]], seen = 0, list = (CLS.card || []).concat(ICON_CLASSES);
    while (stack.length && seen < 60) {
      var e = stack.pop(), q = e[0], d = e[1];
      seen++;
      if (pid(q).indexOf('SbProbe') === 0) continue;
      var bit = d + ':' + describe(q, list);
      var tx = text(q);
      if (tx) bit += ' "' + short(tx, 40) + '"';
      var at = attrsOf(q).replace(/\S+=-\s?/g, '').replace(/\s+$/, '');
      if (at) bit += ' ' + at;
      var pr = d ? propsOf(q) : '';
      if (pr) bit += ' [' + pr + ']';
      var src = imageSrc(q);
      if (src) bit += ' ' + short(src, 60);
      out.push(bit);
      var ks = kids(q);
      for (var i = ks.length - 1; i >= 0; i--) stack.push([ks[i], d + 1]);
    }
    emit('id.card' + n + '.tree', 'd' + draftNo + ' ' + seen + ' panels' + (stack.length ? ' (more below)' : '') + ' | ' + out.join(' | '));
  }

  // ---- R8, R9: engine fit --------------------------------------------------------------------------------------
  var lazy = { step: 0, panel: null, checkAt: 0, log: [], done: false };
  var LAZY_PATHS = ['s2r://panorama/layout/sb_probe_lazy.vxml_c', 's2r://panorama/layout/sb_probe_lazy.vxml', 'file://{resources}/layout/sb_probe_lazy.xml'];
  function lazyState() {
    var l = lazy.panel ? tryGet(function () { return lazy.panel.FindChildTraverse('SbProbeLazyLabel'); }) : null;
    if (!l) return '';
    return /ran/.test(text(l)) && !/did not/.test(text(l)) ? 'ran' : 'layout';
  }
  function lazyTick(t) {
    if (lazy.done || !lazy.step || t < lazy.checkAt) return;
    var st = lazyState(), n = lazy.step - 1;
    var fnName = n < LAZY_PATHS.length ? 'BLoadLayoutAsync' : 'BLoadLayout';
    if (st) {
      lazy.log.push('layout loaded');
      lazy.done = true;
      emit('lazy.load', lazy.log.join('; '));
      if (st === 'ran') show('lazy', 'ran');
      else emit('lazy', 'not run: the layout loaded and its script did not run');
      return;
    }
    if (n >= LAZY_PATHS.length * 2) {
      lazy.done = true;
      emit('lazy.load', lazy.log.join('; ') || 'nothing tried');
      emit('lazy', 'not run: no path loaded the layout');
      return;
    }
    var path = LAZY_PATHS[n % LAZY_PATHS.length];
    lazy.step++;
    lazy.checkAt = t + 600;
    if (!fnOf(lazy.panel, fnName)) { lazy.log.push(fnName + ' missing'); lazy.step = n < LAZY_PATHS.length ? LAZY_PATHS.length + 1 : LAZY_PATHS.length * 2 + 1; lazy.checkAt = t; return; }
    try {
      var r = lazy.panel[fnName](path, false, false);
      lazy.log.push(fnName + ' ' + path + ' returned ' + str(r));
    } catch (e) { lazy.log.push(fnName + ' ' + path + ' threw ' + err(e)); }
  }
  function lazyJob() {
    if (lazy.step) return;
    if (!fnOf($, 'CreatePanel')) {
      emit('lazy.create', '$.CreatePanel missing');
      emit('lazy', 'not run: $.CreatePanel missing');
      lazy.done = true;
      lazy.step = 1;
      return;
    }
    var holder = find(ctx, 'SbProbeLazyHolder') || ctx;
    try { lazy.panel = $.CreatePanel('Panel', holder, 'SbProbeLazy'); } catch (e) { emit('lazy.create', '$.CreatePanel threw ' + err(e)); }
    if (!lazy.panel) {
      if (!vals['lazy.create']) emit('lazy.create', '$.CreatePanel returned nothing');
      emit('lazy', 'not run: no panel was made');
      lazy.done = true;
      lazy.step = 1;
      return;
    }
    emit('lazy.create', '$.CreatePanel ok: ' + describe(lazy.panel) + ', child of ' + describe(parentOf(lazy.panel)));
    lazy.step = 1;
    lazy.checkAt = 0;
  }
  function engineJob() {
    var t = 'undefined';
    try { t = typeof SBP2_ENGINE; } catch (e) { t = 'throws'; }
    var out = text(find(ctx, 'SbProbeEngineOut'));
    var load = text(find(ctx, 'SbProbeEngineLoad'));
    if (load) show('engine.load', load);
    if (out) show('engine.run', out);
    emit('engine.scope', 'typeof SBP2_ENGINE in the probe script: ' + t + (out ? '' : '; the engine script wrote no result'));
  }
  function typeofJob() {
    var bits = [];
    var g = {
      Map: typeof Map, Set: typeof Set, JSON: typeof JSON, Promise: typeof Promise, Symbol: typeof Symbol, WeakMap: typeof WeakMap,
      Proxy: typeof Proxy, BigInt: typeof BigInt, Intl: typeof Intl, globalThis: typeof globalThis, console: typeof console,
      setTimeout: typeof setTimeout, performance: typeof performance, Game: typeof Game, GameUI: typeof GameUI, Players: typeof Players,
      Entities: typeof Entities, GameEvents: typeof GameEvents, CustomNetTables: typeof CustomNetTables, Async: typeof Async,
      SBP2_BIG_MS: typeof SBP2_BIG_MS
    };
    for (var k in g) bits.push(k + ':' + g[k]);
    var ev = 'no';
    try { ev = (0, eval)('1+1') === 2 ? 'yes' : 'no'; } catch (e) { ev = 'throws'; }
    bits.push('eval works:' + ev);
    var d = [];
    try { for (var m in $) d.push(m + ':' + typeof $[m]); } catch (e2) { d.push('cannot list'); }
    emit('engine.typeof', bits.join(' ') + ' | $: ' + d.join(' '));
    emit('keys.dollar', d.length + ' members: ' + d.join(' '));
    var seen = 'no';
    try { seen = typeof SBP2_BIG_MS === 'number' ? 'yes, ' + SBP2_BIG_MS + ' ms' : 'no'; } catch (e3) { seen = 'no'; }
    emit('size.seen', 'the dashboard script\'s result is visible from the draft script: ' + seen + '; its own lines are size.t0, size.first and size.last');
  }

  // ---- R10: drawing --------------------------------------------------------------------------------------------
  function geo(p) {
    if (!p) return 'no panel';
    var bits = [];
    for (var i = 0; i < GEO.length; i++) {
      var v = tryGet(function () { return p[GEO[i]]; });
      bits.push(GEO[i].replace('actual', '').replace('layout', '') + '=' + (v === null ? 'undefined' : typeof v === 'number' ? Math.round(v * 100) / 100 : short(v, 20)));
    }
    if (fnOf(p, 'GetPositionWithinWindow')) {
      var w = tryGet(function () { return p.GetPositionWithinWindow(); });
      bits.push('window=' + (w ? short(tryGet(function () { return JSON.stringify(w); }) || w, 60) : 'nothing'));
    } else bits.push('GetPositionWithinWindow missing');
    var r = relPos(p);
    bits.push('in draft panel=' + (r ? r.x + ',' + r.y + ' ' + r.w + 'x' + r.h + ' (layout px)' : 'not computed'));
    return bits.join(' ');
  }
  var late = { draft: 0, cards: null, first: '' };
  function sizedCount(cards) {
    var n = 0;
    for (var i = 0; i < cards.length && i < 3; i++) if (relPos(cards[i])) n++;
    return n;
  }
  /** The cards get their size one by one after the names land: the sizes are read again once all three have one. */
  function lateTick(cards, t) {
    if (late.draft !== draftNo || !late.cards) return;
    var n = sizedCount(cards);
    if (n < 3 && t - draftT < LATE_MS) return;
    late.cards = null;
    emit('draw.when', 'd' + draftNo + ': ' + late.first + '; read again +' + (t - draftT) + ' ms with ' + n + ' of 3 cards sized' + (n < 3 ? ' (gave up waiting)' : ''));
    queue('draw2', function () { drawJob(cards); });
    // The card reads too: at the draft line cards 2 and 3 were still hidden.
    queue('cards2', function () { cardsJob(cards); });
    for (var ci = 0; ci < cards.length && ci < 3; ci++) (function (c, k) { queue('cardTree2.' + k, function () { cardTreeJob(c, k); }); })(cards[ci], ci + 1);
  }
  function drawJob(cards) {
    if (late.draft !== draftNo) {
      late.draft = draftNo;
      late.cards = cards;
      late.first = 'first read +' + (now() - draftT) + ' ms after the draft line with ' + sizedCount(cards) + ' of 3 cards sized';
      emit('draw.when', 'd' + draftNo + ': ' + late.first);
    }
    emit('draw.hud', describe(hud()) + ' ' + geo(hud()));
    emit('draw.root', describe(ctx) + ' ' + geo(ctx));
    for (var i = 0; i < cards.length && i < 3; i++) emit('draw.card' + (i + 1), geo(cards[i]));
    var plate = cards.length > 1 ? tryGet(function () { return cards[1].FindChildTraverse('SbProbePlate'); }) : null;
    if (!plate) { emit('draw.plate', 'plate panel not found in the middle card'); return; }
    var label = tryGet(function () { return plate.FindChildTraverse('SbProbePlateScore'); });
    var set = 'label not found';
    if (label) {
      var want = 'Draft ' + draftNo;
      try { label.text = want; set = text(label) === want ? 'label text set by script and read back' : 'label text set, read back "' + text(label) + '"'; } catch (e) { set = 'setting the label threw ' + err(e); }
    }
    emit('draw.plate', geo(plate) + '; ' + set);
  }

  // ---- R3, R6, R13: one walk of the whole HUD, a slice per tick -------------------------------------------------
  var walkState = null;
  function chain(p, n) {
    var out = [], q = parentOf(p);
    for (var i = 0; i < n && q; i++) { out.push(pid(q) || ptype(q) || '?'); q = parentOf(q); }
    return out.join('<');
  }
  function underTop(p) {
    var q = p;
    for (var i = 0; i < 14 && q; i++) { if (pid(q) === 'TopBar') return true; q = parentOf(q); }
    return false;
  }
  function walkStart() {
    walkState = { stack: [hud()], seen: 0, types: {}, typed: 0, shop: 0, owned: [], ownedClass: 0, ownedClassTexts: [], recent: null, attrs: {}, samples: [], pips: [], header: [], images: [], imageChains: {}, abilityChains: {}, abilities: [], heroProps: {}, heroPropN: 0, t: now(), slices: 0 };
  }
  function walkVisit(p, w) {
    var id = pid(p);
    if (id === 'SbProbePanel') return false;
    var ty = ptype(p);
    if (ty) { w.typed++; w.types[ty] = (w.types[ty] || 0) + 1; }
    var isOwned = has(p, 'owned');
    if (ty === 'CitadelShopMod') {
      w.shop++;
      if (isOwned && w.owned.length < 40) w.owned.push(labelTexts(p, 40, 2).join('/') || 'no label text');
    }
    if (isOwned) {
      w.ownedClass++;
      if (w.ownedClassTexts.length < 20) w.ownedClassTexts.push((ty || '?') + '#' + (id || '-') + ' ' + (labelTexts(p, 30, 1)[0] || ''));
    }
    if (id === 'RecentPurchasesContainer') w.recent = labelTexts(p, 300, 30);
    if (id === 'HeroImage') {
      // One sample per place in the tree (the first run spent its six samples on four copies of one place).
      var ch = chain(p, 3);
      w.imageChains[ch] = (w.imageChains[ch] || 0) + 1;
      if (w.imageChains[ch] === 1 && w.images.length < 14) w.images.push(ch + ': ' + (heroOf(p) || 'not read') + ' ' + describe(p) + (propsOf(p) ? ' [' + propsOf(p) + ']' : ''));
    }
    if (ty === 'CitadelAbilityIcon') {
      var ac = chain(p, 3);
      w.abilityChains[ac] = (w.abilityChains[ac] || 0) + 1;
      if (w.abilityChains[ac] === 1 && w.abilities.length < 8) {
        var aa = [];
        for (var ai = 0; ai < ATTRS4.length; ai++) { var av = attr1(p, ATTRS4[ai]); if (av) aa.push(ATTRS4[ai] + '=' + av); }
        w.abilities.push(ac + ': ' + describe(p) + ' ' + (aa.join(' ') || 'no attribute') + (propsOf(p) ? ' [' + propsOf(p) + ']' : ''));
      }
    }
    var hp = heroProp(p);
    if (hp) {
      var hk = (ty || '?') + '#' + (id || '-') + ' ' + hp;
      if (w.heroProps[hk]) w.heroProps[hk].n++;
      else if (w.heroPropN < 40) { w.heroPropN++; w.heroProps[hk] = { n: 1, where: chain(p, 4) }; }
    }
    if (/^AbilityUnlock\d+$/.test(id) && w.pips.length < 200) w.pips.push(p);
    if ((ty === 'Label' || !ty) && has(p, 'HeroFavoritesHeaderLabel') && w.header.length < 3) w.header.push(text(p) || 'label found, text empty');
    for (var i = 0; i < ATTRS4.length; i++) {
      var s = str(tryGet(function () { return p.GetAttributeString(ATTRS4[i], ''); }));
      if (!s) continue;
      w.attrs[ATTRS4[i]] = (w.attrs[ATTRS4[i]] || 0) + 1;
      if (w.samples.length < 25) w.samples.push(ATTRS4[i] + '=' + short(s, 40) + ' on ' + (ty || '?') + '#' + (id || '-') + ' in ' + chain(p, 2));
    }
    return true;
  }
  function pipLine(p) {
    var bits = [chain(p, 4), pid(p) + '.' + classesOf(p, CLS.pip || []).join('.')];
    var pip = findByClass(p, 'abilityLevelPip', 20);
    if (pip.length) bits.push('pip.' + classesOf(pip[0], CLS.pip || []).join('.'));
    var cost = findByClass(p, 'abilityUpgradeCostLabel', 20);
    bits.push('cost "' + (cost.length ? text(cost[0]) : 'label not found') + '"');
    return bits.join(' ');
  }
  function walkFinish(w) {
    var types = [];
    for (var k in w.types) types.push([k, w.types[k]]);
    types.sort(function (a, b) { return b[1] - a[1]; });
    var top = [];
    for (var i = 0; i < types.length && i < 60; i++) top.push(types[i][0] + ' ' + types[i][1]);
    emit('walk.types', w.seen + ' panels' + (w.stack.length ? ' (stopped at the cap)' : '') + ', ' + w.typed + ' with a paneltype, ' + types.length + ' types: ' + top.join(', '));
    emit('owned.shop', w.shop + ' CitadelShopMod panels, ' + w.owned.length + ' with class owned' + (w.owned.length ? ': ' + w.owned.join(', ') : ''));
    emit('owned.shop.ownedclass', w.ownedClass + ' panels of any type with class owned' + (w.ownedClassTexts.length ? ': ' + w.ownedClassTexts.join(', ') : ''));
    emit('owned.recent', w.recent === null ? 'RecentPurchasesContainer not found' : w.recent.length + ' label texts' + (w.recent.length ? ': ' + w.recent.join(', ') : ''));
    var a = [];
    for (var n = 0; n < ATTRS4.length; n++) a.push(ATTRS4[n] + ' on ' + (w.attrs[ATTRS4[n]] || 0));
    emit('walk.attrs', a.join(', ') + ' panels' + (w.samples.length ? ' | ' + w.samples.join(' | ') : ''));
    emit('hero.shopheader', w.header.length ? '"' + w.header.join('", "') + '"' : 'no label with class HeroFavoritesHeaderLabel');
    var places = 0;
    for (var ic in w.imageChains) places++;
    emit('hero.levelimage', w.images.length ? places + ' places hold a panel with id HeroImage, one sample each: ' + w.images.join(' | ') : 'no panel with id HeroImage');
    var abPlaces = 0;
    for (var abk in w.abilityChains) abPlaces++;
    emit('hero.route.abilityicons', w.abilities.length ? abPlaces + ' places hold a CitadelAbilityIcon, one sample each: ' + w.abilities.join(' | ') : 'no CitadelAbilityIcon in the HUD');
    var hpList = [];
    for (var hk in w.heroProps) hpList.push(hk + ' x' + w.heroProps[hk].n + ' in ' + w.heroProps[hk].where);
    emit('hero.route.props', hpList.length ? hpList.length + ' kinds of panel carry a hero member: ' + hpList.join(' | ') : 'no panel in the HUD has a hero member set (' + HERO_PROPS.join(', ') + ')');
    var owner = '';
    for (var hi = 0; hi < w.header.length && !owner; hi++) { var hm = /^(.+?)(?:'s|\u2019s) /.exec(w.header[hi]); if (hm) owner = hm[1]; }
    var hit = [];
    for (var te = 0; owner && te < topEntries.length; te++) if (topEntries[te].name && topEntries[te].name.toLowerCase() === owner.toLowerCase()) hit.push(topEntries[te].tag + ': ' + (topEntries[te].hero || 'heroOf read nothing'));
    emit('hero.route.shopheader', !w.header.length ? 'no shop header label' : !owner ? 'the header "' + w.header[0] + '" names no hero' :
      'the shop header names "' + owner + '"; ' + (hit.length ? 'top-bar entry with that HeroName: ' + hit.join(', ') : 'no top-bar entry has that HeroName'));
    var own = [], other = [];
    for (var j = 0; j < w.pips.length; j++) (underTop(w.pips[j]) ? other : own).push(w.pips[j]);
    emit('pips.count', w.pips.length + ' AbilityUnlock containers, ' + own.length + ' outside the top bar');
    if (watch.pips.length !== own.length) watch.pipSig = {};
    watch.pips = own;
    var list = own.concat(other);
    for (var m = 0; m < list.length && m < 24; m++) emit('pips.' + m, pipLine(list[m]));
  }
  function walkSlice() {
    var w = walkState, n = 0;
    if (!w) return;
    while (w.stack.length && n < WALK_SLICE && w.seen < WALK_MAX) {
      var p = w.stack.pop();
      n++;
      w.seen++;
      if (walkVisit(p, w) === false) continue;
      var ks = kids(p);
      for (var i = ks.length - 1; i >= 0; i--) w.stack.push(ks[i]);
    }
    w.slices++;
    if (w.stack.length && w.seen < WALK_MAX) queue('walk', walkSlice);
    else { walkState = null; walkFinish(w); }
  }

  // ---- R13: memory, R5: events ---------------------------------------------------------------------------------
  function memoryJob() {
    SBP2_TOP++;
    emit('mem.top', 'top-level counter ' + SBP2_TOP + ' at draft ' + draftNo + (SBP2_TOP === draftNo ? ' (kept since the script loaded)' : ' (differs from the draft count: the script was loaded again)'));
    var h = hud();
    var before = tryGet(function () { return h.GetAttributeInt('sbp2count', 0); });
    var r = 'SetAttributeInt missing';
    if (fnOf(h, 'SetAttributeInt')) { try { h.SetAttributeInt('sbp2count', (before || 0) + 1); r = 'ok'; } catch (e) { r = 'threw ' + err(e); } }
    var after = tryGet(function () { return h.GetAttributeInt('sbp2count', 0); });
    emit('mem.hud', 'HUD root attribute counter was ' + str(before) + ', set ' + r + ', reads ' + str(after) + ' at draft ' + draftNo);
  }
  var missPut = 0;
  function missJob() {
    // Jobs queued by other jobs (the hero routes) look panels up too: this line goes after them.
    if (jobs.length && missPut < 8) { missPut++; queue('miss', missJob); return; }
    missPut = 0;
    var never = [], later = [];
    for (var k in misses) (misses[k].found ? later : never).push(k + (misses[k].found ? ' (' + misses[k].n + ' empty lookups first)' : ' (' + misses[k].n + ' lookups)'));
    never.sort();
    later.sort();
    emit('miss', !never.length && !later.length ? 'every lookup returned a panel' :
      (never.length ? never.length + ' ids never returned a panel: ' + never.join(', ') : 'no id stayed unfound') + '; ' +
      (later.length ? later.length + ' returned nothing at first and a panel later: ' + later.join(', ') : 'none was found late'));
  }
  function registerEvents() {
    var alt = [];
    for (var i = 0; i < EVENTS.length; i++) (function (name) {
      if (CRASH_EVENTS.indexOf(name) >= 0) {
        emit('event.' + name, 'never registered: the game cannot hand this event\'s item argument to a script and crashes when a script listens to it');
        return;
      }
      var fired = function (via) {
        return function () {
          var a = [];
          for (var k = 0; k < arguments.length; k++) {
            var v = arguments[k];
            a.push(typeof v === 'object' && v ? (pid(v) || ptype(v) ? 'panel ' + describe(v) : short(tryGet(function () { return JSON.stringify(v); }) || v, 80)) : short(v, 80));
          }
          emit('event.' + name, 'fired +' + (now() - T0) + ' ms, ' + (now() - revealT) + ' ms after reveal, d' + draftNo + ', args (' + a.join(', ') + ')' + via);
        };
      };
      var why = '$.RegisterForUnhandledEvent missing';
      if (fnOf($, 'RegisterForUnhandledEvent')) {
        try {
          var h = $.RegisterForUnhandledEvent(name, fired(''));
          emit('event.' + name, 'registered, handle ' + str(h));
          return;
        } catch (e) { why = '$.RegisterForUnhandledEvent threw ' + err(e); }
      }
      emit('event.' + name, name + ': cannot register');
      // Second way in: a handler on the draft panel itself, for an event that is sent to a panel.
      var second = '$.RegisterEventHandler missing';
      if (fnOf($, 'RegisterEventHandler')) {
        try { second = '$.RegisterEventHandler on the draft panel ok, handle ' + str($.RegisterEventHandler(name, ctx, fired(' (panel handler)'))); } catch (e2) { second = '$.RegisterEventHandler threw ' + err(e2); }
      }
      alt.push(name + ': ' + why + '; ' + second);
    })(EVENTS[i]);
    emit('events.alt', alt.length ? alt.join(' | ') : 'all ' + EVENTS.length + ' registered with $.RegisterForUnhandledEvent');
  }
  function loadsNote() {
    var h = hud();
    var n = tryGet(function () { return h.GetAttributeInt('sbp2loads', 0); }) || 0;
    try { h.SetAttributeInt('sbp2loads', n + 1); } catch (e) { /* printed as unchanged */ }
    emit('mem.loads', 'script load ' + (n + 1) + ' on this HUD (attribute read back ' + str(tryGet(function () { return h.GetAttributeInt('sbp2loads', 0); })) + ')');
  }

  // ---- watch: what changes during and between drafts, read only (no listener, nothing set on a game panel) ------------
  var watch = { stateAt: 0, sig: '', ownAt: 0, ownI: 0, entries: [], entriesAt: 0, own: {}, pips: [], pipSig: {}, pipAt: 0, aliveAt: 0, lastJob: '', crumb: '' };
  var lastNames = '';
  function itemOf(cls) {
    return (ICON_ITEMS[cls] || '?') + ' [' + cls + ']';
  }
  function iconClass(icon) {
    var lv = [tryGet(function () { return icon.FindChildTraverse('modIconContainer'); }), icon];
    for (var i = 0; i < lv.length; i++) {
      if (!lv[i]) continue;
      for (var k = 0; k < ICON_CLASSES.length; k++) if (has(lv[i], ICON_CLASSES[k])) return ICON_CLASSES[k];
    }
    return '';
  }
  /** One line whenever a label, the draft panel's classes or a card's name or state changes. */
  function stateTick(t) {
    if (t - watch.stateAt < 200) return;
    watch.stateAt = t;
    var cards = cardPanels(), names = [];
    for (var i = 0; i < cards.length && i < 3; i++) {
      var st = classesOf(cards[i], WATCH.concat(['isEnhanced', 'isRare']));
      names.push((cardName(cards[i]) || '-') + (st.length ? ' (' + st.join(',') + ')' : ''));
    }
    var sig = (roundText() || 'no round label') + '; ' + (countText() || 'no count label') + '; ' + (rerollText() || 'no re-roll label') + '; draft panel ' +
      (classesOf(ctx, CLS.card || []).join('.') || 'no class') + ' visible=' + str(tryGet(function () { return ctx.visible; })) + '; ' + (names.join(' | ') || 'no cards');
    if (sig === watch.sig) return;
    watch.sig = sig;
    emit('state', '+' + (t - T0) + ' ms d' + draftNo + '; ' + sig);
  }
  /** One top-bar player per call: the item pictures in the entry, a line when they change. */
  function ownTick(t) {
    if (t - watch.ownAt < 125) return;
    watch.ownAt = t;
    var n = watch.entries.length, i;
    if (!n || (watch.ownI % n === 0 && t - watch.entriesAt > 30000)) {
      watch.entriesAt = t;
      watch.entries = [];
      var f = playersOf('TeamFriendly'), en = playersOf('TeamEnemy');
      for (i = 0; f && i < f.length; i++) watch.entries.push({ tag: 'F' + i, panel: f[i] });
      for (i = 0; en && i < en.length; i++) watch.entries.push({ tag: 'E' + i, panel: en[i] });
      n = watch.entries.length;
      if (!n) { watch.ownAt = t + 2000; return; }
    }
    var e = watch.entries[watch.ownI % n];
    watch.ownI++;
    var icons = iconsOf(tryGet(function () { return e.panel.FindChildTraverse('mod_universal'); })), cl = [];
    for (i = 0; i < icons.length && i < 40; i++) { var c = iconClass(icons[i]); if (c) cl.push(c); }
    var prev = watch.own[e.tag], sig = cl.join(',');
    if (prev && prev.sig === sig) return;
    watch.own[e.tag] = { sig: sig, list: cl };
    if (!prev && !cl.length) return;
    var old = prev ? prev.list.slice() : [], added = [];
    for (i = 0; i < cl.length; i++) { var at = old.indexOf(cl[i]); if (at < 0) added.push(cl[i]); else old.splice(at, 1); }
    var local = has(e.panel, 'LocalPlayer') ? ' (local)' : has(e.panel, 'SpectatorTarget') ? ' (watched)' : '';
    emit('own.change', e.tag + local + ' hero ' + short(heroOf(e.panel) || 'not read', 30) + ' +' + (t - T0) + ' ms ' + where() + ': ' +
      (added.length ? 'added ' + added.map(itemOf).join(', ') + '; ' : '') + (old.length ? 'gone ' + old.map(itemOf).join(', ') + '; ' : '') +
      'now ' + cl.length + ' of ' + icons.length + ' icons with a picture: ' + (cl.map(itemOf).join(', ') || 'none'));
    if (local && added.length && lastPick && t - lastPick.t < 30000) {
      var hit = false;
      for (i = 0; i < added.length; i++) if (str(ICON_ITEMS[added[i]]).toLowerCase() === str(lastPick.name).toLowerCase()) hit = true;
      emit('own.pick', 'picked "' + lastPick.name + '" (slot ' + lastPick.slot + '), ' + (t - lastPick.t) + ' ms later the entry gained ' + added.map(itemOf).join(', ') + ': ' +
        (hit ? 'the table names the picked item' : 'the table does not name the picked item'));
    }
  }
  function pipSigOf(p) {
    var s = classesOf(p, CLS.pip || []).join('.');
    var pip = findByClass(p, 'abilityLevelPip', 20);
    return s + (pip.length ? '/' + classesOf(pip[0], CLS.pip || []).join('.') : '');
  }
  /** The player's own ability pips (found by the HUD walk), a line when a class on one changes. */
  function pipsTick(t) {
    if (t - watch.pipAt < 1000 || !watch.pips.length) return;
    watch.pipAt = t;
    var ch = [];
    for (var i = 0; i < watch.pips.length; i++) {
      var s = pipSigOf(watch.pips[i]), was = watch.pipSig[i];
      if (was !== undefined && was !== s) ch.push('[' + i + '] ' + pid(watch.pips[i]) + ' in ' + chain(watch.pips[i], 2) + ': ' + (was || 'none') + ' -> ' + (s || 'none'));
      watch.pipSig[i] = s;
    }
    if (ch.length) emit('pipwatch', '+' + (t - T0) + ' ms ' + where() + ': ' + ch.join(' | '));
  }
  /** Printed only: after a crash the log's last lines say what the probe was doing. */
  function aliveTick(t) {
    if (t - watch.aliveAt < 10000) return;
    watch.aliveAt = t;
    put('alive', '+' + (t - T0) + ' ms ' + where() + ', ' + jobs.length + ' jobs waiting, last job ' + (watch.lastJob || 'none'));
  }

  // ---- the panel -----------------------------------------------------------------------------------------------
  var rows = null;
  var shownPage = -1, shownSec = -1, lastRender = 0;
  /** Row 1: draft number and the log's clock, then the page count and title. */
  function headLine(page, t) {
    if (!GROUPS[page]) return ('d' + draftNo + ' ' + clock(t)).slice(0, COLS);
    return ('d' + draftNo + ' ' + clock(t) + ' ' + (page + 1) + '/' + GROUPS.length + ' ' + GROUPS[page].title).slice(0, COLS);
  }
  function pageNow(t) {
    return GROUPS.length ? Math.floor((t - T0) / PAGE_MS) % GROUPS.length : 0;
  }
  function inGroup(g, test) {
    for (var i = 0; i < g.tests.length; i++) {
      var p = g.tests[i];
      if (p.charAt(p.length - 1) === '*' ? test.indexOf(p.slice(0, -1)) === 0 : p === test) return true;
    }
    return false;
  }
  function wrap(s, out, maxRows) {
    var n = 0;
    while (s.length && n < maxRows) {
      out.push((n ? '  ' : '') + s.slice(0, n ? COLS - 2 : COLS));
      s = s.slice(n ? COLS - 2 : COLS);
      n++;
    }
    if (s.length && out.length) out[out.length - 1] = out[out.length - 1].slice(0, COLS - 2) + '..';
  }
  function pageLines(page, t) {
    var g = GROUPS[page];
    var lines = [headLine(page, t)];
    var tests = [], i;
    for (i = 0; i < order.length; i++) if (inGroup(g, order[i])) tests.push(order[i]);
    if (!tests.length) { lines.push('nothing printed yet'); return lines; }
    var per = Math.max(2, Math.floor((ROWS - 1) / tests.length));
    for (i = 0; i < tests.length; i++) {
      var v = vals[tests[i]];
      if (v instanceof Array) {
        var from = Math.max(0, v.length - Math.max(1, Math.floor(per / 2)));
        for (var k = from; k < v.length; k++) wrap(tests[i] + ': ' + v[k], lines, 2);
      } else wrap(tests[i] + ': ' + v, lines, per);
    }
    return lines;
  }
  function render(t) {
    var page = pageNow(t), sec = Math.floor(t / 1000);
    if (page === shownPage && (!dirty || t - lastRender < 500)) {
      // Only the clock moved: row 1 alone is written.
      if (sec !== shownSec && rows && rows[0] && GROUPS.length) {
        shownSec = sec;
        try { rows[0].text = headLine(page, t); } catch (e0) { /* stays as it was */ }
      }
      return;
    }
    if (!rows) {
      rows = [];
      for (var i = 0; i < ROWS; i++) rows.push(tryGet(function () { return ctx.FindChildTraverse('SbProbeRow' + i); }));
    }
    if (!GROUPS.length) return;
    var lines = pageLines(page, t);
    if (lines.length > ROWS) { lines.length = ROWS; lines[ROWS - 1] = '(more in console.log)'; }
    for (var r = 0; r < ROWS; r++) {
      if (!rows[r]) continue;
      var s = (lines[r] || '').replace(/[{}]/g, '|');
      if (s.charAt(0) === '#') s = ' ' + s;
      try { rows[r].text = s; } catch (e) { /* a row that cannot be written stays as it was */ }
    }
    shownPage = page;
    shownSec = sec;
    lastRender = t;
    dirty = false;
  }

  // ---- per-draft snapshot: every test's value again, tagged with the draft, so a draft that changed nothing leaves lines
  var snap = { want: 0, list: null, i: 0, startedAt: 0 };
  function snapFreeze(t) {
    var list = [];
    for (var i = 0; i < order.length; i++) {
      var test = order[i], v = vals[test];
      if (v instanceof Array) v = (counts[test] || v.length) + ' lines so far; last: ' + v[v.length - 1];
      list.push([test, v]);
    }
    snap.list = list;
    snap.i = 0;
    snap.startedAt = t;
  }
  function snapPrint(max, cut) {
    var n = 0;
    while (snap.i < snap.list.length && n < max) {
      put('snap.d' + snap.want + '.' + snap.list[snap.i][0], snap.list[snap.i][1]);
      snap.i++;
      n++;
    }
    if (snap.i < snap.list.length) return;
    put('snap.d' + snap.want, snap.list.length + ' tests at ' + clock(snap.startedAt) + ', +' + (snap.startedAt - draftT) + ' ms after the draft line' + (cut ? ' (printed early: the next draft came before the reads finished)' : ''));
    snap.want = 0;
    snap.list = null;
  }
  function snapTick(t) {
    if (!snap.want) return;
    if (!snap.list) {
      var busy = jobs.length || walkState || late.cards || (lazy.step && !lazy.done);
      if (busy && t - draftT < SNAP_WAIT_MS) return;
      snapFreeze(t);
    }
    snapPrint(SNAP_PER_TICK, false);
  }
  /** The draft before is closed with what it had, before this draft's reads change the values. */
  function snapFlush(t) {
    if (!snap.want) return;
    var cut = !snap.list;
    if (cut) snapFreeze(t);
    snapPrint(1e9, cut);
  }

  // ---- the loop ------------------------------------------------------------------------------------------------
  function newDraft(cards, key, t) {
    try { snapFlush(t); } catch (e0) { snap.want = 0; snap.list = null; emit('error.snap', err(e0)); }
    var count = countText(), reroll = rerollText();
    var rerolled = draftNo > 0 && count === lastCount && reroll !== lastReroll;
    draftNo++;
    lastKey = key;
    lastCount = count;
    lastReroll = reroll;
    if (!anyReveal) revealT = t;
    draftT = t;
    snap.want = draftNo;
    emit('sync', headLine(pageNow(t), t));
    var names = [];
    for (var i = 0; i < cards.length; i++) names.push(cardName(cards[i]) || '?');
    emit('draft', '#' + draftNo + ' +' + (t - T0) + ' ms; ' + (roundText() || 'round label not read') + '; ' + (count || 'count label not read') + '; ' + (reroll || 're-roll label not read') + (rerolled ? '; re-rolled' : '') + '; cards ' + names.join(' | '));
    if (rerolled) emit('reroll', 'd' + draftNo + ' +' + (t - T0) + ' ms: ' + (lastNames || '?') + ' -> ' + names.join(', ') + '; re-roll label ' + reroll + '; ' + where());
    lastNames = names.join(', ');
    tagCards(cards, rerolled);
    queue('memory', memoryJob);
    queue('cards', function () { cardsJob(cards); });
    for (var ci = 0; ci < cards.length && ci < 3; ci++) (function (c, n) { queue('cardTree' + n, function () { cardTreeJob(c, n); }); })(cards[ci], ci + 1);
    queue('draw', function () { drawJob(cards); });
    queue('engine', engineJob);
    if (!onceDone.typeofs) { onceDone.typeofs = true; queue('typeof', typeofJob); }
    queue('lazy', lazyJob);
    queue('grid', gridSelfJob);
    queue('hero', heroJob);
    if (!walkState) queue('walk', function () { walkStart(); walkSlice(); });
    queue('engine2', engineJob);
    queue('miss', missJob);
  }
  function tick() {
    var t = now();
    try {
      var cards = cardPanels();
      if (cards.length) {
        watchCards(cards, t);
        var key = '', named = 0;
        for (var i = 0; i < cards.length; i++) {
          var n = cardName(cards[i]);
          if (n) named++;
          key += n + '|' + (has(cards[i], 'isEnhanced') ? 1 : 0) + ';';
        }
        key += countText();
        if (named === cards.length && key !== lastKey) newDraft(cards, key, t);
      }
      clickTick(cards, t);
      lateTick(cards, t);
      gridPoll(t);
      lazyTick(t);
      stateTick(t);
      ownTick(t);
      pipsTick(t);
      aliveTick(t);
    } catch (e) {
      emit('error.tick', err(e));
    }
    var job = jobs.shift();
    if (job) {
      watch.lastJob = job.name;
      if (watch.crumb !== job.name + draftNo) { watch.crumb = job.name + draftNo; put('job', job.name + ' d' + draftNo + ' starts'); }
      try { job.fn(); } catch (e2) { emit('error.' + job.name, err(e2)); }
    }
    try { snapTick(t); } catch (e6) { snap.want = 0; snap.list = null; emit('error.snap', err(e6)); }
    try { render(t); } catch (e3) { /* the lines are in the log */ }
    try { $.Schedule(TICK_S, tick); } catch (e4) { msg('SBP2 error.schedule 1/1: ' + err(e4)); }
  }

  if (!ctx) { msg('SBP2 script 1/1: ran, no context panel'); return; }
  emit('script', 'ran, SB probe ' + VERSION + ', build ' + STAMP + ', script clock ' + clock(T0) + ', context ' + describe(ctx) + ', HUD root ' + describe(hud()));
  try { loadsNote(); } catch (e) { emit('error.loads', err(e)); }
  try { registerEvents(); } catch (e5) { emit('error.events', err(e5)); }
  tick();
})();
