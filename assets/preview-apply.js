/* /preview/: the guest pass application.
 *
 * The form posts one small JSON body to the guest desk, a web app whose address is written once in
 * /data/guest-desk.json (serviceUrl). The desk keeps the application in a private sheet and a person
 * reviews it. Nothing about the applicant is kept in this page, in the address bar or in storage.
 *
 * The body is sent as text/plain on purpose: that is a "simple" request, so the browser sends it
 * without a preflight, which the desk's host does not answer.
 *
 * Once the desk has accepted a request, the same details are also posted to Salesforce Web-to-Lead,
 * so the request is a Lead in the company's own Salesforce org (leadOrg in /data/guest-desk.json;
 * absent, nothing is sent). That post is never waited for: the desk's copy is the one a person reviews.
 */
(function () {
  "use strict";

  var form = document.getElementById("pv-form");
  if (!form) return;
  var message = document.getElementById("pv-msg");
  var button = document.getElementById("pv-send");
  var done = document.getElementById("pv-done");
  var opened = Date.now();
  var deskUrl = "";
  var leadOrg = "";
  var sending = false;
  var LEAD_URL = "https://webto.salesforce.com/servlet/servlet.WebToLead?encoding=UTF-8";

  var SAY = {
    closed: "Applications are not open yet. Please come back shortly.",
    email: "Please enter your company email address.",
    role: "Please tell us your role.",
    interest: "Please tell us a little more about your interest in AI: a sentence or two.",
    failed: "That did not go through. Please check your connection and try again.",
    wait: "Sending\u2026"
  };

  function say(text, kind) {
    message.textContent = text;
    message.className = "pv-msg" + (kind ? " " + kind : "");
    message.hidden = !text;
  }

  function value(name) {
    var field = form.elements[name];
    return field && typeof field.value === "string" ? field.value.trim() : "";
  }

  function busy(on) {
    sending = on;
    button.disabled = on || !deskUrl;
  }

  function deskAddress(text) {
    // Only an https address on Google's Apps Script host is ever used.
    try {
      var url = new URL(String(text || ""));
      if (url.protocol === "https:" && url.hostname === "script.google.com") return url.href;
    } catch (error) { /* not an address */ }
    return "";
  }

  function orgId(text) {
    // A Salesforce organization id, 15 or 18 characters. Anything else: no Lead is sent.
    return /^00D[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/.test(String(text || "")) ? String(text) : "";
  }

  function sendLead(body, wanted) {
    // After the desk's yes only, once (the form is hidden by then), and never for the hidden field a
    // person cannot fill. The form asks for no name or company: the address gives both.
    if (!leadOrg || body.website) return;
    try {
      var at = body.email.lastIndexOf("@");
      var fields = new URLSearchParams();
      fields.set("oid", leadOrg);
      fields.set("last_name", (body.email.slice(0, at) || body.email).slice(0, 80));
      fields.set("company", (body.email.slice(at + 1) || "Not given").slice(0, 255));
      fields.set("email", body.email);
      fields.set("title", body.role.slice(0, 128));
      fields.set("lead_source", "sfdc24.com");
      fields.set("description", ["Request: " + wanted, "Experience with AI: " + body.experience,
        "Interest in AI: " + body.interest, "Sent from: " + body.source + "/preview/"].join("\n"));
      fetch(LEAD_URL, {
        method: "POST",
        mode: "no-cors",
        body: fields,
        credentials: "omit",
        referrerPolicy: "no-referrer",
        keepalive: true
      }).catch(function () { /* the desk has the request */ });
    } catch (error) { /* the desk has the request */ }
  }

  fetch("/data/guest-desk.json", {cache: "no-store"})
    .then(function (response) { return response.ok ? response.json() : {}; })
    .then(function (data) {
      deskUrl = deskAddress(data && data.serviceUrl);
      leadOrg = orgId(data && data.leadOrg);
      if (!deskUrl) say(SAY.closed, "");
      busy(false);
    })
    .catch(function () {
      say(SAY.closed, "");
      busy(false);
    });
  button.disabled = true;

  // A link elsewhere on the site may ask for one choice: /preview/?want=talk#apply
  (function () {
    var asked = "";
    try { asked = new URLSearchParams(location.search).get("want") || ""; } catch (error) { asked = ""; }
    var choice = form.elements.want;
    if (!choice || !asked) return;
    for (var i = 0; i < choice.options.length; i++) {
      if (choice.options[i].value === asked) { choice.selectedIndex = i; return; }
    }
  })();

  function check() {
    var email = value("email");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return {field: "email", text: SAY.email};
    if (value("role").length < 2) return {field: "role", text: SAY.role};
    if (value("interest").length < 20) return {field: "interest", text: SAY.interest};
    return null;
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    if (sending) return;
    if (!deskUrl) { say(SAY.closed, ""); return; }
    var problem = check();
    if (problem) {
      say(problem.text, "bad");
      form.elements[problem.field].focus();
      return;
    }
    var level = value("level");
    var detail = value("experience");
    var body = {
      action: "apply",
      email: value("email"),
      role: value("role"),
      experience: detail ? level + ": " + detail : level,
      interest: value("interest"),
      want: value("want") || "preview",
      website: value("website"),
      elapsed_ms: Date.now() - opened,
      source: location.hostname
    };
    var choice = form.elements.want;
    var wanted = choice && choice.selectedIndex >= 0 ? choice.options[choice.selectedIndex].text : body.want;
    busy(true);
    say(SAY.wait, "");
    fetch(deskUrl, {
      method: "POST",
      headers: {"Content-Type": "text/plain;charset=utf-8"},
      body: JSON.stringify(body),
      redirect: "follow",
      credentials: "omit",
      referrerPolicy: "no-referrer"
    })
      .then(function (response) {
        if (!response.ok) throw new Error("desk");
        return response.json();
      })
      .then(function (answer) {
        busy(false);
        if (answer && answer.ok) {
          sendLead(body, wanted);
          form.hidden = true;
          say("", "");
          done.hidden = false;
          done.focus();
          return;
        }
        say((answer && typeof answer.error === "string" && answer.error) || SAY.failed, "bad");
      })
      .catch(function () {
        busy(false);
        say(SAY.failed, "bad");
      });
  });
})();
