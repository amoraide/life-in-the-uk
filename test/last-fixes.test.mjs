// Tests for the last review of the study sync (docs/security/reviews/2026-12-28-study-sync-last-fixes.md): an undo after
// Keep must not take away a mark another device saved; "Saved" waits until nothing is pending; a reload during the copy
// request leaves saving off, keeps the marks here, and lets Keep work again.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Fake, PROGRESS } from './fake-service.mjs';
import { all, button, open, reply, saved, url } from './open.mjs';

const KEEP = 'Keep progress with your account';
// The second question, as the link names it.
const [, two] = all;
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
const syncRecord = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('life-uk-sync-1')));
const keepAndWait = async (page) => {
  await button(page, KEEP).tap();
  await until(async () => (await status(page)).startsWith('Saved'), 'saved to account');
};
const isPost = (request) => request.method() === 'POST' && new URL(request.url()).origin === PROGRESS;

test('undo after Keep does not delete a mark another device saved to the account', async () => {
  const fake = new Fake();
  fake.signIn('acc-undo');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await button(page, 'Stop saving on this browser').tap();
  await until(async () => (await syncRecord(page)).on === false, 'saving stopped');

  // Another device saves question two with count 1 to the account. This browser still remembers the account.
  fake.account('acc-undo').marks.set(two.id, 1);

  // A link with count 2 for the same question is added here, then Keep, then Undo, all within the minute.
  await page.goto(`${url}#progress=${two.id}2`);
  await button(page, 'Add it').tap();
  await button(page, KEEP).tap();
  await sleep(800);
  if (await button(page, 'Undo adding it').isVisible()) await button(page, 'Undo adding it').tap();

  // Let the page read its record again and send anything pending.
  await page.reload();
  await sleep(2000);
  assert.equal(fake.saved('acc-undo')[two.id], 1, 'the other device’s mark is still on the account');
  const counts = await saved(page);
  assert.ok(counts.marks[two.q], 'this browser still has the mark the other device saved');
  await page.close();
});

test('a normal undo with saving on still takes the link’s marks back off', async () => {
  const fake = new Fake();
  fake.signIn('acc-normal');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await page.goto(`${url}#progress=${two.id}2`);
  await button(page, 'Add it').tap();
  await button(page, 'Undo adding it').tap();
  await sleep(800);
  await page.reload();
  await sleep(1500);
  const counts = await saved(page);
  assert.equal(counts.marks[two.q] ?? null, null, 'the undone mark is gone from this browser');
  assert.equal(fake.saved('acc-normal')[two.id], undefined, 'and was never sent');
  await page.close();
});

test('over 100 marks: "Saved" waits for the last batch, the marks here stay, and the rest is sent on the next visit', async () => {
  const fake = new Fake();
  fake.signIn('acc-batch');
  const page = await open({}, { fake });
  await keepAndWait(page);

  // Hold the second batch, then refuse it once, so a later batch fails after the first one is stored.
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let posts = 0;
  const real = fake.handle.bind(fake);
  fake.handle = async (route, origin) => {
    if (isPost(route.request())) {
      posts += 1;
      if (posts === 2) {
        await gate;
        fake.refuse.push({ status: 503, json: { error: 'unavailable' } });
      }
    }
    return real(route, origin);
  };

  // 120 questions are marked on this browser, as if answered while saving was off: more than one batch of 100.
  const total = 120;
  const marked = all.slice(0, total).map((i) => i.q);
  await page.evaluate((qs) => {
    const state = JSON.parse(localStorage.getItem('life-uk-study-1')) || {};
    state.marks = { ...state.marks };
    state.hits = { ...state.hits };
    for (const q of qs) {
      state.marks[q] = 'no';
      state.hits[q] = 1;
    }
    localStorage.setItem('life-uk-study-1', JSON.stringify(state));
  }, marked);
  await page.reload();

  await until(() => Object.keys(fake.saved('acc-batch')).length === 100, 'first batch stored');
  await sleep(800);
  assert.ok(!(await status(page)).startsWith('Saved'), `not "Saved" while a batch is still to send: ${await status(page)}`);
  assert.equal(Object.keys(fake.saved('acc-batch')).length, 100, 'only the first batch reached the account');

  release();
  await until(() => posts >= 2, 'second batch attempted');
  await sleep(800);
  assert.ok(!(await status(page)).startsWith('Saved'), 'still not "Saved" after the batch failed');
  const here = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('life-uk-study-1')).marks).length);
  assert.ok(here >= total, 'the marks on this browser are kept');

  // The next visit sends the rest.
  fake.handle = real;
  await page.reload();
  await until(() => Object.keys(fake.saved('acc-batch')).length === total, 'the rest sent on retry');
  await until(async () => (await status(page)).startsWith('Saved'), 'saved after the rest');
  await page.close();
});

test('a reload during the copy request leaves saving off, keeps the marks here, and Keep works again', async () => {
  const fake = new Fake();
  fake.signIn('acc-copy');
  const page = await open({}, { fake });
  await learn(page);
  const id = await answer(page, true);

  // Hold the request that makes the empty copy, so the reload comes while it is in flight.
  let held = false;
  const real = fake.handle.bind(fake);
  fake.handle = async (route, origin) => {
    if (!held && isPost(route.request()) && (route.request().postData() ?? '').includes('"generation":null')) {
      held = true;
      await new Promise(() => {});
    }
    return real(route, origin);
  };
  await button(page, KEEP).tap();
  await until(() => held, 'copy request in flight');
  await page.reload();
  await sleep(1000);

  assert.ok(!(await syncRecord(page))?.on, 'saving stays off after the reload');
  assert.ok((await saved(page)).marks[all.find((i) => i.id === id).q], 'the answer is still on this browser');
  assert.ok(await button(page, KEEP).isVisible(), 'Keep is offered again');

  fake.handle = real;
  await keepAndWait(page);
  await until(async () => fake.saved('acc-copy')[id] === 1, 'the answer reaches the account');
  await page.close();
});
