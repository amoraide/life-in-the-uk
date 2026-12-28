// The redirect page in a real browser: what is published, the security policy, and no script errors.
// The new address is answered here, so nothing leaves the machine. BROWSER=webkit uses Safari's engine.
// SHOTS names a folder to save pictures in.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import { after, test } from 'node:test';
import { chromium, webkit } from 'playwright';

const BASE = '/life-in-the-uk/';
const NEW = 'https://lituk.amoraide.dev/';
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript' };
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const { BROWSER = 'chrome', SHOTS } = process.env;
const [[question, id]] = JSON.parse(readFileSync(new URL('./fixtures/questions.json', import.meta.url), 'utf8'));

const server = createServer((request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  const name = path.startsWith(BASE) ? path.slice(BASE.length) || 'index.html' : '';
  const body = ['index.html', 'move.js', 'move.css'].includes(name) && readFileSync(new URL(`../site/${name}`, import.meta.url));
  response.writeHead(body ? 200 : 404, { 'content-type': TYPES[extname(name)] ?? 'text/plain' });
  response.end(body || '');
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

test('takes stored marks to the new address, with no referrer and no way back to the old page', async () => {
  const { context, page, asked, errors } = await open();
  await context.addInitScript(
    ([at, q]) => {
      if (location.origin === at) localStorage.setItem('life-uk-study-1', JSON.stringify({ marks: { [q]: 'yes' } }));
    },
    [origin, question],
  );
  await page.goto('about:blank');
  await page.goto(`${origin}${BASE}`);
  await page.waitForURL(`${NEW}#progress=${id}5`);
  assert.deepEqual(asked, [{ url: NEW, referrer: undefined }]);
  await page.goBack();
  assert.equal(page.url(), 'about:blank');
  assert.deepEqual(errors, []);
  await context.close();
});

test('without JavaScript there is a plain link and an explanation, readable in light and dark', async () => {
  for (const colorScheme of ['light', 'dark']) {
    const { context, page, asked, errors } = await open({ javaScriptEnabled: false, colorScheme });
    await page.goto(`${origin}${BASE}`);
    assert.equal(await page.getByRole('link', { name: 'lituk.amoraide.dev' }).getAttribute('href'), NEW);
    assert.match(await page.textContent('body'), /JavaScript is off/);
    assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), NEW);
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, `moved-${colorScheme}.png`), caret: 'initial' });
    }
    assert.deepEqual(asked, []);
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test('contrast and structure pass an accessibility check in light and dark', async () => {
  for (const colorScheme of ['light', 'dark']) {
    // The policy would refuse the checker's script, so it is bypassed here only. The script that moves on is held back.
    const { context, page } = await open({ bypassCSP: true, colorScheme });
    await context.route(`${origin}${BASE}move.js`, (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
    await page.goto(`${origin}${BASE}`);
    await page.addScriptTag({ content: AXE });
    const found = await page.evaluate(async () => (await axe.run()).violations.map((one) => one.id));
    assert.deepEqual(found, [], colorScheme);
    await context.close();
  }
});

test('the security policy stops injected scripts and styles', async () => {
  const { context, page } = await open();
  await context.route(`${origin}${BASE}move.js`, (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.goto(`${origin}${BASE}`);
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
