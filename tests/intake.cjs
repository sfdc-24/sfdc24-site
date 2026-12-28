const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {test} = require('node:test');

// The contract changed on 2026-12-27 (owner: one form for every request, and
// no control that opens an email program). /intake/ was a second form that
// posted to Salesforce Web-to-Lead. It is now an alias: it sends its visitor to
// the request form on /preview/ and keeps no form of its own. The form tests
// that were here tested markup that no longer ships; the form they covered is
// in this file's history. What is pinned now is the redirect, the absence of a
// second form, and that the one form is really there to land on.
// Test the actual served source.
const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const html = read('intake/index.html');
const FORM = '/preview/#apply';

function attributes(tag) {
  return Object.fromEntries([...tag.matchAll(/\s([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)]
    .map(([, name, double, single, bare]) => [name.toLowerCase(), double ?? single ?? bare ?? '']));
}
const head = (html.match(/<head[\s\S]*?<\/head>/i) || [''])[0];
const metas = [...head.matchAll(/<meta\b[^>]*>/gi)].map(([tag]) => attributes(tag));
const inlineScripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
  .filter(([, raw]) => !Object.hasOwn(attributes('<script ' + raw + '>'), 'src'))
  .map(([, , body]) => body);

test('the page sends a browser to the request form without scripting', () => {
  const refresh = metas.filter(m => (m['http-equiv'] || '').toLowerCase() === 'refresh');
  assert.equal(refresh.length, 1, 'exactly one meta refresh');
  const [, delay, target] = refresh[0].content.match(/^\s*(\d+)\s*;\s*url=(.*)$/i) || [];
  assert.equal(delay, '0', 'the refresh must not make a visitor wait');
  assert.equal(target, FORM);
});

test('the page sends a browser to the request form with scripting, before anything else loads', () => {
  assert.equal(inlineScripts.length, 1, 'the page must contain exactly one inline script');
  const calls = [];
  vm.runInNewContext(inlineScripts[0], {location: {replace: url => calls.push(url)}});
  assert.deepEqual(calls, [FORM]);
  // replace(), not assign(): Back must not return to a page that bounces forward again.
  assert.doesNotMatch(inlineScripts[0], /location\.(?:assign|href)/);
  const firstSrc = html.search(/<script\b[^>]*\bsrc=/i);
  assert.ok(html.indexOf(inlineScripts[0]) < firstSrc, 'the redirect runs before the first loaded script');
});

test('a reader whose browser does neither still has the link, in the page body', () => {
  const main = (html.match(/<main\b[\s\S]*?<\/main>/i) || [''])[0];
  const links = [...main.matchAll(/<a\b[^>]*>/gi)].map(([tag]) => attributes(tag).href);
  assert.deepEqual(links, [FORM]);
  assert.match(main, /<h1>The request form has moved<\/h1>/);
});

test('the page is not a second form and opens no email program', () => {
  assert.doesNotMatch(html, /<form\b/i);
  assert.doesNotMatch(html, /<(?:input|textarea|select|button)\b/i);
  assert.doesNotMatch(html, /webto\.salesforce\.com|WebToLead|Web-to-Lead/i);
  assert.doesNotMatch(html, /mailto:/i);
  const csp = metas.find(m => (m['http-equiv'] || '').toLowerCase() === 'content-security-policy');
  assert.ok(csp, 'the page keeps a Content-Security-Policy');
  assert.match(csp.content, /form-action 'none'/, 'the page may not post a form anywhere');
});

test('search engines are pointed at the form page, not at the alias', () => {
  assert.ok(metas.some(m => m.name === 'robots' && /noindex/.test(m.content)), 'the alias is noindex');
  assert.match(head, /<link rel="canonical" href="https:\/\/www\.sfdc24\.com\/preview\/">/);
  assert.doesNotMatch(read('sitemap.xml'), /\/intake\//, 'the sitemap still lists the alias');
});

test('the request form the alias lands on exists, with the anchor the alias names', () => {
  const preview = read('preview/index.html');
  const section = (preview.match(/<section\b[^>]*\bid="apply"[\s\S]*?<\/section>/i) || [''])[0];
  assert.ok(section, '/preview/ has no #apply section');
  assert.match(section, /<form\b[^>]*\bid="pv-form"/);
  for (const name of ['want', 'email', 'role', 'interest']) {
    assert.match(section, new RegExp('name="' + name + '"'), `the request form lost its ${name} field`);
  }
  assert.match(section, /<button\b[^>]*type="submit"/);
});

test('no page links to the alias; links go to the request form itself', () => {
  const pages = [];
  (function walk(dir, prefix) {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      if (entry.name.startsWith('.') || ['node_modules', 'tests', 'docs'].includes(entry.name)) continue;
      const rel = prefix ? prefix + '/' + entry.name : entry.name;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), rel);
      else if (entry.name.endsWith('.html')) pages.push(rel);
    }
  })(root, '');
  assert.ok(pages.length > 30, 'the page walk found too few pages to mean anything');
  for (const rel of pages) {
    assert.doesNotMatch(read(rel), /href="(?:https:\/\/www\.sfdc24\.com)?\/intake\/?"/, `${rel} links to /intake/`);
  }
});

test('the privacy page describes the form a visitor now reaches, not the retired one', () => {
  const privacy = read('privacy/index.html');
  assert.match(privacy, /<h2>The request form<\/h2>/);
  assert.match(privacy, /The <a href="\/preview\/#apply">request form<\/a> asks what you are looking for, your company email, your role, your experience with AI and your interest in AI\./);
  assert.doesNotMatch(privacy, /Web-to-Lead|intake form/i);
});
