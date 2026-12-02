// Front of house (2026-12-02): the homepage release rail is retired; the rail tests below run on /ops/,
// which keeps the full clock for members.
const { test, expect } = require('@playwright/test');
test.use({ timezoneId: 'America/Toronto' });
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const releaseConfig = JSON.parse(fs.readFileSync(path.join(root, 'data', 'next-release.json'), 'utf8'));
const latestRelease = JSON.parse(fs.readFileSync(path.join(root, 'data', 'latest-release.json'), 'utf8'));

function torontoRelease(iso) {
  const parts = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Toronto',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
  }).formatToParts(new Date(iso)).forEach((part) => {
    if (part.type !== 'literal') parts[part.type] = part.value;
  });
  const hour = String(parts.hour).padStart(2, '0');
  const minute = String(parts.minute).padStart(2, '0');
  return `${parts.month} ${parts.day}, ${parts.year}, ${hour}:${minute} ${parts.timeZoneName}`;
}

const HOUR_MS = 60 * 60 * 1000;

// Pin the page to the release config this file loads. A fixed 21 Sep 2026
// instant counted ~1551 hours once "at" moved to 24 Nov 2026.
function clockForRelease(config) {
  const at = Date.parse(config && config.at);
  if (Number.isFinite(at)) return new Date(at - HOUR_MS);
  const start = Date.parse(config && config.start);
  if (Number.isFinite(start)) return new Date(start);
  throw new Error('header clock needs next-release.json "at" or "start"');
}

const pinnedClock = clockForRelease(releaseConfig);

function torontoClock(when) {
  const parts = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Toronto',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
  }).formatToParts(new Date(when)).forEach((part) => {
    if (part.type !== 'literal') parts[part.type] = part.value;
  });
  return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')} ${parts.timeZoneName}`;
}

function torontoLiveDate(when) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Toronto',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(when)).replace(/\u202f|\u00a0/g, ' ');
}

function torontoDay(when) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Toronto',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(when));
}

// Specs that stub a 21 Sep 2026 checkpoint still boot on that instant.
// pauseAt cannot move backward from the committed release clock.
const SEPTEMBER_CLOCK = new Date('2026-09-21T03:59:00Z');

async function parkSeptember(page) {
  await page.clock.setSystemTime(SEPTEMBER_CLOCK);
}

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: pinnedClock });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://site.test') return route.abort();
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(root, '.' + rel);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.fulfill({status:404,body:''});
    const types = {'.html':'text/html', '.js':'application/javascript', '.css':'text/css', '.json':'application/json'};
    return route.fulfill({body:fs.readFileSync(file),contentType:types[path.extname(file)] || 'text/plain'});
  });
  await page.addInitScript(() => {
    sessionStorage.setItem('sfdc24_next_deploy_iso', '2026-09-19T00:00:00Z');
    sessionStorage.setItem('sfdc24_eta_auto_delta', 'old');
  });
});

// Front of house (2026-12-02): the homepage shows no release strip. The
// header keeps the live clock only; release facts stay on the members' /ops/.
for (const width of [320, 390, 1280]) {
  test(`the homepage header shows no release strip at ${width}px`, async ({page}) => {
    await page.setViewportSize({width, height:900});
    await page.goto('http://site.test/');
    await expect(page.locator('header .chrome-clock')).toHaveText(torontoClock(pinnedClock));
    await expect(page.locator('[data-release-clock="1"]')).toHaveCount(0);
    await expect(page.locator('#nextDeploy')).toHaveCount(0);
    await expect(page.locator('#next-release')).toHaveCount(0);
    await expect(page.locator('header')).not.toContainText(latestRelease.latest.title);
  });
}

test('countdown ticks only for an explicit next release', async ({page}) => {
  await parkSeptember(page);
  await page.addInitScript(() => {
    window.__SFDC24_NEXT_DEPLOY = '2026-09-21T04:10:00.000Z';
    window.__SFDC24_NEXT_NOTE = 'Clock returns on the rail';
  });
  await page.setViewportSize({width: 1280, height: 900});
  await page.goto('http://site.test/ops/');
  await page.clock.pauseAt('2026-09-21T04:00:00.000Z');
  await expect(page.locator('#ndSentence')).toHaveText('Clock returns on the rail');
  await expect(page.locator('#ndRem')).toHaveText('00:10:00');
  await expect(page.locator('#ndViz svg.watch')).toBeVisible();
  await page.clock.fastForward(1000);
  await expect(page.locator('#ndRem')).toHaveText('00:09:59');
  await expect(page.locator('#nextDeploy')).not.toContainText(/DELAYED|ON TIME|EARLY/);
});

test('a config refresh clears a stale start while retaining the target', async ({page}) => {
  await parkSeptember(page);
  let reads = 0;
  await page.route('**/data/next-release.json', route => {
    reads += 1;
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(reads === 1
        ? {note: 'Current checkpoint', at: '2026-09-21T04:03:00.000Z', start: '2026-09-21T03:55:00.000Z'}
        : {note: 'Current checkpoint', at: '2026-09-21T04:03:00.000Z', start: null})
    });
  });
  await page.setViewportSize({width: 1280, height: 900});
  await page.goto('http://site.test/ops/');
  await expect(page.locator('#ndViz svg line').nth(1)).toHaveAttribute('y2', '19.40');
  await page.clock.fastForward(60000);
  await expect.poll(() => reads).toBeGreaterThanOrEqual(2);
  await expect.poll(async () => Number(await page.locator('#ndViz svg line').nth(1).getAttribute('y2')))
    .toBeLessThan(10);
  await expect(page.locator('#ndRem')).toHaveText(/^00:0[23]:\d{2}$/);
});

test('committed next-release config can start the countdown', async ({page}) => {
  await parkSeptember(page);
  await page.route('**/data/next-release.json', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ note: 'Config file sets the release', at: '2026-09-21T04:05:00.000Z' })
  }));
  await page.setViewportSize({width: 1280, height: 900});
  await page.goto('http://site.test/ops/');
  await page.clock.pauseAt('2026-09-21T04:00:00.000Z');
  await expect(page.locator('#ndSentence')).toHaveText('Config file sets the release');
  await expect(page.locator('#ndRem')).toHaveText('00:05:00');
  await expect(page.locator('#ndViz svg.watch')).toBeVisible();
});

test('date is shared, release description stays homepage-only', async ({page}) => {
  await page.goto('http://site.test/method/');
  const date = page.locator('header .header-calendar');
  await expect(date).toBeVisible();
  await expect(date).not.toHaveAttribute('data-release-clock', '1');
  await expect(date).toHaveText(torontoLiveDate(pinnedClock));
  await expect(page.locator('header .chrome-clock')).toHaveText(torontoClock(pinnedClock));
  await expect(date).not.toContainText(latestRelease.latest.title);
  await expect(page.locator('#nextDeploy')).toHaveCount(0);
});

test('the homepage loads no release clock script', async () => {
  const home = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const chrome = fs.readFileSync(path.join(root, 'assets', 'chrome.js'), 'utf8');
  expect(home).not.toContain('/assets/home-release-clock.js');
  expect(home).not.toContain('/assets/home-next-release.js');
  expect(home).not.toContain('id="next-release"');
  expect(chrome).not.toContain('loadScript("/assets/next-deploy.js")');
  for (const src of [home, chrome]) {
    expect(src).not.toContain(latestRelease.latest.merged_at);
    expect(src).not.toContain(latestRelease.latest.title);
  }
});

test('homepage has no Next release block, even with a future time set', async ({page}) => {
  await parkSeptember(page);
  await page.route('**/data/next-release.json', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ note: 'Config file sets the release', at: '2026-09-21T04:05:00.000Z' })
  }));
  await page.setViewportSize({width: 1280, height: 900});
  await page.goto('http://site.test/');
  await expect(page.locator('#next-release')).toHaveCount(0);
  await expect(page.locator('#nr-count')).toHaveCount(0);
});
