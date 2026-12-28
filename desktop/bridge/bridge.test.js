'use strict';
// Runs the real bridge.js against a stand-in page (no DOM, no network), the way the app injects it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CORE = fs.readFileSync(path.join(__dirname, 'core.js'), 'utf8');
const BRIDGE = fs.readFileSync(path.join(__dirname, 'bridge.js'), 'utf8');

/**
 * A page with server 9 picked. reports = what the app was sent, in order; timers = pending setTimeouts; intervals =
 * the setIntervals; sockets = every WebSocket made, in order; listeners = the window's and document's, by event;
 * fetched = the paths asked for. opts.me = what /api/me answers once the socket opens (by default nothing ever answers);
 * api.status = the status every request gets (401: signed out), which a test may change.
 */
function loadBridge(opts) {
  const api = { me: opts && opts.me, status: 200 };
  const reports = [];
  const sockets = [];
  const timers = [];
  const intervals = [];
  const listeners = {};
  const fetched = [];
  const listen = (type, fn) => { listeners[type] = fn; };
  const win = {
    __TAURI_INTERNALS__: {
      invoke(cmd, args) {
        // As the app receives it: JSON, so the objects are this realm's own.
        if (cmd === 'bridge_report') reports.push(JSON.parse(JSON.stringify(args.report)));
        return Promise.resolve();
      }
    },
    addEventListener: listen
  };
  const root = { getAttribute: () => null };
  class FakeSocket {
    constructor(url) {
      this.url = url;
      this.readyState = FakeSocket.CONNECTING;
      this.sent = [];
      this.closed = false;
      sockets.push(this);
    }
    send(text) { this.sent.push(text); }
    close() { this.closed = true; this.readyState = FakeSocket.CLOSED; }
  }
  Object.assign(FakeSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  const doc = { readyState: 'complete', visibilityState: 'visible', documentElement: root, getElementById: () => null,
    addEventListener: listen };
  const sandbox = {
    window: win,
    document: doc,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    localStorage: { getItem: (key) => (key === 'defaultGuild' ? '9' : null) },
    location: { protocol: 'https:', host: 'bot.example' },
    WebSocket: FakeSocket,
    fetch: (url) => {
      fetched.push(url);
      const status = api.status;
      if (status === 200 && !api.me) return new Promise(() => {});
      const body = status !== 200 ? { error: 'Unauthorized' } : url === '/api/me' ? api.me : {};
      return Promise.resolve({ status: status, ok: status === 200, text: () => Promise.resolve(JSON.stringify(body)) });
    },
    MutationObserver: class { observe() {} },
    setInterval: (fn, ms) => { const t = { fn, ms, live: true }; intervals.push(t); return t; },
    clearInterval: (t) => { if (t) t.live = false; },
    setTimeout: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; },
    clearTimeout: (t) => { if (t) t.live = false; }
  };
  vm.createContext(sandbox);
  vm.runInContext(CORE, sandbox);
  vm.runInContext(BRIDGE, sandbox);
  const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve)); };
  return {
    reports, timers, intervals, sockets, listeners, fetched, doc, api, settle,
    socket: sockets[0],
    /** Runs the timers that are waiting (what the clock would do), once. */
    tick() { timers.splice(0).filter((t) => t.live).forEach((t) => t.fn()); },
    /** One timeout's time comes: it runs, and is done. */
    fire(t) { t.live = false; t.fn(); },
    themesReports() { return reports.filter((r) => r.type === 'themes'); },
    likesReports() { return reports.filter((r) => r.type === 'likes'); },
    /** The timeouts still waiting; with ms, only those of that length. */
    liveTimers(ms) { return timers.filter((t) => t.live && (ms === undefined || t.ms === ms)); },
    /** The intervals still running every ms. */
    liveIntervals(ms) { return intervals.filter((t) => t.live && t.ms === ms); },
    /** What the app was last told about the connection. */
    lastState() { return reports.filter((r) => r.type === 'state').pop().state; },
    /** The newest socket opens: the bridge reads who is signed in (and the player), as on a real connect. */
    async open() {
      const sock = sockets[sockets.length - 1];
      sock.readyState = FakeSocket.OPEN;
      sock.onopen();
      await settle();
    },
    /** The bot or the network closes the newest socket (not the bridge); 1006 (connection lost) unless code says otherwise. */
    drop(code) {
      const sock = sockets[sockets.length - 1];
      sock.readyState = FakeSocket.CLOSED;
      sock.onclose({ code: code || 1006, reason: '' });
    }
  };
}

const THEMES_MESSAGE = (guild) => JSON.stringify({ type: 'themes', guildId: guild, data: { id: 'k3j9x0q2m7ab' } });

test('aThemesMessageFromTheBotTellsTheAppSoItRefreshesTheMiniPlayer', () => {
  const page = loadBridge();
  assert.ok(page.socket, 'the bridge watches the picked server');
  page.socket.onmessage({ data: THEMES_MESSAGE('9') });
  page.tick();
  assert.deepEqual(page.themesReports(), [{ type: 'themes' }]);
});

test('aBurstOfThemesMessagesIsOneReportAfterTheLastOne', () => {
  const page = loadBridge();
  page.socket.onmessage({ data: THEMES_MESSAGE('9') });
  page.socket.onmessage({ data: THEMES_MESSAGE('9') });
  page.socket.onmessage({ data: THEMES_MESSAGE('9') });
  assert.equal(page.themesReports().length, 0, 'nothing is sent while the burst may still go on');
  const waiting = page.timers.filter((t) => t.live);
  assert.equal(waiting.length, 1, 'one timer waits, not one per message');
  assert.ok(waiting[0].ms > 0 && waiting[0].ms <= 1000, 'a short wait: ' + waiting[0].ms);
  page.tick();
  assert.equal(page.themesReports().length, 1);
});

test('otherMessagesAndOtherServersSendNoThemesReport', () => {
  const page = loadBridge();
  page.socket.onmessage({ data: JSON.stringify({ type: 'playlists', guildId: '9', data: {} }) });
  page.socket.onmessage({ data: JSON.stringify({ type: 'queue', guildId: '9', data: { tracks: [] } }) });
  page.socket.onmessage({ data: THEMES_MESSAGE('8') });
  page.socket.onmessage({ data: 'pong' });
  page.tick();
  assert.equal(page.themesReports().length, 0);
});

// ---- Likes: the app asks for your list again when the bot says it changed ----

const LIKES_MESSAGE = (guild, userId) => JSON.stringify({ type: 'likes', guildId: guild, data: { userId: userId } });

test('aChangeToYourOwnLikesTellsTheAppOnceAfterABurst', async () => {
  const page = loadBridge({ me: { id: '1', name: 'fred', avatarUrl: null } });
  await page.open();
  page.socket.onmessage({ data: LIKES_MESSAGE('9', '1') });
  page.socket.onmessage({ data: LIKES_MESSAGE('9', '1') });
  page.socket.onmessage({ data: LIKES_MESSAGE('9', '1') });
  assert.equal(page.likesReports().length, 0, 'nothing is sent while the burst may still go on');
  const waiting = page.timers.filter((t) => t.live);
  assert.equal(waiting.length, 1, 'one timer waits, not one per message');
  assert.ok(waiting[0].ms > 0 && waiting[0].ms <= 1000, 'a short wait: ' + waiting[0].ms);
  page.tick();
  assert.deepEqual(page.likesReports(), [{ type: 'likes' }], 'a bare report: no song data, no user id');
});

test('aFriendsLikesChangeNothingTheAppShows', async () => {
  const page = loadBridge({ me: { id: '1', name: 'fred', avatarUrl: null } });
  await page.open();
  page.socket.onmessage({ data: LIKES_MESSAGE('9', '2') });
  page.tick();
  assert.equal(page.likesReports().length, 0);
});

test('beforeTheBridgeKnowsWhoIsSignedInEveryLikesMessageCounts', () => {
  const page = loadBridge();
  page.socket.onmessage({ data: LIKES_MESSAGE('9', '2') });
  page.tick();
  assert.equal(page.likesReports().length, 1);
});

test('likesAndThemesReportsWaitOnTheirOwnTimers', () => {
  const page = loadBridge();
  page.socket.onmessage({ data: THEMES_MESSAGE('9') });
  page.socket.onmessage({ data: LIKES_MESSAGE('9', '1') });
  page.socket.onmessage({ data: LIKES_MESSAGE('8', '1') });
  page.tick();
  assert.equal(page.themesReports().length, 1, 'a likes message does not cancel a themes report');
  assert.equal(page.likesReports().length, 1, "another server's message is not this page's");
});

// ---- The connection heals itself: a socket that goes quiet is replaced ----

const PING_MS = 25000;
const PONG_WAIT_MS = 10000;
const ME = { id: '1', name: 'fred', avatarUrl: null };

test('aSilentSocketIsReplaced', async () => {
  // the connection dies without a close (a network blip, the PC asleep, the bot dropping it): the bridge pings it,
  // hears nothing back, tells the app and connects again at once
  const page = loadBridge({ me: ME });
  await page.open();
  const first = page.socket;
  assert.equal(page.lastState().connected, true);
  const beats = page.liveIntervals(PING_MS);
  assert.equal(beats.length, 1, 'a ping every 25 s while the socket is open');
  beats[0].fn();
  assert.deepEqual(first.sent, ['ping']);
  const waits = page.liveTimers(PONG_WAIT_MS);
  assert.equal(waits.length, 1, '10 s to hear anything back');
  page.fire(waits[0]);
  assert.equal(page.lastState().connected, false, 'the mini-player is told at once');
  assert.equal(page.sockets.length, 2, 'and a new socket replaces the silent one, without waiting');
  assert.equal(page.sockets[1].url, 'wss://bot.example/ws?guild=9');
  assert.equal(first.closed, true);
  assert.equal(first.onclose, null, "the old one's close schedules nothing");
  assert.equal(first.onmessage, null);
  assert.equal(beats[0].live, false, 'its heartbeat stopped');
  assert.deepEqual(page.liveTimers(), [], 'nothing else waits');
  await page.open();
  assert.equal(page.lastState().connected, true, 'connected again once the new one opens');
  assert.equal(page.liveIntervals(PING_MS).length, 1, 'with a heartbeat of its own');
});

test('anyMessageKeepsTheSocket', async () => {
  const page = loadBridge({ me: ME });
  await page.open();
  const beat = page.liveIntervals(PING_MS)[0];
  beat.fn();
  page.socket.onmessage({ data: 'pong' });
  assert.deepEqual(page.liveTimers(PONG_WAIT_MS), [], 'a pong ends the wait');
  beat.fn();
  page.socket.onmessage({ data: JSON.stringify({ type: 'queue', guildId: '9', data: { tracks: [] } }) });
  assert.deepEqual(page.liveTimers(PONG_WAIT_MS), [], 'so does any message from the bot');
  assert.deepEqual(page.lastState().queueHead, null, 'which is still read as before');
  beat.fn();
  page.socket.onmessage({ data: THEMES_MESSAGE('8') });
  assert.deepEqual(page.liveTimers(PONG_WAIT_MS), [], "even one about another server: the connection is alive");
  page.tick();
  assert.equal(page.sockets.length, 1);
  assert.equal(page.socket.closed, false);
  assert.equal(page.lastState().connected, true);
  assert.deepEqual(page.socket.sent, ['ping', 'ping', 'ping']);
});

test('comingBackOnlineReconnects', async () => {
  const page = loadBridge({ me: ME });
  await page.open();
  // the bot or the network closed it and the next try waits: back online, the bridge connects now
  page.drop();
  assert.equal(page.lastState().connected, false);
  assert.equal(page.liveTimers().length, 1, 'a reconnect waits');
  page.listeners.online();
  assert.equal(page.sockets.length, 2, 'at once');
  page.tick();
  assert.equal(page.sockets.length, 2, 'and the waiting reconnect was called off');
  await page.open();

  // back online with an open socket: it is checked at once, and the player read again
  const second = page.sockets[1];
  const asked = page.fetched.length;
  page.listeners.online();
  assert.deepEqual(second.sent, ['ping']);
  assert.equal(page.fetched[asked], '/api/me', 'the player is read again');
  assert.equal(page.liveTimers(PONG_WAIT_MS).length, 1, 'with the same 10 s for an answer');
  second.onmessage({ data: 'pong' });

  // the panel back in view (the PC woke up): the same
  page.doc.visibilityState = 'hidden';
  page.listeners.visibilitychange();
  assert.deepEqual(second.sent, ['ping'], 'going out of view does nothing');
  page.doc.visibilityState = 'visible';
  page.listeners.visibilitychange();
  assert.deepEqual(second.sent, ['ping', 'ping'], 'back in view: checked again');
  second.onmessage({ data: 'pong' });
  page.drop();
  page.listeners.visibilitychange();
  assert.equal(page.sockets.length, 3, 'back in view with a closed socket: a new one now');
  page.tick();
  assert.equal(page.sockets.length, 3);
});

const HEARTBEAT_MS = 30000;

test('aSocketTurnedAwayFor4401WaitsForTheSignIn', async () => {
  // 4401: not signed in (a logout, or a bot restart that lost the logins). Retrying would only be turned away again,
  // so the bridge waits until /api/me answers 200, which it asks on its 30 s heartbeat and when it comes back
  const page = loadBridge({ me: ME });
  await page.open();
  page.api.status = 401;
  page.drop(4401);
  assert.equal(page.lastState().signedIn, false, 'the mini-player shows signed out');
  assert.equal(page.lastState().connected, false);
  assert.deepEqual(page.liveTimers(), [], 'no reconnect is scheduled');
  page.tick();
  assert.equal(page.sockets.length, 1, 'no loop');

  // coming back online, or back in view, asks whether we are signed in rather than trying the socket
  const asked = page.fetched.length;
  page.listeners.online();
  page.listeners.visibilitychange();
  await page.settle();
  assert.equal(page.sockets.length, 1);
  assert.deepEqual(page.fetched.slice(asked), ['/api/me', '/api/me']);

  // the heartbeat asks every 30 s while turned away
  const heartbeat = page.liveIntervals(HEARTBEAT_MS);
  assert.equal(heartbeat.length, 1);
  heartbeat[0].fn();
  await page.settle();
  heartbeat[0].fn();
  await page.settle();
  assert.equal(page.sockets.length, 1, 'still signed out: still no socket');
  assert.equal(page.fetched.filter((u) => u === '/api/me').length, 5, 'one question per heartbeat');

  // signed in again (in the panel): the next heartbeat hears 200 and connects
  page.api.status = 200;
  heartbeat[0].fn();
  await page.settle();
  assert.equal(page.sockets.length, 2, 'connected again');
  await page.open();
  assert.equal(page.lastState().signedIn, true);
  assert.equal(page.lastState().connected, true);
  const questions = page.fetched.filter((u) => u === '/api/me').length;
  heartbeat[0].fn();
  await page.settle();
  assert.equal(page.fetched.filter((u) => u === '/api/me').length, questions, 'signed in: the heartbeat asks nothing');

  // and a plain drop after that backs off and retries, as before
  page.drop();
  assert.equal(page.liveTimers().length, 1);
  page.tick();
  assert.equal(page.sockets.length, 3);
});

test('aConnectingSocketIsLeftToConnect', () => {
  // back online or back in view while the socket is still connecting (both fire on waking from sleep): it is left
  // to connect, rather than replaced by a second connection
  const page = loadBridge();
  page.listeners.online();
  page.listeners.visibilitychange();
  assert.equal(page.sockets.length, 1, 'still the one socket');
  assert.equal(page.socket.closed, false);
  assert.deepEqual(page.socket.sent, []);
  assert.deepEqual(page.fetched, [], 'nothing is read: its onopen does that');
});
