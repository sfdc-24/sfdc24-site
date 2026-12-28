// "Where we are today" on /about/ (2026-12-27). The status paragraphs, the data
// statement and the live and planned lists moved here from the homepage, word
// for word. This file pins every moved statement on the page it now lives on,
// that a visitor can read it there, and that it fits a phone.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

test.use({ storageState: { cookies: [], origins: [] } });

const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon' };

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

// The statements as they stood on the homepage at e1838b3d, in their order.
const STATUS = [
  "Today. This is a founder-funded proof of concept. Model calls go to model providers' APIs. Some coordination and some build agents still run on the founder's laptop.",
  'Target. VM to VM inside our Google Cloud, models through Vertex AI, with one isolated container per call before any customer-org work.',
];
const DATA = [
  "Today. Demos run in a Salesforce Developer Edition org of our own, on a dedicated cloud VM in our Google Cloud project; your records are not used in a demo. The conversation and what is on the shared screen are sent to model providers' APIs to produce Rigel's replies.",
  'Demo calls may be recorded. Your host will ask for your permission before the call begins. If you decline, the call will not be recorded.',
  'Target. Model calls stay inside our cloud, VM to VM, through Vertex AI, with one isolated container per call before any customer-org work.',
];
const LIVE = [
  'Rigel, a voiced AI solution consultant: one voice on the call',
  'Live discovery and assessment of your business problem',
  'A shared Salesforce screen he drives: clicks are free, a save needs your clear yes',
  'A live sketch of the solution, and one sourced research fact',
  'A one-page draft proposal with estimates after the call, approved by the founder before it is sent',
];
const NEXT = [
  'On a demo booked from this page, the guest speaks to Rigel directly. Today the founder hosts that demo and speaks to Rigel while you watch and listen.',
  'A full move into Salesforce, end to end, with minimal intervention. Today the move is team-led and AI-accelerated.',
  'An invited demo, in testing: you say hello to Rigel yourself. The Join press asks for the microphone, and you can join without recording.',
  'One Mind for Rigel, built and switched off on live calls: one mind with two thinking lanes (a fast reply and a deeper think-ahead), a growing, sourced knowledge base curated by a chief-of-staff agent, standard Salesforce narration while he clicks, verified click recipes, a learning loop after each call, a calm two-line board and a scorecard. How One Mind works',
  'Hosted client workspaces, by subscription.',
];
const flat = list => list.map(text => text.replace(/\s+/g, ' ').trim());

for (const who of ['visitor', 'member']) {
  test(`/about/#today carries every moved statement, in order, for a ${who}`, async ({ page, context }) => {
    if (who === 'member') await context.addCookies([{ name: 'sfdc24_member', value: '4102444800000', domain: 'site.test', path: '/' }]);
    await page.goto('http://site.test/about/#today');
    await expect(page.locator('#mo-gate')).toHaveCount(0);
    const today = page.locator('section#today');
    await expect(today).toBeVisible();
    // chrome.js repaints once a second and used to hide anything with this id.
    await page.waitForTimeout(1300);
    await expect(today).toBeVisible();
    await expect(today.locator('h2')).toHaveText('Where we are today');
    expect(await today.locator('h3').allInnerTexts()).toEqual(['Your data', 'Live today', 'Next, planned']);
    // Rendered text, after chrome.js has had its chance to swap names: the words are unchanged.
    const texts = sel => today.locator(sel).evaluateAll(list => list.map(el => el.innerText.replace(/\s+/g, ' ').trim()));
    expect(await texts(':scope > p')).toEqual(flat(STATUS.concat(DATA)));
    expect(await texts('ul[aria-labelledby="live-today"] > li')).toEqual(flat(LIVE));
    expect(await texts('ul[aria-labelledby="next-planned"] > li')).toEqual(flat(NEXT));
    // The data statement sits under its own heading, recording permission included.
    const order = await today.locator(':scope > *').evaluateAll(list => list.map(el => el.tagName + (el.id ? '#' + el.id : '')));
    expect(order).toEqual(['H2#today-title', 'P', 'P', 'H3#your-data', 'P', 'P', 'P', 'H3#live-today', 'UL', 'H3#next-planned', 'UL']);
    await expect(today.getByRole('link', { name: 'How One Mind works' })).toHaveAttribute('href', '/method/#one-mind');
    // The three "Planned" chips that left the homepage's capability section are these list items.
    const next = (await texts('ul[aria-labelledby="next-planned"] > li')).join(' ');
    for (const planned of ['the guest speaks to Rigel directly', 'One Mind for Rigel, built and switched off on live calls', 'Hosted client workspaces']) {
      expect(next).toContain(planned);
    }
  });
}

test('the moved statements are in the About source exactly as the homepage had them', () => {
  const about = fs.readFileSync(path.join(root, 'about/index.html'), 'utf8');
  for (const html of [
    '<p><b>Today.</b> This is a founder-funded proof of concept. Model calls go to model providers&#39; APIs. Some coordination and some build agents still run on the founder&#39;s laptop.</p>',
    '<p data-keep-names="1"><b>Target.</b> VM to VM inside our Google Cloud, models through Vertex AI, with one isolated container per call before any customer-org work.</p>',
    '<p><b>Today.</b> Demos run in a Salesforce Developer Edition org of our own, on a dedicated cloud VM in our Google Cloud project; your records are not used in a demo. The conversation and what is on the shared screen are sent to model providers&#39; APIs to produce Rigel&#39;s replies.</p>',
    '<p>Demo calls may be recorded. Your host will ask for your permission before the call begins. If you decline, the call will not be recorded.</p>',
    '<p data-keep-names="1"><b>Target.</b> Model calls stay inside our cloud, VM to VM, through Vertex AI, with one isolated container per call before any customer-org work.</p>',
    '<a href="/method/#one-mind">How One Mind works</a></li>',
  ]) expect(about, html.slice(0, 60)).toContain(html);
  // One home for them: the homepage points here and does not repeat them.
  const home = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const visitor = home.slice(home.indexOf('<main class="sh"'), home.indexOf('</main>'));
  for (const gone of ['Vertex AI', 'Demo calls may be recorded', 'Hosted client workspaces', 'still run on the founder']) {
    expect(visitor, gone).not.toContain(gone);
  }
  expect(visitor).toContain('<a href="/about/#today">');
});

test('the section is ordinary readable text on the page background', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('http://site.test/about/#today');
  const report = await page.locator('section#today').evaluate(section => {
    const rgb = s => (s.match(/[\d.]+/g) || []).map(Number);
    const lum = ([r, g, b]) => {
      const c = [r, g, b].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const behind = el => {
      for (let n = el; n; n = n.parentElement) {
        const c = rgb(getComputedStyle(n).backgroundColor);
        if (c.length >= 3 && (c.length === 3 || c[3] > 0.95)) return c;
      }
      return [255, 255, 255];
    };
    const out = { low: [], grounds: new Set(), sizes: [], widest: 0 };
    for (const el of section.querySelectorAll('h2, h3, p, li, a, b')) {
      const style = getComputedStyle(el), bg = behind(el);
      out.grounds.add(bg.slice(0, 3).join(','));
      const [a, b] = [lum(rgb(style.color)), lum(bg)].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      if (ratio < 4.5) out.low.push(el.tagName + ' ' + ratio.toFixed(2));
      if (el.tagName === 'P' || el.tagName === 'LI') {
        out.sizes.push(parseFloat(style.fontSize));
        out.widest = Math.max(out.widest, el.getBoundingClientRect().width / (parseFloat(style.fontSize) * 0.5));
      }
    }
    return { low: out.low, grounds: [...out.grounds], page: behind(document.querySelector('main h1')).slice(0, 3).join(','),
      smallest: Math.min(...out.sizes), widest: Math.round(out.widest) };
  });
  expect(report.low, 'text under AA contrast').toEqual([]);
  // One ground, the same one the rest of About sits on, and it is a light one: no dark panel.
  expect(report.grounds).toEqual([report.page]);
  expect(Math.min(...report.page.split(',').map(Number))).toBeGreaterThan(200);
  expect(report.smallest).toBeGreaterThanOrEqual(16);
  expect(report.widest).toBeLessThanOrEqual(80);
});

for (const width of [320, 390]) {
  test(`/about/#today fits a ${width}px phone with no sideways scroll`, async ({ page }) => {
    // The header carries a date and time stamp that does not wrap, so its height on a phone depends on
    // the hour: "3:11 AM" fits a line that "12:58 PM" does not. The hosted check passed at 3:11 AM and
    // failed at 10:39 AM on the same commit (Dec 28, 2026). The clock is held at a wide stamp so that
    // this test measures the tall header every time.
    await page.clock.setFixedTime(new Date('2026-12-28T17:58:00Z'));   // 12:58 PM in Toronto
    await page.setViewportSize({ width, height: 800 });
    await page.goto('http://site.test/about/#today');
    await page.waitForTimeout(400); // chrome.js sizes phone type and targets shortly after load
    const today = page.locator('section#today');
    await expect(today.locator('h2')).toBeInViewport();
    const fit = await today.evaluate((section, w) => {
      const out = [...section.querySelectorAll('*')].filter(el => {
        const b = el.getBoundingClientRect();
        return b.width > 0 && (b.right > w + 0.5 || b.left < -0.5);
      }).map(el => el.tagName);
      return { out, page: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    }, width);
    expect(fit.out).toEqual([]);
    expect(fit.page).toBeLessThanOrEqual(0);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    // The heading is not left under the sticky header.
    await page.goto('http://site.test/about/');
    await page.evaluate(() => { location.hash = '#today'; });
    // The gap between the header's bottom edge and the heading's top, in pixels: a failure shows the number.
    await expect.poll(async () => page.evaluate(() => Math.round(
      document.querySelector('#today h2').getBoundingClientRect().top -
      document.querySelector('body > header').getBoundingClientRect().bottom))).toBeGreaterThanOrEqual(-1);
    // For the record in the check's log: the header's height at a narrow stamp and at a wide one.
    const heights = [];
    for (const at of ['2026-12-28T08:11:00Z', '2026-12-28T17:58:00Z']) {
      await page.clock.setFixedTime(new Date(at));
      await page.goto('http://site.test/about/');
      await page.waitForTimeout(400);
      heights.push(await page.evaluate(() => Math.round(document.querySelector('body > header').getBoundingClientRect().height)));
    }
    console.log(`about header at ${width}px: ${heights[0]}px at 3:11 AM, ${heights[1]}px at 12:58 PM (Toronto)`);
  });
}
