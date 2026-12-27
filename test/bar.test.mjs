// The menu and footer links: built in, and brought up to date by the main site's bar.js without ever getting in the way.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { errors, open, shoot } from './open.mjs';

const BAR = '**/shared/bar.js';
const STUDY = 'https://amoraide.dev/life-in-the-uk/';
const LABEL = 'Open Life in the UK';
const TAB = process.env.BROWSER === 'webkit' ? 'Alt+Tab' : 'Tab'; // Safari's engine skips links on a plain Tab.
const SIZES = [
  ['phone', 390],
  ['desktop', 1280],
];

// A stand-in for a newer bar.js: the menu and footer have a link that this page was not published with.
const NEWER = `(() => {
  for (const [place, id] of [['header > nav', 'menu'], ['footer > nav', 'footer']]) {
    const old = document.querySelector(place);
    const newer = old.cloneNode(true);
    newer.querySelector('ul:last-of-type').insertAdjacentHTML('beforeend', '<li><a href="https://amoraide.dev/new.html">New page</a></li>');
    newer.dataset.newer = id;
    old.replaceWith(newer);
  }
})();`;

const answer = (reply) => ({ prepare: (context) => context.route(BAR, reply) });
const script = (body) => (route) => route.fulfill({ contentType: 'text/javascript', body });
const at = (width) => ({ viewport: { width, height: 844 } });

/** Takes the mistakes a test causes on purpose off the list that must end up empty. */
function expectError(pattern) {
  const found = errors.filter((one) => pattern.test(one));
  assert.ok(found.length, `no error like ${pattern}`);
  for (const one of found) errors.splice(errors.indexOf(one), 1);
}

/** The built-in links are there, the menu works with the keyboard alone, and so does the page. */
async function works(page) {
  assert.equal(await page.locator('[data-newer]').count(), 0);
  const menu = page.locator('#menu');
  await page.locator('header nav > button').focus();
  await page.keyboard.press('Enter');
  assert.ok(await menu.isVisible());
  const links = await menu.locator('a').count();
  for (let i = 0; i < links; i += 1) await page.keyboard.press(TAB);
  const last = await page.evaluate(() => ({ text: document.activeElement.textContent, href: document.activeElement.href }));
  assert.deepEqual(last, { text: LABEL, href: STUDY });
  await page.keyboard.press('Escape');
  assert.ok(!(await menu.isVisible()));
  await page.locator('#tab-learn').focus();
  await page.keyboard.press('Enter');
  assert.ok(await page.locator('#learn .q').isVisible());
}

test('the study link has one label, and the current page is marked', async () => {
  const page = await open();
  assert.equal(await page.locator(`#menu a[href="${STUDY}"][aria-current=page]`).textContent(), LABEL);
  assert.equal(await page.locator(`footer nav a[href="${STUDY}"]`).textContent(), LABEL);
});

for (const [name, width] of SIZES) {
  test(`the built-in links stay when bar.js is missing, ${name}`, async () => {
    const page = await open(
      at(width),
      answer((route) => route.fulfill({ status: 404, body: '' })),
    );
    await page.waitForTimeout(200);
    await works(page);
    expectError(/404/);
    await page.locator('header nav > button').tap();
    assert.ok(await page.locator('#menu').isVisible());
    // The menu slides in. The settled one is what a visitor reads.
    await page.waitForTimeout(500);
    await shoot(page, `menu-${name}`);
    await page.keyboard.press('Escape');
    await page.locator('footer').scrollIntoViewIfNeeded();
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await shoot(page, `footer-${name}`);
  });

  test(`the page does not wait for a bar.js that never arrives, ${name}`, async () => {
    let asked = 0;
    // Never answered. open() only returns once the page has finished loading.
    const page = await open(
      at(width),
      answer(() => {
        asked += 1;
      }),
    );
    await works(page);
    assert.equal(asked, 1);
  });

  test(`the built-in links stay when bar.js is broken, ${name}`, async () => {
    const page = await open(at(width), answer(script(`${NEWER} const NAV = '<nav`)));
    await page.waitForTimeout(200);
    await works(page);
    expectError(/Invalid or unexpected token|Unexpected EOF|string/i);
  });

  test(`an older page takes newer links from bar.js, ${name}`, async () => {
    const page = await open(at(width), answer(script(NEWER)));
    await page.locator('[data-newer=menu]').waitFor();
    assert.equal(await page.locator('footer a', { hasText: 'New page' }).count(), 1);
    await page.locator('header nav > button').focus();
    await page.keyboard.press('Enter');
    assert.ok(await page.locator('#menu a', { hasText: 'New page' }).isVisible());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'scrolls sideways');
  });
}

test('bar.js is asked for only after the page has loaded', async () => {
  const page = await open();
  await page.waitForFunction(() => performance.getEntriesByName(new URL('/shared/bar.js', location).href).length);
  const [asked, loaded] = await page.evaluate(() => [
    performance.getEntriesByName(new URL('/shared/bar.js', location).href)[0].startTime,
    performance.getEntriesByType('navigation')[0].loadEventStart,
  ]);
  assert.ok(asked >= loaded, `asked at ${asked}, loaded at ${loaded}`);
});

const { BAR_FILE } = process.env;
test('the real bar.js keeps this page marked, and brings old links up to date', { skip: !BAR_FILE }, async () => {
  const old = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8').replaceAll(LABEL, 'Old label');
  const page = await open(
    {},
    {
      prepare: (context) =>
        context.route('**/life-in-the-uk/', (route) => route.fulfill({ contentType: 'text/html', body: old })),
    },
  );
  await page.locator('#menu a', { hasText: LABEL }).waitFor({ state: 'attached' });
  assert.equal(await page.locator('#menu [aria-current=page]').textContent(), LABEL);
  assert.equal(await page.locator('header nav > button').getAttribute('aria-current'), 'true');
  assert.equal(await page.locator('footer', { hasText: 'Old label' }).count(), 0);
  assert.equal(await page.locator('footer a', { hasText: 'See the source' }).count(), 1);
});

test('the real bar.js leaves this page alone while its links are current', { skip: !BAR_FILE }, async () => {
  const remember = () =>
    addEventListener('DOMContentLoaded', () => {
      globalThis.builtIn = [...document.querySelectorAll('header > nav, footer > nav')];
    });
  const page = await open({}, { prepare: (context) => context.addInitScript(remember) });
  await page.waitForFunction(() => performance.getEntriesByName(new URL('/shared/bar.js', location).href).length);
  await page.waitForTimeout(200);
  assert.deepEqual(await page.evaluate(() => globalThis.builtIn.map((nav) => nav.isConnected)), [true, true]);
});
