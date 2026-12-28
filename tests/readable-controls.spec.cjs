// Controls a visitor must read, and regions a keyboard user must scroll.
// Found on 2026-09-24 with axe on www: the intake "Submit request" label was
// #04120C on the ink button (1.08:1) - the site accent became ink and the old
// near-black text stayed (the same bug /voice/ fixed on 2026-09-18) - and the
// intake payload preview and the Method speed log scrolled but could not be
// reached by keyboard. The intake form itself retired on 2026-12-27.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

test.beforeEach(async ({ page }) => {
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://site.test') return route.abort();
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(root, '.' + rel);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json' };
    return route.fulfill({ body: fs.readFileSync(file), contentType: types[path.extname(file)] || 'application/octet-stream' });
  });
});

// WCAG contrast of an element's text against the first opaque background
// behind it, as the browser computed them.
async function contrast(locator) {
  return locator.evaluate((el) => {
    const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number);
    const lum = ([r, g, b]) => {
      const c = [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const fg = rgb(getComputedStyle(el).color);
    let node = el, bg = null;
    while (node && !bg) {
      const c = rgb(getComputedStyle(node).backgroundColor);
      if (c.length >= 3 && (c.length === 3 || c[3] > 0.95)) bg = c;
      node = node.parentElement;
    }
    bg = bg || [255, 255, 255];
    // Opacity on the element or any ancestor blends the text into what is behind it.
    let alpha = 1;
    for (let n = el; n; n = n.parentElement) alpha *= Number(getComputedStyle(n).opacity);
    const shown = fg.slice(0, 3).map((v, i) => alpha * v + (1 - alpha) * bg[i]);
    const [a, b] = [lum(shown), lum(bg)].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
  });
}

// 2026-12-27: /intake/ is now an alias for the request form on /preview/ (tests/intake.cjs), so the
// intake Submit label, its step numbers, its payload preview and its endpoint label no longer ship.
// The control a visitor must read is the one form's Send button, checked here in both states.
test('the request form Send label is readable, enabled or not', async ({ page }) => {
  await page.goto('http://site.test/preview/#apply');
  const send = page.locator('#pv-send');
  await expect(send).toBeVisible();
  for (const disabled of [true, false]) {
    await send.evaluate((el, off) => { el.disabled = off; }, disabled);
    await page.waitForTimeout(250);
    expect(await contrast(send), `Send label contrast, disabled=${disabled}`).toBeGreaterThanOrEqual(4.5);
  }
});

test('the intake alias shows no control of its own before it hands over', async ({ page }) => {
  const html = fs.readFileSync(path.join(root, 'intake', 'index.html'), 'utf8');
  expect(html).not.toMatch(/<(?:form|input|textarea|select|button)\b/i);
  await page.goto('http://site.test/intake/');
  await page.waitForURL('http://site.test/preview/#apply');
  await expect(page.locator('#apply #pv-form')).toBeVisible();
});

test('the Method speed log can be reached and scrolled by keyboard', async ({ page }) => {
  await page.goto('http://site.test/method/');
  const log = page.locator('.speed-log');
  await expect(log).toBeAttached({ timeout: 10000 });
  await expect(log).toHaveAttribute('tabindex', '0');
  await expect(log).toHaveAttribute('aria-label', /log/i);
});

test('the Method speed log stays inside a phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // The speed log sits in the folded #lab-notes; /speed/ and its links open it by hash.
  await page.goto('http://site.test/method/#speed');
  const log = page.locator('.speed-log');
  await expect(log.locator('tbody tr').first()).toBeVisible({ timeout: 10000 });
  const fit = await log.evaluate((el) => {
    const table = el.querySelector('table');
    return {
      log: el.clientWidth,
      table: table ? table.getBoundingClientRect().width : 0,
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth
    };
  });
  expect(fit.page, 'the page itself does not scroll sideways').toBeLessThanOrEqual(1);
  expect(fit.table, 'the log table stays in its scroller').toBeLessThanOrEqual(fit.log + 1);
});

// The homepage path figure was removed on 2026-10-23 (owner: no decoration
// that shows no real data), so its motion test went with it.

// /org/ names each agent in its own colour. axe on www: Codex's amber was
// 3.72:1 and grok's grey 3.22:1 on white. Every agent colour must read.
test('every agent name on /org/ is readable', async ({ page }) => {
  await page.goto('http://site.test/org/');
  // Lines land one every 480ms and fade in; measure once all have arrived.
  await expect(page.locator('.say.off')).toHaveCount(1, { timeout: 10000 });
  await page.waitForTimeout(700);
  // Render one label per agent colour, whether or not the snapshot has a
  // line from that agent today.
  const labels = await page.evaluate(() => {
    const host = document.querySelector('.say');
    return ['claude', 'codex', 'foundry', 'gemini', 'grok'].map((name) => {
      const el = document.createElement('span');
      el.className = 'who ' + name;
      el.textContent = name;
      host.appendChild(el);
      return name;
    });
  });
  for (const name of labels) {
    const el = page.locator('.say .who.' + name).last();
    expect(await contrast(el), name + ' label contrast').toBeGreaterThanOrEqual(4.5);
  }
});

// Codex review of #174: the real grok line is an "off" row, which faded to
// .55 under reduced motion (2.19:1). Measure every rendered line as shown,
// with ancestor opacity, in both motion settings.
for (const motion of ['reduce', 'no-preference']) {
  test(`every rendered agent line on /org/ reads, off rows too (motion: ${motion})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await page.goto('http://site.test/org/');
    // Lines land one every 480ms and fade in; the off row is the last to land.
    await expect(page.locator('.say.off'), 'an off row to measure').toHaveCount(1, { timeout: 10000 });
    await page.waitForTimeout(700);
    const count = await page.locator('.say').count();
    for (let i = 0; i < count; i++) {
      const row = page.locator('.say').nth(i);
      for (const part of ['.who', 'p']) {
        const el = row.locator(part).first();
        if (!(await el.count())) continue;
        expect(await contrast(el), `row ${i} ${part} (${await row.getAttribute('class')})`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
}
