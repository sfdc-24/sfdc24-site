// The first-party recovery contract for the homepage chat.
//
// WHY THIS FILE EXISTS
//   chatgpt-codex-desktop returned NO-GO on PR #10 with a defect Copilot had
//   also seen: at the 12-second slow state the page offered "Try again", but
//   `busy` was still true, so submit() returned at its own guard. The panel
//   vanished, the question came back, the spinner stayed, and nothing was
//   sent. The visitor's only way out silently did nothing.
//
//   Removing the guard would have been worse: a retry cannot cancel an
//   in-flight JSONP call, so reception() would run — and bill — twice for one
//   question.
//
//   A browser timeout also cannot prove the backend stopped. The contract below
//   therefore permits retry only after an explicit terminal server response,
//   never after a client-only timeout or script-load error.
//
// HOW IT RUNS
//   Zero dependencies, like tests/intake.cjs: the served index.html is read,
//   its inline script is executed in a vm with a hand-rolled DOM and a fake
//   clock, and the assertions are made against the real source. No jsdom, no
//   browser, no network. `node --test tests/homepage_recovery.cjs`.

const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const assert = require('node:assert/strict');
const { test } = require('node:test');

// Reviewers can point HOMEPAGE_HTML at an older candidate for an explicit
// negative control; CI and ordinary local runs always exercise ../index.html.
const homepagePath = process.env.HOMEPAGE_HTML
  ? path.resolve(process.env.HOMEPAGE_HTML)
  : path.join(__dirname, '../index.html');
const html = fs.readFileSync(homepagePath, 'utf8');

const inline = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
  .filter(([, attrs]) => !/\bsrc\s*=/i.test(attrs) && !/type\s*=\s*"application\/ld\+json"/i.test(attrs))
  .map(([, , body]) => body);

assert.ok(inline.length >= 1, 'the homepage must carry an inline chat script');
const script = inline[inline.length - 1];
assert.match(script, /function submit\(/, 'the last inline script must be the chat script');

// ---------------------------------------------------------------------------
// A DOM small enough to read and faithful enough to catch the bug.
// ---------------------------------------------------------------------------

function recognition(rec, segments, resultIndex = 0) {
  const results = segments.map(([text, final]) => {
    const row = [{ transcript: text }]; row.isFinal = final; return row;
  });
  rec.onresult({ results, resultIndex });
}

test('microphone needs explicit consent and waits 2.5 seconds after final speech', () => {
  const h = harness({ microphone: true });
  assert.equal(h.recognizers.length, 0);
  h.mic.click();
  const rec = h.recognizers[0];
  assert.equal(rec.continuous, true);
  recognition(rec, [['First phrase', true]]);
  h.tick(2400); assert.equal(h.requests.length, 0);
  recognition(rec, [['First phrase', true], ['and the rest', true]], 1);
  assert.equal(h.box.value, 'First phrase and the rest');
  h.tick(2499); assert.equal(h.requests.length, 0);
  h.tick(1); assert.equal(h.requests.length, 1);
  assert.equal(rec.aborted, true);
  h.tick(5000); assert.equal(h.requests.length, 1);
});

test('interim revisions accumulate without duplicate words or early submission', () => {
  const h = harness({ microphone: true }); h.mic.click();
  const rec = h.recognizers[0];
  recognition(rec, [['I need', true]]); h.tick(2000);
  recognition(rec, [['I need', true], ['auto', false]], 1); h.tick(5000);
  assert.equal(h.requests.length, 0);
  recognition(rec, [['I need', true], ['automation help', true]], 1);
  assert.equal(h.box.value, 'I need automation help');
  h.tick(2500); assert.equal(h.requests.length, 1);
});

test('speech resuming cancels the pending silence boundary', () => {
  const h = harness({ microphone: true }); h.mic.click();
  const rec = h.recognizers[0];
  recognition(rec, [['A question', true]]); h.tick(2000);
  rec.onspeechstart(); h.tick(5000); assert.equal(h.requests.length, 0);
  recognition(rec, [['A question', true], ['with more detail', true]], 1);
  h.tick(6000); assert.equal(h.requests.length, 0, 'a final segment is not the end of ongoing speech');
  rec.onspeechend(); h.tick(2500); assert.equal(h.requests.length, 1);
});

test('manual stop retains draft and ignores stale recognition callbacks', () => {
  const h = harness({ microphone: true }); h.mic.click();
  const rec = h.recognizers[0]; const late = rec.onresult;
  recognition(rec, [['Keep this draft', true]]);
  h.mic.click(); h.tick(5000);
  assert.equal(rec.aborted, true); assert.equal(h.requests.length, 0);
  h.mic.click();
  late({ results: [Object.assign([{ transcript: 'stale' }], { isFinal: true })], resultIndex: 0 });
  assert.equal(h.box.value, 'Keep this draft');
  recognition(h.recognizers[1], [['and continue', true]]);
  assert.equal(h.box.value, 'Keep this draft and continue');
});

test('typing or pressing Enter stops capture and prevents late duplicate sends', () => {
  const h = harness({ microphone: true }); h.mic.click();
  const rec = h.recognizers[0]; recognition(rec, [['Voice draft', true]]);
  h.ask('Typed replacement'); h.tick(5000);
  assert.equal(rec.aborted, true); assert.equal(h.requests.length, 1);
  h.mic.click(); assert.equal(h.recognizers.length, 1, 'no capture while an answer is pending');
  const second = harness({ microphone: true }); second.mic.click();
  recognition(second.recognizers[0], [['Send manually', false]]);
  second.box.handlers.keydown.forEach(fn => fn({ key: 'Enter', preventDefault() {} }));
  assert.equal(second.recognizers[0].aborted, true);
  assert.equal(second.requests.length, 1);
});

test('unexpected browser end and permission error retain draft without auto restart or send', () => {
  for (const error of [false, true]) {
    const h = harness({ microphone: true }); h.mic.click();
    const rec = h.recognizers[0]; recognition(rec, [['Unsent words', true]]);
    if(error) rec.onerror({ error: 'not-allowed' }); else rec.onend();
    h.tick(5000);
    assert.equal(h.requests.length, 0); assert.equal(h.recognizers.length, 1);
    assert.equal(h.box.value, 'Unsent words'); assert.equal(rec.aborted, true);
  }
});

function makeNode(tag) {
  const node = {
    tagName: String(tag || '').toLowerCase(),
    children: [],
    handlers: {},
    parentNode: null,
    className: '',
    id: '',
    textContent: '',
    hidden: false,
    disabled: false,
    value: '',
    scrollTop: 0,
    scrollHeight: 0,
    style: {},
    setAttribute() {},
    getAttribute() { return null; },
    focus() {},
    // Enough selector support for the page's own usage: it only ever asks for
    // a class (".chip"). Anything else should fail loudly rather than quietly
    // return nothing and let a test pass for the wrong reason.
    querySelectorAll(selector) {
      const m = /^\.([\w-]+)$/.exec(String(selector));
      if (!m) throw new Error(`harness does not implement selector ${selector}`);
      return descendants(this).filter((n) => String(n.className).split(/\s+/).includes(m[1]));
    },
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
    addEventListener(name, fn) { (this.handlers[name] = this.handlers[name] || []).push(fn); },
    removeEventListener() {},
    get childNodes() { return this.children; },
    get firstChild() { return this.children[0] || null; },
    appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
    removeChild(child) {
      const i = this.children.indexOf(child);
      if (i >= 0) this.children.splice(i, 1);
      child.parentNode = null;
      return child;
    },
    click() {
      if (this.disabled) return;
      (this.handlers.click || []).forEach((fn) => fn({ preventDefault() {} }));
    },
  };
  return node;
}

function descendants(node, out = []) {
  for (const c of node.children) { out.push(c); descendants(c, out); }
  return out;
}

function harness(options = {}) {
  const clock = { now: 0, timers: new Map(), next: 1 };
  const requests = [];          // every JSONP script the page actually injected
  const named = new Map();      // id -> node

  for (const id of ['tape', 'box', 'send', 'mic', 'state', 'chips', 'cliout']) {
    const n = makeNode('div'); n.id = id; named.set(id, n);
  }
  named.get('box').value = '';

  const head = makeNode('head');
  const win = { __SFDC_VARIANT: 'b' };
  const recognizers = [];
  if (options.microphone) {
    win.SpeechRecognition = class {
      constructor() { this.aborted = false; recognizers.push(this); }
      start() { if (this.onstart) this.onstart(); }
      abort() { this.aborted = true; if (this.onend) this.onend(); }
    };
  }

  const document = {
    head,
    readyState: 'loading',
    _listeners: {},
    // The page registers its triage boot line, and a held question, on
    // DOMContentLoaded. The fake document used to omit this, so every recovery
    // test died in addEventListener or skipped the real startup path.
    addEventListener(type, fn, options) {
      if (typeof fn !== 'function') return;
      const once = !!(options && options.once);
      (this._listeners[type] = this._listeners[type] || []).push({ fn, once });
    },
    removeEventListener(type, fn) {
      const live = this._listeners[type] || [];
      const i = live.findIndex((entry) => entry.fn === fn);
      if (i >= 0) live.splice(i, 1);
    },
    listenerCount(type) {
      return (this._listeners[type] || []).length;
    },
    dispatchEvent(event) {
      const type = event && event.type;
      if (type === 'DOMContentLoaded') this.readyState = 'interactive';
      const list = (this._listeners[type] || []).slice();
      for (const entry of list) {
        if (entry.once) {
          const live = this._listeners[type] || [];
          const at = live.indexOf(entry);
          if (at >= 0) live.splice(at, 1);
        }
        entry.fn.call(this, event);
      }
      return true;
    },
    createTextNode(text) {
      const n = makeNode('#text');
      n.textContent = String(text);
      return n;
    },
    getElementById(id) {
      if (named.has(id)) return named.get(id);
      // "recovery" is created at runtime; find it wherever it was appended.
      const hit = descendants(named.get('tape')).find((n) => n.id === id);
      return hit || null;
    },
    createElement(tag) {
      const n = makeNode(tag);
      if (n.tagName === 'script') {
        let src = '';
        Object.defineProperty(n, 'src', {
          get: () => src,
          set(v) {
            src = v;
            // The page assigns .src and then appends to head; record on append
            // so we count only scripts that were actually issued.
          },
        });
      }
      return n;
    },
  };

  head.appendChild = function (child) {
    child.parentNode = this;
    this.children.push(child);
    if (child.tagName === 'script' && child.src) {
      const cb = new URLSearchParams(child.src.split('?')[1] || '').get('cb');
      requests.push({ src: child.src, cb, node: child });
    }
    return child;
  };

  const sandbox = {
    document,
    window: win,
    localStorage: {
      store: {},
      getItem(k) { return Object.prototype.hasOwnProperty.call(this.store, k) ? this.store[k] : null; },
      setItem(k, v) { this.store[k] = String(v); },
    },
    URL,
    URLSearchParams,
    Date,
    Math,
    console,
    setTimeout(fn, ms) {
      const id = clock.next++;
      clock.timers.set(id, { fn, at: clock.now + (ms || 0) });
      return id;
    },
    clearTimeout(id) { clock.timers.delete(id); },

    // The waiting state rotates a line every few seconds while an answer is in
    // flight, so the page now uses setInterval. The sandbox did not define it
    // and every recovery test died on ReferenceError — the harness could not
    // express what the page does, which is the failure this file already
    // documents elsewhere.
    //
    // tick() DELETES a timer before firing it, so an interval must re-arm
    // itself inside its own callback or it would fire exactly once. Re-arming
    // under the same id keeps clearInterval(id) working, and the guard at
    // `timer storm` bounds it: a 2.6s rotation across a 45s tick is ~17 fires.
    setInterval(fn, ms) {
      const id = clock.next++;
      const every = ms || 0;
      const arm = (at) => clock.timers.set(id, {
        at,
        fn() { arm(clock.now + every); fn(); },
      });
      arm(clock.now + every);
      return id;
    },
    clearInterval(id) { clock.timers.delete(id); },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  // The script says `window[cb] = ...`, so callbacks land on the window object.
  // readyState stays "loading" through eval, which is when the real page
  // registers DOMContentLoaded. Dispatch then, unless a test is holding the
  // startup event open to watch that path.
  vm.runInContext(script, sandbox);
  function dispatch() {
    document.dispatchEvent({ type: 'DOMContentLoaded' });
  }
  if (!options.holdStartup) dispatch();

  function tick(ms) {
    const target = clock.now + ms;
    let guard = 0;
    for (;;) {
      let due = null, dueId = null;
      for (const [id, t] of clock.timers) {
        if (t.at <= target && (due === null || t.at < due.at)) { due = t; dueId = id; }
      }
      if (!due) break;
      if (++guard > 1000) throw new Error('timer storm');
      clock.now = due.at;
      clock.timers.delete(dueId);
      due.fn();
    }
    clock.now = target;
  }

  return {
    tick,
    dispatch,
    document,
    requests,
    recognizers,
    mic: named.get('mic'),
    win,
    box: named.get('box'),
    state: named.get('state'),
    tape: named.get('tape'),
    recovery: () => descendants(named.get('tape')).find((n) => n.id === 'recovery') || null,
    ask(text) {
      const box = named.get('box');
      box.value = text;
      (box.handlers.input || []).forEach((fn) => fn({}));
      // ENTER, NOT A BUTTON CLICK. The Send button was removed from the page on
      // 2026-09-17 ("hitting enter should send the text; saves a button Send").
      //
      // This harness BUILDS a stub node for #send regardless of what the markup
      // contains, so the old `send.click()` would have gone on passing against a
      // button that no longer exists anywhere - green, and proving nothing. That
      // is the exact failure this file was written to prevent, so the driver
      // follows the real user path instead.
      const enter = (box.handlers.keydown || [])
        .map((fn) => () => fn({ key: 'Enter', preventDefault() {} }));
      assert.ok(enter.length, 'the composer must send on Enter — it is the only send path now');
      enter.forEach((fire) => fire());
    },
    reply(cb, res) {
      const fn = win[cb];
      assert.equal(typeof fn, 'function', `callback ${cb} must still be registered`);
      fn(res);
    },
    fail(cb) {
      const request = requests.find((r) => r.cb === cb);
      assert.ok(request, `request ${cb} must exist`);
      assert.equal(typeof request.node.onerror, 'function', `request ${cb} must have an error handler`);
      request.node.onerror();
    },
    callbackAlive(cb) { return typeof win[cb] === 'function'; },
    cliText() {
      return descendants(named.get('cliout')).map((n) => n.textContent).join(' ');
    },
  };
}

// ---------------------------------------------------------------------------
// The contract
// ---------------------------------------------------------------------------

test('12s: the slow panel offers email only, never a retry that cannot fire', () => {
  const h = harness();
  h.ask('what does stage duration actually measure');
  assert.equal(h.requests.length, 1, 'asking issues exactly one request');

  h.tick(12000);

  const panel = h.recovery();
  assert.ok(panel, 'the 12s state must show a way out');

  const buttons = descendants(panel).filter((n) => n.tagName === 'button');
  assert.equal(buttons.length, 0,
    'no button at 12s: busy is still true, so a retry would clear the panel and do nothing');

  const mail = descendants(panel).find((n) => n.tagName === 'a');
  assert.ok(mail && String(mail.href) === '/preview/?want=talk#apply',
    'the 12s state must still offer the contact form exit');

  assert.equal(h.requests.length, 1, 'showing the slow panel must not issue a second request');
});

test('12s: a late reply still arrives and clears the panel', () => {
  const h = harness();
  h.ask('eleven flows on Opportunity, where do I start');
  const first = h.requests[0].cb;

  h.tick(12000);
  assert.ok(h.recovery(), 'panel is up');

  h.reply(first, { ok: true, reply: 'Start with what breaks if you switch one off.' });

  assert.equal(h.recovery(), null, 'a late reply clears the recovery panel');
  assert.equal(h.requests.length, 1, 'the late reply does not cause a retry');
  const said = descendants(h.tape).map((n) => n.textContent).join(' ');
  assert.match(said, /breaks if you switch one off/, 'the late answer is displayed, not discarded');
});

test('45s: an unknown outcome offers email only and never sends twice', () => {
  const h = harness();
  h.ask('can you look at our lead routing');
  assert.equal(h.requests.length, 1);
  const first = h.requests[0].cb;

  h.tick(45000);

  const panel = h.recovery();
  assert.ok(panel, 'the unknown-outcome state must show a way out');
  const buttons = descendants(panel).filter((n) => n.tagName === 'button');
  assert.equal(buttons.length, 0,
    'a client timeout cannot prove backend termination, so it must not expose retry');
  const mail = descendants(panel).find((n) => n.tagName === 'a');
  assert.ok(mail && String(mail.href) === '/preview/?want=talk#apply',
    'an unknown outcome must retain the contact form exit');
  assert.equal(h.callbackAlive(first), true,
    'the original callback stays alive so a genuinely slow answer can still arrive');

  h.ask('can you look at our lead routing');
  assert.equal(h.requests.length, 1,
    'the chat remains busy and will not issue a duplicate while outcome is unknown');
});

test('45s: the original answer can still arrive after the uncertainty notice', () => {
  const h = harness();
  h.ask('what is our omnistudio situation');
  const first = h.requests[0].cb;

  h.tick(45000);
  assert.equal(h.callbackAlive(first), true);
  h.reply(first, { ok: true, reply: 'The original request finished safely.' });

  assert.equal(h.recovery(), null, 'a confirmed late result clears the uncertainty panel');
  assert.equal(h.requests.length, 1, 'the late result never creates another request');
  const said = descendants(h.tape).map((n) => n.textContent).join(' ');
  assert.match(said, /original request finished safely/i);
});

test('an explicit terminal server failure may offer one real retry', () => {
  const h = harness();
  h.ask('which flow should I inspect');
  const first = h.requests[0].cb;

  h.reply(first, { ok: false, error: 'provider unavailable' });

  const panel = h.recovery();
  assert.ok(panel, 'a terminal server failure shows recovery');
  const buttons = descendants(panel).filter((n) => n.tagName === 'button');
  assert.equal(buttons.length, 1,
    'retry is allowed only because the server returned a terminal response');
  buttons[0].click();
  assert.equal(h.requests.length, 2, 'one click issues exactly one new request');
  assert.notEqual(h.requests[0].cb, h.requests[1].cb, 'the retry uses a fresh callback');
});

test('a script-load error is also unknown and cannot enable a duplicate', () => {
  const h = harness();
  h.ask('show me our assignment rules');
  const first = h.requests[0].cb;

  h.fail(first);

  const panel = h.recovery();
  assert.ok(panel, 'a transport error must show the email recovery path');
  assert.equal(descendants(panel).filter((n) => n.tagName === 'button').length, 0,
    'transport failure does not prove the backend stopped and must not expose retry');
  assert.equal(h.callbackAlive(first), false, 'a failed script load is cleaned up');
  h.ask('show me our assignment rules');
  assert.equal(h.requests.length, 1, 'the busy guard prevents a duplicate after transport uncertainty');
});

test('a transport error after 45s withdraws the promise that waiting can still help', () => {
  const h = harness();
  h.ask('explain our entitlement checks');
  const first = h.requests[0].cb;

  h.tick(45000);
  let copy = descendants(h.recovery()).map((n) => n.textContent).join(' ');
  assert.match(copy, /keep waiting/i,
    'while the callback is alive, the visitor may still wait for the original answer');
  assert.equal(h.callbackAlive(first), true);

  h.fail(first);

  const panel = h.recovery();
  copy = descendants(panel).map((n) => n.textContent).join(' ');
  assert.equal(h.callbackAlive(first), false, 'the failed transport removes the callback');
  assert.doesNotMatch(copy, /keep waiting/i,
    'the page must not promise an answer after it can no longer receive one');
  assert.match(copy, /can no longer receive the original answer/i);
  assert.equal(descendants(panel).filter((n) => n.tagName === 'button').length, 0,
    'the original backend outcome is still unknown, so retry remains forbidden');
  assert.ok(descendants(panel).find((n) => n.tagName === 'a' && String(n.href) === '/preview/?want=talk#apply'),
    'the contact form remains the honest recovery path');
  h.ask('explain our entitlement checks');
  assert.equal(h.requests.length, 1, 'the transition never issues a second request');
});

test('DOMContentLoaded delivers the triage boot line on the real startup path', () => {
  const h = harness({ holdStartup: true });
  assert.equal(h.document.readyState, 'loading');
  assert.ok(h.document.listenerCount('DOMContentLoaded') >= 2,
    'startup must register on DOMContentLoaded while the document is still loading');
  assert.match(h.cliText(), /boot — sfdc24 homepage/);
  assert.doesNotMatch(h.cliText(), /python triage/,
    'the rule count is not known until the deferred script has run');
  h.dispatch();
  assert.equal(h.document.readyState, 'interactive');
  assert.match(h.cliText(), /python triage — not loaded/);
});

test('Enter before triage is ready does not call out, then a local rule answers here', () => {
  const h = harness({ holdStartup: true });
  h.ask('hello');
  assert.equal(h.requests.length, 0, 'the model is not called while triage.js is still outstanding');
  const saidEarly = descendants(h.tape).map((n) => n.textContent).join('\n');
  assert.match(saidEarly, /hello/, 'the question is shown immediately');
  h.win.__TRIAGE = {
    ask() { return { id: 'greeting', answer: 'Hi. What can we help you with?' }; },
    stamp(t) { return 'Today is TEST. ' + t; },
  };
  h.tick(16);
  assert.equal(h.requests.length, 0, 'a local greeting stays on the page');
  const said = descendants(h.tape).map((n) => n.textContent).join('\n');
  assert.match(said, /Hi\. What can we help you with/);
});

test('Enter before triage is ready is stamped once triage arrives', () => {
  const h = harness({ holdStartup: true });
  h.ask('please review this apex trigger');
  assert.equal(h.requests.length, 0);
  h.win.__TRIAGE = {
    ask() { return { id: 'route', answer: '', routeTo: 'claude' }; },
    stamp(t) { return 'Today is TEST. ' + t; },
  };
  h.dispatch();
  assert.equal(h.requests.length, 1, 'a question with no local answer still goes out, after triage');
  const src = decodeURIComponent(h.requests[0].src);
  assert.match(src, /Today is TEST\. please review this apex trigger/);
});

test('the page works with no JavaScript at all', () => {
  const noscript = html.match(/<noscript>([\s\S]*?)<\/noscript>/i);
  assert.ok(noscript, 'the homepage must carry a noscript fallback');
  assert.match(noscript[1], /abdus@sfdc24\.com/,
    'with scripting off, the only way to reach a human must still be on the page');
});
