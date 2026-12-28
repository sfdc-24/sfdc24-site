const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

// /conference/ is an app page: assets/members.js never gates it, so it runs as on main, with no member
// cookie (playwright.config.cjs sets one for the member pages). With it, hosted CI measured the phone
// reading pane 26 px shorter (281.7 vs 307.5 at the same footer, header and scroll height).
test.use({ storageState: { cookies: [], origins: [] } });

test.beforeEach(async ({ page }) => {
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === 'cdn.jsdelivr.net') return route.continue();
    if (url.origin !== 'http://site.test') return route.abort();
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(root, '.' + rel);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) {
      return route.fulfill({ status: 404, body: '' });
    }
    const types = {
      '.html': 'text/html',
      '.js': 'application/javascript',
      '.css': 'text/css',
      '.json': 'application/json',
      '.svg': 'image/svg+xml',
      '.ico': 'image/x-icon',
      '.png': 'image/png',
    };
    return route.fulfill({
      body: fs.readFileSync(file),
      contentType: types[path.extname(file)] || 'application/octet-stream',
    });
  });
});

async function openCanvas(page) {
  await page.goto('http://site.test/conference/', { waitUntil: 'load' });
  await expect(page.locator('#proto-canvas')).toBeHidden();
  await expect(page.locator('script[data-proto-mermaid]')).toHaveCount(0);
  await page.locator('#conf-canvas-toggle').click();
  await expect(page.locator('#proto-canvas')).toBeVisible();
  await expect(page.locator('.pcv-source')).toBeVisible();
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '0');
  await expect(page.locator('.pcv-note')).toContainText('Not live.');
}

test('editing a diagram redraws it, and the prototype pane stays honest', async ({ page }) => {
  test.setTimeout(45000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openCanvas(page);
  const close = page.locator('#conf-canvas-toggle');
  const salesforce = page.getByRole('button', { name: 'Salesforce', exact: true });
  await expect(close).toHaveText('Close the canvas');
  for (const locator of [close, salesforce, page.getByRole('tab', { name: 'Access' })]) {
    const box = await locator.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(800);
  }

  const source = page.locator('.pcv-source');
  await expect(source).toHaveValue(/Public page/);
  await source.fill('flowchart LR\n  edited[Edited step]\n');
  await expect(page.locator('.pcv-a svg')).toContainText('Edited step', { timeout: 20000 });
  await expect(page.locator('script[data-proto-mermaid]')).toHaveCount(1);
  expect(await page.evaluate(() => window.mermaid.mermaidAPI.getConfig().securityLevel)).toBe('strict');

  await page.getByRole('tab', { name: 'Prototype' }).click();
  await expect(page.locator('.pcv-b')).toContainText('No Penpot file is published.');
  await expect(page.locator('.pcv-b iframe.pcv-wire')).toHaveCount(1);
  await expect(page.locator('.pcv-b iframe.pcv-frame')).toHaveCount(0);

  await page.getByRole('tab', { name: 'Mark' }).click();
  await expect(page.locator('.pcv-source')).toHaveAttribute('readonly', '');
  await expect(page.locator('.pcv-a')).toContainText('Approved');
  await expect(page.locator('.pcv-a')).toContainText('Example');
});

test('Salesforce shows the snapshot fields and saves a local request', async ({ page }) => {
  test.setTimeout(45000);
  await page.setViewportSize({ width: 1100, height: 800 });
  await openCanvas(page);
  await page.getByRole('button', { name: 'Salesforce', exact: true }).click();
  const pane = page.locator('.pcv-a');
  await expect(pane).toContainText('Not live.');
  await expect(pane).toContainText('Account');
  await expect(pane).toContainText('Contact');
  await expect(pane).toContainText('Opportunity');
  await expect(pane).toContainText('AnnualRevenue');
  await expect(pane).not.toContainText('Email');
  await expect(pane.locator('.pcv-graph svg')).toBeVisible({ timeout: 20000 });
  await page.locator('#pcv-change').fill('Add a stage note');
  await page.getByRole('button', { name: 'Save request' }).click();
  await expect(pane).toContainText('Account: Add a stage note');
  await expect(pane).toContainText('Not sent to the org.');
  await page.reload();
  await expect(page.locator('#proto-canvas')).toBeVisible();
  await page.getByRole('button', { name: 'Salesforce', exact: true }).click();
  await expect(page.locator('.pcv-a')).toContainText('Account: Add a stage note');
});

test('feed markup cannot carry a script URL', async ({ page }) => {
  await page.goto('http://site.test/conference/', { waitUntil: 'load' });
  const report = await page.evaluate(() => {
    const api = window.ProtoCanvas;
    const html = api.safeHtml([
      '<a href=" javascript:alert(1)">j</a>',
      '<a href="java\tscript:alert(1)">t</a>',
      '<a href="\njavascript:alert(1)">n</a>',
      '<a href="data:text/html,1">d</a>',
      '<a href="vbscript:msgbox(1)">v</a>',
      '<a href="//evil.example/x">p</a>',
      '<a href="https://example.com/ok">h</a>',
      '<a href="/room">r</a>',
      '<div style="background:url( javascript:alert(1))"></div>',
      '<img src="x" onerror="alert(1)">'
    ].join(''));
    const host = document.createElement('div');
    host.appendChild(api.safeSvg('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><a href=" javascript:alert(1)"><text>x</text></a></svg>'));
    return {
      html: html,
      svg: host.innerHTML,
      model: api.modelSource({
        objects: [{ name: 'Account\nclick A href "javascript:alert(1)"', fields: [{ name: 'Name', type: 'string' }] }],
        relationships: [{ from: 'Contact', to: 'Account', label: 'javascript:alert(1)' }]
      }),
      penpot: {
        ok: api.penpotUrl('https://design.penpot.app/embed/1'),
        space: api.penpotUrl(' javascript:alert(1)'),
        tab: api.penpotUrl('\tjavascript:alert(1)'),
        evil: api.penpotUrl('https://evil.example/prototype'),
        suffix: api.penpotUrl('https://design.penpot.app.evil.example/'),
        user: api.penpotUrl('https://user:pass@design.penpot.app/x'),
        data: api.penpotUrl('data:text/html,1'),
        http: api.penpotUrl('http://design.penpot.app/x'),
        vbscript: api.penpotUrl('vbscript:msgbox(1)')
      }
    };
  });
  expect(report.html).not.toMatch(/javascript:/i);
  expect(report.html).not.toMatch(/vbscript:/i);
  expect(report.html).not.toMatch(/data:/i);
  expect(report.html).not.toMatch(/onerror/i);
  expect(report.html).not.toContain('//evil.example');
  expect(report.html).toContain('https://example.com/ok');
  expect(report.html).toContain('href="/room"');
  expect(report.svg).not.toMatch(/onload/i);
  expect(report.svg).not.toMatch(/javascript:/i);
  expect(report.model).not.toMatch(/javascript:/i);
  expect(report.model).not.toContain('click');
  expect(report.penpot.ok).toBe('https://design.penpot.app/embed/1');
  for (const key of ['space', 'tab', 'evil', 'suffix', 'user', 'data', 'http', 'vbscript']) {
    expect(report.penpot[key]).toBe('');
  }

  await page.route('http://site.test/data/proto-canvas.json', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      format: 'proto-canvas/1',
      public_status: 'examples',
      items: [
        {
          id: 'mark',
          set: 'mark',
          set_label: 'Mark',
          type: 'logo',
          title: 'Bad mark',
          horizon: 'current',
          status: 'wip',
          example: true,
          by: 'example',
          source: '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><a href=" javascript:alert(1)"><text>x</text></a></svg>',
          penpot: 'https://evil.example/prototype'
        },
        {
          id: 'wire',
          set: 'prototype',
          set_label: 'Prototype',
          type: 'ui',
          title: 'Bad wire',
          horizon: 'current',
          status: 'wip',
          example: true,
          by: 'example',
          source: '<a href=" javascript:alert(1)">j</a><a href="data:text/html,1">d</a><a href="https://example.com/ok">ok</a>',
          penpot: ' javascript:alert(1)'
        }
      ]
    })
  }));
  await page.goto('http://site.test/conference/', { waitUntil: 'load' });
  await page.locator('#conf-canvas-toggle').click();
  await page.getByRole('tab', { name: 'Mark' }).click();
  const drawn = await page.locator('.pcv-a').innerHTML();
  expect(drawn).not.toMatch(/onload/i);
  expect(drawn).not.toMatch(/javascript:/i);
  await page.getByRole('tab', { name: 'Prototype' }).click();
  await expect(page.locator('.pcv-b iframe.pcv-frame')).toHaveCount(0);
  await expect(page.locator('.pcv-b')).toContainText('No Penpot file is published.');
  const srcdoc = await page.locator('.pcv-wire').getAttribute('srcdoc');
  expect(srcdoc).not.toMatch(/javascript:/i);
  expect(srcdoc).not.toMatch(/data:/i);
  expect(srcdoc).toContain('https://example.com/ok');
});

test('namespaced foreign content cannot become an iframe', async ({ page }) => {
  await page.goto('http://site.test/conference/', { waitUntil: 'load' });
  const report = await page.evaluate(() => {
    const api = window.ProtoCanvas;
    function mount(markup) {
      const node = api.safeSvg(markup);
      const host = document.createElement('div');
      if (node) host.appendChild(node);
      return {
        html: host.innerHTML,
        iframes: host.querySelectorAll('iframe').length,
        foreign: host.querySelectorAll('foreignObject').length,
        hrefs: [...host.querySelectorAll('*')].flatMap((el) => [...el.attributes].map((attr) => attr.name + '=' + attr.value))
      };
    }
    const ns = 'xmlns="http://www.w3.org/2000/svg" xmlns:x="http://www.w3.org/1999/xhtml" xmlns:y="http://www.example.com/ns" xmlns:xlink="http://www.w3.org/1999/xlink"';
    return {
      prefixed: mount('<svg ' + ns + '><foreignObject width="120" height="40"><x:iframe src="https://evil.example/one"></x:iframe></foreignObject><rect width="4" height="4"/></svg>'),
      nested: mount('<svg ' + ns + '><svg><foreignObject width="120" height="40"><y:iframe src="https://evil.example/two"></y:iframe></foreignObject></svg><rect width="4" height="4"/></svg>'),
      svgIframe: mount('<svg xmlns="http://www.w3.org/2000/svg"><iframe src="https://evil.example/three"></iframe><rect width="4" height="4"/></svg>'),
      xlink: mount('<svg ' + ns + '><a xlink:href=" javascript:alert(1)" href="https://example.com/ok"><text>kept</text></a></svg>'),
      xlinkTab: mount('<svg ' + ns + '><a xlink:href="java\tscript:alert(1)"><text>kept</text></a></svg>'),
      html: api.safeHtml('<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><x:iframe src="https://evil.example/four"></x:iframe></foreignObject></svg><div>wire</div>')
    };
  });
  for (const view of [report.prefixed, report.nested, report.svgIframe]) {
    expect(view.iframes).toBe(0);
    expect(view.foreign).toBe(0);
    expect(view.html).not.toMatch(/iframe/i);
    expect(view.html).not.toMatch(/foreignObject/i);
    expect(view.html).toContain('<rect');
  }
  expect(report.xlink.hrefs.join(' ')).not.toMatch(/javascript:/i);
  expect(report.xlink.hrefs.join(' ')).toContain('https://example.com/ok');
  expect(report.xlink.html).toContain('kept');
  expect(report.xlinkTab.hrefs.join(' ')).not.toMatch(/javascript:/i);
  expect(report.html).not.toMatch(/iframe/i);
  expect(report.html).not.toMatch(/foreignObject/i);
  expect(report.html).toContain('wire');
});

test('untrusted svg cannot request an outside image', async ({ page }) => {
  const hits = [];
  page.on('request', (req) => {
    if (/evil\.example/.test(req.url())) hits.push(req.url());
  });
  await page.goto('http://site.test/conference/', { waitUntil: 'load' });
  const report = await page.evaluate(() => {
    const markup = [
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">',
      '<image href="https://evil.example/pixel.png" xlink:href="https://evil.example/pixel2.png"/>',
      '<style>@import url(https://evil.example/a.css); .n { fill: url(https://evil.example/b.png); } .k { fill: url(#ink); }</style>',
      '<rect width="8" height="8" fill="url(https://evil.example/c.png)"/>',
      '<use href="https://evil.example/icon.svg#a"/>',
      '<text>kept label</text>',
      '</svg>'
    ].join('');
    const node = window.ProtoCanvas.safeSvg(markup);
    const host = document.createElement('div');
    if (node) host.appendChild(node);
    const html = window.ProtoCanvas.safeHtml('<img src="https://evil.example/wire.png"><img src="/assets/icon-32.png" alt="local">');
    return { svg: host.innerHTML, html: html };
  });
  expect(hits).toEqual([]);
  expect(report.svg).toContain('kept label');
  expect(report.svg).not.toMatch(/evil\.example/i);
  expect(report.svg).not.toMatch(/<image/i);
  expect(report.svg).not.toMatch(/<style/i);
  expect(report.html).not.toMatch(/evil\.example/i);
  expect(report.html).toContain('/assets/icon-32.png');
});

test('a feed svg style cannot change the page outline', async ({ page }) => {
  await page.goto('http://site.test/conference/', { waitUntil: 'load' });
  await page.evaluate(() => { document.body.style.outline = '3px solid black'; });
  const before = await page.evaluate(() => getComputedStyle(document.body).outlineWidth);
  expect(before).toBe('3px');
  const mounted = await page.evaluate(() => {
    const attack = 'body { outline: 4px solid red !important; }';
    function mount(markup) {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const node = window.ProtoCanvas.safeSvg(markup);
      if (node) host.appendChild(node);
      return {
        outline: getComputedStyle(document.body).outlineWidth,
        html: host.innerHTML,
        styles: host.querySelectorAll('style').length
      };
    }
    const ns = 'xmlns="http://www.w3.org/2000/svg"';
    const direct = mount('<svg ' + ns + '><style>' + attack + '</style><rect class="leak" style="fill:red" width="8" height="8"/></svg>');
    const nested = mount('<svg ' + ns + '><svg><style>' + attack + '</style></svg><rect width="8" height="8"/></svg>');
    const html = window.ProtoCanvas.safeHtml([
      '<style>' + attack + '</style>',
      '<div style="color:blue">kept</div>',
      '<p style="@import url(https://evil.example/a.css)">i</p>',
      '<p style="width: expression(alert(1))">e</p>',
      '<p style="background:\\75 rl(https://evil.example/b.png)">u</p>',
      '<div>wire</div>'
    ].join(''));
    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.appendChild(host);
    return {
      direct: direct,
      nested: nested,
      html: html,
      afterHtml: getComputedStyle(document.body).outlineWidth
    };
  });
  expect(mounted.direct.outline).toBe('3px');
  expect(mounted.nested.outline).toBe('3px');
  expect(mounted.afterHtml).toBe('3px');
  expect(mounted.direct.styles).toBe(0);
  expect(mounted.nested.styles).toBe(0);
  expect(mounted.direct.html).not.toMatch(/<style/i);
  expect(mounted.nested.html).not.toMatch(/<style/i);
  expect(mounted.direct.html).not.toMatch(/\sstyle=/i);
  expect(mounted.direct.html).not.toMatch(/\sclass=/i);
  expect(mounted.direct.html).toContain('<rect');
  expect(mounted.nested.html).toContain('<rect');
  expect(mounted.html).not.toMatch(/<style/i);
  expect(mounted.html).not.toMatch(/@import/i);
  expect(mounted.html).not.toMatch(/url\s*\(/i);
  expect(mounted.html).not.toMatch(/expression\s*\(/i);
  expect(mounted.html).not.toContain('evil.example');
  expect(mounted.html).toContain('color:blue');
  expect(mounted.html).toContain('wire');

  await page.evaluate(() => {
    window.mermaid = {
      initialize() {},
      mermaidAPI: { getConfig() { return { securityLevel: 'strict' }; } },
      render() {
        return Promise.resolve({
          svg: '<svg xmlns="http://www.w3.org/2000/svg"><style>body { outline: 4px solid red !important; }</style><text class="leak" style="fill:red">kept-label</text></svg>'
        });
      }
    };
  });
  await page.locator('#conf-canvas-toggle').click();
  await expect(page.locator('.pcv-a svg text')).toContainText('kept-label');
  const drawn = await page.evaluate(() => {
    const svg = document.querySelector('.pcv-a svg');
    return {
      outline: getComputedStyle(document.body).outlineWidth,
      styles: document.querySelectorAll('#proto-canvas style').length,
      html: svg ? svg.outerHTML : ''
    };
  });
  expect(drawn.outline).toBe('3px');
  expect(drawn.html).not.toMatch(/<style/i);
  expect(drawn.html).not.toMatch(/\sstyle=/i);
  expect(drawn.html).not.toMatch(/\sclass=/i);
  expect(drawn.html).toContain('kept-label');
});

test('a late mermaid render does not replace the approved drawing', async ({ page }) => {
  await page.goto('http://site.test/conference/', { waitUntil: 'load' });
  await page.evaluate(() => {
    window.__draws = [];
    window.mermaid = {
      initialize() {},
      mermaidAPI: { getConfig() { return { securityLevel: 'strict' }; } },
      render(id, text) {
        return new Promise((resolve) => { window.__draws.push({ id: id, text: text, resolve: resolve }); });
      }
    };
  });
  expect(await page.evaluate(() => typeof window.ProtoCanvas.loadCanvasItems)).toBe('function');
  await page.locator('#conf-canvas-toggle').click();
  await page.waitForFunction(() => window.__draws.length >= 1);
  await page.locator('.pcv-source').fill('flowchart LR\n  late[LATE-DRAW]\n');
  await page.getByRole('tab', { name: 'Mark' }).click();
  await expect(page.locator('.pcv-a')).toContainText('Approved');
  await page.waitForTimeout(700);
  for (let i = 0; i < 4; i++) {
    const pending = await page.evaluate(() => window.__draws.some((draw) => !draw.done));
    if (!pending) break;
    await page.evaluate(() => {
      const draw = window.__draws.find((item) => !item.done);
      if (!draw) return;
      draw.done = true;
      const label = draw.text.indexOf('LATE-DRAW') !== -1 ? 'LATE-DRAW' : 'OLD-DRAW';
      draw.resolve({ svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>' + label + '</text></svg>' });
    });
    await page.waitForTimeout(30);
  }
  const html = await page.locator('.pcv-a').innerHTML();
  expect(html).not.toContain('LATE-DRAW');
  expect(html).not.toContain('OLD-DRAW');
  expect(html).toContain('<circle');
  await expect(page.locator('.pcv-a')).toContainText('Approved');
});

test('the canvas fits a phone without pushing the controls off or scrolling sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openCanvas(page);
  const sideways = await page.evaluate(() => {
    const el = document.scrollingElement || document.documentElement;
    return el.scrollWidth - el.clientWidth;
  });
  expect(sideways).toBeLessThanOrEqual(0);
  const close = await page.locator('#conf-canvas-toggle').boundingBox();
  expect(close.y + close.height).toBeLessThanOrEqual(844);
  await page.locator('.pcv-pane-toggle', { hasText: 'Prototype' }).click();
  await expect(page.locator('.pcv-b')).toBeVisible();
  await page.locator('#conf-brochure-toggle').click();
  await expect(page.locator('#conf-brochure')).toContainText('No public join');
});

const BUCKET = 'https://storage.googleapis.com/sfdc24-canvas';

async function stubMermaid(page) {
  await page.evaluate(() => {
    window.mermaid = {
      initialize() {},
      mermaidAPI: { getConfig() { return { securityLevel: 'strict' }; } },
      render() {
        return Promise.resolve({ svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>stub</text></svg>' });
      }
    };
  });
}

test('on a phone the live canvas scrolls: the reading pane gets real height and the page reaches its bottom', async ({ page }) => {
  // Reported 2026-11-08 from a phone: the canvas under the cards would not scroll. The page was
  // locked to one screen (100dvh, overflow hidden), so the header, the buttons, the card bar and the footer left the
  // pane about 140 px and its scroll box under 40 px.
  const fixture = fs.readFileSync(path.join(root, 'tests/fixtures/canvas-room.json'));
  await page.route(BUCKET + '/**', (route) => route.fulfill({ body: fixture, contentType: 'application/json' }));
  await page.clock.setFixedTime(new Date('2026-10-20T21:35:00Z'));   // one minute after the fixture was made
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
  await stubMermaid(page);
  await page.locator('#conf-canvas-toggle').click();
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '1');
  const draw = page.locator('.pcv-a .pcv-draw');
  await expect(draw).toBeVisible();
  // The pane's height is read once it has SETTLED (the same value five times running), with the clock held at the
  // fixture's own minute. Until 2026-12-28 this read the real clock and took the first reading of 300 or more.
  // The pane's heading shows a timer counting up from the fixture's October timestamps; as the months passed
  // that text grew, wrapped, and took a line or two from the pane (273 settled on Windows, 250.9 on the hosted
  // runner), and the test passed only when it caught an early, unsettled reading. From Dec 28 the hosted check
  // failed on main itself. With the clock held the heading is as short as a guest sees it in a live room.
  // The line is 240: the phone report was a pane of about 140 with a scroll box under 40, and 240 is over a third
  // of this 664-high screen. A pane that settles shorter fails, with its number.
  const settled = await draw.evaluate((el) => new Promise((done) => {
    let last = -1, same = 0, tries = 0;
    const tick = () => {
      const now = el.getBoundingClientRect().height;
      same = now === last ? same + 1 : 0;
      last = now;
      if (same >= 5 || ++tries > 60) done(now); else setTimeout(tick, 100);
    };
    tick();
  }));
  expect(settled).toBeGreaterThanOrEqual(240);
  const reach = await page.evaluate(() => {
    const se = document.scrollingElement || document.documentElement;
    se.scrollTop = se.scrollHeight;
    const pane = document.querySelector('.pcv-a').getBoundingClientRect();
    return { bottom: pane.bottom, view: window.innerHeight, sideways: se.scrollWidth - se.clientWidth };
  });
  expect(reach.bottom).toBeLessThanOrEqual(reach.view);
  expect(reach.sideways).toBeLessThanOrEqual(0);
});

test('a room file shows each agent and drops a private or unknown item', async ({ page }) => {
  const fixture = fs.readFileSync(path.join(root, 'tests/fixtures/canvas-room.json'));
  await page.route(BUCKET + '/**', (route) => route.fulfill({
    body: fixture,
    contentType: 'application/json'
  }));
  await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
  expect(await page.evaluate(() => window.ProtoCanvas.bucket)).toBe(BUCKET);
  await stubMermaid(page);
  await page.locator('#conf-canvas-toggle').click();
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '1');
  await expect(page.locator('.pcv-note')).not.toContainText('Not live.');
  const roster = page.locator('.pcv-roster');
  await expect(roster).toContainText('Posted by grok');
  await expect(roster).toContainText('Posted by gemini');
  await expect(roster).toContainText('Posted by claude-code-cli');
  await expect(roster).toContainText('Posted by chatgpt-codex-desktop');
  await expect(roster).toContainText('Posted by unknown');
  await expect(roster).toContainText('Working');
  await expect(roster).toContainText('In review');
  await expect(roster).toContainText('Claimed');
  await expect(roster).toContainText('Done');
  const pageText = await page.locator('#proto-canvas').innerText();
  expect(pageText).not.toContain('PRIVATE-CANVAS-ITEM');
  expect(pageText).not.toContain('DROP-UNKNOWN-TYPE');
  expect(pageText).not.toContain('http-only-mark');
  expect(pageText).not.toContain('javascript:');
  expect(pageText).not.toContain('evil.example');
  expect(pageText).not.toContain('Outside image');
  await expect(roster).toContainText('Unsigned note');

  await page.getByRole('tab', { name: 'Unsigned note' }).click();
  await expect(page.locator('.pcv-a')).toContainText('UNSIGNED-NOTE');
  await expect(page.locator('.pcv-a')).toContainText('Posted by unknown');
  await page.getByRole('tab', { name: 'Sketch', exact: true }).click();
  const sketch = page.locator('.pcv-a img.pcv-image');
  await expect(sketch).toHaveAttribute('src', 'https://storage.googleapis.com/sfdc24-canvas/gemini-sketch.png');
  await expect(sketch).toHaveAttribute('referrerpolicy', 'no-referrer');
  await page.getByRole('tab', { name: 'Desk sketch' }).click();
  const srcdoc = await page.locator('.pcv-a iframe.pcv-wire').getAttribute('srcdoc');
  expect(srcdoc).toContain('Codex wire');
  expect(srcdoc).not.toMatch(/<script/i);
  await expect(page.locator('.pcv-a')).toContainText('Done');
  await expect(page.locator('.pcv-a')).toContainText('Posted by chatgpt-codex-desktop');
});

test('a newer room version replaces an item and an older one is ignored', async ({ page }) => {
  let step = 0;
  await page.route(BUCKET + '/**', (route) => {
    step += 1;
    const version = step === 1 ? 2 : (step === 2 ? 1 : 3);
    const body = step === 1 ? 'NEWER-NOTE' : (step === 2 ? 'OLDER-NOTE' : 'NEWEST-NOTE');
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        format: 'proto-canvas/1',
        room: 'demo',
        generated: '2026-10-20T21:40:00Z',
        items: [{
          v: 1,
          id: 'n1',
          type: 'note',
          title: 'Versioned note',
          body: body,
          status: 'working',
          version: version,
          public: true,
          ts: '2026-10-20T21:40:00Z',
          agent: 'grok'
        }]
      })
    });
  });
  await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
  await page.clock.install();
  await page.locator('#conf-canvas-toggle').click();
  await expect(page.locator('.pcv-a')).toContainText('NEWER-NOTE');
  await expect(page.locator('.pcv-roster')).toContainText('Posted by grok');
  const second = page.waitForRequest((req) => req.url().includes('/rooms/demo.json'));
  await page.clock.fastForward(5000);
  await second;
  await expect(page.locator('.pcv-a')).toContainText('NEWER-NOTE');
  await expect(page.locator('.pcv-a')).not.toContainText('OLDER-NOTE');
  const third = page.waitForRequest((req) => req.url().includes('/rooms/demo.json'));
  await page.clock.fastForward(5000);
  await third;
  await expect(page.locator('.pcv-a')).toContainText('NEWEST-NOTE');
  await expect(page.locator('.pcv-a')).not.toContainText('NEWER-NOTE');
  await expect(page.locator('.pcv-a')).not.toContainText('OLDER-NOTE');
});

test('a wrong room format or a failed fetch falls back to the static canvas', async ({ page }) => {
  await page.route(BUCKET + '/**', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      format: 'not-the-canvas',
      room: 'demo',
      generated: '2026-10-20T21:45:00Z',
      items: [{
        v: 1,
        id: 'bad',
        type: 'note',
        title: 'WRONG-FORMAT-ITEM',
        body: 'WRONG-FORMAT-ITEM',
        status: 'working',
        version: 1,
        public: true,
        ts: '2026-10-20T21:45:00Z',
        agent: 'grok'
      }]
    })
  }));
  await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
  await stubMermaid(page);
  await page.locator('#conf-canvas-toggle').click();
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '0');
  await expect(page.locator('.pcv-note')).toContainText('Not live.');
  await expect(page.getByRole('tab', { name: 'Access' })).toBeVisible();
  await expect(page.locator('#proto-canvas')).not.toContainText('WRONG-FORMAT-ITEM');
  await expect(page.locator('#proto-canvas')).not.toContainText('Feed missing');
  await expect(page.locator('.pcv-roster')).toBeHidden();

  await page.unroute(BUCKET + '/**');
  await page.route(BUCKET + '/**', (route) => route.fulfill({ status: 500, body: '' }));
  await page.reload({ waitUntil: 'load' });
  await stubMermaid(page);
  await expect(page.locator('#proto-canvas')).toBeVisible();
  await expect(page.locator('.pcv-note')).toContainText('Not live.');
  await expect(page.getByRole('tab', { name: 'Access' })).toBeVisible();
  await expect(page.locator('#proto-canvas')).not.toContainText('Feed missing');
});

async function expectReadableDiagram(page) {
  const report = await page.evaluate(() => {
    function lum(color) {
      const parts = String(color).match(/[\d.]+/g);
      if (!parts || parts.length < 3) return 0;
      return (0.2126 * Number(parts[0]) + 0.7152 * Number(parts[1]) + 0.0722 * Number(parts[2])) / 255;
    }
    const svg = document.querySelector('.pcv-a svg');
    if (!svg) return { missing: true };
    const labels = [];
    svg.querySelectorAll('text').forEach((text) => {
      const value = text.textContent.replace(/\s+/g, ' ').trim();
      if (!value) return;
      const box = text.getBoundingClientRect();
      let node = text.parentElement;
      let behind = null;
      let behindArea = Infinity;
      while (node && node.tagName.toLowerCase() !== 'svg') {
        const shapes = node.querySelectorAll('rect, path, polygon, circle, ellipse');
        for (const shape of shapes) {
          if (shape === text || shape.closest('marker')) continue;
          const fill = getComputedStyle(shape).fill;
          if (!fill || fill === 'none') continue;
          const area = shape.getBoundingClientRect();
          const covers = box.width > 0 && area.width + 1 >= box.width && area.height + 1 >= box.height
            && box.left >= area.left - 2 && box.right <= area.right + 2
            && box.top >= area.top - 2 && box.bottom <= area.bottom + 2;
          const size = area.width * area.height;
          if (covers && size < behindArea) {
            behind = { fill: fill, lum: lum(fill) };
            behindArea = size;
          }
        }
        node = node.parentElement;
      }
      labels.push({
        value: value,
        fill: getComputedStyle(text).fill,
        lum: lum(getComputedStyle(text).fill),
        behind: behind
      });
    });
    const lines = [...svg.querySelectorAll('[data-pcv-line]')].map((line) => {
      const style = getComputedStyle(line);
      return {
        stroke: style.stroke,
        width: parseFloat(style.strokeWidth),
        fill: style.fill
      };
    });
    return {
      styles: svg.querySelectorAll('style').length,
      html: svg.outerHTML,
      labels: labels,
      lines: lines
    };
  });
  expect(report.missing).toBeFalsy();
  expect(report.styles).toBe(0);
  expect(report.html).not.toMatch(/<style/i);
  expect(report.labels.length).toBeGreaterThan(0);
  for (const label of report.labels) {
    expect(label.lum, label.value).toBeLessThan(0.35);
    expect(label.behind, label.value).toBeTruthy();
    expect(label.behind.lum, label.value).toBeGreaterThan(0.75);
  }
  expect(report.lines.length).toBeGreaterThan(0);
  const stroked = report.lines.filter((line) => {
    const filled = line.fill && line.fill !== 'none';
    return !filled && line.stroke !== 'none' && line.width > 0;
  });
  expect(stroked.length).toBeGreaterThan(0);
  for (const line of report.lines) {
    const filled = line.fill && line.fill !== 'none';
    if (filled) {
      const parts = String(line.fill).match(/[\d.]+/g);
      const lum = parts && parts.length >= 3
        ? (0.2126 * Number(parts[0]) + 0.7152 * Number(parts[1]) + 0.0722 * Number(parts[2])) / 255
        : 0;
      expect(lum).toBeGreaterThan(0.15);
    } else {
      expect(line.stroke).not.toBe('none');
      expect(line.width).toBeGreaterThan(0);
    }
  }
}

test('diagram labels are readable and relationship lines are stroked', async ({ page }) => {
  test.setTimeout(60000);
  await page.addInitScript(() => {
    try { sessionStorage.removeItem('conference-canvas-open'); } catch (err) {}
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__csp.push(event.violatedDirective + ' ' + event.blockedURI);
    });
  });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width: width, height: 800 });
    await page.goto('http://site.test/conference/', { waitUntil: 'load' });
    await expect(page.locator('#proto-canvas')).toBeHidden();
    await page.locator('#conf-canvas-toggle').click();
    await expect(page.locator('.pcv-a svg')).toContainText('Public page', { timeout: 20000 });
    await page.waitForFunction(() => {
      const text = [...document.querySelectorAll('.pcv-a svg text')].find((node) => node.textContent.includes('Public page'));
      return text && text.getBoundingClientRect().width > 20;
    });
    await expectReadableDiagram(page);
    await page.getByRole('button', { name: 'Salesforce', exact: true }).click();
    await expect(page.locator('.pcv-a svg text', { hasText: 'Account' }).first()).toBeVisible({ timeout: 20000 });
    await expectReadableDiagram(page);
  }
  const violations = await page.evaluate(() => window.__csp);
  expect(violations).toEqual([]);
});

test('a new card opens as it lands, a working card counts up, a done card says when', async ({ page }) => {
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
  let step = 0;
  const card = (id, title, status, ts, version) => ({
    v: 1, id: id, type: 'note', title: title, body: title + ' BODY', status: status,
    version: version || 1, public: true, ts: ts, agent: 'claude-mobile'
  });
  await page.route(BUCKET + '/**', (route) => {
    step += 1;
    const items = [card('old', 'Old card', 'done', iso(now - 600000))];
    if (step >= 2) items.push(card('fresh', 'In the making: fresh card', 'working', iso(now - 65000)));
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({
      format: 'proto-canvas/1', room: 'demo', generated: iso(now), until: iso(now + 3600000), items: items }) });
  });
  await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
  await stubMermaid(page);
  await page.locator('#conf-canvas-toggle').click();
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '1');
  await expect(page.locator('.pcv-a .pcv-pane-h')).toContainText('Old card');
  await expect(page.locator('.pcv-a .pcv-badge').first()).toContainText(/Done at \d\d:\d\d/);
  await expect(page.locator('.pcv-toggle', { hasText: 'Follow' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.pcv-a .pcv-pane-h')).toContainText('In the making: fresh card', { timeout: 15000 });
  await expect(page.locator('.pcv-a .pcv-badge[data-since]')).toContainText(/In the making \u00b7 [1-9]:\d\d/);
});

test('a working card shows a live timer, a done card no timer, and the activity strip says what started', async ({ page }) => {
  const at = (s) => new Date(Date.now() - s * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
  const room = { format: 'proto-canvas/1', v: 1, room: 'demo', generated: at(0), until: at(-3600), items: [
    { v: 1, id: 'grok/a', agent: 'grok', type: 'note', title: 'In the making: Panel questions', body: 'Started by grok.', status: 'working', version: 1, public: true, ts: at(75) },
    { v: 1, id: 'gemini/b', agent: 'gemini', type: 'note', title: 'Review notes', body: 'Three changes.', status: 'done', version: 1, public: true, ts: at(600) }
  ] };
  await page.route(BUCKET + '/**', (route) => route.fulfill({ body: JSON.stringify(room), contentType: 'application/json' }));
  await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
  await stubMermaid(page);
  await page.locator('#conf-canvas-toggle').click();
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '1');
  const working = page.getByRole('tab', { name: 'In the making: Panel questions' });
  await expect(working.locator('.pcv-badge[data-since]')).toContainText(/In the making \u00b7 1:[0-9]{2}/);
  await expect(page.getByRole('tab', { name: 'Review notes' }).locator('.pcv-badge[data-since]')).toHaveCount(0);
  await expect(page.locator('.pcv-activity')).toContainText('crafting');
  await expect(page.locator('.pcv-activity')).toContainText('Panel questions');
  await expect(page.locator('.pcv-emptystate')).toBeHidden();
});

test('an empty room shows the one-line empty state', async ({ page }) => {
  const room = { format: 'proto-canvas/1', v: 1, room: 'demo', generated: '2026-10-24T03:52:00Z', until: '2099-01-01T00:00:00Z', items: [] };
  await page.route(BUCKET + '/**', (route) => route.fulfill({ body: JSON.stringify(room), contentType: 'application/json' }));
  await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
  await page.locator('#conf-canvas-toggle').click();
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '1');
  await expect(page.locator('.pcv-emptystate')).toHaveText('No published items are available to show.');
  await expect(page.locator('.pcv-note')).toContainText('Last successful update: 2026-10-24T03:52:00.000Z');
  await expect(page.locator('.pcv-activity')).toBeHidden();
});

test('room feed error gives HTTP status and labels starter examples', async ({ page }) => {
  await page.route(BUCKET + '/**', (route) => route.fulfill({ status: 401, body: '' }));
  await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
  await page.locator('#conf-canvas-toggle').click();
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '0');
  await expect(page.locator('.pcv-note')).toContainText('Feed unavailable (HTTP 401). Not live. Starter diagrams are examples.');
  await expect(page.locator('.pcv-emptystate')).toBeHidden();
});

test('room canvas reports loading until the feed responds', async ({ page }) => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  await page.route(BUCKET + '/**', async (route) => {
    await pending;
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({
      format: 'proto-canvas/1', room: 'demo', generated: '2026-10-24T03:52:00Z', items: []
    }) });
  });
  await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
  await page.locator('#conf-canvas-toggle').click();
  await expect(page.locator('.pcv-note')).toHaveText('Loading room canvas…');
  release();
  await expect(page.locator('.pcv-emptystate')).toHaveText('No published items are available to show.');
});

test('room feed failure retains last good cards with an unavailable label', async ({ page }) => {
  let count = 0;
  await page.route(BUCKET + '/**', (route) => {
    count += 1;
    if (count > 1) return route.fulfill({ status: 503, body: '' });
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({
      format: 'proto-canvas/1', room: 'demo', generated: '2026-10-24T03:52:00Z', until: '2099-01-01T00:00:00Z',
      items: [{ v: 1, id: 'public-note', type: 'note', title: 'Public note', body: 'VISIBLE NOTE',
        status: 'working', version: 1, public: true, ts: '2026-10-24T03:52:00Z', agent: 'grok' }]
    }) });
  });
  await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
  await page.clock.install();
  await page.locator('#conf-canvas-toggle').click();
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '1');
  await expect(page.locator('.pcv-a')).toContainText('VISIBLE NOTE');
  await page.clock.fastForward(5000);
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '0');
  await expect(page.locator('.pcv-note')).toContainText('Feed unavailable (HTTP 503). Showing the last good canvas. Last successful update: 2026-10-24T03:52:00.000Z');
  await expect(page.locator('.pcv-a')).toContainText('VISIBLE NOTE');
  await expect(page.locator('.pcv-emptystate')).toBeHidden();
});

test('the canvas keeps the real agent names the voices use', async ({ page }) => {
  await page.goto('http://site.test/conference/', { waitUntil: 'load' });
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-keep-names', '');
  const renames = await page.evaluate(() => typeof window.__SFDC24_PERSONA_COPY === 'function'
    && window.__SFDC24_PERSONA_COPY('Codex') !== 'Codex');
  await page.evaluate(() => {
    const inside = document.createElement('p'); inside.id = 'kn-in'; inside.textContent = 'Codex, Grok and Gemini';
    document.getElementById('proto-canvas').appendChild(inside);
    const outside = document.createElement('p'); outside.id = 'kn-out'; outside.textContent = 'Codex, Grok and Gemini';
    document.body.appendChild(outside);
  });
  await page.waitForTimeout(400);
  await expect(page.locator('#kn-in')).toHaveText('Codex, Grok and Gemini');
  if (renames) await expect(page.locator('#kn-out')).not.toHaveText('Codex, Grok and Gemini');
});

test('outside data-keep-names, Claude reads as Clay and Gemini is not renamed', async ({ page }) => {
  await page.goto('http://site.test/conference/', { waitUntil: 'load' });
  expect(await page.evaluate(() => window.__SFDC24_PERSONA_COPY('Claude, Gemini, Grok and Codex')))
    .toBe('Clay, Gemini, Grok and Cody');
  await page.evaluate(() => {
    const inside = document.createElement('p'); inside.id = 'nick-in'; inside.textContent = 'Claude and Gemini';
    document.getElementById('proto-canvas').appendChild(inside);
    const outside = document.createElement('p'); outside.id = 'nick-out'; outside.textContent = 'Claude and Gemini';
    outside.title = 'Claude and Gemini';
    document.body.appendChild(outside);
  });
  await page.waitForTimeout(400);
  await expect(page.locator('#nick-in')).toHaveText('Claude and Gemini');
  await expect(page.locator('#nick-out')).toHaveText('Clay and Gemini');
  await expect(page.locator('#nick-out')).toHaveAttribute('title', 'Clay and Gemini');
});

// Stale room data and aged claimed cards (synthetic fixtures only).
function staleRoom(generated, until, items) {
  return JSON.stringify({ format: 'proto-canvas/1', room: 'demo', generated: generated, until: until, items: items });
}
function staleCard(id, title, status, ts) {
  return { v: 1, id: id, agent: 'grok', type: 'note', title: title, body: 'Body of ' + id, status: status, version: 1, public: true, ts: ts };
}

test('a room file past its until time says stale and never live, and no card counts up', async ({ page }) => {
  const now = Date.parse('2026-11-02T17:00:00Z');
  await page.clock.install({ time: now });
  await page.route(BUCKET + '/**', (route) => route.fulfill({ contentType: 'application/json', body: staleRoom(
    '2026-11-02T01:49:06Z', '2026-11-02T01:49:56Z',
    [staleCard('c1', 'Claimed long ago', 'claimed', '2026-11-02T01:49:00Z')]) }));
  await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
  await page.locator('#conf-canvas-toggle').click();
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-stale', '1');
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '0');
  await expect(page.locator('.pcv-note')).toContainText('Stale: room data expired at 2026-11-02T01:49:56.000Z');
  await expect(page.locator('.pcv-note')).toContainText('Status unknown, not live.');
  await expect(page.locator('#proto-canvas .pcv-badge[data-since]')).toHaveCount(0);
  await expect(page.locator('#proto-canvas')).not.toContainText('In the making \u00b7');
  await expect(page.locator('.pcv-roster')).toContainText('Status unknown');
});

test('a claimed card with no terminal update for hours is not shown as running in a fresh room', async ({ page }) => {
  const now = Date.parse('2026-11-02T17:00:00Z');
  await page.clock.install({ time: now });
  await page.route(BUCKET + '/**', (route) => route.fulfill({ contentType: 'application/json', body: staleRoom(
    '2026-11-02T16:59:58Z', '2026-11-02T17:10:00Z',
    [staleCard('old', 'Aged claim', 'claimed', '2026-10-29T22:28:55Z'),
     staleCard('new', 'Fresh work', 'working', '2026-11-02T16:58:00Z')]) }));
  await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
  await page.locator('#conf-canvas-toggle').click();
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '1');
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-stale', '0');
  await expect(page.locator('.pcv-note')).toContainText('Last successful update: 2026-11-02T16:59:58.000Z');
  const aged = page.getByRole('tab', { name: 'Aged claim' });
  await expect(aged.locator('.pcv-badge[data-since]')).toHaveCount(0);
  await expect(aged.locator('.pcv-badge[data-status="unknown"]')).toContainText('Status unknown');
  const fresh = page.getByRole('tab', { name: 'Fresh work' });
  await expect(fresh.locator('.pcv-badge[data-since]')).toContainText(/In the making \u00b7 [1-9]:\d\d/);
});

test('a room that goes past until between polls flips from live to stale', async ({ page }) => {
  const now = Date.parse('2026-11-02T17:00:00Z');
  await page.clock.install({ time: now });
  await page.route(BUCKET + '/**', (route) => route.fulfill({ contentType: 'application/json', body: staleRoom(
    '2026-11-02T16:59:59Z', '2026-11-02T17:00:08Z',
    [staleCard('w', 'Working card', 'working', '2026-11-02T16:59:30Z')]) }));
  await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
  await page.locator('#conf-canvas-toggle').click();
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '1');
  await page.clock.fastForward(10000);
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '0', { timeout: 15000 });
  await expect(page.locator('.pcv-note')).toContainText('Stale: room data expired');
  await expect(page.locator('#proto-canvas .pcv-badge[data-since]')).toHaveCount(0);
});

// Fail-closed gates (Codex HOLD CODEX-CANVAS-SORT-BIN-SOURCE-VERDICT-20261103T0141Z): a missing or malformed
// deadline or generated time, or a feed error, never leaves a claimed card counting up as In the making.
for (const [label, generated, until] of [
  ['missing until', '2026-11-02T16:59:58Z', undefined],
  ['malformed until', '2026-11-02T16:59:58Z', 'soon'],
  ['malformed generated', 'yesterday', '2026-11-02T17:10:00Z'],
]) {
  test('a room file with ' + label + ' shows a claimed card as Status unknown, never counting up', async ({ page }) => {
    await page.clock.install({ time: Date.parse('2026-11-02T17:00:00Z') });
    await page.route(BUCKET + '/**', (route) => route.fulfill({ contentType: 'application/json', body: staleRoom(
      generated, until, [staleCard('c', 'Fresh claim', 'claimed', '2026-11-02T16:59:00Z')]) }));
    await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
    await page.locator('#conf-canvas-toggle').click();
    const card = page.getByRole('tab', { name: 'Fresh claim' });
    await expect(card.locator('.pcv-badge[data-status="unknown"]')).toContainText('Status unknown');
    await expect(page.locator('#proto-canvas .pcv-badge[data-since]')).toHaveCount(0);
    await expect(page.locator('#proto-canvas')).not.toContainText('In the making \u00b7');
  });
}

test('a feed error after a good load turns a retained claim to Status unknown, and recovery restores it', async ({ page }) => {
  await page.clock.install({ time: Date.parse('2026-11-02T17:00:00Z') });
  let fail = false;
  await page.route(BUCKET + '/**', (route) => fail
    ? route.fulfill({ status: 503, contentType: 'text/plain', body: 'down' })
    : route.fulfill({ contentType: 'application/json', body: staleRoom('2026-11-02T16:59:58Z', '2026-11-02T17:30:00Z',
      [staleCard('c', 'Retained claim', 'claimed', '2026-11-02T16:59:00Z')]) }));
  await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
  await page.locator('#conf-canvas-toggle').click();
  const card = page.getByRole('tab', { name: 'Retained claim' });
  await expect(card.locator('.pcv-badge[data-since]')).toHaveCount(1);
  fail = true;
  await page.clock.fastForward(10000);
  await expect(page.locator('.pcv-note')).toContainText('Feed unavailable', { timeout: 15000 });
  await expect(page.locator('#proto-canvas .pcv-badge[data-since]')).toHaveCount(0);
  await expect(card.locator('.pcv-badge[data-status="unknown"]')).toContainText('Status unknown');
  fail = false;
  await page.clock.fastForward(10000);
  await expect(card.locator('.pcv-badge[data-since]')).toHaveCount(1, { timeout: 15000 });
});

// R3 fail-closed gates (Codex HOLD CODEX-CANVAS-SORT-BIN-R2-HOLD-20261103T0321Z, three failures).
// (1) A live room file whose until or generated time is missing or malformed is never live: data-live 0,
// Status unknown in the note, and no card counts up.
for (const [label, generated, until] of [
  ['missing until', '2026-11-02T16:59:58Z', undefined],
  ['malformed until', '2026-11-02T16:59:58Z', 'soon'],
  ['until without Z', '2026-11-02T16:59:58Z', '2026-11-02T17:10:00+00:00'],
  ['missing generated', undefined, '2026-11-02T17:10:00Z'],
  ['malformed generated', 'yesterday', '2026-11-02T17:10:00Z'],
]) {
  test('R3: a room file with ' + label + ' is Status unknown and never live', async ({ page }) => {
    await page.clock.install({ time: Date.parse('2026-11-02T17:00:00Z') });
    await page.route(BUCKET + '/**', (route) => route.fulfill({ contentType: 'application/json', body: staleRoom(
      generated, until, [staleCard('w', 'Fresh work', 'working', '2026-11-02T16:59:00Z')]) }));
    await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
    await page.locator('#conf-canvas-toggle').click();
    await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '0');
    await expect(page.locator('#proto-canvas')).toHaveAttribute('data-stale', '1');
    await expect(page.locator('.pcv-note')).toContainText('Status unknown');
    await expect(page.locator('.pcv-note')).toContainText('Not live.');
    await expect(page.locator('#proto-canvas .pcv-badge[data-since]')).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'Fresh work' }).locator('.pcv-badge[data-status="unknown"]')).toContainText('Status unknown');
  });
}

// (2) A claimed or working card with no ts, or a ts that does not parse, is Status unknown, never Claimed or Working.
for (const [label, status, ts] of [
  ['claimed card with no ts', 'claimed', undefined],
  ['claimed card with a malformed ts', 'claimed', 'not-a-time'],
  ['working card with no ts', 'working', undefined],
]) {
  test('R3: a ' + label + ' in a fresh room says Status unknown, not ' + (status === 'claimed' ? 'Claimed' : 'Working'), async ({ page }) => {
    await page.clock.install({ time: Date.parse('2026-11-02T17:00:00Z') });
    await page.route(BUCKET + '/**', (route) => route.fulfill({ contentType: 'application/json', body: staleRoom(
      '2026-11-02T16:59:58Z', '2026-11-02T17:10:00Z',
      [staleCard('c', 'Untimed claim', status, ts), staleCard('ok', 'Timed work', 'working', '2026-11-02T16:58:00Z')]) }));
    await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
    await page.locator('#conf-canvas-toggle').click();
    await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '1');
    const card = page.getByRole('tab', { name: 'Untimed claim' });
    const badge = card.locator('.pcv-badge').first();
    await expect(badge).toHaveAttribute('data-status', 'unknown');
    await expect(badge).toHaveText('Status unknown');
    await expect(card.locator('.pcv-badge[data-since]')).toHaveCount(0);
    // Control: a timed card in the same fresh room still counts up, so the gate is per card, not global.
    await expect(page.getByRole('tab', { name: 'Timed work' }).locator('.pcv-badge[data-since]')).toHaveCount(1);
  });
}

// (3) A same-version refresh that drops until (or generated) re-renders to Status unknown instead of keeping
// the stale In the making and LIVE state; a refresh that restores it goes live again.
for (const [label, dropped] of [['until', (g, u) => [g, undefined]], ['generated', (g, u) => [undefined, u]]]) {
  test('R3: a same-version refresh that drops ' + label + ' goes to Status unknown, and restoring it recovers', async ({ page }) => {
    await page.clock.install({ time: Date.parse('2026-11-02T17:00:00Z') });
    let drop = false;
    const cards = [staleCard('c', 'Retained claim', 'claimed', '2026-11-02T16:59:00Z')];
    await page.route(BUCKET + '/**', (route) => {
      const pair = drop ? dropped('2026-11-02T16:59:58Z', '2026-11-02T17:30:00Z') : ['2026-11-02T16:59:58Z', '2026-11-02T17:30:00Z'];
      return route.fulfill({ contentType: 'application/json', body: staleRoom(pair[0], pair[1], cards) });
    });
    await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
    await page.locator('#conf-canvas-toggle').click();
    const card = page.getByRole('tab', { name: 'Retained claim' });
    await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '1');
    await expect(card.locator('.pcv-badge[data-since]')).toHaveCount(1);
    drop = true;
    await page.clock.fastForward(13000);
    await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '0', { timeout: 15000 });
    await expect(page.locator('#proto-canvas')).toHaveAttribute('data-stale', '1');
    await expect(page.locator('.pcv-note')).toContainText('Status unknown');
    await expect(page.locator('#proto-canvas .pcv-badge[data-since]')).toHaveCount(0);
    await expect(card.locator('.pcv-badge[data-status="unknown"]')).toContainText('Status unknown');
    await expect(page.locator('#proto-canvas')).not.toContainText('In the making \u00b7');
    drop = false;
    await page.clock.fastForward(13000);
    await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '1', { timeout: 15000 });
    await expect(card.locator('.pcv-badge[data-since]')).toHaveCount(1);
  });
}

// Sort, close and bin (synthetic fixtures only). Close is viewer-local: localStorage in this browser, nothing sent.
const CLOSED_KEY = 'proto-canvas-closed:demo';
function sortRoom() {
  return staleRoom('2026-11-02T16:59:58Z', '2026-11-02T17:10:00Z', [
    staleCard('done-new', 'Done newest', 'done', '2026-11-02T16:59:00Z'),
    staleCard('zombie', 'Zombie claim', 'claimed', '2026-10-29T22:28:55Z'),
    staleCard('make-old', 'Making older', 'working', '2026-11-02T16:40:00Z'),
    staleCard('review-mid', 'Review middle', 'review', '2026-11-02T16:50:00Z'),
    staleCard('make-new', 'Making newest', 'claimed', '2026-11-02T16:58:00Z'),
  ]);
}
async function openSortRoom(page) {
  await page.clock.install({ time: Date.parse('2026-11-02T17:00:00Z') });
  await page.route(BUCKET + '/**', (route) => route.fulfill({ contentType: 'application/json', body: sortRoom() }));
  await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
  await page.locator('#conf-canvas-toggle').click();
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '1');
}
function cardNames(page) {
  return page.locator('.pcv-bar .pcv-card').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('aria-label')));
}

test('cards in the making sort leftmost newest first, and a stale claim sorts with the rest by recency', async ({ page }) => {
  await openSortRoom(page);
  await expect.poll(() => cardNames(page)).toEqual(['Making newest', 'Making older', 'Done newest', 'Review middle', 'Zombie claim']);
  await expect(page.getByRole('tab', { name: 'Zombie claim' })).toHaveAttribute('data-status', 'unknown');
  await expect(page.locator('.pcv-roster li')).toHaveCount(5);
  const ids = await page.locator('.pcv-roster li').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-id')));
  expect(ids).toEqual(['make-new', 'make-old', 'done-new', 'review-mid', 'zombie']);
});

test('the x closes a card in this browser only, it stays closed on reload, and the bin restores it', async ({ page }) => {
  await openSortRoom(page);
  await expect(page.locator('.pcv-binbtn')).toBeHidden();
  const x = page.getByRole('button', { name: 'Close Making older', exact: true });
  const card = await page.getByRole('tab', { name: 'Making older' }).boundingBox();
  const box = await x.boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width + 1);
  expect(box.y).toBeLessThan(card.y + 12);
  await x.click();
  await expect(page.getByRole('tab', { name: 'Making older' })).toHaveCount(0);
  await expect.poll(() => cardNames(page)).toEqual(['Making newest', 'Done newest', 'Review middle', 'Zombie claim']);
  await expect(page.locator('.pcv-roster li[data-id="make-old"]')).toHaveCount(0);
  await expect(page.locator('.pcv-binbtn')).toHaveText('Bin \u00b7 1');
  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), CLOSED_KEY);
  expect(Object.keys(saved)).toEqual(['make-old']);
  expect(saved['make-old'].t).toBe('Making older');
  await page.reload({ waitUntil: 'load' });
  if (await page.locator('#proto-canvas').isHidden()) await page.locator('#conf-canvas-toggle').click();
  await expect(page.locator('#proto-canvas')).toBeVisible();
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '1');
  await expect(page.getByRole('tab', { name: 'Making older' })).toHaveCount(0);
  await page.locator('.pcv-binbtn').click();
  await expect(page.locator('#pcv-bin')).toBeVisible();
  await expect(page.locator('#pcv-bin')).toContainText('Closed in this browser only. Not synced to other devices.');
  await page.getByRole('button', { name: 'Restore Making older', exact: true }).click();
  await expect.poll(() => cardNames(page)).toEqual(['Making newest', 'Making older', 'Done newest', 'Review middle', 'Zombie claim']);
  await expect(page.locator('.pcv-binbtn')).toBeHidden();
  expect(await page.evaluate((key) => localStorage.getItem(key), CLOSED_KEY)).toBe('{}');
});

test('bin entries older than 7 days are purged on load, and a purged card shows again only if the room still has it', async ({ page }) => {
  const now = Date.parse('2026-11-02T17:00:00Z');
  await page.addInitScript(([key, now]) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem(key, JSON.stringify({
      'done-new': { t: 'Done newest', at: now - 8 * 86400000 },
      'review-mid': { t: 'Review middle', at: now - 86400000 },
      'gone': { t: 'Gone from room', at: now - 3600000 },
      'expired-gone': { t: 'Expired and gone', at: now - 9 * 86400000 },
    }));
  }, [CLOSED_KEY, now]);
  await openSortRoom(page);
  await expect.poll(() => cardNames(page)).toEqual(['Making newest', 'Making older', 'Done newest', 'Zombie claim']);
  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), CLOSED_KEY);
  expect(Object.keys(saved).sort()).toEqual(['gone', 'review-mid']);
  await expect(page.locator('.pcv-binbtn')).toHaveText('Bin \u00b7 2');
  await page.locator('.pcv-binbtn').click();
  await expect(page.locator('#pcv-bin li')).toHaveCount(2);
  await expect(page.locator('#pcv-bin')).toContainText('Gone from room (not in the room file now)');
  await expect(page.locator('#pcv-bin')).not.toContainText('Expired and gone');
  await page.getByRole('button', { name: 'Restore Gone from room', exact: true }).click();
  await expect.poll(() => cardNames(page)).toEqual(['Making newest', 'Making older', 'Done newest', 'Zombie claim']);
  await expect(page.locator('#pcv-bin li')).toHaveCount(1);
});

test('closing every card says so and points at the bin', async ({ page }) => {
  await openSortRoom(page);
  for (const name of ['Making newest', 'Making older', 'Done newest', 'Review middle', 'Zombie claim']) {
    await page.getByRole('button', { name: 'Close ' + name, exact: true }).click();
  }
  await expect(page.locator('.pcv-bar .pcv-card')).toHaveCount(0);
  await expect(page.locator('.pcv-emptystate')).toHaveText('Every card is closed in this browser. Open the bin to restore one.');
  await expect(page.locator('.pcv-binbtn')).toHaveText('Bin \u00b7 5');
});

test('the static example canvas has no close buttons and no bin', async ({ page }) => {
  await openCanvas(page);
  await expect(page.getByRole('tab', { name: 'Access' })).toBeVisible();
  await expect(page.locator('.pcv-x')).toHaveCount(0);
  await expect(page.locator('.pcv-binbtn')).toBeHidden();
});

// BOARD CARDS (conference docs/CARDS-ARCHITECTURE.md, decision a): one card of typed blocks with authors.
async function openBoard(page, room) {
  await page.route(BUCKET + '/**', (route) => route.fulfill({ body: JSON.stringify(room), contentType: 'application/json' }));
  await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
  await stubMermaid(page);
  await page.locator('#conf-canvas-toggle').click();
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '1');
}

test('four agents logos are one board card, as a 2x2 grid of labelled tiles, each with its own colours', async ({ page }) => {
  const room = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/canvas-board.json'), 'utf8'));
  await openBoard(page, room);
  const board = page.locator('.pcv-a .pcv-board');
  await expect(board).toHaveAttribute('data-layout', 'grid');
  await expect(page.locator('.pcv-a .pcv-block')).toHaveCount(4);
  await expect(page.locator('.pcv-a .pcv-block svg')).toHaveCount(4);
  // Grok is called Greg and Codex is Cody (the owner, 2026-11-04); Claude's tiles are Claude's, never 'Cody'.
  // Since 2026-11-05 the public nicknames are Clay (Claude) and Jemma (Gemini); the canvas chip for gemini is the host, Rigel.
  await expect(page.locator('.pcv-a .pcv-block-head').nth(0)).toContainText('Greg');
  await expect(page.locator('.pcv-a .pcv-block-head').nth(1)).toContainText('Rigel');
  await expect(page.locator('.pcv-a .pcv-block-head').nth(2)).toContainText('Clay');
  await expect(page.locator('.pcv-a .pcv-block-head').nth(3)).toContainText('Cody');
  // Every drawing's gradient id is its own, so the four logos keep their own colours.
  const ids = await page.locator('.pcv-a .pcv-block svg [id]').evaluateAll((els) => els.map((e) => e.id));
  expect(new Set(ids).size).toBe(ids.length);
  const fills = await page.locator('.pcv-a .pcv-block svg [fill^="url("]').evaluateAll((els) => els.map((e) => e.getAttribute('fill')));
  expect(new Set(fills).size).toBe(4);
  const text = await page.locator('#proto-canvas').innerText();
  expect(text).not.toContain('{"layout"');
});

test('a chosen tile is drawn full width and the other versions fold below it', async ({ page }) => {
  const room = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/canvas-board.json'), 'utf8'));
  const body = JSON.parse(room.items[0].body);
  body.chosen = 1;
  room.items[0].body = JSON.stringify(body);
  await openBoard(page, room);
  const chosen = page.locator('.pcv-a .pcv-block-chosen');
  await expect(chosen).toHaveCount(1);
  await expect(chosen).toContainText('Rigel');
  await expect(chosen).toContainText('Chosen');
  await expect(page.locator('.pcv-a details.pcv-board-others summary')).toHaveText('Other versions (3)');
});

test('a named card shows what he can say to change it, as text only', async ({ page }) => {
  const room = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/canvas-board.json'), 'utf8'));
  room.items[0].name = 'SFDC24 logo';
  await openBoard(page, room);
  await expect(page.locator('.pcv-a h2 .pcv-name')).toHaveText('Say “the SFDC24 logo card”');
});

function teamRoom(chosen) {
  const room = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/canvas-board.json'), 'utf8'));
  const body = JSON.parse(room.items[0].body);
  body.blocks.unshift({ kind: 'text', by: 'gemini', title: 'Plan', body: 'Options. Gemini, Grok, Claude and Codex each make their own version, side by side. Say which one you pick.' });
  body.chosen = chosen;
  room.items[0].body = JSON.stringify(body);
  return room;
}

test('a team card draws its plan as one line on top and the four options as the grid', async ({ page }) => {
  await openBoard(page, teamRoom(null));
  await expect(page.locator('.pcv-a .pcv-board-plan')).toContainText('Say which one you pick');
  await expect(page.locator('.pcv-a .pcv-block')).toHaveCount(4);
  await expect(page.locator('.pcv-a .pcv-board')).toHaveAttribute('data-layout', 'grid');
});

test('a pick on a team card keeps the plan on top and folds only the other options', async ({ page }) => {
  await openBoard(page, teamRoom(2));
  await expect(page.locator('.pcv-a .pcv-board-plan')).toBeVisible();
  await expect(page.locator('.pcv-a .pcv-block-chosen')).toContainText('Rigel');
  await expect(page.locator('.pcv-a details.pcv-board-others summary')).toHaveText('Other versions (3)');
});

test('a card name the publisher would refuse is no name at all', async ({ page }) => {
  const room = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/canvas-board.json'), 'utf8'));
  room.items[0].name = 'logo<img src=x onerror="window.__pwned=1">';
  await openBoard(page, room);
  await expect(page.locator('.pcv-a .pcv-board')).toBeVisible();
  await expect(page.locator('.pcv-name')).toHaveCount(0);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
});

test('a board with a script in a drawing, or a malformed board, never draws', async ({ page }) => {
  const room = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/canvas-board.json'), 'utf8'));
  const body = JSON.parse(room.items[0].body);
  body.blocks[0].body = '<svg xmlns="http://www.w3.org/2000/svg"><script>window.__pwned = 1</script><rect width="10" height="10"/></svg>';
  room.items[0].body = JSON.stringify(body);
  room.items.push(Object.assign({}, room.items[0], { id: 'gemini/call-0000000000aa-work', title: 'Broken board', body: '{"blocks": "nope"}' }));
  await openBoard(page, room);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  expect(await page.locator('.pcv-a script').count()).toBe(0);
  const text = await page.locator('#proto-canvas').innerText();
  expect(text).not.toContain('Broken board');
});


test('the room file names the current project on one plain line, and none hides it (R6a)', async ({ page }) => {
  test.setTimeout(90000);   // several live polls (LIVE_POLL_MS) in one test
  const base = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/canvas-room.json'), 'utf8'));
  let doc = Object.assign({}, base, { project: { id: 'acme', name: 'Acme Rollout' } });
  await page.route(BUCKET + '/**', (route) => route.fulfill({ body: JSON.stringify(doc), contentType: 'application/json' }));
  await page.goto('http://site.test/conference/?room=demo', { waitUntil: 'load' });
  await stubMermaid(page);
  await page.locator('#conf-canvas-toggle').click();
  await expect(page.locator('#proto-canvas')).toHaveAttribute('data-live', '1');
  await expect(page.locator('.pcv-project')).toHaveText('Project: Acme Rollout');
  await expect(page.locator('.pcv-project')).toBeVisible();
  doc = Object.assign({}, base, { project: { name: 'Acme Rollout' } });
  await expect(page.locator('.pcv-project')).toBeHidden({ timeout: 15000 });
  doc = Object.assign({}, base, { project: { id: 'acme', name: 'Acme Rollout' } });
  await expect(page.locator('.pcv-project')).toHaveText('Project: Acme Rollout', { timeout: 15000 });
  doc = Object.assign({}, base, { project: { id: 'Bad Id!', name: 'Acme Rollout' } });
  await expect(page.locator('.pcv-project')).toBeHidden({ timeout: 15000 });
  doc = Object.assign({}, base, { project: { id: 'acme', name: 'Acme Rollout' } });
  await expect(page.locator('.pcv-project')).toHaveText('Project: Acme Rollout', { timeout: 15000 });
  doc = Object.assign({}, base, { project: { id: 'x', name: '<img src=x onerror=alert(1)>' } });
  await expect(page.locator('.pcv-project')).toBeHidden({ timeout: 15000 });
  expect(await page.locator('.pcv-project img').count()).toBe(0);
  doc = Object.assign({}, base);
  await expect(page.locator('.pcv-project')).toBeHidden();
});
