/* /book/: an approved guest books research preview sessions with Rigel.
 *
 * The pass code arrives in location.hash (a fragment is not sent to a server and is not in a
 * referrer) or is typed in. It is kept in memory only: never in storage, never on a query string.
 *
 * One route does everything: POST JSON to <serviceUrl>/api/guest/book, where serviceUrl is the
 * https origin in /data/guest-join.json.
 *   {code}                 -> 200 {slots:[{start,label}], yours:[{start,label}], tz}
 *                             200 {notice, slots:[], yours} when every session left is booked
 *   {code, start, email}   -> 200 {booked:true, start, label}
 *                             400 {error, slots, yours} when that time has just gone
 *                             409 {error, yours}        when no session is left to book
 *   403 {error} the pass is not valid; 429 {error} too many tries; 503 {error} try again.
 * The calendar invite is an extra, the booked time is what the guest came for: when a booking that
 * carries the email is answered 503, the same time is asked for once more without the email, and
 * the page then says plainly that no invite was sent.
 * Every time on this page is Toronto's clock, whatever the visitor's own zone.
 */
(function () {
  "use strict";

  var ZONE = "America/Toronto";
  var BOOK_PATH = "/api/guest/book";
  // Booking opens, and the first sessions run, on January 2, 2027: 00:00 in Toronto (EST, UTC-5).
  // Before then this page shows a pass its opening day and offers no time.
  var FIRST_DAY = Date.UTC(2027, 0, 2, 5, 0, 0) / 1000;

  var SAY = {
    loading: "Opening your pass\u2026",
    config: "This page could not start. Please try again in a few minutes.",
    network: "That did not go through. Please check your connection and try again.",
    code: "Please enter the pass code from your approval email.",
    email: "Please enter the email address the calendar invite should go to.",
    none: "There is no open time in the next week. Please look again tomorrow morning.",
    early: "Booking opens on Saturday, January 2, 2027. Your pass is ready: come back to this page then to pick your times.",
    booking: "Booking\u2026"
  };

  function el(id) { return document.getElementById(id); }
  var message = el("bk-msg");
  var enterBox = el("bk-enter");
  var enterForm = el("bk-enter-form");
  var codeField = el("bk-code");
  var yoursBox = el("bk-yours-box");
  var yoursList = el("bk-yours");
  var pickBox = el("bk-pick");
  var daysBox = el("bk-days");
  var timesBox = el("bk-times");
  var confirmForm = el("bk-confirm");
  var chosenLine = el("bk-chosen");
  var emailField = el("bk-email");
  var goButton = el("bk-go");
  if (!message || !enterForm || !pickBox) return;

  var endpoint = "";
  var code = "";
  var slots = [];
  var chosen = null;
  var openDay = "";
  var working = false;

  function say(text, kind) {
    message.textContent = text || "";
    message.className = "pv-msg" + (kind ? " " + kind : "");
    message.hidden = !text;
  }

  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  function hashCode() {
    var raw = "";
    try { raw = String(location.hash || ""); } catch (error) { return ""; }
    if (raw.charAt(0) === "#") raw = raw.slice(1);
    if (!raw) return "";
    try { raw = decodeURIComponent(raw.replace(/\+/g, "%2B")); } catch (error) { /* keep it as typed */ }
    return String(raw).replace(/\s+/g, "");
  }

  function format(options) {
    options.timeZone = ZONE;
    return new Intl.DateTimeFormat("en-US", options);
  }
  var dayKey = format({year: "numeric", month: "2-digit", day: "2-digit"});
  var dayName = format({weekday: "short"});
  var dayDate = format({month: "short", day: "numeric"});
  var clockTime = format({hour: "numeric", minute: "2-digit"});

  function loadConfig() {
    return fetch("/data/guest-join.json", {cache: "no-store", credentials: "omit"}).then(function (response) {
      if (!response.ok) throw new Error("config");
      return response.json();
    }).then(function (data) {
      var parsed = new URL(data && typeof data.serviceUrl === "string" ? data.serviceUrl.trim() : "");
      if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new Error("config");
      if (parsed.search || parsed.hash) throw new Error("config");
      if (parsed.pathname !== "/" && parsed.pathname !== "") throw new Error("config");
      return parsed.origin + BOOK_PATH;
    });
  }

  function ask(body) {
    return fetch(endpoint, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify(body),
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer"
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        return {status: response.status, data: data && typeof data === "object" ? data : {}};
      });
    });
  }

  function list(value) {
    var out = [];
    if (!Array.isArray(value)) return out;
    value.forEach(function (item) {
      if (item && typeof item.start === "number" && isFinite(item.start) && typeof item.label === "string") {
        out.push({start: item.start, label: item.label});
      }
    });
    return out;
  }

  function showEnter(text) {
    code = "";
    yoursBox.hidden = true;
    pickBox.hidden = true;
    enterBox.hidden = false;
    say(text || "", text ? "bad" : "");
    codeField.focus();
  }

  function joinLink() {
    return "/guest/?demo=1#" + encodeURIComponent(code);
  }

  function drawYours(yours) {
    clear(yoursList);
    yours.forEach(function (item) {
      var row = document.createElement("li");
      var when = document.createElement("span");
      when.textContent = item.label;
      var link = document.createElement("a");
      link.href = joinLink();
      link.textContent = "Join link";
      row.appendChild(when);
      row.appendChild(link);
      yoursList.appendChild(row);
    });
    yoursBox.hidden = yours.length === 0;
  }

  function drawTimes() {
    clear(timesBox);
    chosen = null;
    confirmForm.hidden = true;
    slots.forEach(function (slot) {
      if (dayKey.format(new Date(slot.start * 1000)) !== openDay) return;
      var button = document.createElement("button");
      button.type = "button";
      button.className = "bk-time";
      button.setAttribute("aria-pressed", "false");
      button.textContent = clockTime.format(new Date(slot.start * 1000));
      button.addEventListener("click", function () {
        Array.prototype.forEach.call(timesBox.children, function (other) {
          other.setAttribute("aria-pressed", other === button ? "true" : "false");
        });
        chosen = slot;
        chosenLine.textContent = slot.label;
        confirmForm.hidden = false;
        if (!emailField.value) emailField.focus();
      });
      timesBox.appendChild(button);
    });
  }

  function drawDays() {
    clear(daysBox);
    var seen = {};
    var keys = [];
    slots.forEach(function (slot) {
      var key = dayKey.format(new Date(slot.start * 1000));
      if (!seen[key]) { seen[key] = slot; keys.push(key); }
    });
    if (keys.indexOf(openDay) < 0) openDay = keys[0] || "";
    keys.forEach(function (key) {
      var first = new Date(seen[key].start * 1000);
      var button = document.createElement("button");
      button.type = "button";
      button.className = "bk-day";
      button.setAttribute("aria-pressed", key === openDay ? "true" : "false");
      button.appendChild(document.createTextNode(dayName.format(first)));
      var small = document.createElement("small");
      small.textContent = dayDate.format(first);
      button.appendChild(small);
      button.addEventListener("click", function () {
        openDay = key;
        drawDays();
      });
      daysBox.appendChild(button);
    });
    drawTimes();
  }

  function draw(data, kept) {
    var offered = list(data.slots);
    slots = offered.filter(function (slot) { return slot.start >= FIRST_DAY; });
    drawYours(list(data.yours));
    enterBox.hidden = true;
    var notice = typeof data.notice === "string" ? data.notice : "";
    if (notice) {
      pickBox.hidden = true;
      if (!kept) say(notice, "");
      return;
    }
    if (Date.now() / 1000 < FIRST_DAY) {
      pickBox.hidden = true;
      if (!kept) say(SAY.early, "good");
      return;
    }
    if (!slots.length) {
      pickBox.hidden = true;
      if (!kept) say(SAY.none, "");
      return;
    }
    pickBox.hidden = false;
    if (!kept) say("", "");
    drawDays();
  }

  function refused(answer) {
    return (typeof answer.data.error === "string" && answer.data.error) || SAY.network;
  }

  function open(kept) {
    if (working) return;
    working = true;
    if (!kept) say(SAY.loading, "");
    ask({code: code}).then(function (answer) {
      working = false;
      if (answer.status === 200) { draw(answer.data, kept); return; }
      if (answer.status === 403) { showEnter(refused(answer)); return; }
      say(refused(answer), "bad");
    }).catch(function () {
      working = false;
      say(SAY.network, "bad");
    });
  }

  enterForm.addEventListener("submit", function (event) {
    event.preventDefault();
    var typed = String(codeField.value || "").replace(/\s+/g, "");
    if (!typed) { say(SAY.code, "bad"); codeField.focus(); return; }
    if (!endpoint) { say(SAY.config, "bad"); return; }
    code = typed;
    codeField.value = "";
    open(false);
  });

  confirmForm.addEventListener("submit", function (event) {
    event.preventDefault();
    if (working || !chosen) return;
    var email = String(emailField.value || "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      say(SAY.email, "bad");
      emailField.focus();
      return;
    }
    var slot = chosen;
    working = true;
    goButton.disabled = true;
    say(SAY.booking, "");
    var invited = true;
    ask({code: code, start: slot.start, email: email}).then(function (answer) {
      if (answer.status !== 503) return answer;
      invited = false;
      return ask({code: code, start: slot.start});
    }).then(function (answer) {
      working = false;
      goButton.disabled = false;
      if (answer.status === 200 && answer.data.booked) {
        say("Booked: " + (typeof answer.data.label === "string" ? answer.data.label : slot.label) + ". " +
            (invited ? "A calendar invite with your Join link is on its way to " + email + "."
                     : "Your time is saved. No calendar invite could be sent, so please note the time. Your Join link is below."),
            "good");
        message.scrollIntoView({block: "center"});
        open(true);
        return;
      }
      if (answer.status === 403) { showEnter(refused(answer)); return; }
      say(refused(answer), "bad");
      message.scrollIntoView({block: "center"});
      if (Array.isArray(answer.data.slots) || Array.isArray(answer.data.yours)) draw(answer.data, true);
    }).catch(function () {
      working = false;
      goButton.disabled = false;
      say(SAY.network, "bad");
    });
  });

  loadConfig().then(function (address) {
    endpoint = address;
    code = hashCode();
    if (code) open(false); else showEnter("");
  }).catch(function () {
    say(SAY.config, "bad");
  });

  window.addEventListener("hashchange", function () {
    var next = hashCode();
    if (next && next !== code && endpoint) { code = next; open(false); }
  });
})();
