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
  await page.waitForURL(`${NEW}#moved=${id}5`);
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

/** Opens the page with marks already sent three times, so that it stays and shows the buttons. */
async function openSpent(options) {
  const opened = await open(options);
  await opened.context.addInitScript(
    ([at, q, sent]) => {
      if (location.origin !== at || sessionStorage.getItem('set')) return;
      sessionStorage.setItem('set', '1');
      localStorage.setItem('life-uk-study-1', JSON.stringify({ marks: { [q]: 'yes' } }));
      localStorage.setItem('life-uk-moved-1', sent);
      localStorage.setItem('other', 'kept');
    },
    [origin, question, `3 #moved=${id}5`],
  );
  return opened;
}

// Playwright's WebKit on this Mac does not land mouse clicks, even on a plain page, so it uses the keyboard there.
const activate = (button) => (BROWSER === 'webkit' ? button.press('Enter') : button.click());

const keys = (page) => page.evaluate(() => Object.keys(localStorage).sort());

test('the buttons work from the keyboard, show focus, fit a phone and pass the accessibility check', async () => {
  for (const colorScheme of ['light', 'dark']) {
    const { context, page, asked, errors } = await openSpent({ colorScheme, reducedMotion: 'reduce', bypassCSP: true });
    await page.goto(`${origin}${BASE}`);
    const bring = page.getByRole('button', { name: 'Bring my progress' });
    await bring.waitFor();
    assert.doesNotMatch(await page.innerText('main'), /You should be taken|If it asks/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.keyboard.press(BROWSER === 'webkit' ? 'Alt+Tab' : 'Tab');
    await page.keyboard.press(BROWSER === 'webkit' ? 'Alt+Tab' : 'Tab');
    assert.equal(await bring.evaluate((b) => b === document.activeElement && getComputedStyle(b).outlineStyle), 'solid');
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, `choices-${colorScheme}.png`), caret: 'initial' });
    }
    await page.addScriptTag({ content: AXE });
    const check = () => page.evaluate(async () => (await axe.run()).violations.map((one) => one.id));
    assert.deepEqual(await check(), [], colorScheme);

    await page.getByRole('button', { name: 'Delete the copy at this address' }).press('Enter');
    const keep = page.getByRole('button', { name: 'Keep it' });
    assert.ok(await keep.evaluate((b) => b === document.activeElement), 'focus moves to the safe choice');
    assert.equal(await bring.isVisible(), false);
    assert.deepEqual(await check(), [], colorScheme);
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `delete-${colorScheme}.png`), caret: 'initial' });
    assert.equal((await keys(page)).length, 3);
    await activate(page.getByRole('button', { name: 'Yes, delete it' }));
    await page.getByText('has been deleted').waitFor();
    assert.deepEqual(await keys(page), ['other']);
    assert.deepEqual(asked, []);
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test('the fourth visit stays, and "Go to the new page" sends nothing', async () => {
  const { context, page, asked, errors } = await openSpent();
  await page.goto(`${origin}${BASE}`);
  await activate(page.getByRole('button', { name: 'Go to the new page' }));
  await page.waitForURL(NEW);
  assert.deepEqual(asked, [{ url: NEW, referrer: undefined }]);
  assert.deepEqual(errors, []);
  await context.close();
});

test('in a frame the buttons do nothing', async () => {
  const { context, page } = await openSpent();
  await context.route(`${origin}/frame`, (route) =>
    route.fulfill({ contentType: 'text/html', body: `<iframe src="${BASE}" width="390" height="800"></iframe>` }),
  );
  await page.goto(`${origin}/frame`);
  const frame = page.frameLocator('iframe');
  await frame.getByRole('button', { name: 'Bring my progress' }).waitFor();
  // Counts the presses that arrive, so that a press which never happened cannot pass.
  await frame.locator('body').evaluate((body) => {
    body.addEventListener('click', () => {
      body.dataset.presses = Number(body.dataset.presses ?? 0) + 1;
    });
  });
  await activate(frame.getByRole('button', { name: 'Delete the copy at this address' }));
  await activate(frame.getByRole('button', { name: 'Go to the new page' }));
  assert.equal(await frame.locator('body').getAttribute('data-presses'), '2');
  assert.equal(await frame.getByRole('button', { name: 'Yes, delete it' }).isVisible(), false);
  assert.equal(await frame.getByRole('button', { name: 'Bring my progress' }).isVisible(), true);
  await context.close();
});
