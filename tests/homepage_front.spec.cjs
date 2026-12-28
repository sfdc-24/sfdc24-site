// The homepage a visitor sees (owner, 2026-12-27: a professional touch, and no
// control that opens an email program). One header row with a short nav, one
// primary button in the hero, the status and data detail on /about/#today, and
// one closing block. Rendered as a visitor: playwright.config.cjs starts every
// other suite as a member, and this file starts without the member flag.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

test.use({ storageState: { cookies: [], origins: [] }, timezoneId: 'America/Toronto' });

const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.mp4': 'video/mp4' };

test.beforeEach(async ({ page }) => {
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://site.test') return route.abort();
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(root, '.' + rel);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ body: fs.readFileSync(file), contentType: TYPES[path.extname(file)] || 'text/plain' });
  });
});

const shown = locator => locator.evaluateAll(list => list.filter(el => {
  const style = getComputedStyle(el), box = el.getBoundingClientRect();
  return style.display !== 'none' && style.visibility !== 'hidden' && box.width > 0 && box.height > 0;
}).map(el => [el.textContent.replace(/\s+/g, ' ').trim(), el.getAttribute('href')]));

const sideways = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('the hero has exactly one primary button and one quiet link', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('http://site.test/');
  expect(await shown(page.locator('.sh-hero a'))).toEqual([
    ['Request access', '/preview/#apply'],
    ['Watch the one-minute video', '#research-preview'],
  ]);
  await expect(page.locator('.sh-hero .sh-btn')).toHaveCount(1);
  await expect(page.locator('.sh-hero .sh-ghost, .sh-hero button:visible')).toHaveCount(0);
  // The quiet link is a text link, not a second button: no fill and no border.
  const quiet = await page.locator('.sh-hero .sh-link').evaluate(el => {
    const s = getComputedStyle(el);
    return { fill: s.backgroundColor, border: s.borderTopWidth, line: s.textDecorationLine };
  });
  expect(quiet).toEqual({ fill: 'rgba(0, 0, 0, 0)', border: '0px', line: 'underline' });
  // It leads to the video band, which holds the video.
  await expect(page.locator('#research-preview video')).toHaveCount(1);
  // What the business does is still said in the hero, as a plain line: not small capitals in a code face.
  const line = page.locator('.sh-hero .caveat');
  await expect(line).toHaveText('Assessment, automation and AI enablement · solution architecture');
  const type = await line.evaluate(el => { const s = getComputedStyle(el); return { caps: s.textTransform, face: s.fontFamily }; });
  expect(type.caps).toBe('none');
  expect(type.face).not.toMatch(/mono/i);
});

test('the header is the brand and a short nav, with no date line', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('http://site.test/');
  const header = page.locator('body > header.masthead');
  await expect(header.locator('a.chrome-mark .chrome-clock')).toHaveText(/^\d{2}:\d{2} E[SD]T$/);
  expect(await shown(header.locator('nav[aria-label="Primary"] a'))).toEqual([
    ['The preview', '/preview/'],
    ['How it works', '#solve-it-today'],
    ['About', '/about/'],
    ['Request access', '/preview/#apply'],
  ]);
  // chrome.js runs once a second and on every page change; the nav must still be there after it has.
  await page.waitForTimeout(1300);
  await expect(header.locator('nav[aria-label="Primary"] a')).toHaveCount(4);
  await expect(header.locator('.header-calendar')).toBeHidden();
  expect(await header.innerText()).not.toMatch(/\b20\d\d\b/);
  // Brand on the left, nav on the right, one row.
  const mark = await header.locator('a.chrome-mark').boundingBox();
  const nav = await header.locator('nav[aria-label="Primary"]').boundingBox();
  const bar = await header.boundingBox();
  expect(mark.x + mark.width).toBeLessThan(nav.x);
  expect(nav.x + nav.width).toBeGreaterThan(1280 * 0.75);
  expect(bar.height).toBeLessThanOrEqual(64);
  // Every destination exists.
  for (const rel of ['preview/index.html', 'about/index.html']) expect(fs.existsSync(path.join(root, rel)), rel).toBe(true);
  await expect(page.locator('section#solve-it-today')).toBeVisible();
  await expect(page.locator('#apply')).toHaveCount(0);
  expect(fs.readFileSync(path.join(root, 'preview/index.html'), 'utf8')).toMatch(/<section[^>]*\bid="apply"/);
  // A section link must not land under the sticky header.
  await header.getByRole('link', { name: 'How it works' }).click();
  await expect.poll(async () => {
    const top = await page.locator('#solve-it-today').evaluate(el => el.getBoundingClientRect().top);
    return top >= bar.height - 1 && top < 200;
  }).toBe(true);
});

for (const width of [320, 390]) {
  test(`at ${width}px the header is the brand and the request button, on one row, with no sideways scroll`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('http://site.test/');
    await page.waitForTimeout(400); // chrome.js sizes phone type and targets shortly after load
    const header = page.locator('body > header.masthead');
    await expect(header.locator('a.chrome-mark')).toBeVisible();
    expect(await shown(header.locator('a, summary'))).toEqual([
      [expect.stringMatching(/^SFDC\d{2}:\d{2} E[SD]T$/), '/'],
      ['Request access', '/preview/#apply'],
    ]);
    const bar = await header.boundingBox();
    const mark = await header.locator('a.chrome-mark').boundingBox();
    const button = await header.locator('a.home-nav-cta').boundingBox();
    expect(bar.height).toBeLessThanOrEqual(64);
    expect(mark.x + mark.width).toBeLessThanOrEqual(button.x);
    expect(button.x + button.width).toBeLessThanOrEqual(width);
    expect(button.height).toBeGreaterThanOrEqual(44);
    expect(Math.abs((mark.y + mark.height / 2) - (button.y + button.height / 2))).toBeLessThanOrEqual(2);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    // The whole visitor page, top to bottom, stays inside the phone.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    const wide = await page.locator('main.sh *').evaluateAll((list, w) => list.filter(el => {
      const s = getComputedStyle(el), b = el.getBoundingClientRect();
      return s.display !== 'none' && b.width > 0 && (b.right > w + 0.5 || b.left < -0.5) && !el.closest('svg');
    }).map(el => el.tagName + '.' + el.className).slice(0, 5), width);
    expect(wide).toEqual([]);
  });
}

test('a member on a phone keeps the page menu in the header', async ({ page, context }) => {
  await context.addCookies([{ name: 'sfdc24_member', value: '4102444800000', domain: 'site.test', path: '/' }]);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('http://site.test/');
  await expect(page.locator('#chrome-menu summary')).toBeVisible();
  await expect(page.locator('header .home-nav-cta')).toBeHidden();
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  expect((await page.locator('body > header.masthead').boundingBox()).height).toBeLessThanOrEqual(64);
});

test('no control a visitor can reach opens an email program', async ({ page }) => {
  await page.goto('http://site.test/');
  // Nothing on the homepage, shown or not, is an email link.
  await expect(page.locator('[href^="mailto:" i]')).toHaveCount(0);
  expect(fs.readFileSync(path.join(root, 'index.html'), 'utf8')).not.toMatch(/mailto:/i);
  // Every page the visitor's homepage links to, and the pages those link to.
  const seen = new Set(['/']);
  let queue = ['/'];
  for (let depth = 0; depth < 2; depth++) {
    const next = [];
    for (const here of queue) {
      await page.goto('http://site.test' + here);
      await page.waitForTimeout(300);
      const links = await page.locator('a[href]').evaluateAll(list => list.filter(el => {
        const s = getComputedStyle(el), b = el.getBoundingClientRect();
        return s.display !== 'none' && s.visibility !== 'hidden' && b.width > 0 && b.height > 0;
      }).map(el => el.href));
      for (const href of links) {
        const url = new URL(href);
        expect(url.protocol, `${here} shows a visitor the link ${href}`).not.toBe('mailto:');
        if (url.origin !== 'http://site.test') continue;
        if (!seen.has(url.pathname)) { seen.add(url.pathname); next.push(url.pathname); }
      }
    }
    queue = next;
  }
  for (const must of ['/preview/', '/about/', '/demo/', '/privacy/', '/terms/', '/members/']) expect([...seen]).toContain(must);
  // Pages reached on the second hop are read too.
  for (const here of queue) {
    await page.goto('http://site.test' + here);
    await page.waitForTimeout(300);
    const mail = await page.locator('[href^="mailto:" i]').evaluateAll(list => list.filter(el => {
      const s = getComputedStyle(el), b = el.getBoundingClientRect();
      return s.display !== 'none' && s.visibility !== 'hidden' && b.width > 0 && b.height > 0;
    }).length);
    expect(mail, `${here} shows a visitor an email link`).toBe(0);
  }
});

test('the review page keeps its Email it control for members only; a visitor sees the members panel', async ({ page }) => {
  await page.goto('http://site.test/review/');
  await expect(page.locator('#mo-gate')).toBeVisible();
  await expect(page.locator('#mail')).toBeHidden();
  const mail = await page.locator('[href^="mailto:" i]').evaluateAll(list => list.filter(el => el.getBoundingClientRect().height > 0).length);
  expect(mail).toBe(0);
});

test('the status and data detail is one sentence here, and it leads to /about/#today', async ({ page }) => {
  await page.goto('http://site.test/');
  const line = page.locator('#why-sfdc24 .why-poc');
  await expect(line).toHaveText('SFDC24 is a founder-funded proof of concept. See what is live today, what is planned and how your data is handled.');
  await expect(line.locator('a')).toHaveAttribute('href', '/about/#today');
  const main = await page.locator('main.sh').innerText();
  // 'One Mind' left this list on 2026-12-28: the home page's film is the One Mind film, and its caption names it.
  for (const moved of ['Vertex AI', 'Your data', 'Demo calls may be recorded', 'Next, planned', 'Live today', 'Hosted client workspaces']) {
    expect(main, `the homepage still carries "${moved}"`).not.toContain(moved);
  }
  await expect(page.locator('.why-gov, .why-status, .pp-soon')).toHaveCount(0);
  await line.locator('a').click();
  await expect(page).toHaveURL('http://site.test/about/#today');
  await expect(page.locator('#today h2')).toBeInViewport();
});

test('the three Why now figures keep their words and their sources', async ({ page }) => {
  await page.goto('http://site.test/');
  await expect(page.locator('#why-sfdc24 h3.why-sub')).toHaveText('Why now');
  const items = await page.locator('.why-now li').evaluateAll(list => list.map(li => ({
    big: li.querySelector('.why-big').textContent,
    text: li.querySelector('span:not(.why-big)').textContent,
    source: li.querySelector('cite a').textContent,
    href: li.querySelector('cite a').getAttribute('href'),
  })));
  expect(items).toEqual([
    { big: '40%', text: 'of enterprise applications will be integrated with task-specific AI agents by the end of 2026, up from less than 5% in 2025.',
      source: 'Gartner, press release, Aug 2025',
      href: 'https://www.gartner.com/en/newsroom/press-releases/2025-08-26-gartner-predicts-40-percent-of-enterprise-apps-will-feature-task-specific-ai-agents-by-2026-up-from-less-than-5-percent-in-2025' },
    { big: '$800M', text: 'in Agentforce annual recurring revenue, up 169% year over year, with over 29,000 deals closed since launch.',
      source: 'Salesforce, Q4 FY26 results, Feb 2026',
      href: 'https://www.salesforce.com/news/press-releases/2026/02/25/fy26-q4-earnings/' },
    { big: '40%+', text: 'of agentic AI projects will be canceled by the end of 2027, due to escalating costs, unclear business value or inadequate risk controls.',
      source: 'Gartner, press release, Jun 2025',
      href: 'https://www.gartner.com/en/newsroom/press-releases/2025-06-25-gartner-predicts-over-40-percent-of-agentic-ai-projects-will-be-canceled-by-end-of-2027' },
  ]);
});

test('the page ends with one closing block: a heading, one sentence, the button and a quiet link', async ({ page }) => {
  await page.goto('http://site.test/');
  const last = await page.locator('main.sh > section, main.sh > .hero').evaluateAll(list => list.filter(el => {
    return getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0;
  }).map(el => el.id || el.className).pop());
  expect(last).toBe('request-access');
  const close = page.locator('#request-access');
  await expect(close.locator('h2')).toHaveCount(1);
  await expect(close.locator('h2')).toHaveText('Start with the January preview');
  await expect(close.locator('p.cl-lede')).toHaveCount(1);
  expect((await close.locator('p.cl-lede').innerText()).match(/[.!?](\s|$)/g).length).toBe(1);
  expect(await shown(close.locator('a'))).toEqual([
    ['Request access', '/preview/#apply'],
    ['Talk to the founder', '/preview/?want=talk#apply'],
  ]);
  await expect(close.locator('.sh-btn')).toHaveCount(1);
  await expect(close.locator('.why-fine')).toHaveText('Built for large enterprise and institutional teams. Independent, and not affiliated with Salesforce, Inc.');
  // The pair of buttons that sat under the lists is gone: one primary button per block.
  await expect(page.locator('.why-cta')).toHaveCount(0);
  for (const id of ['#solve-it-today', '#why-sfdc24', '#capabilities']) await expect(page.locator(id + ' .sh-btn')).toHaveCount(0);
  // The live-demo page is still one click away, as a text link.
  await expect(page.locator('#solve-it-today a[href="/demo/"]')).toHaveText('Book a live demo');
});

test('small capital labels are kept only where they say something: the hero and the dated preview band', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('http://site.test/');
  const caps = await page.locator('main.sh *').evaluateAll(list => list.filter(el => {
    const s = getComputedStyle(el), b = el.getBoundingClientRect();
    if (s.display === 'none' || s.visibility === 'hidden' || b.height === 0 || el.closest('svg')) return false;
    if (s.textTransform !== 'uppercase') return false;
    return [...el.childNodes].some(n => n.nodeType === 3 && n.nodeValue.trim());
  }).map(el => el.textContent.replace(/\s+/g, ' ').trim()));
  expect(caps).toEqual(['Governed generative AI · multi-agent framework', 'Research preview · January 2027']);
  await expect(page.locator('main.sh .pp-num')).toHaveCount(0);
  // Section headings share one size, and so do the cards in a row.
  const sizes = await page.locator('#solve-it-today h2, #why-sfdc24 h2, #capabilities h2, #request-access h2')
    .evaluateAll(list => list.map(el => getComputedStyle(el).fontSize));
  expect(new Set(sizes).size, sizes.join(' ')).toBe(1);
  const pads = await page.locator('#solve-it-today, #why-sfdc24, #capabilities, #request-access')
    .evaluateAll(list => list.map(el => { const s = getComputedStyle(el); return s.paddingTop + ' ' + s.paddingBottom; }));
  expect(new Set(pads).size, pads.join(' | ')).toBe(1);
  for (const row of ['.sv-more > li', '.why-pillars > li', '.why-now > li']) {
    const heights = await page.locator(row).evaluateAll(list => list.map(el => Math.round(el.getBoundingClientRect().height)));
    expect(new Set(heights).size, row + ' ' + heights.join(' ')).toBe(1);
  }
  const poster = await page.locator('.poster-grid > li').evaluateAll(list => list.map(el => Math.round(el.getBoundingClientRect().height)));
  expect(poster[0]).toBe(poster[1]);
  expect(poster[2]).toBe(poster[3]);
});

test('the visitor text meets WCAG AA contrast, and body text keeps a readable measure', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('http://site.test/');
  await page.waitForTimeout(300);
  const report = await page.evaluate(() => {
    const rgb = s => (s.match(/[\d.]+/g) || []).map(Number);
    const lum = ([r, g, b]) => {
      const c = [r, g, b].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    // The hero band is a gradient, which has no single colour. Its lightest
    // point is the blue glow over the bottom stop: #0d2a52 under rgba(59,130,246,.26).
    const HERO = [25, 65, 125];
    const bad = [], wide = [];
    const scope = [document.querySelector('body > header.masthead'), document.querySelector('main.sh')];
    for (const rootEl of scope) for (const el of rootEl.querySelectorAll('*')) {
      const style = getComputedStyle(el), box = el.getBoundingClientRect();
      if (style.display === 'none' || style.visibility === 'hidden' || box.height === 0 || el.closest('svg, video, [hidden]')) continue;
      if (![...el.childNodes].some(n => n.nodeType === 3 && n.nodeValue.trim())) continue;
      let bg = null;
      for (let n = el; n && !bg; n = n.parentElement) {
        if (n.classList.contains('sh-hero')) { bg = HERO; break; }
        const c = rgb(getComputedStyle(n).backgroundColor);
        if (c.length >= 3 && (c.length === 3 || c[3] > 0.95)) bg = c;
      }
      bg = bg || [255, 255, 255];
      const fg = rgb(style.color);
      const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      const size = parseFloat(style.fontSize), bold = Number(style.fontWeight) >= 700;
      const need = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
      const label = el.tagName + '.' + el.className + ' "' + el.textContent.trim().slice(0, 30) + '"';
      if (ratio < need) bad.push(label + ' ' + ratio.toFixed(2));
      if (el.tagName === 'P' && size <= 18) {
        const chars = box.width / (size * 0.5);
        if (chars > 80) wide.push(label + ' ' + Math.round(chars) + 'ch');
      }
    }
    return { bad, wide };
  });
  expect(report.bad, 'text under AA contrast').toEqual([]);
  expect(report.wide, 'paragraphs wider than a readable measure').toEqual([]);
});
