// The research preview: /preview/ (apply for a guest pass) and /book/ (an approved guest books
// sessions). Both are driven here as a VISITOR, with every other origin answered by this file:
// the guest desk (an Apps Script web app) and the join service's booking route. Nothing is posted
// anywhere real. A Content-Security-Policy violation on either page fails its test.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

test.use({ storageState: { cookies: [], origins: [] } });

const SITE = 'http://site.test';
const DESK = 'https://script.google.com/macros/s/TESTDESK/exec';
const SERVICE = JSON.parse(fs.readFileSync(path.join(root, 'data/guest-join.json'), 'utf8')).serviceUrl;
const BOOK = SERVICE + '/api/guest/book';
const CODE = 'ABCDE-FGHJK';
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json',
  '.jpg': 'image/jpeg', '.mp4': 'video/mp4' };

// Toronto is UTC-5 in January. Sat Jan 2 2027 9:00 AM EST = 14:00 UTC.
const at = (day, hour, minute) => Date.UTC(2027, 0, day, hour + 5, minute || 0, 0) / 1000;
const DEC31 = Date.UTC(2026, 11, 31, 14, 0, 0) / 1000;
const SLOTS = [
  { start: DEC31, label: 'Thursday, December 31, 2026 at 9:00 AM EST' },
  { start: at(2, 9), label: 'Saturday, January 2, 2027 at 9:00 AM EST' },
  { start: at(2, 9, 15), label: 'Saturday, January 2, 2027 at 9:15 AM EST' },
  { start: at(4, 16, 45), label: 'Monday, January 4, 2027 at 4:45 PM EST' },
];

const LEAD = 'https://webto.salesforce.com/servlet/servlet.WebToLead?encoding=UTF-8';
const LEAD_ORG = '00D000000000001AAA';

async function serve(page, { desk = '', onDesk = null, onBook = null, leadOrg = '', onLead = null } = {}) {
  const violations = [];
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
  });
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === SITE) {
      if (url.pathname === '/data/guest-desk.json') {
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify(leadOrg ? { serviceUrl: desk, leadOrg } : { serviceUrl: desk }) });
      }
      let rel = decodeURIComponent(url.pathname);
      if (rel.endsWith('/')) rel += 'index.html';
      const file = path.resolve(root, '.' + rel);
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ body: fs.readFileSync(file), contentType: TYPES[path.extname(file)] || 'application/octet-stream' });
    }
    const cors = { 'access-control-allow-origin': SITE, vary: 'Origin' };
    if (request.url() === DESK && onDesk) {
      const answer = onDesk(request);
      return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(answer) });
    }
    if (request.url() === LEAD && onLead) {
      onLead(request);
      return route.fulfill({ status: 200, contentType: 'text/html', body: '' });      // no CORS header: the page never reads it
    }
    if (request.url() === BOOK && onBook) {
      const answer = onBook(JSON.parse(request.postData() || '{}'), request);
      return route.fulfill({ status: answer.status, contentType: 'application/json', headers: cors, body: JSON.stringify(answer.body) });
    }
    return route.abort();
  });
  return violations;
}

// Booking opens on January 2, 2027 (Toronto). Most tests stand on that day; one stands before it.
const OPEN_DAY = new Date('2027-01-02T13:30:00Z');
const DAY_BEFORE = new Date('2027-01-02T04:59:00Z');      // 11:59 PM on January 1 in Toronto

async function noViolations(page) {
  expect(await page.evaluate(() => window.__csp)).toEqual([]);
}

async function fillApplication(page) {
  await page.getByLabel('Company email').fill('dana@northwind.example');
  await page.getByLabel('Your role').fill('Head of Sales Operations');
  await page.getByLabel('Your experience with AI').selectOption('Builds or configures AI solutions');
  await page.getByLabel('Anything to add about that experience?').fill('Two pilots last year');
  await page.getByLabel('What is your interest in AI?').fill('Forecasting and pipeline reviews for a team of forty.');
}

test('a visitor reads /preview/ without the members panel, and the form waits while the desk is not set', async ({ page }) => {
  await serve(page, { desk: '' });
  await page.goto(SITE + '/preview/');
  await expect(page.locator('#mo-gate')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Talk to Rigel. Help us make it better.');
  await expect(page.locator('#pv-msg')).toHaveText('Applications are not open yet. Please come back shortly.');
  await expect(page.getByRole('button', { name: 'Send request' })).toBeDisabled();
  await expect(page.locator('main')).toContainText('not affiliated with Salesforce, Inc.');
  await expect(page.locator('main')).toContainText('a transcript is still kept');
  await noViolations(page);
});

test('an address that is not the desk is never used', async ({ page }) => {
  await serve(page, { desk: 'https://example.com/macros/s/X/exec' });
  await page.goto(SITE + '/preview/');
  await expect(page.locator('#pv-msg')).toHaveText('Applications are not open yet. Please come back shortly.');
  await expect(page.getByRole('button', { name: 'Send request' })).toBeDisabled();
});

test('an application is checked on the page, sent once to the desk, and thanked', async ({ page }) => {
  const posts = [];
  await serve(page, {
    desk: DESK,
    onDesk: (request) => {
      posts.push({ type: request.headers()['content-type'], body: JSON.parse(request.postData()) });
      return { ok: true };
    },
  });
  await page.goto(SITE + '/preview/');
  const send = page.getByRole('button', { name: 'Send request' });
  await expect(send).toBeEnabled();

  await send.click();
  await expect(page.locator('#pv-msg')).toHaveText('Please enter your company email address.');
  await fillApplication(page);
  await page.getByLabel('What is your interest in AI?').fill('Curious.');
  await send.click();
  await expect(page.locator('#pv-msg')).toContainText('a sentence or two');
  expect(posts).toEqual([]);

  await page.getByLabel('What is your interest in AI?').fill('Forecasting and pipeline reviews for a team of forty.');
  await send.click();
  await expect(page.locator('#pv-done')).toBeVisible();
  await expect(page.locator('#pv-form')).toBeHidden();
  expect(posts.length).toBe(1);
  expect(posts[0].type).toContain('text/plain');
  const body = posts[0].body;
  expect(typeof body.elapsed_ms).toBe('number');
  delete body.elapsed_ms;
  expect(body).toEqual({
    action: 'apply',
    email: 'dana@northwind.example',
    role: 'Head of Sales Operations',
    experience: 'Builds or configures AI solutions: Two pilots last year',
    interest: 'Forecasting and pipeline reviews for a team of forty.',
    want: 'preview',
    website: '',
    source: 'site.test',
  });
  expect(page.url()).toBe(SITE + '/preview/');
  await noViolations(page);
});

test('a request the desk accepts is also sent once to Salesforce as a Lead', async ({ page }) => {
  const leads = [];
  await serve(page, {
    desk: DESK,
    onDesk: () => ({ ok: true }),
    leadOrg: LEAD_ORG,
    onLead: (request) => leads.push({ method: request.method(), type: request.headers()['content-type'], fields: Object.fromEntries(new URLSearchParams(request.postData())) }),
  });
  await page.goto(SITE + '/preview/');
  await fillApplication(page);
  await page.getByLabel('What are you looking for?').selectOption('consulting');
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.locator('#pv-done')).toBeVisible();
  await expect.poll(() => leads.length).toBe(1);
  expect(leads[0].method).toBe('POST');
  expect(leads[0].type).toContain('application/x-www-form-urlencoded');
  expect(leads[0].fields).toEqual({
    oid: LEAD_ORG,
    last_name: 'dana',
    company: 'northwind.example',
    email: 'dana@northwind.example',
    title: 'Head of Sales Operations',
    lead_source: 'sfdc24.com',
    description: 'Request: Help with a Salesforce or AI project\nExperience with AI: Builds or configures AI solutions: Two pilots last year\n'
      + 'Interest in AI: Forecasting and pipeline reviews for a team of forty.\nSent from: site.test/preview/',
  });
  expect(page.url()).toBe(SITE + '/preview/');
  await noViolations(page);
});

test('no Lead is sent when the desk refuses, when the hidden field is filled, or when no org is set', async ({ page }) => {
  const leads = [];
  const onLead = (request) => leads.push(request.url());
  // The desk refuses.
  await serve(page, { desk: DESK, onDesk: () => ({ ok: false, error: 'Please use your company email address.' }), leadOrg: LEAD_ORG, onLead });
  await page.goto(SITE + '/preview/');
  await fillApplication(page);
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.locator('#pv-msg')).toHaveText('Please use your company email address.');
  // The hidden field a person cannot fill: the desk answers ok and keeps nothing.
  await page.unrouteAll({ behavior: 'wait' });
  await serve(page, { desk: DESK, onDesk: () => ({ ok: true }), leadOrg: LEAD_ORG, onLead });
  await page.goto(SITE + '/preview/');
  await fillApplication(page);
  await page.locator('#pv-form [name="website"]').evaluate((field) => { field.value = 'https://spam.example'; });
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.locator('#pv-done')).toBeVisible();
  // No org id, or one that is not an org id.
  for (const leadOrg of ['', 'not-an-org']) {
    await page.unrouteAll({ behavior: 'wait' });
    await serve(page, { desk: DESK, onDesk: () => ({ ok: true }), leadOrg, onLead });
    await page.goto(SITE + '/preview/');
    await fillApplication(page);
    await page.getByRole('button', { name: 'Send request' }).click();
    await expect(page.locator('#pv-done')).toBeVisible();
  }
  await page.waitForTimeout(300);
  expect(leads).toEqual([]);
});

test('the desk\'s own refusal is shown, and the form stays for another try', async ({ page }) => {
  await serve(page, { desk: DESK, onDesk: () => ({ ok: false, error: 'Please use your company email address.' }) });
  await page.goto(SITE + '/preview/');
  await fillApplication(page);
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.locator('#pv-msg')).toHaveText('Please use your company email address.');
  await expect(page.locator('#pv-form')).toBeVisible();
  await expect(page.locator('#pv-done')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Send request' })).toBeEnabled();
});

test('/book/ without a pass asks for the code and calls nothing', async ({ page }) => {
  const calls = [];
  await serve(page, { onBook: (body) => { calls.push(body); return { status: 200, body: { slots: [], yours: [] } }; } });
  await page.goto(SITE + '/book/');
  await expect(page.locator('#mo-gate')).toHaveCount(0);
  await expect(page.getByLabel('Your pass code')).toBeVisible();
  await expect(page.locator('#bk-pick')).toBeHidden();
  expect(calls).toEqual([]);
  await noViolations(page);
});

test('before January 2 a valid pass is told its opening day and offered no time', async ({ page }) => {
  await page.clock.setFixedTime(DAY_BEFORE);
  const calls = [];
  await serve(page, { onBook: (body) => { calls.push(body); return { status: 200, body: { tz: 'America/Toronto', yours: [], slots: SLOTS } }; } });
  await page.goto(SITE + '/book/#' + CODE);
  await expect(page.locator('#bk-msg')).toContainText('Booking opens on Saturday, January 2, 2027.');
  await expect(page.locator('#bk-pick')).toBeHidden();
  await expect(page.locator('#bk-times .bk-time')).toHaveCount(0);
  await expect(page.locator('#bk-enter')).toBeHidden();          // the pass itself was accepted
  expect(calls).toEqual([{ code: CODE }]);
});

test('a pass link shows January times by day, books one, and lists it with the Join link', async ({ page }) => {
  await page.clock.setFixedTime(OPEN_DAY);
  const calls = [];
  let booked = false;
  await serve(page, {
    onBook: (body, request) => {
      calls.push({ body, type: request.headers()['content-type'] });
      const yours = booked ? [SLOTS[1]] : [];
      if (body.start === undefined) {
        return { status: 200, body: { tz: 'America/Toronto', yours, slots: booked ? [SLOTS[2], SLOTS[3]] : SLOTS } };
      }
      booked = true;
      return { status: 200, body: { booked: true, start: body.start, label: SLOTS[1].label, tz: 'America/Toronto' } };
    },
  });
  await page.goto(SITE + '/book/#' + CODE);
  const days = page.locator('#bk-days .bk-day');
  await expect(days).toHaveCount(2);          // December 31 is before the preview and is not offered
  await expect(days.nth(0)).toContainText('Sat');
  await expect(days.nth(0)).toContainText('Jan 2');
  await expect(days.nth(1)).toContainText('Jan 4');
  await expect(page.locator('#bk-times .bk-time')).toHaveText(['9:00 AM', '9:15 AM']);
  await days.nth(1).click();
  await expect(page.locator('#bk-times .bk-time')).toHaveText(['4:45 PM']);
  await days.nth(0).click();

  await expect(page.locator('#bk-confirm')).toBeHidden();
  await page.locator('#bk-times .bk-time').first().click();
  await expect(page.locator('#bk-chosen')).toHaveText(SLOTS[1].label);
  await page.getByRole('button', { name: 'Book this time' }).click();
  await expect(page.locator('#bk-msg')).toHaveText('Please enter the email address the calendar invite should go to.');
  await page.getByLabel('Email for the calendar invite').fill('dana@northwind.example');
  await page.getByRole('button', { name: 'Book this time' }).click();

  await expect(page.locator('#bk-msg')).toContainText('Booked: ' + SLOTS[1].label);
  await expect(page.locator('#bk-msg')).toContainText('A calendar invite with your Join link is on its way to dana@northwind.example.');
  await expect(page.locator('#bk-yours li')).toHaveCount(1);
  await expect(page.locator('#bk-yours li')).toContainText(SLOTS[1].label);
  await expect(page.locator('#bk-yours a')).toHaveAttribute('href', '/guest/?demo=1#' + CODE);
  await expect(page.locator('#bk-times .bk-time')).toHaveText(['9:15 AM']);
  await expect(page.locator('#bk-msg')).toContainText('Booked: ');       // the refresh keeps the confirmation

  expect(calls.map((c) => c.body)).toEqual([
    { code: CODE },
    { code: CODE, start: SLOTS[1].start, email: 'dana@northwind.example' },
    { code: CODE },
  ]);
  expect(calls[0].type).toBe('application/json');
  // The code is in the fragment only: never in storage (the site's own visit counters are there), in a
  // cookie, or on a query string. Neither is the address the invite went to.
  const kept = await page.evaluate(() => JSON.stringify([Object.assign({}, localStorage), Object.assign({}, sessionStorage), document.cookie, location.search]));
  expect(kept).not.toContain('ABCDE');
  expect(kept).not.toContain('FGHJK');
  expect(kept).not.toContain('northwind');
  expect(await page.evaluate(() => location.search)).toBe('');
  await noViolations(page);
});

test('a pass that is not valid goes back to the code box with the service\'s sentence', async ({ page }) => {
  await serve(page, { onBook: () => ({ status: 403, body: { error: 'That code is not valid.' } }) });
  await page.goto(SITE + '/book/#WRONG-WRONG');
  await expect(page.locator('#bk-msg')).toHaveText('That code is not valid.');
  await expect(page.getByLabel('Your pass code')).toBeVisible();
  await expect(page.locator('#bk-pick')).toBeHidden();
});

test('a pass with every session booked shows its times and the notice, and offers none', async ({ page }) => {
  await serve(page, {
    onBook: () => ({ status: 200, body: { tz: 'America/Toronto', slots: [], yours: [SLOTS[1], SLOTS[3]], notice: 'You have booked every session left on this pass.' } }),
  });
  await page.goto(SITE + '/book/#' + CODE);
  await expect(page.locator('#bk-msg')).toHaveText('You have booked every session left on this pass.');
  await expect(page.locator('#bk-yours li')).toHaveCount(2);
  await expect(page.locator('#bk-pick')).toBeHidden();
});

test('a time taken a moment ago is refused, and the fresh list replaces the old one', async ({ page }) => {
  await page.clock.setFixedTime(OPEN_DAY);
  await serve(page, {
    onBook: (body) => {
      if (body.start === undefined) return { status: 200, body: { yours: [], slots: [SLOTS[1], SLOTS[2]] } };
      return { status: 400, body: { error: 'That time is no longer open. Please pick another.', yours: [], slots: [SLOTS[2]] } };
    },
  });
  await page.goto(SITE + '/book/#' + CODE);
  await page.locator('#bk-times .bk-time').first().click();
  await page.getByLabel('Email for the calendar invite').fill('dana@northwind.example');
  await page.getByRole('button', { name: 'Book this time' }).click();
  await expect(page.locator('#bk-msg')).toHaveText('That time is no longer open. Please pick another.');
  await expect(page.locator('#bk-times .bk-time')).toHaveText(['9:15 AM']);
  await expect(page.locator('#bk-confirm')).toBeHidden();
});

// Found on the live service on Dec 28, 2026: a booking that carried the email was answered 503 while
// the same time booked without it. The invite is an extra; the booked time is what the guest came for.
test('a booking refused with the email is made once more without it, and the page says no invite was sent', async ({ page }) => {
  await page.clock.setFixedTime(OPEN_DAY);
  const calls = [];
  let booked = false;
  await serve(page, {
    onBook: (body) => {
      calls.push(body);
      if (body.start === undefined) {
        return { status: 200, body: { tz: 'America/Toronto', yours: booked ? [SLOTS[1]] : [], slots: booked ? [SLOTS[2]] : [SLOTS[1], SLOTS[2]] } };
      }
      if (body.email !== undefined) return { status: 503, body: { error: 'That time could not be booked. Please try again.' } };
      booked = true;
      return { status: 200, body: { booked: true, start: body.start, label: SLOTS[1].label, tz: 'America/Toronto' } };
    },
  });
  await page.goto(SITE + '/book/#' + CODE);
  await page.locator('#bk-times .bk-time').first().click();
  await page.getByLabel('Email for the calendar invite').fill('dana@northwind.example');
  await page.getByRole('button', { name: 'Book this time' }).click();
  await expect(page.locator('#bk-msg')).toHaveText('Booked: ' + SLOTS[1].label +
    '. Your time is saved. No calendar invite could be sent, so please note the time. Your Join link is below.');
  await expect(page.locator('#bk-yours li')).toHaveCount(1);
  await expect(page.locator('#bk-yours a')).toHaveAttribute('href', '/guest/?demo=1#' + CODE);
  expect(calls).toEqual([
    { code: CODE },
    { code: CODE, start: SLOTS[1].start, email: 'dana@northwind.example' },
    { code: CODE, start: SLOTS[1].start },
    { code: CODE },
  ]);
  await noViolations(page);
});

test('a time the service cannot book with or without the email is asked for twice, no more, and its words are shown', async ({ page }) => {
  await page.clock.setFixedTime(OPEN_DAY);
  const calls = [];
  await serve(page, {
    onBook: (body) => {
      calls.push(body);
      if (body.start === undefined) return { status: 200, body: { yours: [], slots: [SLOTS[1], SLOTS[2]] } };
      return { status: 503, body: { error: 'That time could not be booked. Please try again.' } };
    },
  });
  await page.goto(SITE + '/book/#' + CODE);
  await page.locator('#bk-times .bk-time').first().click();
  await page.getByLabel('Email for the calendar invite').fill('dana@northwind.example');
  await page.getByRole('button', { name: 'Book this time' }).click();
  await expect(page.locator('#bk-msg')).toHaveText('That time could not be booked. Please try again.');
  await expect(page.getByRole('button', { name: 'Book this time' })).toBeEnabled();
  expect(calls.filter((c) => c.start !== undefined)).toEqual([
    { code: CODE, start: SLOTS[1].start, email: 'dana@northwind.example' },
    { code: CODE, start: SLOTS[1].start },
  ]);
});

test('when the service does not answer, the page says so and stays usable', async ({ page }) => {
  await serve(page, { onBook: () => ({ status: 503, body: { error: 'The calendar could not be read. Please try again.' } }) });
  await page.goto(SITE + '/book/#' + CODE);
  await expect(page.locator('#bk-msg')).toHaveText('The calendar could not be read. Please try again.');
  await expect(page.locator('#bk-how')).toBeVisible();
});

for (const page_ of ['/preview/', '/book/']) {
  test(`a visitor's footer on ${page_} lists only the public pages`, async ({ page }) => {
    await serve(page, {});
    await page.goto(SITE + page_);
    const nav = page.locator('footer.chrome-foot nav');
    await expect(nav.locator('a').first()).toBeVisible();
    expect(await nav.locator('a').evaluateAll((a) => a.map((x) => x.getAttribute('href')))).toEqual(
      ['/about/', '/privacy/', '/terms/', '/members/', 'https://www.linkedin.com/in/salams', '/preview/?want=talk#apply']);
  });
}

test('a link can ask for one choice on the form, and that choice is what the desk receives', async ({ page }) => {
  const posts = [];
  await serve(page, { desk: DESK, onDesk: (request) => { posts.push(JSON.parse(request.postData())); return { ok: true }; } });
  await page.goto(SITE + '/preview/?want=talk#apply');
  await expect(page.getByLabel('What are you looking for?')).toHaveValue('talk');
  await fillApplication(page);
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.locator('#pv-done')).toBeVisible();
  expect(posts.length).toBe(1);
  expect(posts[0].want).toBe('talk');

  await page.goto(SITE + '/preview/?want=%3Cscript%3E#apply');
  await expect(page.getByLabel('What are you looking for?')).toHaveValue('preview');
});

// The one-minute video. Its captions are part of the picture, so the pages load no caption track
// (a track would print every line twice); /preview/ carries the words as text instead. The test
// browser has no H.264, so the file is checked as bytes: an MP4 whose index comes before its
// media (it starts playing without the whole download) and small enough for a phone.
test('the preview video is a streamable MP4 the pages can show, with its words in text', async ({ page }) => {
  // One film on both pages: the One Mind film (owner, 2026-12-28: it replaced the booking film on /preview/ too).
  expect(fs.existsSync(path.join(root, 'assets/preview/rigel-preview.mp4'))).toBe(false);
  for (const name of ['one-mind.mp4']) {
    const bytes = fs.readFileSync(path.join(root, 'assets/preview', name));
    expect(bytes.length, name).toBeGreaterThan(1_000_000);
    expect(bytes.length, name).toBeLessThan(25_000_000);
    const boxes = [];
    for (let at = 0; at + 8 <= bytes.length && boxes.length < 8;) {
      const size = bytes.readUInt32BE(at);
      boxes.push(bytes.toString('latin1', at + 4, at + 8));
      if (size < 8) break;
      at += size;
    }
    expect(boxes[0], name).toBe('ftyp');
    expect(boxes.indexOf('moov'), name).toBeGreaterThan(0);
    expect(boxes.indexOf('moov'), name).toBeLessThan(boxes.indexOf('mdat'));
  }

  for (const [page_, src, poster] of [
    ['/preview/', '../assets/preview/one-mind.mp4', '../assets/preview/one-mind-poster.jpg'],
    ['/', '/assets/preview/one-mind.mp4', '/assets/preview/one-mind-poster.jpg'],
  ]) {
    const html = fs.readFileSync(path.join(root, '.' + page_, 'index.html'), 'utf8');
    const video = html.match(/<video\b[\s\S]*?<\/video>/);
    expect(video, page_).not.toBeNull();
    expect(video[0], page_).toContain(`poster="${poster}"`);
    expect(video[0], page_).toContain(`<source src="${src}" type="video/mp4">`);
    expect(video[0], page_).toContain('preload="none"');
    expect(video[0], page_).not.toContain('<track');
    expect(video[0], page_).not.toContain('autoplay');
  }

  await serve(page);
  await page.goto(SITE + '/preview/');
  const shown = page.locator('.pv-video video');
  await expect(shown).toBeVisible();
  const poster = await page.evaluate(() => new Promise((done) => {
    const img = new Image();
    img.onload = () => done([img.naturalWidth, img.naturalHeight]);
    img.onerror = () => done(null);
    img.src = document.querySelector('.pv-video video').poster;
  }));
  expect(poster).toEqual([1920, 1080]);
  const words = page.locator('.pv-transcript');
  await words.locator('summary').click();
  await expect(words).toContainText('When you talk to Rigel, you hear one voice.');
  await expect(words).toContainText('That is how Rigel is built.');
  await noViolations(page);

  // The home page: the One Mind film, its poster a full frame, its words in text.
  const home = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const figure = home.match(/<figure class="rp-video">[\s\S]*?<\/figure>/);
  expect(figure).not.toBeNull();
  expect(figure[0]).toContain('<details class="rp-words">');
  expect(figure[0]).toContain('Behind it is One Mind: one decision each turn');
  expect(figure[0]).toContain('One mind, many hands, one set of controls.');
  const jpg = fs.readFileSync(path.join(root, 'assets/preview/one-mind-poster.jpg'));
  expect(jpg.readUInt16BE(0)).toBe(0xffd8);
  let size = null;
  for (let at = 2; at + 9 < jpg.length;) {
    const marker = jpg.readUInt16BE(at), length = jpg.readUInt16BE(at + 2);
    if (marker >= 0xffc0 && marker <= 0xffc3) { size = [jpg.readUInt16BE(at + 7), jpg.readUInt16BE(at + 5)]; break; }
    at += 2 + length;
  }
  expect(size).toEqual([1920, 1080]);
});

// On a phone neither page scrolls sideways: the empty booking page, the booking page with its
// days, times and a booked session listed, and the request form. (The first cut of /book/ was
// 40px too wide at 320px: its main had padding outside a full width.)
for (const width of [320, 390]) {
  test(`the booking page with times and a booked session, and the request form, fit ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.clock.setFixedTime(OPEN_DAY);
    await serve(page, {
      onBook: () => ({ status: 200, body: { tz: 'America/Toronto', yours: [SLOTS[1]], slots: [SLOTS[2], SLOTS[3]] } }),
    });
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await page.goto(SITE + '/book/');
    await expect(page.locator('#bk-enter-form')).toBeVisible();
    expect(await sideways()).toBeLessThanOrEqual(0);
    await page.goto(SITE + '/book/#' + CODE);
    await expect(page.locator('#bk-days .bk-day')).toHaveCount(2);
    expect(await sideways()).toBeLessThanOrEqual(0);
    await page.goto(SITE + '/preview/');
    await expect(page.getByRole('button', { name: 'Send request' })).toBeVisible();
    expect(await sideways()).toBeLessThanOrEqual(0);
  });
}
