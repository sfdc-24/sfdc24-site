const { defineConfig } = require("@playwright/test");

// The suites below test member pages, so every page starts as a member: the
// member cookie assets/members.js reads (a cookie is not tied to a port, so
// it covers the suites' local servers too). tests/members_gate.spec.cjs
// starts without it to test what a visitor sees.
const memberState = {
  cookies: ["site.test", "127.0.0.1", "localhost", "www.sfdc24.com"].map(domain => ({
    name: "sfdc24_member", value: "4102444800000", domain, path: "/", expires: 4102444800,
    httpOnly: false, secure: false, sameSite: "Lax"
  })),
  origins: []
};

module.exports = defineConfig({
  testDir: "./tests",
  // Only .spec.cjs files. tests/ also holds node:test suites
  // (site_positioning.cjs, homepage_recovery.cjs) and python ones; Playwright
  // must not try to run those.
  testMatch: /.*\.spec\.cjs$/,
  timeout: 15000,
  use: {
    browserName: "chromium",
    headless: true,
    storageState: memberState
  }
});
