// /guest/ is the invited seat. A hash code joins on its own. With no hash,
// the page shows one box labeled "Enter your code" and a Join button.
// A query-string code is ignored. The posted code is the hash, or exactly
// what was typed. The code is not written into the page, storage, or the console.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const INVITE = 'invite-hash-token';
const QUERY_CODE = 'invite-query-token';
const MEDIA = 'media-access-token';
const MEDIA_URL = 'wss://media.example/live';
const SERVICE = 'https://conference-guest-96522051727.us-central1.run.app';
const JOIN = SERVICE + '/api/guest/join';
const ID_OK = /^[A-Za-z0-9_-]{16,128}$/;

async function pauseGuestClock(page) {
  // pauseAt(Date.now()) races the page clock: by the time the call arrives
  // the browser is already past that timestamp. Step a short way ahead of
  // the page clock, still inside the 10 second retry.
  const pageNow = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(pageNow + 1000);
}

function successBody(extra) {
  return JSON.stringify(Object.assign({
    livekit_url: MEDIA_URL,
    room: 'room-1',
    identity: 'gst_0123456789abcdef',
    join_token: MEDIA,
    join_expires_at: 1,
    name: 'Ada',
    deadline: 2,
  }, extra || {}));
}

const MOCK = `
(function () {
  function Participant(identity, name, isLocal) {
    this.identity = identity;
    this.name = name || "";
    this.isLocal = !!isLocal;
    this.audioTrackPublications = new Map();
    this.videoTrackPublications = new Map();
  }
  function bindLocal(p) {
    p.micEnabled = null;
    p.cameraEnabled = null;
    p.screenEnabled = null;
    p.micEnables = 0;
    p.published = [];
    p.attributes = {};
    p.dataSent = [];
    p._micWait = [];
    p.setMicrophoneEnabled = function (on) {
      p.micEnabled = on;
      if (on) p.micEnables += 1;
      if (window.__holdMic) {
        return new Promise(function (resolve, reject) {
          p._micWait.push(function (ok) {
            if (ok === false) reject(new Error("mic"));
            else resolve();
          });
        });
      }
      return Promise.resolve();
    };
    p.setCameraEnabled = function (on) { p.cameraEnabled = on; return Promise.resolve(); };
    p.setScreenShareEnabled = function (on) { p.screenEnabled = on; return Promise.resolve(); };
    p.publishTrack = function (track) {
      p.published.push(track);
      if (track && track.kind === "audio") p.micEnabled = true;
      return Promise.resolve();
    };
    p.setAttributes = function (attrs) {
      var key;
      for (key in attrs) if (Object.prototype.hasOwnProperty.call(attrs, key)) p.attributes[key] = attrs[key];
      return Promise.resolve();
    };
    p.publishData = function (payload, opts) {
      var text = "";
      try { text = typeof payload === "string" ? payload : new TextDecoder().decode(payload); } catch (err) { text = ""; }
      p.dataSent.push({ text: text, topic: opts && opts.topic });
      return Promise.resolve();
    };
  }
  function MediaTrack(kind) {
    this.kind = kind;
    this._els = [];
  }
  MediaTrack.prototype.attach = function () {
    var el = document.createElement(this.kind === "audio" ? "audio" : "video");
    el.setAttribute("data-kind", this.kind);
    this._els.push(el);
    return el;
  };
  MediaTrack.prototype.detach = function () {
    var els = this._els.slice();
    this._els = [];
    return els;
  };
  function Room() {
    this.localParticipant = new Participant("local-guest", "", true);
    bindLocal(this.localParticipant);
    this.options = arguments[0] || {};
    this.remoteParticipants = new Map();
    this._handlers = {};
    this.url = "";
    this.token = "";
    this.disconnected = false;
    window.__guestRooms = window.__guestRooms || [];
    window.__guestRooms.push(this);
  }
  Room.prototype.on = function (event, fn) {
    (this._handlers[event] = this._handlers[event] || []).push(fn);
    return this;
  };
  Room.prototype.emit = function (event) {
    var fns = this._handlers[event] || [];
    var args = Array.prototype.slice.call(arguments, 1);
    fns.forEach(function (fn) { fn.apply(null, args); });
  };
  Room.prototype.startAudio = function () {
    this.audioStarts = (this.audioStarts || 0) + 1;
    this.canPlaybackAudio = true;
    return Promise.resolve();
  };
  Room.prototype.connect = function (url, token) {
    this.connects = (this.connects || 0) + 1;
    this.url = url;
    this.token = token;
    if (window.__holdConnect) {
      var room = this;
      return new Promise(function (resolve, reject) {
        room._connectWait = function (ok) {
          if (ok === false) reject(new Error("connect"));
          else resolve();
        };
      });
    }
    return Promise.resolve();
  };
  Room.prototype.disconnect = function () {
    this.disconnected = true;
    this.emit("disconnected");
    return Promise.resolve();
  };
  Room.prototype.addRemote = function (identity, name) {
    var p = new Participant(identity, name, false);
    this.remoteParticipants.set(identity, p);
    this.emit("participantConnected", p);
    return p;
  };
  Room.prototype.addTrack = function (participant, kind) {
    var track = new MediaTrack(kind);
    this.emit("trackSubscribed", track, { kind: kind }, participant);
    return track;
  };
  Room.prototype.seedRemote = function (identity, name, kinds) {
    var p = new Participant(identity, name, false);
    this.remoteParticipants.set(identity, p);
    (kinds || []).forEach(function (kind) {
      var track = new MediaTrack(kind);
      var pub = { kind: kind, track: track };
      var map = kind === "audio" ? p.audioTrackPublications : p.videoTrackPublications;
      map.set(kind, pub);
    });
    return p;
  };
  window.LivekitClient = {
    Room: Room,
    RoomEvent: {
      TrackSubscribed: "trackSubscribed",
      TrackUnsubscribed: "trackUnsubscribed",
      ParticipantConnected: "participantConnected",
      ParticipantDisconnected: "participantDisconnected",
      Disconnected: "disconnected"
    },
    Track: { Kind: { Audio: "audio", Video: "video" } },
    LogLevel: { silent: 5 },
    setLogLevel: function () {},
    createLocalAudioTrack: function () {
      window.__micAsks = (window.__micAsks || 0) + 1;
      if (window.__denyMic) return Promise.reject(new Error("NotAllowedError"));
      var track = new MediaTrack("audio");
      track.seq = (window.__micTracks || []).length + 1;
      track.stopped = false;
      track.stop = function () { track.stopped = true; };
      window.__micTracks = window.__micTracks || [];
      window.__micTracks.push(track);
      if (window.__holdMicTrack) {
        return new Promise(function (resolve, reject) {
          window.__releaseMicTrack = function (ok) {
            if (ok === false) reject(new Error("mic"));
            else resolve(track);
          };
        });
      }
      return Promise.resolve(track);
    }
  };
})();
`;

let joins = [];
let joinHandler = null;
let mockMedia = true;
let logs = [];

function isGuestPage(url) {
  let host = String(url.hostname || '').toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  const loopback = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (host !== 'site.test' && !loopback) return false;
  return url.protocol === 'http:' || url.protocol === 'https:';
}

function serve(route, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(root, '.' + rel);
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) {
    return route.fulfill({ status: 404, body: '' });
  }
  const types = {
    '.html': 'text/html',
    '.js': 'application/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
  };
  return route.fulfill({
    body: fs.readFileSync(file),
    contentType: types[path.extname(file)] || 'application/octet-stream',
  });
}

test.beforeEach(async ({ page }) => {
  joins = [];
  joinHandler = null;
  mockMedia = true;
  logs = [];
  page.on('console', (msg) => logs.push(msg.text()));
  page.on('pageerror', (err) => logs.push(String(err)));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === SERVICE) {
      joins.push({
        url: route.request().url(),
        method: route.request().method(),
        body: route.request().postData() || '',
      });
      if (!joinHandler) return route.abort();
      return joinHandler(route);
    }
    if (!isGuestPage(url)) return route.abort();
    if (mockMedia && url.pathname === '/assets/guest-media-client.js') {
      return route.fulfill({ body: MOCK, contentType: 'application/javascript' });
    }
    return serve(route, url);
  });
});

function postedBodies() {
  return joins.map((entry) => JSON.parse(entry.body));
}

function expectNoSecretLeak() {
  const text = logs.join('\n');
  expect(text).not.toContain(INVITE);
  expect(text).not.toContain(MEDIA);
  expect(text).not.toContain(QUERY_CODE);
  for (const entry of joins) {
    expect(entry.url).toBe(JOIN);
    expect(entry.url).not.toContain(INVITE);
    expect(entry.url).not.toContain(QUERY_CODE);
    expect(entry.method).toBe('POST');
  }
}

test('the seat is unlisted, and the service address lives in one config', () => {
  const html = fs.readFileSync(path.join(root, 'guest/index.html'), 'utf8');
  const src = fs.readFileSync(path.join(root, 'assets/guest-room.js'), 'utf8');
  const cfg = JSON.parse(fs.readFileSync(path.join(root, 'data/guest-join.json'), 'utf8'));
  const sitemap = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
  expect(html).toMatch(/<meta name="robots" content="noindex">/);
  expect(html).toContain('Enter your code');
  expect(html).toContain('>Join<');
  expect(html).toContain('id="guest-code"');
  expect(html).toMatch(/<p class="guest-offer" id="guest-offer">Assessment, automation, and AI enablement\.<\/p>/);
  expect(src).toContain('localDevPage');
  expect(src).toContain('The signal address must be wss://');
  expect(html).not.toMatch(/<input[^>]*\sname=/);
  expect(sitemap).not.toMatch(/\/guest/);
  expect(cfg.serviceUrl).toBe(SERVICE);
  // The Content-Security-Policy tag must name the service in connect-src.
  // tools/site_csp.py reads it from the config, so the config stays the one
  // place the address is written; the tag is checked to follow it.
  const policy = (html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/) || [])[1] || '';
  const markup = html.replace(/<meta http-equiv="Content-Security-Policy" content="[^"]*">/, '');
  const connect = policy.split(';').map((d) => d.trim().split(/\s+/)).find((d) => d[0] === 'connect-src') || [];
  expect(connect).toContain(cfg.serviceUrl);
  expect(markup).not.toContain('conference-guest');
  expect(src).not.toContain(SERVICE);
  expect(src).not.toContain('conference-guest.sfdc24.com');
  expect(src).toContain('join_nonce');
  expect(src).toContain('livekit_url');
  expect(src).toContain('join_token');
  expect(src).not.toContain('accessToken');
  expect(src).not.toContain('serverUrl');
  expect(src).not.toMatch(/location\.href|document\.URL|URLSearchParams|console\./);
  expect(src).toContain('location.pathname + location.search');
  expect(src).not.toContain('Math.random');
  expect(src).toContain('new URL(');
  expect(src).toContain('parsed.protocol !== "https:"');
  expect(src).not.toContain('pointerdown');
  expect(src).toContain('"click", unlockAudio');
  expect(src).toContain('location.hash');
  expect(src).toContain('setMicrophoneEnabled');
  expect(src).not.toContain('setCameraEnabled');
  expect(src).not.toContain('setScreenShareEnabled');
  expect(src).toContain('setLogLevel');
  expect(src).toContain('LogLevel.silent');
  expect(src).toContain('var payload = { code: code, device: device, join_nonce: nonce };');
  expect(src).toContain('body: JSON.stringify(payload)');
  expect(src).not.toMatch(/JSON\.stringify\(\{\s*token:/);
  expect(src).toContain('presenter');
  expect(src).toContain('Too many invalid codes. Wait ten minutes.');
  expect(src).toContain('scr_');
  expect(src).toContain('prs_');
  expect(src).toContain('bnd_');
  expect(src).toContain('RETRY_MS = 10000');
  const footer = (html.match(/<footer class="chrome-foot"[\s\S]*?<\/footer>/) || [''])[0];
  expect(footer).not.toMatch(/<p\b/i);
  expect(html).not.toMatch(/\b(Claude|Gemini|LiveKit|OpenAI|Grok)\b/);
});

test('a missing hash shows only the code box, and a query code is ignored', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('http://site.test/guest/?token=' + QUERY_CODE);
  await expect(page.locator('#guest-enter')).toBeVisible();
  await expect(page.getByLabel('Enter your code')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Join' })).toBeVisible();
  await expect(page.locator('#guest-offer')).toBeHidden();
  await expect(page.locator('#guest-offer')).toHaveText('Assessment, automation, and AI enablement.');
  await expect(page.locator('#guest-role')).toBeHidden();
  await expect(page.locator('#guest-status')).toBeHidden();
  await expect(page.locator('#guest-stage')).toBeHidden();
  await expect(page.locator('#guest-mute')).toBeHidden();
  await expect(page.locator('#guest-leave')).toBeHidden();
  const visible = (await page.locator('#guest').innerText()).replace(/\s+/g, ' ').trim();
  expect(visible).toBe('Enter your code Join');
  expect(await page.locator('#guest-code').inputValue()).toBe('');
  expect(joins).toEqual([]);
  await expect(page.locator('#chrome-mic')).toHaveCount(0);
  const html = await page.locator('#guest').innerHTML();
  expect(html).not.toContain(QUERY_CODE);
  const sideways = await page.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);
  expect(sideways).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'Join' }).click();
  await page.getByLabel('Enter your code').fill('   ');
  await page.getByRole('button', { name: 'Join' }).click();
  expect(joins).toEqual([]);
  expect(new URL(page.url()).search).toBe('?token=' + QUERY_CODE);
  expect(new URL(page.url()).hash).toBe('');
  expectNoSecretLeak();
});

test('the hash is the only invite code posted, and the media room is mic only', async ({ page }) => {
  joinHandler = (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: successBody(),
  });
  await page.goto('http://site.test/guest/?token=' + QUERY_CODE + '#' + INVITE);
  await expect(page.locator('#guest-status')).toHaveText('In the call.');
  await expect(page.locator('#guest-enter')).toBeHidden();
  await expect(page.locator('#guest-offer')).toBeVisible();
  const body = postedBodies()[0];
  expect(Object.keys(body).sort()).toEqual(['code', 'device', 'join_nonce']);
  expect(body.code).toBe(INVITE);
  expect(body.device).toMatch(ID_OK);
  expect(body.join_nonce).toMatch(ID_OK);
  expect(body.device).not.toBe(INVITE);
  expect(body.join_nonce).not.toBe(body.device);
  await expect(page.locator('#guest-people [data-person="local"]')).toContainText('Ada');
  const room = await page.evaluate(() => {
    const live = window.__guestRooms[0];
    return {
      url: live.url,
      token: live.token,
      mic: live.localParticipant.micEnabled,
      camera: live.localParticipant.cameraEnabled,
      screen: live.localParticipant.screenEnabled,
    };
  });
  expect(room).toEqual({ url: MEDIA_URL, token: MEDIA, mic: true, camera: null, screen: null });
  const html = await page.locator('body').innerHTML();
  expect(html).not.toContain(INVITE);
  expect(html).not.toContain(MEDIA);
  const stored = await page.evaluate(() => {
    function dump(store) {
      const out = {};
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        out[key] = store.getItem(key);
      }
      return out;
    }
    return JSON.stringify({ s: dump(sessionStorage), l: dump(localStorage) });
  });
  expect(stored).not.toContain(INVITE);
  expect(stored).not.toContain(MEDIA);
  expectNoSecretLeak();
});

test('an https or public page requires wss, and localhost development may use ws', async ({ page }) => {
  test.setTimeout(45000);
  const cases = [
    ['https://site.test/guest/', 'ws://media.example/live', ''],
    ['https://site.test/guest/', 'http://media.example/live', ''],
    ['https://site.test/guest/', 'ws://localhost:7880/live', ''],
    ['https://site.test/guest/', 'http://127.0.0.1:7880/live', ''],
    ['https://localhost/guest/', 'ws://localhost:7880/live', ''],
    ['http://site.test/guest/', 'ws://media.example/live', ''],
    ['http://site.test/guest/', 'http://localhost:7880/live', ''],
    ['http://localhost/guest/', 'ws://media.example/live', ''],
    ['http://localhost/guest/', 'ws://evil.localhost/live', ''],
    ['http://localhost/guest/', 'ws://user@localhost:7880/live', ''],
    ['https://site.test/guest/', 'wss://media.example/live', 'wss://media.example/live'],
    ['https://site.test/guest/', 'https://media.example/live', 'wss://media.example/live'],
    ['https://site.test/guest/', 'HTTPS://media.example/live', 'wss://media.example/live'],
    ['http://site.test/guest/', 'wss://media.example/live', 'wss://media.example/live'],
    ['http://localhost/guest/', 'wss://media.example/live', 'wss://media.example/live'],
    ['http://localhost/guest/', 'ws://localhost:7880/live', 'ws://localhost:7880/live'],
    ['http://localhost/guest/', 'http://localhost:7880/live', 'ws://localhost:7880/live'],
    ['http://localhost/guest/', 'ws://127.0.0.1:7880/live', 'ws://127.0.0.1:7880/live'],
    ['http://127.0.0.1/guest/', 'ws://127.0.0.1:7880/live', 'ws://127.0.0.1:7880/live'],
    ['http://127.0.0.1/guest/', 'http://[::1]:7880/live', 'ws://[::1]:7880/live'],
    ['http://[::1]/guest/', 'ws://[::1]:7880/live', 'ws://[::1]:7880/live'],
  ];
  for (let i = 0; i < cases.length; i++) {
    const [pageUrl, livekit, roomUrl] = cases[i];
    const label = livekit + ' on ' + pageUrl;
    joins = [];
    joinHandler = (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: successBody({ livekit_url: livekit }),
    });
    // A new query forces a fresh document. The same hash on the same origin
    // would otherwise leave the previous room in place.
    await page.goto(pageUrl + '?n=' + i + '#' + INVITE);
    if (roomUrl) {
      await expect(page.locator('#guest-status'), label).toHaveText('In the call.');
      const room = await page.evaluate(() => {
        const live = window.__guestRooms[0];
        return { url: live.url, token: live.token };
      });
      expect(room, label).toEqual({ url: roomUrl, token: MEDIA });
    } else {
      await expect(page.locator('#guest-status'), label).toHaveText('The call could not be joined.');
      expect(await page.evaluate(() => window.__guestRooms || []), label).toEqual([]);
    }
    const html = await page.locator('body').innerHTML();
    expect(html, label).not.toContain(MEDIA);
    expect(html, label).not.toContain(INVITE);
  }
  expectNoSecretLeak();
});

test('a late connect after disconnect does not restore the ended call', async ({ page }) => {
  await page.addInitScript(() => { window.__holdConnect = true; window.__holdMic = true; });
  joinHandler = (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: successBody(),
  });
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect.poll(() => page.evaluate(() => (window.__guestRooms || []).length)).toBe(1);
  await page.evaluate(() => { window.__guestRooms[0].emit('disconnected'); });
  await expect(page.locator('#guest-status')).toHaveText('The call ended.');
  await page.evaluate(() => { window.__guestRooms[0]._connectWait(true); });
  await expect(page.locator('#guest-status')).toHaveText('The call ended.');
  await page.evaluate(() => {
    const waits = window.__guestRooms[0].localParticipant._micWait || [];
    if (waits[0]) waits[0](false);
  });
  await expect(page.locator('#guest-status')).toHaveText('The call ended.');
  await expect(page.locator('#guest-mute')).toBeHidden();
  await expect(page.locator('#guest-stage')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Leave' })).toBeVisible();
  await page.getByRole('button', { name: 'Leave' }).click();
  await expect(page.locator('#guest-status')).toHaveText('Left the call.');
  await expect(page.locator('#guest-enter')).toBeVisible();
  expectNoSecretLeak();
});

test('a late microphone result after disconnect does not overwrite the next room', async ({ page }) => {
  await page.addInitScript(() => { window.__holdConnect = true; window.__holdMic = true; });
  joinHandler = (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: successBody(),
  });
  const nextCode = 'next-seat-code';
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect.poll(() => page.evaluate(() => (window.__guestRooms || []).length)).toBe(1);
  await page.evaluate(() => { window.__guestRooms[0].emit('disconnected'); });
  await expect(page.locator('#guest-status')).toHaveText('The call ended.');
  await page.evaluate((code) => { location.hash = code; }, nextCode);
  await expect.poll(() => page.evaluate(() => (window.__guestRooms || []).length)).toBe(2);
  // The second room is connecting: the status says so (it used to keep "Checking the invite." until the connect).
  await expect(page.locator('#guest-status')).toHaveText('Joining the call.');
  await page.evaluate(() => {
    const first = window.__guestRooms[0];
    first._connectWait(true);
    const waits = first.localParticipant._micWait || [];
    if (waits[0]) waits[0](false);
    first.emit('disconnected');
  });
  await expect(page.locator('#guest-status')).toHaveText('Joining the call.');
  expect(await page.evaluate(() => window.__guestRooms[1].disconnected)).toBe(false);
  // The second room's stage is up while it connects (a screen shared before the connect lands visible), and the
  // first room's late results did not take it down.
  await expect(page.locator('#guest-stage')).toBeVisible();
  await page.evaluate(() => { window.__guestRooms[1]._connectWait(true); });
  await expect(page.locator('#guest-status')).toHaveText('In the call.');
  expect(await page.evaluate(() => window.__guestRooms[1].disconnected)).toBe(false);
  await page.evaluate(() => { window.__guestRooms[1].emit('disconnected'); });
  await expect(page.locator('#guest-status')).toHaveText('The call ended.');
  await page.evaluate(() => {
    const waits = window.__guestRooms[1].localParticipant._micWait || [];
    waits[0](false);
  });
  await expect(page.locator('#guest-status')).toHaveText('The call ended.');
  await expect(page.locator('#guest-mute')).toBeHidden();
  await expect(page.locator('#guest-stage')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Leave' })).toBeVisible();
  const pageText = await page.evaluate(() => document.body.innerText);
  expect(pageText).not.toContain(nextCode);
  expect(pageText).not.toContain('microphone is off');
  expectNoSecretLeak();
});

test('a microphone reply after Leave does not rewrite the departed call', async ({ page }) => {
  await page.addInitScript(() => { window.__holdMic = true; });
  joinHandler = (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: successBody(),
  });
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect(page.locator('#guest-status')).toHaveText('In the call.');
  await page.getByRole('button', { name: 'Leave' }).click();
  await expect(page.locator('#guest-status')).toHaveText('Left the call.');
  await page.evaluate(() => {
    const waits = window.__guestRooms[0].localParticipant._micWait;
    waits[0](false);
  });
  await expect(page.locator('#guest-status')).toHaveText('Left the call.');
  await expect(page.locator('#guest-mute')).toBeHidden();
  await expect(page.locator('#guest-enter')).toBeVisible();
  expect(await page.locator('#guest-code').inputValue()).toBe('');
  expectNoSecretLeak();
});

test('a presenter role is refused and the call stays closed', async ({ page }) => {
  joinHandler = (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: successBody({ role: 'presenter', name: 'Ada' }),
  });
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect(page.locator('#guest-status')).toHaveText('This page is for guests. A presenter cannot join here.');
  await expect(page.locator('#guest-stage')).toBeHidden();
  await expect(page.locator('#guest-mute')).toBeHidden();
  await expect(page.locator('#guest-enter')).toBeHidden();
  expect(await page.evaluate(() => window.__guestRooms || [])).toEqual([]);
  expect(postedBodies()[0].code).toBe(INVITE);
  const html = await page.locator('body').innerHTML();
  expect(html).not.toContain(INVITE);
  expect(html).not.toContain(MEDIA);
  expectNoSecretLeak();
});

test('a guest role still joins', async ({ page }) => {
  joinHandler = (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: successBody({ role: 'guest' }),
  });
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect(page.locator('#guest-status')).toHaveText('In the call.');
  expect(postedBodies()[0].code).toBe(INVITE);
  expect(await page.evaluate(() => window.__guestRooms.length)).toBe(1);
  expectNoSecretLeak();
});

test('a typed presenter code is refused and the box comes back empty', async ({ page }) => {
  joinHandler = (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: successBody({ role: ' presenter ' }),
  });
  const typed = 'prsnt-code';
  await page.goto('http://site.test/guest/');
  await page.getByLabel('Enter your code').fill(typed);
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.locator('#guest-status')).toHaveText('This page is for guests. A presenter cannot join here.');
  await expect(page.locator('#guest-enter')).toBeVisible();
  expect(await page.locator('#guest-code').inputValue()).toBe('');
  const rooms = await page.evaluate(() => (window.__guestRooms || []).map((r) => ({
    url: r.url || '',
    connects: r.connects || 0,
  })));
  expect(rooms).toEqual([{ url: '', connects: 0 }]);
  const pageText = await page.evaluate(() => document.body.innerText);
  expect(pageText).not.toContain(typed);
  expectNoSecretLeak();
});

test('the old url-and-token body does not join, and a percent-encoded hash is posted whole', async ({ page }) => {
  joinHandler = (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ url: MEDIA_URL, token: MEDIA }),
  });
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect(page.locator('#guest-status')).toHaveText('The call could not be joined.');
  expect(await page.evaluate(() => window.__guestRooms || [])).toEqual([]);

  joins = [];
  joinHandler = (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: successBody(),
  });
  await page.goto('http://site.test/guest/?token=' + QUERY_CODE + '#ada%2Dkept');
  await expect(page.locator('#guest-status')).toHaveText('In the call.');
  expect(postedBodies()[0].code).toBe('ada-kept');
  expectNoSecretLeak();
});

test('a hash keeps its spaces, and Leave keeps the query string', async ({ page }) => {
  joinHandler = (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: successBody(),
  });
  await page.goto('http://site.test/guest/?token=' + QUERY_CODE + '#%20ada%20kept%20');
  await expect(page.locator('#guest-status')).toHaveText('In the call.');
  expect(postedBodies()[0].code).toBe(' ada kept ');
  await page.getByRole('button', { name: 'Leave' }).click();
  const url = new URL(page.url());
  expect(url.hash).toBe('');
  expect(url.search).toBe('?token=' + QUERY_CODE);
  expect(joins).toHaveLength(1);
  const pageText = await page.evaluate(() => document.body.innerText);
  expect(pageText).not.toContain('ada kept');
  expectNoSecretLeak();
});

test('an all-whitespace hash does not join', async ({ page }) => {
  await page.goto('http://site.test/guest/#%20%20%20');
  await expect(page.locator('#guest-enter')).toBeVisible();
  await expect(page.locator('#guest-offer')).toBeHidden();
  await expect(page.locator('#guest-status')).toBeHidden();
  expect(joins).toEqual([]);
});

test('the shared screen is large and other people sit in a row, with mute and leave', async ({ page }) => {
  joinHandler = (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: successBody({ name: 'Ada' }),
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect(page.locator('#guest-status')).toHaveText('In the call.');
  await page.evaluate(() => {
    const live = window.__guestRooms[0];
    const screen = live.addRemote('scr_host', 'Board');
    const upcoming = live.addRemote('prs_deck', 'Slides');
    const alex = live.addRemote('alex', 'Alex');
    live.addTrack(screen, 'video');
    live.addTrack(screen, 'audio');
    live.addTrack(upcoming, 'video');
    live.addTrack(alex, 'video');
    live.addTrack(alex, 'audio');
  });
  await expect(page.locator('#guest-screen-videos video')).toHaveCount(2);
  await expect(page.locator('#guest-screen-videos video[data-from="scr_host"]')).toHaveCount(1);
  await expect(page.locator('#guest-screen-videos video[data-from="prs_deck"]')).toHaveCount(1);
  await expect(page.locator('#guest-people [data-person="scr_host"]')).toHaveCount(0);
  await expect(page.locator('#guest-people [data-person="prs_deck"]')).toHaveCount(0);
  await expect(page.locator('#guest-people [data-person="alex"]')).toBeVisible();
  await expect(page.locator('#guest-people video')).toHaveCount(0);
  await expect(page.locator('#guest-people [data-person="local"]')).toContainText('Ada');
  await expect(page.locator('#guest-audio audio')).toHaveCount(2);
  const layout = await page.evaluate(() => {
    const rect = (el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, height: r.height, width: r.width };
    };
    return {
      screen: rect(document.getElementById('guest-screen')),
      people: rect(document.getElementById('guest-people')),
      blocks: [...document.querySelectorAll('.guest-person')].map(rect),
      sideways: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth,
    };
  });
  expect(layout.screen.height).toBeGreaterThan(layout.people.height);
  expect(layout.screen.bottom).toBeLessThanOrEqual(layout.people.top + 1);
  expect(layout.blocks.length).toBe(2);
  expect(Math.abs(layout.blocks[0].top - layout.blocks[1].top)).toBeLessThanOrEqual(2);
  expect(layout.blocks[1].left).toBeGreaterThan(layout.blocks[0].left);
  expect(layout.sideways).toBeLessThanOrEqual(1);

  await page.evaluate(() => {
    window.__guestPlays = 0;
    document.querySelectorAll('audio, video').forEach((el) => {
      el.play = function () { window.__guestPlays += 1; return Promise.resolve(); };
    });
  });
  const liveColor = await page.locator('#guest-mute').evaluate((el) => getComputedStyle(el).backgroundColor);
  await page.getByRole('button', { name: 'Microphone is live', exact: true }).focus();
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => window.__guestPlays)).toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: 'Microphone is muted', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#guest-mute')).toHaveAttribute('data-mic', 'muted');
  const mutedColor = await page.locator('#guest-mute').evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(mutedColor).not.toBe(liveColor);
  expect(await page.evaluate(() => window.__guestRooms[0].localParticipant.micEnabled)).toBe(false);

  await page.getByRole('button', { name: 'Leave' }).click();
  await expect(page.locator('#guest-status')).toHaveText('Left the call.');
  expect(await page.evaluate(() => window.__guestRooms[0].disconnected)).toBe(true);
  expect(new URL(page.url()).hash).toBe('');
  expect(page.url()).not.toContain(INVITE);
  await expect(page.locator('#guest-stage')).toBeHidden();
  expectNoSecretLeak();
});

test('a bnd_ identity is not a tile, a roster row, or part of the people count', async ({ page }) => {
  await page.addInitScript(() => { window.__holdConnect = true; });
  joinHandler = (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: successBody({ name: 'Ada' }),
  });
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect.poll(() => page.evaluate(() => (window.__guestRooms || []).length)).toBe(1);
  await page.evaluate(() => {
    const live = window.__guestRooms[0];
    live.seedRemote('bnd_claude', 'Binder Claude', ['video', 'audio']);
    live.seedRemote('scr_host', 'Board', ['video', 'audio']);
    live.seedRemote('alex', 'Alex', ['audio']);
  });
  await page.evaluate(() => { window.__guestRooms[0]._connectWait(true); });
  await expect(page.locator('#guest-status')).toHaveText('In the call.');
  await expect(page.locator('#guest-screen-videos video')).toHaveCount(1);
  await expect(page.locator('#guest-screen-videos video[data-from="scr_host"]')).toHaveCount(1);
  await expect(page.locator('#guest-screen-videos video[data-from^="bnd_"]')).toHaveCount(0);
  await expect(page.locator('#guest-people [data-person="alex"]')).toBeVisible();
  await expect(page.locator('#guest-people [data-person="local"]')).toContainText('Ada');
  await expect(page.locator('#guest-people [data-person^="bnd_"]')).toHaveCount(0);
  await expect(page.locator('#guest-audio audio')).toHaveCount(2);

  await page.evaluate(() => {
    const live = window.__guestRooms[0];
    const binder = live.addRemote('bnd_grok', 'Binder Grok');
    const slides = live.addRemote('prs_deck', 'Slides');
    const near = live.addRemote('nbnd_ada', 'Near Miss');
    live.addTrack(binder, 'video');
    live.addTrack(binder, 'audio');
    live.addTrack(slides, 'video');
    live.addTrack(near, 'audio');
    live.addRemote('bnd_', 'Bare Binder');
  });

  await expect(page.locator('#guest-screen-videos video')).toHaveCount(2);
  const tiles = await page.locator('#guest-screen-videos video').evaluateAll((nodes) => (
    nodes.map((node) => node.getAttribute('data-from')).sort()
  ));
  expect(tiles).toEqual(['prs_deck', 'scr_host']);
  const roster = await page.locator('#guest-people [data-person]').evaluateAll((nodes) => (
    nodes.map((node) => node.getAttribute('data-person')).sort()
  ));
  expect(roster).toEqual(['alex', 'local', 'nbnd_ada']);
  await expect(page.locator('#guest-people [data-person="nbnd_ada"]')).toContainText('Near Miss');
  await expect(page.locator('#guest-audio audio')).toHaveCount(3);
  const visible = await page.locator('#guest').innerText();
  expect(visible).toContain('Ada');
  expect(visible).toContain('Alex');
  expect(visible).toContain('Near Miss');
  expect(visible).not.toContain('Binder Claude');
  expect(visible).not.toContain('Binder Grok');
  expect(visible).not.toContain('Bare Binder');
  expect(visible).not.toContain('bnd_');

  await page.evaluate(() => {
    const live = window.__guestRooms[0];
    live.emit('participantDisconnected', { identity: 'bnd_claude', name: 'Binder Claude', isLocal: false });
    live.emit('participantDisconnected', { identity: 'bnd_grok', name: 'Binder Grok', isLocal: false });
    live.emit('participantDisconnected', { identity: 'bnd_', name: 'Bare Binder', isLocal: false });
  });
  const rosterAfter = await page.locator('#guest-people [data-person]').evaluateAll((nodes) => (
    nodes.map((node) => node.getAttribute('data-person')).sort()
  ));
  expect(rosterAfter).toEqual(['alex', 'local', 'nbnd_ada']);
  await expect(page.locator('#guest-screen-videos video')).toHaveCount(2);
  await expect(page.locator('#guest-audio audio')).toHaveCount(3);
});

test('a not-started call waits and retries every 10 seconds from the same device', async ({ page }) => {
  await page.clock.install();
  let calls = 0;
  joinHandler = (route) => {
    calls += 1;
    if (calls < 3) {
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'the call has not started' }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: successBody(),
    });
  };
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect(page.locator('#guest-status')).toHaveText('The call has not started. Waiting.');
  expect(joins).toHaveLength(1);
  // Real time keeps moving until the clock is paused, so a 9999ms jump can
  // already be past a timer that was armed a moment ago. Pause first, then
  // prove a short jump does not retry and a further 10s jump does.
  await pauseGuestClock(page);
  await page.clock.fastForward(4000);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(joins).toHaveLength(1);
  await page.clock.fastForward(10000);
  await expect.poll(() => joins.length).toBe(2);
  expect(postedBodies()[0].device).toBe(postedBodies()[1].device);
  expect(postedBodies()[0].code).toBe(INVITE);
  expect(postedBodies()[0].join_nonce).not.toBe(postedBodies()[1].join_nonce);
  expect(postedBodies()[1].join_nonce).toMatch(ID_OK);
  const nonces = postedBodies().map((body) => body.join_nonce);
  const stored = await page.evaluate(() => {
    const out = {};
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      out[key] = sessionStorage.getItem(key);
    }
    return JSON.stringify(out);
  });
  for (const nonce of nonces) expect(stored).not.toContain(nonce);
  await page.clock.fastForward(10000);
  await expect(page.locator('#guest-status')).toHaveText('In the call.');
  expect(joins).toHaveLength(3);
  expectNoSecretLeak();
});

test('a refused device write keeps one device id across 10 second retries', async ({ page }) => {
  await page.addInitScript(() => {
    const setItem = window.sessionStorage.setItem.bind(window.sessionStorage);
    window.sessionStorage.setItem = function (key, value) {
      if (key === 'sfdc24-guest-device') throw new Error('quota');
      return setItem(key, value);
    };
  });
  await page.clock.install();
  let calls = 0;
  joinHandler = (route) => {
    calls += 1;
    if (calls < 3) {
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'the call has not started' }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: successBody(),
    });
  };
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect(page.locator('#guest-status')).toHaveText('The call has not started. Waiting.');
  expect(joins).toHaveLength(1);
  await pauseGuestClock(page);
  await page.clock.fastForward(10000);
  await expect.poll(() => joins.length).toBe(2);
  await page.clock.fastForward(10000);
  await expect(page.locator('#guest-status')).toHaveText('In the call.');
  expect(joins).toHaveLength(3);
  const devices = postedBodies().map((body) => body.device);
  expect(devices[0]).toMatch(ID_OK);
  expect(devices[1]).toBe(devices[0]);
  expect(devices[2]).toBe(devices[0]);
  const nonces = postedBodies().map((body) => body.join_nonce);
  expect(new Set(nonces).size).toBe(3);
  nonces.forEach((nonce) => expect(nonce).toMatch(ID_OK));
  const stored = await page.evaluate(() => sessionStorage.getItem('sfdc24-guest-device'));
  expect(stored).toBeNull();
  expectNoSecretLeak();
});

test('Leave stops a not-started retry', async ({ page }) => {
  await page.clock.install();
  joinHandler = (route) => route.fulfill({
    status: 409,
    contentType: 'application/json',
    body: JSON.stringify({ error: 'the call has not started' }),
  });
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect(page.locator('#guest-status')).toHaveText('The call has not started. Waiting.');
  await page.getByRole('button', { name: 'Leave' }).click();
  await pauseGuestClock(page);
  await page.clock.fastForward(10000);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(joins).toHaveLength(1);
  await expect(page.locator('#guest-status')).toHaveText('Left the call.');
  expectNoSecretLeak();
});

for (const refusal of [
  { status: 409, body: { error: 'the call is full' }, text: 'The call is full.' },
  { status: 409, body: { error: 'call_not_started' }, text: 'The call could not be joined.' },
  { status: 403, body: { error: 'this invite is not valid' }, text: 'This invite is not valid.' },
  { status: 429, body: { error: 'too many invalid codes' }, text: 'Too many invalid codes. Wait ten minutes.' },
  { status: 503, body: { error: 'the call could not be reached; try again' }, text: 'The call could not be reached.' },
]) {
  test(`HTTP ${refusal.status} ${refusal.body.error} does not retry`, async ({ page }) => {
    await page.clock.install();
    joinHandler = (route) => route.fulfill({
      status: refusal.status,
      contentType: 'application/json',
      body: JSON.stringify(refusal.body),
    });
    await page.goto('http://site.test/guest/#' + INVITE);
    await expect(page.locator('#guest-status')).toHaveText(refusal.text);
    await pauseGuestClock(page);
    await page.clock.fastForward(10000);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(joins).toHaveLength(1);
    expectNoSecretLeak();
  });
}

test('a typed code is posted unchanged, then retried with a new nonce', async ({ page }) => {
  await page.clock.install();
  const typed = 'Ab cde-FGHIJ';
  let calls = 0;
  joinHandler = (route) => {
    calls += 1;
    if (calls < 2) {
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'the call has not started' }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: successBody(),
    });
  };
  await page.goto('http://site.test/guest/?token=' + QUERY_CODE);
  await page.getByLabel('Enter your code').fill(typed);
  await page.getByLabel('Enter your code').press('Enter');
  await expect(page.locator('#guest-status')).toHaveText('The call has not started. Waiting.');
  await expect(page.locator('#guest-enter')).toBeHidden();
  expect(await page.locator('#guest-code').inputValue()).toBe('');
  expect(postedBodies()[0].code).toBe(typed);
  expect(postedBodies()[0].device).toMatch(ID_OK);
  expect(postedBodies()[0].join_nonce).toMatch(ID_OK);
  expect(page.url()).not.toContain(encodeURIComponent(typed));
  expect(page.url()).not.toContain('Ab');
  expect(new URL(page.url()).hash).toBe('');
  const pageText = await page.evaluate(() => document.body.innerText);
  expect(pageText).not.toContain(typed);
  expect(pageText).not.toContain('FGHIJ');
  await pauseGuestClock(page);
  await page.clock.fastForward(10000);
  await expect(page.locator('#guest-status')).toHaveText('In the call.');
  expect(joins).toHaveLength(2);
  expect(postedBodies()[1].code).toBe(typed);
  expect(postedBodies()[1].device).toBe(postedBodies()[0].device);
  expect(postedBodies()[1].join_nonce).not.toBe(postedBodies()[0].join_nonce);
  expect(await page.locator('#guest-code').inputValue()).toBe('');
  await expect(page.locator('#guest-enter')).toBeHidden();
  await expect(page.locator('#guest-mute')).toBeVisible();
  await expect(page.locator('#guest-leave')).toBeVisible();
  const stored = await page.evaluate(() => {
    function dump(store) {
      const out = {};
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        out[key] = store.getItem(key);
      }
      return out;
    }
    return JSON.stringify({ s: dump(sessionStorage), l: dump(localStorage) });
  });
  expect(stored).not.toContain(typed);
  expect(logs.join('\n')).not.toContain(typed);
  expect(stored).not.toContain(postedBodies()[0].join_nonce);
  expect(stored).not.toContain(postedBodies()[1].join_nonce);
  const html = await page.locator('body').innerHTML();
  expect(html).not.toContain(typed);
  expect(html).not.toContain(MEDIA);
  expectNoSecretLeak();
});

test('adding a hash on the open page joins and hides the code box', async ({ page }) => {
  joinHandler = (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: successBody(),
  });
  await page.goto('http://site.test/guest/');
  await expect(page.locator('#guest-enter')).toBeVisible();
  await page.evaluate((code) => { location.hash = code; }, INVITE);
  await expect(page.locator('#guest-status')).toHaveText('In the call.');
  await expect(page.locator('#guest-enter')).toBeHidden();
  expect(postedBodies()[0].code).toBe(INVITE);
  expect(new URL(page.url()).search).toBe('');
  const html = await page.locator('body').innerHTML();
  expect(html).not.toContain(INVITE);
  expect(html).not.toContain(MEDIA);
  expectNoSecretLeak();
});

test('a hash join that cannot be reached keeps the code box hidden', async ({ page }) => {
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect(page.locator('#guest-status')).toHaveText('The call could not be reached.');
  await expect(page.locator('#guest-enter')).toBeHidden();
  await expect(page.locator('#guest-leave')).toBeVisible();
  const html = await page.locator('body').innerHTML();
  expect(html).not.toContain(INVITE);
  expectNoSecretLeak();
});

test('a refused typed code does not retry, and the box comes back empty', async ({ page }) => {
  await page.clock.install();
  const typed = 'zzzzz-zzzzz';
  joinHandler = (route) => route.fulfill({
    status: 403,
    contentType: 'application/json',
    body: JSON.stringify({ error: 'this invite is not valid' }),
  });
  await page.goto('http://site.test/guest/');
  await page.getByLabel('Enter your code').fill(typed);
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.locator('#guest-status')).toHaveText('This invite is not valid.');
  await expect(page.locator('#guest-enter')).toBeVisible();
  await expect(page.locator('#guest-offer')).toBeHidden();
  expect(await page.locator('#guest-code').inputValue()).toBe('');
  await pauseGuestClock(page);
  await page.clock.fastForward(10000);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(joins).toHaveLength(1);
  expect(postedBodies()[0].code).toBe(typed);
  expect(new URL(page.url()).hash).toBe('');
  expect(page.url()).not.toContain(typed);
  const pageText = await page.evaluate(() => document.body.innerText);
  expect(pageText).not.toContain(typed);
  expectNoSecretLeak();
});

test('the real media client is on the page and stays quiet without an invite', async ({ page }) => {
  mockMedia = false;
  await page.goto('http://site.test/guest/?token=' + QUERY_CODE);
  await expect(page.locator('#guest-enter')).toBeVisible();
  await expect(page.locator('#guest-status')).toBeHidden();
  const ready = await page.evaluate(() => ({
    room: typeof window.LivekitClient.Room,
    silence: typeof window.LivekitClient.setLogLevel,
    level: window.LivekitClient.LogLevel.silent,
  }));
  expect(ready).toEqual({ room: 'function', silence: 'function', level: 5 });
  expect(joins).toEqual([]);
  expectNoSecretLeak();
});

// The presenter's typing sound: a boolean from the chair on conf.typing, made in this page only (guest-typing.js), silent while anyone speaks.
const FAKE_AUDIO = `
(function () {
  window.__gains = [];
  function Node() { this.to = null; }
  Node.prototype.connect = function (target) { this.to = target; return target; };
  Node.prototype.disconnect = function () { this.to = null; };
  // Audible: a route of connected nodes from this one reaches the context's destination.
  window.__audible = function (node) {
    var seen = 0;
    while (node && node.to && seen < 16) {
      if (node.to === window.__ctx.destination) return true;
      node = node.to;
      seen += 1;
    }
    return false;
  };
  function Param() { this.value = 1; }
  Param.prototype.setValueAtTime = function () {};
  Param.prototype.exponentialRampToValueAtTime = function () {};
  function Ctx() { this.currentTime = 0; this.sampleRate = 8000; this.destination = new Node(); this.clicks = 0; window.__ctx = this; }
  Ctx.prototype.resume = function () {};
  Ctx.prototype.createGain = function () { var g = new Node(); g.gain = new Param(); window.__gains.push(g); return g; };
  Ctx.prototype.createBuffer = function (ch, n) { var d = new Float32Array(n); return { getChannelData: function () { return d; } }; };
  Ctx.prototype.createBiquadFilter = function () { var f = new Node(); f.frequency = new Param(); f.Q = new Param(); return f; };
  Ctx.prototype.createBufferSource = function () { var s = new Node(); var c = this; s.start = function () { c.clicks += 1; }; return s; };
  window.AudioContext = Ctx;
})();
`;

test('the presenter typing sound plays only for the chair, softly, and stops on speech and on off', async ({ page }) => {
  joinHandler = (route) => route.fulfill({ status: 200, contentType: 'application/json', body: successBody() });
  await page.addInitScript(FAKE_AUDIO);
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect(page.locator('#guest-status')).toHaveText('In the call.');
  // live: the level of every gain node with a route to the speakers (a master; a key's envelope counts through its master).
  const state = () => page.evaluate(() => ({
    gains: window.__gains.filter((g) => g.gain.value === 0.08).length,
    live: window.__gains.filter((g) => g.to === window.__ctx.destination).map((g) => g.gain.value),
    audible: window.__gains.filter((g) => window.__audible(g)).length,
  }));
  const PEOPLE = {
    chair: { identity: 'agent-chair', isAgent: true, attributes: { chair: 'ready' } },
    impostor: { identity: 'agent-impostor', isAgent: true, attributes: { chair: 'ready' } },
    guest: { identity: 'gst_other', isAgent: false, attributes: { chair: 'ready' } },
    agent: { identity: 'agent-other', isAgent: true, attributes: {} },
  };
  const send = (body, from) => page.evaluate(([body, who]) => {
    window.__guestRooms[0].emit('dataReceived', new TextEncoder().encode(body), who, 0, 'conf.typing');
  }, [body, PEOPLE[from]]);
  // The chair joins the room first, as it does in a call: from then on it is the one obeyed.
  await page.evaluate((who) => {
    window.__guestRooms[0].emit('participantConnected', Object.assign({ name: '', audioTrackPublications: new Map(),
      videoTrackPublications: new Map() }, who));
  }, PEOPLE.chair);

  await send('{"on": true}', 'guest');
  await send('{"on": true}', 'agent');
  await send('{"on": true}', 'impostor');
  expect((await state()).gains, 'another agent with the same fields is not the chair').toBe(0);
  await send('{"on": "yes"}', 'chair');
  await send('{"on": true, "text": "hello"}', 'chair');
  await send('not json', 'chair');
  expect((await state()).gains).toBe(0);
  await page.evaluate(() => window.__guestRooms[0].emit('dataReceived', new TextEncoder().encode('{"on": true}'),
    { identity: 'agent-chair', isAgent: true, attributes: { chair: 'ready' } }, 0, 'conf.other'));
  expect((await state()).gains).toBe(0);

  await send('{"on": true}', 'chair');
  expect((await state()).live).toEqual([0.08]);
  await page.evaluate(() => window.__guestRooms[0].emit('activeSpeakersChanged', [{ identity: 'alex' }]));
  const ducked = await state();
  expect(ducked.live).toEqual([0.08]);
  expect(ducked.gains).toBe(2);
  await page.evaluate(() => window.__guestRooms[0].emit('activeSpeakersChanged', []));
  await send('{"on": false}', 'chair');
  expect((await state()).live).toEqual([]);

  await send('{"on": true}', 'chair');
  expect((await state()).live).toEqual([0.08]);
  await send('{"on": false}', 'impostor');
  expect((await state()).live, 'nor can it turn the chair sound off').toEqual([0.08]);
  await page.waitForFunction(() => window.__ctx.clicks > 0);
  await page.getByRole('button', { name: 'Leave' }).click();
  const after = await state();
  expect(after.live).toEqual([]);
  expect(after.audible, 'no key has a route to the speakers once it is left').toBe(0);
  expectNoSecretLeak();
});

test('the first agent seen with chair=ready is the chair, by its first packet too, and only for that call', async ({ page }) => {
  joinHandler = (route) => route.fulfill({ status: 200, contentType: 'application/json', body: successBody() });
  await page.addInitScript(FAKE_AUDIO);
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect(page.locator('#guest-status')).toHaveText('In the call.');
  const live = () => page.evaluate(() => window.__gains.filter((g) => g.to === window.__ctx.destination).length);
  const send = (body, identity) => page.evaluate(([body, identity]) => {
    window.__guestRooms[0].emit('dataReceived', new TextEncoder().encode(body),
      { identity: identity, isAgent: true, attributes: { chair: 'ready' } }, 0, 'conf.typing');
  }, [body, identity]);
  await send('{"on": true}', 'agent-first');
  expect(await live()).toBe(1);
  await send('{"on": false}', 'agent-second');
  expect(await live(), 'the second ready agent is not obeyed').toBe(1);
  await send('{"on": false}', 'agent-first');
  expect(await live()).toBe(0);
  await page.evaluate(() => window.__guestRooms[0].emit('participantAttributesChanged', {},
    { identity: 'agent-second', isAgent: true, attributes: { chair: 'ready' } }));
  await send('{"on": true}', 'agent-second');
  expect(await live(), 'announcing ready later does not take the pin').toBe(0);
  expectNoSecretLeak();
});

test('the typing script carries no words and the guest page loads it before the room', () => {
  const html = fs.readFileSync(path.join(root, 'guest/index.html'), 'utf8');
  const typing = fs.readFileSync(path.join(root, 'assets/guest-typing.js'), 'utf8');
  expect(html.indexOf('/assets/guest-typing.js')).toBeGreaterThan(0);
  expect(html.indexOf('/assets/guest-typing.js')).toBeLessThan(html.indexOf('/assets/guest-room.js'));
  expect(typing).toContain('var LEVEL = 0.08;');
  expect(typing).toContain('var TOPIC = "conf.typing";');
  expect(typing).not.toMatch(/\.publish|getUserMedia|console\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/);
});

// A demo pass seat (the conference line's solo pass, slice 4b): the join's solo block carries the call's
// deadline. The page shows one calm line with the local end time and End Demo in place of Leave, never the pass's label.
const LABEL = 'host-only pass label';
const IN_DEMO = "You're in. Say hello to Rigel whenever you're ready.";
const RECORD_LINE = 'This demo is recorded so our team can review it.';
const RECORD_LINE_OWNER = 'This demo is recorded so the owner can review it.';
function demoBody(deadline, extra) {
  return successBody(Object.assign({
    role: 'solo_demo',
    name: LABEL,
    deadline: deadline,
    solo: { mode: 'demo', minutes: 15, call: 1, max_calls: 2, max_minutes: 20, rejoin: false, deadline: deadline },
  }, extra || {}));
}

test('a demo pass seat shows the calm banner with its end time, and End Demo leaves cleanly', async ({ page }) => {
  const deadline = Math.floor(Date.now() / 1000) + 15 * 60;
  joinHandler = (route) => route.fulfill({ status: 200, contentType: 'application/json', body: demoBody(deadline) });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect(page.locator('#guest-status')).toHaveText(IN_DEMO);
  const ends = await page.evaluate((d) => new Date(d * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), deadline);
  await expect(page.locator('#guest-demo')).toBeVisible();
  // A plain link (no ?demo=1) never asked about the recording, so the line says the call may be recorded.
  await expect(page.locator('#guest-demo-line')).toHaveText(
    'Private demo. Ends at ' + ends + ' (15 min max). This call may be recorded.');
  await expect(page.getByRole('button', { name: 'End Demo' })).toBeVisible();
  await expect(page.locator('#guest-leave')).toBeHidden();
  await expect(page.locator('#guest-people [data-person="local"]')).toContainText('Guest');
  expect(await page.locator('#guest').innerText()).not.toContain(LABEL);
  const sideways = await page.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);
  expect(sideways).toBeLessThanOrEqual(1);

  await page.getByRole('button', { name: 'End Demo' }).click();
  await expect(page.locator('#guest-status')).toHaveText('Thanks \u2014 the demo has ended.');
  expect(await page.evaluate(() => window.__guestRooms[0].disconnected)).toBe(true);
  expect(await page.evaluate(() => window.__guestRooms[0].localParticipant.micEnabled)).toBe(false);
  await expect(page.locator('#guest-demo')).toBeHidden();
  await expect(page.locator('#guest-end-demo')).toBeHidden();
  await expect(page.locator('#guest-leave')).toBeHidden();
  await expect(page.locator('#guest-mute')).toBeHidden();
  await expect(page.locator('#guest-stage')).toBeHidden();
  await expect(page.locator('#guest-enter')).toBeHidden();
  expect(new URL(page.url()).hash).toBe('');
  expect(joins).toHaveLength(1);
  expectNoSecretLeak();
});

test('the room closing at its deadline ends the demo with the same thank-you line', async ({ page }) => {
  const deadline = Math.floor(Date.now() / 1000) + 60;
  joinHandler = (route) => route.fulfill({ status: 200, contentType: 'application/json', body: demoBody(deadline) });
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect(page.locator('#guest-status')).toHaveText(IN_DEMO);
  await page.evaluate(() => { window.__guestRooms[0].emit('disconnected'); });
  await expect(page.locator('#guest-status')).toHaveText('Thanks \u2014 the demo has ended.');
  await expect(page.locator('#guest-demo')).toBeHidden();
  await expect(page.locator('#guest-end-demo')).toBeHidden();
  await expect(page.locator('#guest-leave')).toBeHidden();
  expect(new URL(page.url()).hash).toBe('');
  expectNoSecretLeak();
});

for (const extra of [{}, { solo: { mode: 'demo' } }, { solo: { deadline: 'soon' } }]) {
  test(`no demo banner without a solo deadline: ${JSON.stringify(extra)}`, async ({ page }) => {
    joinHandler = (route) => route.fulfill({ status: 200, contentType: 'application/json', body: successBody(extra) });
    await page.goto('http://site.test/guest/#' + INVITE);
    await expect(page.locator('#guest-status')).toHaveText('In the call.');
    await expect(page.locator('#guest-demo')).toBeHidden();
    await expect(page.locator('#guest-end-demo')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Leave' })).toBeVisible();
    await expect(page.locator('#guest-people [data-person="local"]')).toContainText('Ada');
  });
}

for (const notice of [
  { status: 403, error: 'This demo pass has been used up. Thank you for trying the demo.' },
  { status: 403, error: 'Solo demos are not open right now. Please try again later.' },
  { status: 503, error: 'The demo pass could not be checked just now. Please try again in a minute.' },
  { status: 409, error: 'The demo is busy just now. Please try again in a few minutes.' },
]) {
  test(`a demo pass refusal is shown in the door's words: ${notice.error}`, async ({ page }) => {
    joinHandler = (route) => route.fulfill({
      status: notice.status, contentType: 'application/json', body: JSON.stringify({ error: notice.error }),
    });
    await page.goto('http://site.test/guest/#' + INVITE);
    await expect(page.locator('#guest-status')).toHaveText(notice.error);
    await expect(page.locator('#guest-demo')).toBeHidden();
    expect(joins).toHaveLength(1);
    expectNoSecretLeak();
  });
}

// Booked calls: the door's three booked-time refusals are told in plain words, never "This invite is not valid".
// The page's clock is Thu Dec 10 2026, 10:00 am Eastern; the booked slot starts at 11:15 am Eastern the same day.
test.describe('booked-time refusals', () => {
  test.use({ timezoneId: 'America/New_York', locale: 'en-US' });
  const BOOKED_START = 1796919300;                                   // 2026-12-10T16:15:00Z = 11:15 AM EST
  const BOOK_PAGE = 'https://calendar.example/book';
  const cases = [
    { error: 'This booked time has not started yet.', start: BOOKED_START, page: BOOK_PAGE,
      words: /^Your call starts at 11:15\sAM EST\. Come back then and press Join\.$/, link: false },
    { error: 'This booked time has already run out.', start: BOOKED_START, page: BOOK_PAGE,
      words: /^Your booked time \(11:15\sAM EST\) has passed\. Book a new time, then join during it\. Book a time$/, link: true },
    { error: 'This pass has no booked time. Book a time, then join during that time.', page: BOOK_PAGE,
      words: /^This pass has no booked time\. Book a time, then join during that time\. Book a time$/, link: true },
    // No usable start: the door's own sentence, never a made-up time. A non-https page is never a link.
    { error: 'This booked time has not started yet.', start: '1796919300', page: 'javascript:alert(1)',
      words: /^This booked time has not started yet\.$/, link: false },
    { error: 'This booked time has already run out.', start: true, page: 'http://calendar.example/book',
      words: /^This booked time has already run out\.$/, link: false },
    { error: 'This booked time has not started yet.', start: BOOKED_START + 0.5, page: BOOK_PAGE,
      words: /^This booked time has not started yet\.$/, link: false },
  ];
  for (const item of cases) {
    test(`a booked refusal is told plainly: ${item.error} (start ${JSON.stringify(item.start)})`, async ({ page }) => {
      await page.clock.install({ time: new Date('2026-12-10T15:00:00Z') });
      const body = { error: item.error, booking_page: item.page };
      if (item.start !== undefined) body.booked_start = item.start;
      joinHandler = (route) => route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify(body) });
      await page.goto('http://site.test/guest/#' + INVITE);
      const status = page.locator('#guest-status');
      await expect(status).toHaveText(item.words);
      await expect(status).not.toContainText('not valid');
      const link = status.locator('a.guest-book-link');
      if (item.link) {
        await expect(link).toHaveAttribute('href', BOOK_PAGE);
        await expect(link).toHaveAttribute('target', '_blank');
        await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      } else {
        await expect(link).toHaveCount(0);
      }
      expect(joins).toHaveLength(1);
      expectNoSecretLeak();
    });
  }
});

// A demo pass LINK (/guest/?demo=1#CODE): a welcome with the recording line, then one press. Nothing is posted before it.
const DEMO_LINK = 'http://site.test/guest/?demo=1#' + INVITE;

function demoJoin(deadline) {
  joinHandler = (route) => route.fulfill({ status: 200, contentType: 'application/json', body: demoBody(deadline) });
}

for (const size of [{ width: 390, height: 844 }, { width: 412, height: 915 }, { width: 1440, height: 900 }]) {
  test(`a demo link shows the welcome first and posts nothing: ${size.width}x${size.height}`, async ({ page }) => {
    demoJoin(Math.floor(Date.now() / 1000) + 15 * 60);
    await page.setViewportSize(size);
    await page.goto(DEMO_LINK);
    await expect(page.locator('#guest-welcome')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Your private demo with Rigel' })).toBeVisible();
    await expect(page.locator('#guest-welcome-notice')).toHaveText(/^A private demo built around your business\./);
    await expect(page.locator('#guest-consent-line')).toHaveText(RECORD_LINE);
    await expect(page.getByRole('button', { name: 'Join', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Join without recording' })).toBeVisible();
    for (const hidden of ['#guest-enter', '#guest-offer', '#guest-role', '#guest-status', '#guest-stage', '#guest-leave',
      '#guest-end-demo', '#guest-mute', '#guest-sound']) {
      await expect(page.locator(hidden), hidden).toBeHidden();
    }
    // Both buttons sit in the first screen, without scrolling, and are big enough for a thumb.
    for (const name of ['Join', 'Join without recording']) {
      const box = await page.getByRole('button', { name, exact: true }).boundingBox();
      expect(box.y + box.height, name).toBeLessThanOrEqual(size.height);
      expect(box.height, name).toBeGreaterThanOrEqual(44);
    }
    const sideways = await page.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);
    expect(sideways).toBeLessThanOrEqual(1);
    await page.waitForTimeout(300);
    expect(joins).toEqual([]);
    expectNoSecretLeak();
  });
}

for (const choice of [{ button: 'Join', record: true, words: 'Recorded for review.' },
  { button: 'Join without recording', record: false, words: 'Not recorded.' }]) {
  test(`${choice.button} posts record ${choice.record}, and Rigel's seat needs no other press`, async ({ page }) => {
    const deadline = Math.floor(Date.now() / 1000) + 15 * 60;
    demoJoin(deadline);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(DEMO_LINK);
    await page.getByRole('button', { name: choice.button, exact: true }).click();
    await expect(page.locator('#guest-status')).toHaveText(IN_DEMO);
    const bodies = postedBodies();
    expect(bodies).toHaveLength(1);
    expect(bodies[0].code).toBe(INVITE);
    expect(bodies[0].record).toBe(choice.record);
    expect(Object.keys(bodies[0]).sort()).toEqual(['code', 'device', 'join_nonce', 'record']);
    expect(await page.evaluate(() => window.__guestRooms[0].localParticipant.micEnabled)).toBe(true);
    const ends = await page.evaluate((d) => new Date(d * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), deadline);
    await expect(page.locator('#guest-demo-line')).toHaveText('Private demo. Ends at ' + ends + ' (15 min max). ' + choice.words);
    await expect(page.locator('#guest-welcome')).toBeHidden();
    await expect(page.locator('#guest-offer')).toBeHidden();
    await expect(page.locator('#guest-role')).toBeHidden();
    // Mute and End Demo sit in the bottom bar, in thumb reach, and nothing else asks to be pressed.
    const end = await page.getByRole('button', { name: 'End Demo' }).boundingBox();
    expect(end.y).toBeGreaterThan(844 * 0.8);
    expect(end.y + end.height).toBeLessThanOrEqual(844);
    expect(end.height).toBeGreaterThanOrEqual(44);
    await expect(page.getByRole('button', { name: 'Microphone is live', exact: true })).toBeVisible();
    await expect(page.locator('#guest-mute')).toHaveAttribute('data-mic', 'live');
    const visibleButtons = await page.locator('#guest button:visible').allInnerTexts();
    expect(visibleButtons.sort()).toEqual(['End Demo', 'Mic live']);
    const sideways = await page.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);
    expect(sideways).toBeLessThanOrEqual(1);
    await page.getByRole('button', { name: 'End Demo' }).click();
    await expect(page.locator('#guest-status')).toHaveText('Thanks — the demo has ended.');
    await expect(page.locator('#guest-welcome')).toBeHidden();
    expect(new URL(page.url()).search).toBe('?demo=1');
    expect(new URL(page.url()).hash).toBe('');
    expectNoSecretLeak();
  });
}

test('a plain link still joins on its own and posts no record field', async ({ page }) => {
  demoJoin(Math.floor(Date.now() / 1000) + 15 * 60);
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect(page.locator('#guest-status')).toHaveText(IN_DEMO);
  await expect(page.locator('#guest-welcome')).toBeHidden();
  expect(Object.keys(postedBodies()[0]).sort()).toEqual(['code', 'device', 'join_nonce']);
});

test('the welcome line can be switched with ?notice=, and an unknown pick falls back to the default', async ({ page }) => {
  await page.goto('http://site.test/guest/?demo=1&notice=b#' + INVITE);
  await expect(page.locator('#guest-welcome-notice')).toHaveText(/^Your private session with Rigel/);
  await page.goto('http://site.test/guest/?notice=c&demo=1#' + INVITE);
  await expect(page.locator('#guest-welcome-notice')).toHaveText(/^A live, one-to-one demo/);
  await page.goto('http://site.test/guest/?demo=1&notice=zz#' + INVITE);
  await expect(page.locator('#guest-welcome-notice')).toHaveText(/^A private demo built around your business\./);
  expect(joins).toEqual([]);
});

test('the recording line defaults to our team, and ?rec=owner shows the owner wording', async ({ page }) => {
  await page.goto(DEMO_LINK);
  await expect(page.locator('#guest-consent-line')).toHaveText(RECORD_LINE);
  await page.goto('http://site.test/guest/?demo=1&rec=owner#' + INVITE);
  await expect(page.locator('#guest-consent-line')).toHaveText(RECORD_LINE_OWNER);
  await page.goto('http://site.test/guest/?demo=1&rec=zz#' + INVITE);
  await expect(page.locator('#guest-consent-line')).toHaveText(RECORD_LINE);
  expect(joins).toEqual([]);
});

test('a typed code on a demo link shows the same welcome before anything is posted', async ({ page }) => {
  demoJoin(Math.floor(Date.now() / 1000) + 15 * 60);
  await page.goto('http://site.test/guest/?demo=1');
  await page.getByLabel('Enter your code').fill(INVITE);
  await page.locator('#guest-enter').getByRole('button', { name: 'Join' }).click();
  await expect(page.locator('#guest-welcome')).toBeVisible();
  expect(joins).toEqual([]);
  await page.getByRole('button', { name: 'Join without recording' }).click();
  await expect(page.locator('#guest-status')).toHaveText(IN_DEMO);
  expect(postedBodies().map((b) => [b.code, b.record])).toEqual([[INVITE, false]]);
});

test('a refused demo pass keeps the welcome, so Join can be pressed again', async ({ page }) => {
  const busy = 'The demo is busy just now. Please try again in a few minutes.';
  joinHandler = (route) => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: busy }) });
  await page.goto(DEMO_LINK);
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.locator('#guest-status')).toHaveText(busy);
  await expect(page.locator('#guest-welcome')).toBeVisible();
  await expect(page.locator('#guest-leave')).toBeHidden();
  demoJoin(Math.floor(Date.now() / 1000) + 15 * 60);
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.locator('#guest-status')).toHaveText(IN_DEMO);
  expect(postedBodies().map((b) => b.record)).toEqual([true, true]);
  expectNoSecretLeak();
});

test('blocked sound shows one Tap to hear Rigel button that starts it', async ({ page }) => {
  demoJoin(Math.floor(Date.now() / 1000) + 15 * 60);
  await page.goto(DEMO_LINK);
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.locator('#guest-status')).toHaveText(IN_DEMO);
  await expect(page.locator('#guest-sound')).toBeHidden();
  await page.evaluate(() => {
    const room = window.__guestRooms[0];
    room.canPlaybackAudio = false;
    room.startAudio = function () { room.started = (room.started || 0) + 1; room.canPlaybackAudio = true; return Promise.resolve(); };
    room.emit('audioPlaybackChanged', false);
  });
  await expect(page.getByRole('button', { name: 'Tap to hear Rigel' })).toBeVisible();
  await page.getByRole('button', { name: 'Tap to hear Rigel' }).click();
  await expect(page.locator('#guest-sound')).toBeHidden();
  expect(await page.evaluate(() => window.__guestRooms[0].started)).toBe(1);
});

test('a denied microphone in a demo says what to do, and the shared screen offers Full screen', async ({ page }) => {
  demoJoin(Math.floor(Date.now() / 1000) + 15 * 60);
  await page.addInitScript(() => { window.__denyMic = true; });
  await page.goto(DEMO_LINK);
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.locator('#guest-status')).toBeHidden();
  await expect(page.locator('#guest-mic-help-copy')).toHaveText(
    'Rigel cannot hear you yet. Tap aA in the address bar, then Website Settings, then Microphone, then Allow. Then tap Try again.');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Microphone is muted', exact: true })).toBeVisible();
  await expect(page.locator('#guest-screen-full')).toBeHidden();
  await page.evaluate(() => {
    const room = window.__guestRooms[0];
    room.addTrack(room.addRemote('scr_0123456789abcdef', 'Shared screen'), 'video');
  });
  await expect(page.getByRole('button', { name: 'Full screen' })).toBeVisible();
  await expect(page.locator('#guest-screen-empty')).toBeHidden();
});

// THE SHARED SCREEN ON A PHONE (the owner's iPhone test of 2026-11-27: the share never showed). iOS Safari starts a
// video without a tap only when it is muted and inline and visible, so these hold the attach code to that.
test('the screen video is muted, inline and autoplay as attributes, the room has no adaptive stream', async ({ page }) => {
  demoJoin(Math.floor(Date.now() / 1000) + 15 * 60);
  await page.goto(DEMO_LINK);
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.locator('#guest-status')).toHaveText(IN_DEMO);
  expect(await page.evaluate(() => window.__guestRooms[0].options.adaptiveStream)).toBe(false);
  await page.evaluate(() => {
    const room = window.__guestRooms[0];
    room.addTrack(room.addRemote('prs_0123456789abcdef', 'Shared screen'), 'video');
  });
  const video = page.locator('#guest-screen-videos video');
  await expect(video).toHaveCount(1);
  const flags = await video.evaluate((v) => ({
    muted: v.muted, inline: v.playsInline, autoplay: v.autoplay,
    attrs: ['muted', 'playsinline', 'webkit-playsinline', 'autoplay'].filter((a) => v.hasAttribute(a)),
  }));
  expect(flags).toEqual({ muted: true, inline: true, autoplay: true,
    attrs: ['muted', 'playsinline', 'webkit-playsinline', 'autoplay'] });
  await expect(video).toBeVisible();
});

test('a screen shared before the room connects lands in a visible stage, and the status says joining', async ({ page }) => {
  await page.addInitScript(() => { window.__holdConnect = true; });
  joinHandler = (route) => route.fulfill({ status: 200, contentType: 'application/json', body: successBody() });
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect.poll(() => page.evaluate(() => (window.__guestRooms || []).length)).toBe(1);
  await expect(page.locator('#guest-status')).toHaveText('Joining the call.');
  await expect(page.locator('#guest-stage')).toBeVisible();
  await page.evaluate(() => {
    const room = window.__guestRooms[0];
    room.addTrack(room.addRemote('scr_0123456789abcdef', 'Board'), 'video');      // subscribed during connect
  });
  await expect(page.locator('#guest-screen-videos video')).toBeVisible();
  await page.evaluate(() => { window.__guestRooms[0]._connectWait(true); });
  await expect(page.locator('#guest-status')).toHaveText('In the call.');
  await expect(page.locator('#guest-screen-videos video')).toHaveCount(1);
});

test('a failed connect takes the stage down again', async ({ page }) => {
  await page.addInitScript(() => { window.__holdConnect = true; });
  joinHandler = (route) => route.fulfill({ status: 200, contentType: 'application/json', body: successBody() });
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect(page.locator('#guest-stage')).toBeVisible();
  await page.evaluate(() => { window.__guestRooms[0]._connectWait(false); });
  await expect(page.locator('#guest-status')).toHaveText('The call could not be joined.');
  await expect(page.locator('#guest-stage')).toBeHidden();
});

test('a screen video the browser will not start offers Tap to show the screen', async ({ page }) => {
  demoJoin(Math.floor(Date.now() / 1000) + 15 * 60);
  // What iOS Safari does without a tap that counts (Low Power Mode, a refused autoplay): play() rejects, the video stays paused.
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = function () { return Promise.reject(new DOMException('not allowed', 'NotAllowedError')); };
  });
  await page.goto(DEMO_LINK);
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.locator('#guest-status')).toHaveText(IN_DEMO);
  // The stand-in video has no source, so it stays paused: what a refused autoplay looks like.
  await page.evaluate(() => {
    const room = window.__guestRooms[0];
    room.addTrack(room.addRemote('prs_0123456789abcdef', 'Shared screen'), 'video');
  });
  await expect(page.locator('#guest-sound')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Tap to show the screen' })).toBeVisible({ timeout: 8000 });
});

test('a waiting seat tries again soon when the page is shown again, not only every 10 seconds', async ({ page }) => {
  let answer = 'wait';
  joinHandler = (route) => answer === 'wait'
    ? route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'the call has not started' }) })
    : route.fulfill({ status: 200, contentType: 'application/json', body: successBody() });
  await page.goto('http://site.test/guest/#' + INVITE);
  await expect(page.locator('#guest-status')).toHaveText('The call has not started. Waiting.');
  answer = 'live';
  const before = Date.now();
  await page.evaluate(() => { window.dispatchEvent(new Event('pageshow')); });
  await expect(page.locator('#guest-status')).toHaveText('In the call.', { timeout: 6000 });
  expect(Date.now() - before).toBeLessThan(6000);
  expect(joins).toHaveLength(2);
});

const MIC_HELP = 'Rigel cannot hear you yet. Tap aA in the address bar, then Website Settings, then Microphone, then Allow. Then tap Try again.';

test('Join asks for the microphone inside the tap, then publishes that same track once', async ({ page }) => {
  const deadline = Math.floor(Date.now() / 1000) + 15 * 60;
  let releaseConfig = null;
  let releaseJoin = null;
  await page.route('**/data/guest-join.json', async (route) => {
    await new Promise((resolve) => { releaseConfig = resolve; });
    await route.fulfill({
      body: fs.readFileSync(path.join(root, 'data/guest-join.json')),
      contentType: 'application/json',
    });
  });
  joinHandler = (route) => new Promise((resolve) => {
    releaseJoin = () => resolve(route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: demoBody(deadline),
    }));
  });
  await page.goto(DEMO_LINK);
  const pendingClick = page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__micAsks || 0)).toBe(1);
  await expect.poll(() => releaseConfig !== null).toBe(true);
  const duringConfig = await page.evaluate(() => {
    const live = (window.__guestRooms || [])[0];
    return {
      asks: window.__micAsks || 0,
      tracks: (window.__micTracks || []).length,
      starts: live ? live.audioStarts || 0 : 0,
      connects: live ? live.connects || 0 : 0,
      published: live ? live.localParticipant.published.length : -1,
    };
  });
  // The ask and startAudio ran before the join config fetch, which is the first await after the tap.
  expect(duringConfig).toEqual({ asks: 1, tracks: 1, starts: 1, connects: 0, published: 0 });
  expect(joins).toEqual([]);
  releaseConfig();
  await expect.poll(() => joins.length).toBe(1);
  expect(await page.evaluate(() => window.__guestRooms[0].connects || 0)).toBe(0);
  releaseJoin();
  await pendingClick;
  await expect(page.locator('#guest-status')).toHaveText(IN_DEMO);
  const done = await page.evaluate(() => {
    const local = window.__guestRooms[0].localParticipant;
    return {
      asks: window.__micAsks,
      tracks: window.__micTracks.length,
      published: local.published.length,
      same: local.published[0] === window.__micTracks[0],
      enables: local.micEnables || 0,
      mic: local.micEnabled,
    };
  });
  expect(done).toEqual({ asks: 1, tracks: 1, published: 1, same: true, enables: 0, mic: true });
  await expect(page.locator('#guest-mute')).toHaveAttribute('data-mic', 'live');
  await expect(page.locator('#guest-mute')).toHaveAttribute('aria-label', 'Microphone is live');
  await page.evaluate(() => {
    const room = window.__guestRooms[0];
    room.addTrack(room.addRemote('agent-rigel', 'Rigel'), 'audio');
    const audio = document.querySelector('#guest-audio audio');
    audio.dispatchEvent(new Event('playing'));
    audio.dispatchEvent(new Event('playing'));
  });
  const heard = await page.evaluate(() => {
    const local = window.__guestRooms[0].localParticipant;
    return { hearing: local.attributes.hearing, sent: local.dataSent };
  });
  expect(heard.hearing).toBe('yes');
  expect(heard.sent).toEqual([{ text: '{"playing":true}', topic: 'guest.hearing' }]);
  expectNoSecretLeak();
});

test('a refused microphone can be allowed with Try again, and that tap publishes once', async ({ page }) => {
  const deadline = Math.floor(Date.now() / 1000) + 15 * 60;
  await page.addInitScript(() => { window.__denyMic = true; });
  demoJoin(deadline);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(DEMO_LINK);
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.locator('#guest-status')).toBeHidden();
  await expect(page.locator('#guest-mic-help-copy')).toHaveText(MIC_HELP);
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page.locator('#guest-mute')).toHaveAttribute('data-mic', 'muted');
  await expect(page.locator('#guest-mute')).toHaveAttribute('aria-label', 'Microphone is muted');
  expect(await page.evaluate(() => ({
    asks: window.__micAsks,
    published: window.__guestRooms[0].localParticipant.published.length,
    enables: window.__guestRooms[0].localParticipant.micEnables || 0,
  }))).toEqual({ asks: 1, published: 0, enables: 0 });
  const sideways = await page.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);
  expect(sideways).toBeLessThanOrEqual(1);

  await page.evaluate(() => { window.__denyMic = false; window.__holdMicTrack = true; });
  const retry = page.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => page.evaluate(() => window.__micAsks || 0)).toBe(2);
  // The new request started in the tap. The track is still held, so nothing is published yet.
  expect(await page.evaluate(() => window.__guestRooms[0].localParticipant.published.length)).toBe(0);
  await page.evaluate(() => window.__releaseMicTrack(true));
  await retry;
  await expect(page.locator('#guest-mic-help')).toBeHidden();
  await expect(page.locator('#guest-status')).toHaveText(IN_DEMO);
  await expect(page.locator('#guest-mute')).toHaveAttribute('data-mic', 'live');
  expect(await page.evaluate(() => {
    const local = window.__guestRooms[0].localParticipant;
    return {
      asks: window.__micAsks,
      published: local.published.length,
      same: local.published[0] === window.__micTracks[0],
      enables: local.micEnables || 0,
    };
  })).toEqual({ asks: 2, published: 1, same: true, enables: 0 });
  expectNoSecretLeak();
});

const MIC_CONNECT = 'Could not connect your mic to the room. Tap Try again.';

test('an allowed microphone that fails to publish stays muted and says to try connecting again', async ({ page }) => {
  const deadline = Math.floor(Date.now() / 1000) + 15 * 60;
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  await page.addInitScript(() => {
    window.__denyMic = true;
    window.__unhandled = [];
    window.addEventListener('unhandledrejection', (event) => {
      window.__unhandled.push(String(event.reason && event.reason.message || event.reason));
    });
  });
  demoJoin(deadline);
  await page.goto(DEMO_LINK);
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.locator('#guest-mic-help-copy')).toHaveText(MIC_HELP);
  await expect(page.locator('#guest-mute')).toHaveAttribute('data-mic', 'muted');

  await page.evaluate(() => {
    window.__denyMic = false;
    const local = window.__guestRooms[0].localParticipant;
    local.publishTrack = function () {
      return Promise.reject(new Error('publish'));
    };
  });
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('#guest-mic-help')).toBeVisible();
  await expect(page.locator('#guest-mic-help-copy')).toHaveText(MIC_CONNECT);
  await expect(page.locator('#guest-mic-help-copy')).not.toContainText('address bar');
  await expect(page.locator('#guest-mic-help-copy')).not.toContainText('Website Settings');
  await expect(page.locator('#guest-status')).toBeHidden();
  await expect(page.locator('#guest-mute')).toHaveAttribute('data-mic', 'muted');
  await expect(page.locator('#guest-mute')).toHaveAttribute('aria-label', 'Microphone is muted');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  const failed = await page.evaluate(() => {
    const local = window.__guestRooms[0].localParticipant;
    const tracks = window.__micTracks || [];
    return {
      asks: window.__micAsks,
      published: local.published.length,
      mic: local.micEnabled,
      stopped: tracks.length === 1 && tracks[0].stopped === true,
      unhandled: window.__unhandled.slice(),
    };
  });
  expect(failed).toEqual({ asks: 2, published: 0, mic: null, stopped: true, unhandled: [] });
  expect(pageErrors).toEqual([]);
  expect(logs.join('\n')).not.toMatch(/Uncaught|unhandled/i);

  await page.evaluate(() => {
    const local = window.__guestRooms[0].localParticipant;
    local.publishTrack = function (track) {
      local.published.push(track);
      if (track && track.kind === 'audio') local.micEnabled = true;
      return Promise.resolve();
    };
  });
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('#guest-mic-help')).toBeHidden();
  await expect(page.locator('#guest-status')).toHaveText(IN_DEMO);
  await expect(page.locator('#guest-mute')).toHaveAttribute('data-mic', 'live');
  expect(await page.evaluate(() => {
    const local = window.__guestRooms[0].localParticipant;
    return {
      asks: window.__micAsks,
      published: local.published.length,
      same: local.published[0] === window.__micTracks[1],
      firstStopped: window.__micTracks[0].stopped === true,
      unhandled: window.__unhandled.slice(),
    };
  })).toEqual({ asks: 3, published: 1, same: true, firstStopped: true, unhandled: [] });
  expect(pageErrors).toEqual([]);
  expectNoSecretLeak();
});

test('the microphone track is published once, not again when it resolves after connect or when muted', async ({ page }) => {
  const deadline = Math.floor(Date.now() / 1000) + 15 * 60;
  await page.addInitScript(() => { window.__holdMicTrack = true; });
  demoJoin(deadline);
  await page.goto(DEMO_LINK);
  const pending = page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect.poll(() => page.evaluate(() => {
    const live = (window.__guestRooms || [])[0];
    return !!(live && (live.connects || 0) > 0 && (window.__micAsks || 0) === 1);
  })).toBe(true);
  expect(await page.evaluate(() => {
    const local = window.__guestRooms[0].localParticipant;
    return { published: local.published.length, enables: local.micEnables || 0, asks: window.__micAsks };
  })).toEqual({ published: 0, enables: 0, asks: 1 });
  await page.evaluate(() => window.__releaseMicTrack(true));
  await pending;
  await expect(page.locator('#guest-status')).toHaveText(IN_DEMO);
  expect(await page.evaluate(() => {
    const local = window.__guestRooms[0].localParticipant;
    return {
      published: local.published.length,
      same: local.published[0] === window.__micTracks[0],
      enables: local.micEnables || 0,
      asks: window.__micAsks,
    };
  })).toEqual({ published: 1, same: true, enables: 0, asks: 1 });
  await page.getByRole('button', { name: 'Microphone is live', exact: true }).click();
  await expect(page.locator('#guest-mute')).toHaveAttribute('data-mic', 'muted');
  await expect(page.locator('#guest-mute')).toHaveAttribute('aria-label', 'Microphone is muted');
  await page.getByRole('button', { name: 'Microphone is muted', exact: true }).click();
  await expect(page.locator('#guest-mute')).toHaveAttribute('data-mic', 'live');
  expect(await page.evaluate(() => {
    const local = window.__guestRooms[0].localParticipant;
    return { published: local.published.length, asks: window.__micAsks, enables: local.micEnables || 0 };
  })).toEqual({ published: 1, asks: 1, enables: 1 });
  expectNoSecretLeak();
});
