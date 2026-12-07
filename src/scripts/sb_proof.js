// SB proof mod: probes what a Panorama script in a mod can read on the Street Brawl draft screen.
// Runs in the item draft panel's context. Every probe is wrapped: a failed read prints "no", never throws.
(function () {
  'use strict';
  var POLL_S = 0.2;
  var WALK_MAX = 6000;
  var HTTP_URL = 'https://api.deadlock-api.com/v1/info/health';
  var ctx = $.GetContextPanel();

  function line(id) {
    try { return ctx.FindChildTraverse('SbProof_' + id); } catch (e) { return null; }
  }
  function put(id, text) {
    var l = line(id);
    if (l) l.text = id + ': ' + text;
  }
  function tryGet(fn) {
    try { var v = fn(); return v === undefined || v === null ? null : v; } catch (e) { return null; }
  }
  function str(v) {
    if (v === null || v === undefined) return '';
    var s = String(v);
    return s === 'undefined' || s === 'null' ? '' : s;
  }
  function short(s, n) {
    s = str(s);
    return s.length > n ? s.slice(0, n - 2) + '..' : s;
  }
  // "s2r://panorama/images/upgrades/mods_weapon/clip_size_psd.vtex" -> "clip_size"
  function baseName(src) {
    var s = str(src).replace(/\\/g, '/');
    s = s.slice(s.lastIndexOf('/') + 1);
    return s.replace(/\.(vtex|vsvg|png|psd|svg|webp)(_c)?$/i, '').replace(/_(psd|png)$/i, '');
  }
  function root() {
    var p = ctx;
    for (var i = 0; i < 40; i++) {
      var up = tryGet(function () { return p.GetParent(); });
      if (!up) break;
      p = up;
    }
    return p;
  }
  function find(from, id) {
    return from ? tryGet(function () { return from.FindChildTraverse(id); }) : null;
  }
  function kids(p) {
    var out = [];
    var n = tryGet(function () { return p.GetChildCount(); }) || 0;
    for (var i = 0; i < n; i++) {
      var c = tryGet(function () { return p.GetChild(i); });
      if (c) out.push(c);
    }
    return out;
  }
  function walk(from, visit) {
    var stack = [from], seen = 0;
    while (stack.length && seen < WALK_MAX) {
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
  function text(p) {
    var t = str(tryGet(function () { return p.text; }));
    return t.indexOf('{') >= 0 || t.charAt(0) === '#' ? '' : t.replace(/\s+/g, ' ').trim();
  }
  // Every way an image panel might give up its source.
  function imageSrc(p) {
    var names = ['src', 'itemname', 'heroname', 'abilityname', 'defaultsrc'];
    for (var i = 0; i < names.length; i++) {
      var n = names[i];
      var v = str(tryGet(function () { return p[n]; }));
      if (v) return v;
      v = str(tryGet(function () { return p.GetAttributeString(n, ''); }));
      if (v) return v;
    }
    var bg = str(tryGet(function () { return p.style.backgroundImage; }));
    return bg;
  }
  // Every way a panel might name the hero it shows.
  function heroOf(p) {
    var props = ['heroname', 'heroid', 'hero_id', 'hero_name', 'heroID', 'heroName'];
    var found = '';
    walk(p, function (q) {
      if (found) return false;
      for (var i = 0; i < props.length; i++) {
        var n = props[i];
        var v = str(tryGet(function () { return q[n]; }));
        if (!v || v === '0' || v === '-1') v = str(tryGet(function () { return q.GetAttributeString(n, ''); }));
        if (!v || v === '0' || v === '-1') {
          var num = tryGet(function () { return q.GetAttributeInt(n, 0); });
          v = num ? String(num) : '';
        }
        if (v && v !== '0' && v !== '-1') { found = v; return false; }
      }
      var src = imageSrc(q);
      if (/heroes?\//i.test(src)) { found = baseName(src); return false; }
      return true;
    });
    return found;
  }

  function cardPanels() {
    var box = find(ctx, 'OptionsContainer');
    var out = [];
    for (var i = 1; i <= 3; i++) {
      var c = find(box, 'DraftOption' + i);
      if (c) out.push(c);
    }
    return out.length ? out : (box ? kids(box) : []);
  }
  function cardName(c) {
    var n = text(find(c, 'ItemName'));
    if (n) return n;
    var src = imageSrc(find(c, 'Item') || c);
    return src ? baseName(src) : '';
  }

  function probeCards(cards) {
    if (!cards.length) return { ok: false, text: 'no (no card panels)' };
    var names = [], got = 0;
    for (var i = 0; i < cards.length; i++) {
      var n = cardName(cards[i]);
      if (n) got++;
      names.push(n ? short(n, 22) : '?');
    }
    if (!got) return { ok: false, text: 'no (' + cards.length + ' panels, no name or image read)' };
    return { ok: got === cards.length, text: names.join(' | ') };
  }
  function probeEnhanced(cards) {
    if (!cards.length || typeof cards[0].BHasClass !== 'function') return 'no';
    var out = [];
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i], t = '';
      for (var k = 1; k <= 5; k++) if (has(c, 'ModTier' + k)) t = 'T' + k;
      var bits = [has(c, 'isEnhanced') || has(c, 'isIconEnhanced') ? 'enh' : 'plain'];
      if (has(c, 'isRare')) bits.push('rare');
      if (has(c, 'isLegendary')) bits.push('leg');
      if (t) bits.push(t);
      out.push(bits.join(' '));
    }
    return out.join(' | ');
  }
  function probeEnemies(hud) {
    var team = find(find(hud, 'TopBar') || hud, 'TeamEnemy');
    if (!team) return { ok: false, text: 'no (TeamEnemy not found)' };
    var players = kids(find(team, 'PlayersContainer') || team);
    if (!players.length) return { ok: false, text: 'no (0 player panels)' };
    var names = [], got = 0;
    for (var i = 0; i < players.length; i++) {
      var h = heroOf(players[i]);
      if (h) got++;
      names.push(h ? short(h, 14) : '?');
    }
    if (!got) return { ok: false, text: 'no (' + players.length + ' panels, no hero read)' };
    return { ok: true, text: names.join(', ') };
  }
  function probeHero(hud) {
    var tries = [
      ['Game.GetLocalPlayerInfo', function () { var i = Game.GetLocalPlayerInfo(); return i.player_selected_hero || i.hero_name || i.hero_id; }],
      ['Players.GetLocalPlayer', function () { return Players.GetPlayerSelectedHero(Players.GetLocalPlayer()); }],
      ['GameUI.GetLocalHero', function () { return GameUI.GetLocalHero(); }]
    ];
    for (var i = 0; i < tries.length; i++) {
      var v = str(tryGet(tries[i][1]));
      if (v && v !== '0' && v !== '-1') return short(v, 20) + ' (' + tries[i][0] + ')';
    }
    var ids = ['health_and_abilities_container', 'hudActivePlayerStats', 'unit_info'];
    for (var k = 0; k < ids.length; k++) {
      var p = find(hud, ids[k]);
      var h = p ? heroOf(p) : '';
      if (h) return short(h, 20) + ' (' + ids[k] + ')';
    }
    return 'no';
  }
  function probeOwned(hud) {
    var draft = find(hud, 'ItemDraft'), shop = find(hud, 'CitadelHudHeroShop');
    var names = [], images = 0;
    var seen = walk(hud, function (p) {
      if (p === draft || p === shop || p === ctx) return false;
      var src = imageSrc(p);
      if (src) images++;
      if (/\/(upgrades|items)\//i.test(src)) {
        var n = baseName(src);
        if (names.indexOf(n) < 0) names.push(n);
      }
      return true;
    });
    if (!names.length) return { ok: false, text: 'no (' + seen + ' panels, ' + images + ' images, 0 item images)' };
    return { ok: true, text: names.length + ': ' + short(names.join(', '), 90) };
  }
  function probeRound(hud) {
    var bits = [];
    var top = find(hud, 'StretBrawlContainer');
    if (top) {
      walk(top, function (p) { var t = text(p); if (t && bits.length < 2) bits.push(short(t, 24)); return true; });
      var pts = find(top, 'ScoreCounter');
      if (pts) {
        var won = 0, ks = kids(pts);
        for (var i = 0; i < ks.length; i++) if (has(ks[i], 'won') || has(ks[i], 'friendly') || has(ks[i], 'active')) won++;
        bits.push('points lit ' + won + '/' + ks.length);
      }
    }
    var count = text(find(ctx, 'CountLabel'));
    if (count) bits.push(short(count, 24));
    var title = text(find(ctx, 'DraftTitle'));
    if (title) bits.push(short(title, 24));
    return count || bits.length > 1 ? bits.join('; ') : 'no';
  }
  function probeRerolls() {
    var t = text(find(ctx, 'ReRollCount'));
    var panel = find(ctx, 'ReRollPanel');
    if (!t && !panel) return 'no';
    var bits = [];
    if (t) bits.push(short(t, 30));
    if (panel) bits.push(has(panel, 'depleted') ? 'class depleted' : 'class not depleted');
    return t ? bits.join('; ') : 'no (' + bits.join('; ') + ', count text not read)';
  }
  function probeApi() {
    var out = [];
    var names = ['Game', 'GameUI', 'Players', 'Entities', 'Abilities', 'CustomNetTables', 'GameEvents', 'SteamUIManager'];
    for (var i = 0; i < names.length; i++) {
      var ok = false;
      try { ok = typeof (0, eval)(names[i]) !== 'undefined'; } catch (e) { ok = false; }
      if (ok) out.push(names[i]);
    }
    var dollar = [];
    for (var k in $) dollar.push(k);
    return (out.length ? out.join(' ') : 'no globals') + '; $: ' + short(dollar.join(' '), 150);
  }

  var httpState = 'not sent';
  var httpT0 = 0;
  var readsMs = 0;
  function showMs() {
    put('ms', readsMs + ' for the reads' + (httpState.indexOf('status') === 0 ? ', ' + httpState.split('in ')[1] + ' for http' : ''));
  }
  function probeHttp() {
    if (httpState !== 'not sent') return;
    if (typeof $.AsyncWebRequest !== 'function') { httpState = 'no ($.AsyncWebRequest missing)'; put('http', httpState); return; }
    httpState = 'no (sent, no answer)';
    httpT0 = Date.now();
    put('http', httpState);
    try {
      $.AsyncWebRequest(HTTP_URL, {
        type: 'GET',
        timeout: 5000,
        complete: function (res) {
          var st = res && (res.status || res.statusText);
          httpState = st ? 'status ' + st + ' in ' + (Date.now() - httpT0) + ' ms' : 'no (answer without status)';
          put('http', httpState);
          showMs();
        }
      });
    } catch (e) {
      httpState = 'no (' + short(e, 40) + ')';
      put('http', httpState);
    }
  }

  function runProbes(cards) {
    var t0 = Date.now();
    var hud = root();
    var c = probeCards(cards);
    put('cards', c.text);
    put('enhanced', tryGet(function () { return probeEnhanced(cards); }) || 'no');
    var en = tryGet(function () { return probeEnemies(hud); }) || { ok: false, text: 'no' };
    put('enemies', en.text);
    var ow = tryGet(function () { return probeOwned(hud); }) || { ok: false, text: 'no' };
    put('owned', ow.text);
    put('hero', tryGet(function () { return probeHero(hud); }) || 'no');
    put('round', tryGet(probeRound.bind(null, hud)) || 'no');
    put('rerolls', tryGet(probeRerolls) || 'no');
    put('api', tryGet(probeApi) || 'no');
    readsMs = Date.now() - t0;
    showMs();
    probeHttp();
    var v = line('verdict');
    if (v) v.text = c.ok && en.ok && ow.ok ? 'Real mod: go' : 'Real mod: no go (app stays the product)';
  }

  var lastKey = '';
  function tick() {
    try {
      var cards = cardPanels();
      var key = '';
      for (var i = 0; i < cards.length; i++) key += cardName(cards[i]) + '|' + (has(cards[i], 'isEnhanced') ? 1 : 0) + ';';
      if (cards.length && key !== lastKey) {
        lastKey = key;
        runProbes(cards);
      }
    } catch (e) {
      put('script', 'ran, then failed: ' + short(e, 60));
    }
    $.Schedule(POLL_S, tick);
  }

  put('script', 'ran');
  var names = ['hero', 'cards', 'enhanced', 'enemies', 'owned', 'round', 'rerolls', 'http', 'api', 'ms'];
  for (var i = 0; i < names.length; i++) put(names[i], 'no (no draft read yet)');
  tick();
})();
