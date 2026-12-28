// Opens the page as a visitor gets it: under /life-in-the-uk/, with the main site's shared files beside it.
// SITE_FILES names a folder with those files. Without it they come from the live site.
// The main site's bar.js does nothing here unless a test answers for it, or BAR_FILE names the real one.
// BROWSER=webkit runs the same tests in Safari's engine. SHOTS names a folder to save pictures in.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import { PROGRESS, SIGN_IN } from './fake-service.mjs';

const BASE = '/life-in-the-uk/';
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
const SHARED = ['/design-system.css', '/theme.js', '/account.js', '/favicon.svg'];
const { SITE_FILES, BAR_FILE, SITE_DIR, BROWSER = 'chrome', SHOTS } = process.env;
const SITE = SITE_DIR ?? fileURLToPath(new URL('../site/', import.meta.url));

const shared = new Map(
  await Promise.all(
    SHARED.map(async (path) => {
      if (SITE_FILES) return [path, readFileSync(join(SITE_FILES, path))];
      const response = await fetch(`https://amoraide.dev${path}`);
      assert.ok(response.ok, `${path}: ${response.status}`);
      return [path, Buffer.from(await response.arrayBuffer())];
    }),
  ),
);

shared.set('/shared/bar.js', BAR_FILE ? readFileSync(BAR_FILE) : '// Nothing to change.');

const server = createServer((request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  let body = shared.get(path);
  let name = path;
  if (path.startsWith(BASE)) {
    name = path.slice(BASE.length) || 'index.html';
    if (['index.html', 'study.css', 'study.js', 'saved-progress.js', 'data.js', 'load-bar.js'].includes(name)) {
      body = readFileSync(join(SITE, name));
    }
  }
  response.writeHead(body ? 200 : 404, { 'content-type': TYPES[extname(name)] ?? 'text/plain' });
  response.end(body);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
export const url = `http://127.0.0.1:${server.address().port}${BASE}`;

const browser = await (BROWSER === 'webkit' ? webkit.launch() : chromium.launch({ channel: 'chrome' }));
export const errors = [];
export const outside = [];
after(async () => {
  await browser.close();
  server.close();
  assert.deepEqual(errors, [], 'script errors');
  assert.deepEqual(outside, [], 'requests to other sites');
});

/** A new visitor's page, on a phone unless `options` says otherwise. */
export async function open(options = {}, { address = url, prepare, fake } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, ...options });
  // Nobody is signed in. Nothing else outside this server may be asked for.
  await context.route(
    (to) => !to.href.startsWith(new URL('/', url).href),
    (route) => {
      const to = route.request().url();
      if (fake && (to.startsWith(`${SIGN_IN}/`) || to.startsWith(`${PROGRESS}/`) || to === SIGN_IN || to === PROGRESS)) {
        return fake.handle(route, new URL(url).origin);
      }
      if (to === 'https://auth.amoraide.dev/me') {
        const headers = { 'access-control-allow-origin': new URL(url).origin, 'access-control-allow-credentials': 'true' };
        return route.fulfill({ status: 200, headers, json: { signedIn: false } });
      }
      outside.push(to);
      return route.abort();
    },
  );
  if (prepare) await prepare(context);
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  // The fake service refuses on purpose (409, 401, 413, 429, 503); the browser logs each one as a failed resource.
  page.on('console', (message) => {
    const text = message.text();
    // A test that takes the fake progress service down expects those calls to fail.
    const down = fake?.down && message.location().url.startsWith(`${PROGRESS}/`) && /^Failed to load resource/.test(text);
    // In a screenshot run, WebKit logs the style Playwright adds to take the picture; the page itself adds none.
    const shotStyle = SHOTS && /Refused to apply a stylesheet/.test(text);
    if (
      message.type() === 'error' &&
      !shotStyle &&
      !down &&
      !(fake && /Failed to load resource.*status of (401|409|413|429|503)/.test(text))
    )
      errors.push(text);
  });
  await page.goto(address);
  return page;
}

export async function shoot(page, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  // caret: 'initial' stops Playwright from adding a style element, which the page’s CSP refuses.
  await page.screenshot({ path: join(SHOTS, `${name}.png`), caret: 'initial' });
}

const source = readFileSync(new URL('../site/data.js', import.meta.url), 'utf8');
export const { topics, story } = JSON.parse(source.slice(source.indexOf('{'), source.lastIndexOf('}') + 1));
export const all = topics.flatMap((topic) => topic.items);
export const data = new Map(all.map((item) => [item.q, item]));

export const progress = (page) => page.textContent('#progress');
export const button = (page, name) => page.getByRole('button', { name, exact: true });
export const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('life-uk-study-1')));

/** Checks the four options on screen and says which one is right. */
export async function card(page, box = '#learn') {
  const item = data.get(await page.textContent(`${box} .q`));
  const options = await page.locator(`${box} .option:not(.unsure)`).allTextContents();
  assert.equal(options.length, 4);
  assert.equal(new Set(options).size, 4);
  assert.equal(options.filter((one) => item.right.includes(one)).length, 1);
  assert.ok(options.every((one) => item.right.includes(one) || item.wrong.includes(one)));
  return { item, options, right: options.findIndex((one) => item.right.includes(one)) };
}

export async function reply(page, right, box = '#learn') {
  const found = await card(page, box);
  await page
    .locator(`${box} .option`)
    .nth(right ? found.right : (found.right + 1) % 4)
    .tap();
  return found;
}
