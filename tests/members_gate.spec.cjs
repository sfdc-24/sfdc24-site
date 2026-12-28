// Front of house (assets/members.js, assets/chrome.js): a visitor sees the
// public pages only; member pages show the "Members only" panel; app pages
// (the guest seat, the share screen) are never gated. playwright.config.cjs
// starts every other suite as a member; this file starts as a visitor.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

test.use({ storageState: { cookies: [], origins: [] } });

test.beforeEach(async ({ page }) => {
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://site.test') return route.abort();
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(root, '.' + rel);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json' };
    return route.fulfill({ body: fs.readFileSync(file), contentType: types[path.extname(file)] || 'text/plain' });
  });
});

const VISITOR_NAV = ['/about/', '/privacy/', '/terms/', '/members/', 'https://www.linkedin.com/in/salams', '/preview/?want=talk#apply'];

for (const page_ of ['/', '/about/', '/privacy/', '/terms/', '/members/', '/demo/', '/preview/']) {
  test(`a visitor reads ${page_} and its footer lists only the public pages`, async ({ page }) => {
    await page.goto('http://site.test' + page_);
    await expect(page.locator('#mo-gate')).toHaveCount(0);
    const nav = page.locator('footer.chrome-foot nav');
    await expect(nav.locator('a').first()).toBeVisible();
    expect(await nav.locator('a').evaluateAll(a => a.map(x => x.getAttribute('href')))).toEqual(VISITOR_NAV);
  });
}

// 2026-12-27: /intake/ was a second form. It is an alias now, and a visitor who opens it
// lands on the one request form (the list above reads /preview/ in its place).
test('a visitor who opens /intake/ lands on the request form', async ({ page }) => {
  await page.goto('http://site.test/intake/');
  await page.waitForURL('http://site.test/preview/#apply');
  await expect(page.locator('#mo-gate')).toHaveCount(0);
  await expect(page.locator('#apply #pv-form')).toBeVisible();
});

test('the homepage keeps its hero and hides the engine sections and the release strip from a visitor', async ({ page }) => {
  await page.goto('http://site.test/');
  await expect(page.locator('#quote')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Book a live demo' }).first()).toBeVisible();
  await expect(page.locator('#solve-it-today')).toBeVisible();
  for (const id of ['#system-architecture', '#agent-model', '#delivery-model', '#build-quality', '#fleet']) {
    await expect(page.locator(id)).toBeHidden();
  }
  await expect(page.locator('#next-release')).toHaveCount(0);
  await expect(page.locator('[data-release-clock="1"]')).toHaveCount(0);
});

for (const page_ of ['/method/', '/ops/', '/delivery/', '/agents/', '/releases/', '/history/', '/conferences/', '/projects/']) {
  test(`a visitor on ${page_} sees the Members only panel and none of the page`, async ({ page }) => {
    await page.goto('http://site.test' + page_);
    const gate = page.locator('#mo-gate');
    await expect(gate).toBeVisible();
    await expect(gate.getByRole('heading', { name: 'Members only' })).toBeVisible();
    await expect(gate.getByLabel('Your pass')).toBeVisible();
    await expect(page.locator('main').first()).toBeHidden();
    await expect(page.locator('footer.chrome-foot')).toBeHidden();
  });
}

test('sign-in that is not open yet says so and stores nothing', async ({ page }) => {
  await page.goto('http://site.test/method/');
  await page.getByLabel('Your pass').fill('ABCDE-FGHIJ');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('#mo-msg')).toHaveText(/Member sign-in opens shortly/);
  expect(await page.evaluate(() => JSON.stringify(localStorage) + document.cookie)).not.toContain('ABCDE');
  expect(await page.evaluate(() => document.cookie)).not.toContain('sfdc24_member');
});

test('a member flag opens the page; an expired one does not', async ({ page }) => {
  await page.goto('http://site.test/about/');
  await page.evaluate(() => document.cookie = 'sfdc24_member=' + (Date.now() + 3600e3) + '; Path=/');
  await page.goto('http://site.test/method/');
  await expect(page.locator('#mo-gate')).toHaveCount(0);
  await expect(page.locator('footer.chrome-foot nav a[href="/ops/"]')).toBeVisible();
  await page.evaluate(() => document.cookie = 'sfdc24_member=' + (Date.now() - 1000) + '; Path=/');
  await page.goto('http://site.test/method/');
  await expect(page.locator('#mo-gate')).toBeVisible();
});

test('no GitHub link is visible on any page, member or not', async ({ page }) => {
  for (const member of [false, true]) {
    if (member) {
      await page.evaluate(() => document.cookie = 'sfdc24_member=' + (Date.now() + 3600e3) + '; Path=/');
    }
    for (const page_ of ['/', '/method/', '/releases/', '/ops/']) {
      await page.goto('http://site.test' + page_);
      await page.waitForLoadState('load');
      const shown = await page.locator('a[href*="github.com"], a[href*="githubusercontent.com"]').evaluateAll(
        links => links.filter(a => a.getClientRects().length > 0).length);
      expect(shown, page_ + (member ? ' (member)' : '')).toBe(0);
    }
  }
});

test('the demo pass link still opens the guest welcome, with no gate', async ({ page }) => {
  await page.goto('http://site.test/guest/?demo=1#ABCDE-FGHIJ');
  await expect(page.locator('#mo-gate')).toHaveCount(0);
  await expect(page.locator('#guest-welcome')).toBeVisible();
  await expect(page.locator('#guest-join')).toBeVisible();
});

test('the share screen and the conference room are never gated', async ({ page }) => {
  for (const page_ of ['/present/', '/conference/', '/conferences/room/']) {
    await page.goto('http://site.test' + page_);
    await expect(page.locator('#mo-gate'), page_).toHaveCount(0);
  }
});
