/*
 * Runs inside the panel page (injected by the desktop app, only on the bot's own site).
 * Uses the page's own login to watch the selected server and reports a compact state to the
 * app; runs commands the app sends back via window.__cksBridge.run(id, command).
 */
(function () {
  'use strict';
  if (window.__cksBridge) return;
  var core = window.__cksCore;

  var HEARTBEAT_MS = 30000;
  var GUILD_POLL_MS = 2000;
  var THEMES_DEBOUNCE_MS = 300;
  var LIKES_DEBOUNCE_MS = 300;
  var BACKOFF_START_MS = 1000;
  var BACKOFF_MAX_MS = 30000;
  var PING_MS = 25000;
  var PONG_WAIT_MS = 10000;

  var snap = { connected: false, signedIn: true, me: null, guild: null, nowPlaying: null, nowPlayingAt: 0, queue: null };
  var guildId = '';
  var ws = null;
  var backoff = BACKOFF_START_MS;
  var reconnectTimer = null;
  var pingTimer = null;
  var pongTimer = null;
  // The bot turned the socket away (4401: not signed in). Retrying would only be turned away again: refresh() connects
  // once /api/me answers 200 (it asks on the heartbeat, and when the page comes back online or into view).
  var refused = false;
  var lastPlayAt = 0;

  function invoke(cmd, args) {
    var tauri = window.__TAURI__;
    var internals = window.__TAURI_INTERNALS__;
    if (tauri && tauri.core && tauri.core.invoke) return tauri.core.invoke(cmd, args);
    if (internals && internals.invoke) return internals.invoke(cmd, args);
    return Promise.reject(new Error('Tauri IPC unavailable'));
  }

  function report(r) { invoke('bridge_report', { report: r }).catch(function () {}); }
  function reportState() { report({ type: 'state', state: core.toBotState(snap, Date.now()) }); }

  /** The bot sends positions only on events, so remember when this one arrived. */
  function setNowPlaying(np) {
    snap.nowPlaying = np;
    snap.nowPlayingAt = Date.now();
  }
  function notice(level, message) { report({ type: 'notice', level: level, message: message }); }

  var lastTheme = '';

  /**
   * Tells the app which theme the panel shows (the built-in id, or custom:<id>) and its colors, for the mini-player.
   * Says nothing while the theme creator previews, and nothing when the app already has this theme (one it didn't
   * get is sent again on the next change or heartbeat).
   */
  function reportTheme() {
    var root = document.documentElement;
    var style = getComputedStyle(root);
    var theme = core.readTheme(root.getAttribute('data-theme'), function (name) { return style.getPropertyValue(name); },
      root.getAttribute('data-custom-theme'));
    if (!theme) return;
    var key = JSON.stringify(theme);
    if (key === lastTheme) return;
    invoke('bridge_report', { report: { type: 'theme', theme: theme } }).then(function () { lastTheme = key; }, function () {});
  }

  var themesTimer = null;

  /**
   * The bot says a custom theme changed (made, edited, deleted, hidden). The theme the panel wears can come out the same
   * (a person who only changed the mini-player half of theirs), which reportTheme would not pass on, so the app is told
   * on its own and asks the bot for the list. Changes that come together make one report, a moment after the last.
   */
  function reportThemesChanged() {
    clearTimeout(themesTimer);
    themesTimer = setTimeout(function () { report({ type: 'themes' }); }, THEMES_DEBOUNCE_MS);
  }

  var likesTimer = null;

  /**
   * The bot says someone's likes changed (data = {userId}, never a song). Only the signed-in person's own matter to the
   * app, which then asks for the list itself; changes that come together make one report, a moment after the last.
   */
  function reportLikesChanged(data) {
    if (!core.likesChangeIsMine(data, snap.me)) return;
    clearTimeout(likesTimer);
    likesTimer = setTimeout(function () { report({ type: 'likes' }); }, LIKES_DEBOUNCE_MS);
  }

  function selectedGuild() {
    try { return localStorage.getItem('defaultGuild') || ''; } catch (e) { return ''; }
  }

  function guildName(id) {
    var sel = document.getElementById('guildSelect');
    if (!sel) return '';
    for (var i = 0; i < sel.options.length; i++) {
      if (sel.options[i].value === id) return sel.options[i].textContent.replace(/\s*\(.*$/, '').replace(/\s*[●○]\s*$/, '');
    }
    return '';
  }

  function getJson(path) {
    return fetch(path, { credentials: 'same-origin' }).then(function (resp) {
      return resp.text().then(function (text) {
        var body = null;
        try { body = JSON.parse(text); } catch (e) { /* not JSON */ }
        return { status: resp.status, body: body };
      });
    });
  }

  function signedOut() {
    snap.signedIn = false;
    snap.me = null;
    snap.nowPlaying = null;
    snap.queue = null;
    reportState();
  }

  /** Re-reads who we are and the selected server's player and queue. */
  function refresh() {
    return getJson('/api/me').then(function (me) {
      if (me.status === 401) { signedOut(); return; }
      snap.signedIn = true;
      snap.me = me.status === 200 ? me.body : null;
      if (refused && me.status === 200) { connect(); return; } // signed in again: its onopen reads the rest
      if (!guildId) { reportState(); return; }
      var base = '/api/guild/' + encodeURIComponent(guildId);
      return Promise.all([getJson(base + '/nowplaying'), getJson(base + '/queue')]).then(function (res) {
        if (res[0].status === 401 || res[1].status === 401) { signedOut(); return; }
        setNowPlaying(res[0].status === 200 ? res[0].body : null);
        snap.queue = res[1].status === 200 ? res[1].body : null;
        reportState();
      });
    }).catch(function () { /* network blip: the WebSocket close path handles reconnecting */ });
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, BACKOFF_MAX_MS);
  }

  /*
   * The connection heals itself. While it is open the bridge pings the bot every PING_MS, and a socket that hears
   * nothing at all in the PONG_WAIT_MS after a ping is taken for dead: the app is told, and a new socket replaces it at
   * once. A connection that dies without a close (a network blip, the PC asleep, half-open TCP) would otherwise look
   * open for good, and the mini-player would stop moving.
   */
  function stopHeartbeat() {
    clearInterval(pingTimer);
    pingTimer = null;
    clearTimeout(pongTimer);
    pongTimer = null;
  }

  function ping() {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try { ws.send('ping'); } catch (e) { /* the wait below decides */ }
    if (pongTimer) return; // already waiting for an answer: that wait stands
    pongTimer = setTimeout(function () {
      pongTimer = null;
      snap.connected = false;
      reportState();
      connect();
    }, PONG_WAIT_MS);
  }

  /**
   * Back online, or the panel back in view: a closed socket is replaced now; an open one is checked, and the state
   * read again. One still connecting is left to it (waking from sleep fires both events); a refused one only asks
   * whether we are signed in again.
   */
  function catchUp() {
    if (refused) { refresh(); return; }
    if (ws && ws.readyState === WebSocket.CONNECTING) return; // its onopen reads the state
    if (!ws || ws.readyState !== WebSocket.OPEN) { connect(); return; }
    ping();
    refresh();
  }

  function connect() {
    clearTimeout(reconnectTimer);
    stopHeartbeat();
    refused = false;
    if (ws) {
      // let go of it first, so nothing it still does (opening late, a last message, its close) counts
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      try { ws.close(); } catch (e) { /* already closed */ }
      ws = null;
    }
    guildId = selectedGuild();
    snap.guild = guildId ? { id: guildId, name: guildName(guildId) } : null;
    snap.nowPlaying = null;
    snap.queue = null;
    if (!guildId) { snap.connected = true; refresh(); return; }

    var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(proto + '//' + location.host + '/ws?guild=' + encodeURIComponent(guildId));
    ws.onopen = function () {
      backoff = BACKOFF_START_MS;
      snap.connected = true;
      stopHeartbeat();
      pingTimer = setInterval(ping, PING_MS);
      refresh();
    };
    ws.onmessage = function (event) {
      // anything at all from the bot says the connection is alive; parseWsMessage drops a pong, so this comes first
      clearTimeout(pongTimer);
      pongTimer = null;
      var msg = core.parseWsMessage(event.data, guildId);
      if (!msg) return;
      if (msg.type === 'error') {
        if (core.isOwnLoadError(Date.now(), lastPlayAt)) notice('error', msg.message || 'The bot reported an error');
        return;
      }
      if (msg.type === 'player') { setNowPlaying(msg.data); reportState(); }
      else if (msg.type === 'queue') { snap.queue = msg.data; reportState(); }
      else if (msg.type === 'themes') reportThemesChanged();
      else if (msg.type === 'likes') reportLikesChanged(msg.data);
    };
    ws.onclose = function (event) {
      stopHeartbeat();
      snap.connected = false;
      if (event.code === 4401) {
        snap.signedIn = false;
        refused = true; // no retry: refresh() connects once we are signed in again
        reportState();
        return;
      }
      reportState();
      scheduleReconnect();
    };
  }

  /** One request to the panel API: {status, ok, text, body} (body = the JSON, or null when it isn't JSON). */
  function exchange(req) {
    return fetch(req.path, {
      method: req.method,
      credentials: 'same-origin',
      headers: req.body ? { 'Content-Type': 'application/json' } : {},
      body: req.body ? JSON.stringify(req.body) : undefined
    }).then(function (resp) {
      return resp.text().then(function (text) {
        var body = null;
        try { body = JSON.parse(text); } catch (e) { /* not JSON */ }
        return { status: resp.status, ok: resp.ok, text: text, body: body };
      });
    });
  }

  /** Executes an app command against the panel API and reports whether the bot accepted it. */
  function run(id, cmd) {
    function result(ok, message, data) {
      report({ type: 'result', id: id, ok: ok, message: message || null, data: data === undefined ? null : data });
    }
    // Asks the page itself, not the bot: it works with no server picked, and sends no request.
    if (cmd.type === 'ShowWhatsNew') {
      if (typeof window.openWhatsNew === 'function') window.openWhatsNew();
      result(true);
      return;
    }
    if (!guildId && core.needsServer(cmd)) { result(false, 'Pick a server in the panel first'); return; }
    var req = core.commandToRequest(guildId, cmd, core.toBotState(snap));
    if (!req) { result(true); return; }
    if (cmd.type === 'RemoveFromQueue' || cmd.type === 'MoveToTop') {
      var stale = core.queueEditError(snap.queue, cmd.value.index, cmd.value.uri);
      if (stale) { result(false, stale); return; }
    }
    if (cmd.type === 'PlayQuery' || cmd.type === 'PlaySpotifyLink') lastPlayAt = Date.now();
    exchange(req).then(function (first) {
      // An older bot lacks some routes; core says when the old one should be tried once instead.
      var retry = core.fallbackRequest(guildId, cmd, first.status, first.body);
      return retry ? exchange(retry) : first;
    }).then(function (answer) {
      var body = answer.body;
      var message = body && (body.error || body.message);
      // Fetches hand the bot's answer back as data; a 200 lyrics answer may carry its own "error".
      if (req.method === 'GET') {
        if (answer.ok && body !== null) result(true, null, body);
        else result(false, (body && body.error) || ('HTTP ' + answer.status));
        return;
      }
      // /play answers 200 with this message when it can't join voice.
      var noVoice = typeof message === 'string' && /no voice channel/i.test(message);
      if (answer.ok && !(body && body.error) && !noVoice) result(true);
      else result(false, message || answer.text || ('HTTP ' + answer.status));
    }).catch(function () { result(false, 'Could not reach the bot'); });
  }

  window.__cksBridge = { run: run };

  function start() {
    connect();
    reportTheme();
    // A custom theme is its base theme (data-theme) plus values set one by one on <html> (style), and
    // data-custom-theme says which one it is.
    new MutationObserver(reportTheme).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-custom-theme', 'style']
    });
    var sel = document.getElementById('guildSelect');
    if (sel) sel.addEventListener('change', function () { if (selectedGuild() !== guildId) connect(); });
    // Same-document localStorage writes fire no 'storage' event, so watch the selection directly.
    setInterval(function () { if (selectedGuild() !== guildId) connect(); }, GUILD_POLL_MS);
    setInterval(function () {
      reportState();
      reportTheme();
      if (refused) refresh(); // turned away: are we signed in again?
    }, HEARTBEAT_MS);
    // Back online, or the panel back in view (after the PC slept, say): check the connection now, not at the next ping.
    window.addEventListener('online', catchUp);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') catchUp(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
