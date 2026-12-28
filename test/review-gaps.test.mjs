// Tests for the gaps left after the security review of a9a7ddb: a page restored with the Back button, saving and
// deleting without navigator.locks, "Stop saving" while a load is running, and the wording that says pressing the
// button adds this browser's marks again.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Fake, PROGRESS } from './fake-service.mjs';
import { button, open, reply } from './open.mjs';

const KEEP = 'Keep progress with your account';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (check, what = 'condition') => {
  for (let k = 0; k < 100; k++) {
    if (await check()) return;
    await sleep(100);
  }
  assert.fail(`timed out waiting for ${what}`);
};
const status = (page) => page.textContent('#saved [role=status]');
const learn = (page) => button(page, 'Learn').tap();
const answer = async (page, right) => {
  if (await button(page, 'Next question').isVisible()) await button(page, 'Next question').tap();
  return (await reply(page, right)).item.id;
};
const keepAndWait = async (page) => {
  await button(page, KEEP).tap();
  await until(async () => (await status(page)).startsWith('Saved'), 'saved to account');
};

// A page that is restored from the back-forward cache is not in this test environment, so the restore is simulated by
// dispatching the pageshow event the browser sends, with persisted set. The page reload is real.
test('a page restored with the Back button (pageshow, persisted) reloads, so it reads the stored record again', async () => {
  const page = await open({});
  await page.evaluate(() => {
    window.stillHere = 'yes';
  });
  const loaded = page.waitForEvent('load');
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await loaded;
  assert.equal(await page.evaluate(() => window.stillHere), undefined, 'the page was not reloaded');
  await page.close();
});

test('a page shown without being restored from the cache does not reload', async () => {
  const page = await open({});
  await page.evaluate(() => {
    window.stillHere = 'yes';
  });
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false })));
  await sleep(800);
  assert.equal(await page.evaluate(() => window.stillHere), 'yes', 'the page reloaded without a restore');
  await page.close();
});

const noLocks = (context) =>
  context.addInitScript(() => {
    Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
  });

test('without navigator.locks: saving on, answers, and delete still work', async () => {
  const fake = new Fake();
  fake.signIn('acc-nl');
  const page = await open({}, { fake, prepare: noLocks });
  assert.equal(await page.evaluate(() => navigator.locks), undefined, 'the browser still has Web Locks');
  await keepAndWait(page);
  await learn(page);
  const id = await answer(page, true);
  await until(async () => fake.saved('acc-nl')[id] === 1, 'answer sent without locks');
  await button(page, 'Delete from my account and this browser').tap();
  await button(page, 'Yes, delete').tap();
  await until(async () => (await status(page)).startsWith('Your saved progress was deleted'), 'deleted without locks');
  assert.deepEqual(fake.saved('acc-nl'), {}, 'the account copy is gone');
  await page.close();
});

test('"Stop saving" pressed while a load is running says saving is off, not that it was changed elsewhere', async () => {
  const fake = new Fake();
  fake.signIn('acc-sl');
  const page = await open({}, { fake });
  await keepAndWait(page);

  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let held = false;
  const real = fake.handle.bind(fake);
  fake.handle = async (route, origin) => {
    // Holds the account read that the page makes when it loads, and no other request.
    if (!held && route.request().method() === 'GET' && route.request().url().startsWith(PROGRESS)) {
      held = true;
      await gate;
    }
    return real(route, origin);
  };
  // Reloading keeps the same browser storage, so the page loads with saving on and the held read.
  await page.reload();
  await until(() => held, 'load is running');
  await button(page, 'Stop saving on this browser').tap();
  release();
  await until(async () => (await status(page)).startsWith('Saving is off'), 'stopped');
  await sleep(1500);
  assert.equal(await status(page), 'Saving is off on this browser. Your progress stays here and in your account.');
  await page.close();
});

test('the "Saving stopped" text says pressing the button adds this browser\u2019s marks to the account again', async () => {
  const fake = new Fake();
  fake.signIn('acc-m');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await learn(page);
  // Another device deletes the account's copy. This page's next send is refused, and saving stops.
  fake.account('acc-m').generation = null;
  fake.account('acc-m').marks.clear();
  const id = await answer(page, true);
  await until(async () => (await status(page)).startsWith('Saving stopped'), 'stopped');
  assert.equal(
    await status(page),
    'Saving stopped, because your saved progress was changed or deleted somewhere else. Your marks here are kept. Pressing the button adds the marks on this browser to your account again.',
  );
  await button(page, KEEP).tap();
  await until(async () => fake.saved('acc-m')[id] === 1, 'the button adds the mark again');
  await page.close();
});
