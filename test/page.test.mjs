// The "has moved" page in a real browser: it sends visitors on, runs no script and leaves stored marks alone.
// The new address is answered here, so nothing leaves the machine. BROWSER=webkit uses Safari's engine.
// SHOTS names a folder to save pictures in.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import { after, test } from 'node:test';
import { chromium, webkit } from 'playwright';

const BASE = '/life-in-the-uk/';
const NEW = 'https://lituk.amoraide.dev/';
const SITE = new URL('../site/', import.meta.url);
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript' };
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const { BROWSER = 'chrome', SHOTS } = process.env;

const server = createServer((request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  const name = path.startsWith(BASE) ? path.slice(BASE.length) || 'index.html' : '';
  const found = /^[\w-]+\.\w+$/.test(name) && existsSync(new URL(name, SITE));
  response.writeHead(found ? 200 : 404, { 'content-type': TYPES[extname(name)] ?? 'text/plain' });
  response.end(found ? readFileSync(new URL(name, SITE)) : '');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await (BROWSER === 'webkit' ? webkit.launch() : chromium.launch({ channel: 'chrome' }));
after(async () => {
  await browser.close();
  server.close();
});

async function open(options = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...options });
  const asked = [];
  const errors = [];
  await context.route(
    (to) => to.origin !== origin,
    (route) => {
      asked.push({ url: route.request().url(), referrer: route.request().headers().referer });
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>new</title>' });
    },
  );
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  return { context, page, asked, errors };
}

/** Opens the page without its refresh, so that it stays long enough to be looked at. */
async function openStill(options) {
  const opened = await open(options);
  const html = readFileSync(new URL('index.html', SITE), 'utf8').replace(/<meta http-equiv="refresh"[^>]*>/, '');
  await opened.context.route(`${origin}${BASE}`, (route) => route.fulfill({ contentType: TYPES['.html'], body: html }));
  await opened.page.goto(`${origin}${BASE}`);
  return opened;
}

test('only the page and its style sheet are published, and the page has no script', () => {
  assert.deepEqual(readdirSync(SITE).sort(), ['index.html', 'move.css']);
  const html = readFileSync(new URL('index.html', SITE), 'utf8');
  assert.doesNotMatch(html, /<script|<noscript|<button|\son\w+=|javascript:|script-src/i);
});

for (const javaScriptEnabled of [true, false]) {
  test(`goes straight to the new address with no referrer or way back, JavaScript ${javaScriptEnabled ? 'on' : 'off'}`, async () => {
    for (const hash of ['', '#progress=0123455', '#moved=0123455']) {
      const { context, page, asked, errors } = await open({ javaScriptEnabled });
      await page.goto('about:blank');
      await page.goto(`${origin}${BASE}${hash}`);
      await page.waitForURL(NEW);
      assert.deepEqual(asked, [{ url: NEW, referrer: undefined }]);
      await page.goBack();
      assert.equal(page.url(), 'about:blank');
      assert.deepEqual(errors, []);
      await context.close();
    }
  });
}

test('marks kept for the old address are left exactly as they were', async () => {
  const stored = { 'life-uk-study-1': '{"marks":{"a question":"yes"}}', 'life-uk-sync-1': '{"on":true}' };
  const { context, page, errors } = await open();
  // A page of the same origin that is not the one under test, to put the marks there and read them back.
  await context.route(`${origin}/store`, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto(`${origin}/store`);
  await page.evaluate((all) => {
    for (const [key, value] of Object.entries(all)) localStorage.setItem(key, value);
  }, stored);
  await page.goto(`${origin}${BASE}`);
  await page.waitForURL(NEW);
  await page.goto(`${origin}/store`);
  assert.deepEqual(await page.evaluate(() => ({ ...localStorage })), stored);
  assert.deepEqual(errors, []);
  await context.close();
});

test('has a plain link and a canonical address, readable and accessible in light and dark', async () => {
  for (const colorScheme of ['light', 'dark']) {
    // The policy would refuse the checker's script, so it is bypassed here only.
    const { context, page, asked, errors } = await openStill({ bypassCSP: true, colorScheme });
    const link = page.getByRole('link', { name: 'lituk.amoraide.dev' });
    assert.equal(await link.getAttribute('href'), NEW);
    assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), NEW);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, `moved-${colorScheme}.png`), caret: 'initial' });
    }
    await page.addScriptTag({ content: AXE });
    const found = await page.evaluate(async () => (await axe.run()).violations.map((one) => one.id));
    assert.deepEqual(found, [], colorScheme);
    assert.deepEqual(asked, []);
    assert.deepEqual(errors, []);
    // By keyboard: Playwright's WebKit on this Mac does not land mouse clicks.
    await link.press('Enter');
    await page.waitForURL(NEW);
    await context.close();
  }
});

test('the security policy stops injected scripts and styles', async () => {
  const { context, page } = await openStill();
  const ran = await page.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'window.injected = true';
    document.body.append(script);
    document.body.setAttribute('style', 'color: rgb(1, 2, 3)');
    return [window.injected === true, getComputedStyle(document.body).color === 'rgb(1, 2, 3)'];
  });
  assert.deepEqual(ran, [false, false]);
  await context.close();
});
