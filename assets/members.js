/* Members area (front of house).
 *
 * Public: the homepage, About, the contact links, the legal pages and the
 * demo and intake forms (the homepage's own calls to action). Every other
 * content page is for members: a visitor sees a "Members only" panel in its
 * place, and the navigation (assets/chrome.js) lists only the public pages.
 *
 * App pages that calls and shared links open directly (the guest seat, the
 * share screen, the conference room, listen, stream, voice, experience and
 * the /p/ workspaces) are never gated here: they carry their own access.
 *
 * A member is a visitor holding a valid pass. The pass is checked by the URL
 * in /data/members.json ("checkUrl"). Until that is set, sign-in answers that
 * it is not open yet. A good check stores ONLY a short-lived flag, a
 * first-party cookie holding its own end time (epoch ms, at most MAX_HOURS
 * ahead, Max-Age to match): never the pass itself. No server reads it.
 *
 * This is the look and the routing. The static host still serves each
 * page's HTML to anyone who asks for it; withholding member text from the
 * wire is the server-side members endpoint's job, not this file's.
 *
 * Loaded synchronously in <head>, so a locked page never paints its content.
 */
(function () {
  "use strict";

  var KEY = "sfdc24_member";
  var MAX_HOURS = 12;
  var CONFIG_URL = "/data/members.json";
  var CONTACT = "mailto:abdus@sfdc24.com?subject=SFDC24%20membership";
  var PUBLIC = ["/", "/about/", "/privacy/", "/terms/", "/demo/", "/intake/", "/members/", "/preview/"];
  var APP = ["/guest/", "/book/", "/present/", "/conference/", "/conferences/room/", "/listen/", "/stream/", "/voice/",
    "/experience/", "/p/"];

  function path() {
    var p = "/";
    try { p = String(location.pathname || "/"); } catch (e) { p = "/"; }
    p = p.replace(/\/index\.html$/, "/").replace(/\/{2,}/g, "/");
    if (!/\/$/.test(p) && !/\.[a-z0-9]+$/i.test(p)) p += "/";
    return p;
  }

  function access(p) {
    var root = document.documentElement;
    if (root && root.getAttribute("data-access") === "public") return "public";
    if (PUBLIC.indexOf(p) !== -1) return "public";
    for (var i = 0; i < APP.length; i++) {
      if (p.indexOf(APP[i]) === 0) return "app";
    }
    return "members";
  }

  function readFlag() {
    try {
      var m = String(document.cookie || "").match(/(?:^|;\s*)sfdc24_member=(\d{10,16})(?:;|$)/);
      var until = m ? Number(m[1]) : 0;
      if (until > Date.now()) return until;
    } catch (e) {}
    return 0;
  }

  function setCookie(value, seconds) {
    var secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = KEY + "=" + value + "; Max-Age=" + seconds + "; Path=/; SameSite=Lax" + secure;
  }

  function isMember() { return readFlag() > 0; }

  function writeFlag(expiresAtSeconds) {
    var cap = Date.now() + MAX_HOURS * 3600 * 1000;
    var until = cap;
    if (typeof expiresAtSeconds === "number" && isFinite(expiresAtSeconds)) {
      until = Math.min(cap, expiresAtSeconds * 1000);
    }
    if (!(until > Date.now())) return false;
    try {
      setCookie(String(Math.floor(until)), Math.max(1, Math.floor((until - Date.now()) / 1000)));
      return readFlag() > 0;
    } catch (e) {
      return false;
    }
  }

  function signOut() {
    try { setCookie("0", 0); } catch (e) {}
  }

  function config() {
    return fetch(CONFIG_URL, { cache: "no-store", credentials: "omit" }).then(function (res) {
      return res.ok ? res.json() : {};
    }).catch(function () { return {}; });
  }

  /* Resolves {ok: true} or {ok: false, message}. The pass leaves this page
     only in the check request's body. */
  function signIn(code) {
    code = String(code == null ? "" : code).trim();
    if (!code) return Promise.resolve({ ok: false, message: "Enter your pass." });
    return config().then(function (cfg) {
      var url = cfg && typeof cfg.checkUrl === "string" ? cfg.checkUrl : "";
      if (!/^https:\/\/[^\s/?#]+(\/[^\s?#]*)?$/.test(url)) {
        return { ok: false, message: "Member sign-in opens shortly. Write to us and we will set you up." };
      }
      return fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", "accept": "application/json" },
        body: JSON.stringify({ code: code }),
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        referrerPolicy: "no-referrer"
      }).then(function (res) {
        if (res.status === 429) return { ok: false, message: "Too many tries. Wait a few minutes." };
        if (!res.ok) return { ok: false, message: "That pass is not valid." };
        return res.json().then(function (body) {
          if (!body || body.member !== true) return { ok: false, message: "That pass is not valid." };
          if (!writeFlag(body.expires_at)) return { ok: false, message: "This browser could not keep you signed in." };
          return { ok: true };
        });
      }).catch(function () {
        return { ok: false, message: "We could not reach sign-in. Try again in a moment." };
      });
    });
  }

  window.SFDC24Members = { isMember: isMember, signIn: signIn, signOut: signOut, access: function () { return access(path()); } };

  var here = access(path());
  var member = isMember();
  var root = document.documentElement;
  root.classList.add(member ? "mo-member" : "mo-visitor");

  var css =
    /* No GitHub link on any page, for anyone. */
    'a[href*="github.com"],a[href*="githubusercontent.com"]{display:none!important}' +
    /* Member-only parts of public pages. */
    'html:not(.mo-member) [data-members]{display:none!important}' +
    'html.mo-locked body>:not(#mo-gate){display:none!important}' +
    '#mo-gate{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 16px;box-sizing:border-box;' +
    'background:#0B1B2B;color:#F4F7FB;font-family:"Segoe UI",system-ui,-apple-system,sans-serif}' +
    '#mo-gate .mo-card{width:100%;max-width:440px}' +
    '#mo-gate .mo-mark{display:inline-block;font-weight:800;letter-spacing:.08em;color:#F4F7FB;text-decoration:none;margin-bottom:28px}' +
    '#mo-gate .mo-kicker{margin:0 0 8px;font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#8FC7FF}' +
    '#mo-gate h1{margin:0 0 12px;font-size:32px;line-height:1.15}' +
    '#mo-gate p{font-size:17px;line-height:1.5;margin:0 0 20px;color:#D5DEE8}' +
    '#mo-gate label{display:block;font-size:15px;margin-bottom:8px;color:#F4F7FB}' +
    '#mo-gate .mo-row{display:flex;gap:8px}' +
    '#mo-gate input{flex:1;min-width:0;min-height:48px;padding:0 14px;font-size:17px;border-radius:10px;border:1px solid #4A6178;background:#12263A;color:#F4F7FB}' +
    '#mo-gate button{min-height:48px;padding:0 20px;font-size:17px;font-weight:600;border:0;border-radius:10px;background:#8FC7FF;color:#0B1B2B;cursor:pointer}' +
    '#mo-gate .mo-msg{min-height:24px;margin:12px 0 20px;font-size:15px;color:#FFD08A}' +
    '#mo-gate .mo-alt{font-size:15px}' +
    '#mo-gate .mo-alt a{color:#8FC7FF;margin-right:16px}';
  var style = document.createElement("style");
  style.id = "mo-style";
  style.textContent = css;
  (document.head || root).appendChild(style);

  if (here !== "members" || member) return;
  root.classList.add("mo-locked");

  function gate() {
    if (document.getElementById("mo-gate")) return;
    var box = document.createElement("div");
    box.id = "mo-gate";
    box.innerHTML =
      '<div class="mo-card">' +
      '<a class="mo-mark" href="/">SFDC24</a>' +
      '<p class="mo-kicker">Members</p>' +
      '<h1 id="mo-title">Members only</h1>' +
      '<p>This page is reserved for SFDC24 members. Enter your pass to continue.</p>' +
      '<form id="mo-form" autocomplete="off" novalidate>' +
      '<label for="mo-code">Your pass</label>' +
      '<div class="mo-row"><input id="mo-code" type="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="go">' +
      '<button type="submit">Continue</button></div>' +
      '</form>' +
      '<p class="mo-msg" id="mo-msg" role="status" aria-live="polite"></p>' +
      '<p class="mo-alt"><a href="/">Home</a><a href="/about/">About</a><a href="' + CONTACT + '">Request membership</a></p>' +
      '</div>';
    box.setAttribute("role", "region");
    box.setAttribute("aria-labelledby", "mo-title");
    document.body.insertBefore(box, document.body.firstChild);
    var form = box.querySelector("#mo-form");
    var input = box.querySelector("#mo-code");
    var msg = box.querySelector("#mo-msg");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      msg.textContent = "Checking your pass.";
      signIn(input.value).then(function (r) {
        if (r.ok) {
          input.value = "";
          location.reload();
          return;
        }
        msg.textContent = r.message;
      });
    });
  }

  if (document.body) gate();
  else document.addEventListener("DOMContentLoaded", gate, { once: true });
})();
