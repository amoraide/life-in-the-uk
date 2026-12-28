// Tests for the second security review of saved progress (2026-12-28): undo after other marks arrive, a send already
// running when a link is added, a delete queued for the account that was signed in when it was pressed, marks the
// page cannot read, a lock that is never granted, a hold from a clock that moved, what is left after sign-out and a
// search, the framed page, and the panel text.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Fake, SCORE, SIGN_IN } from './fake-service.mjs';
import { all, button, open, reply, saved, url } from './open.mjs';

const [one, two] = all;
const KEEP = 'Keep progress with your account';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (check, what = 'condition', tries = 100) => {
  for (let k = 0; k < tries; k++) {
    if (await check()) return;
    await sleep(100);
  }
  assert.fail(`timed out waiting for ${what}`);
};
const status = (page) => page.textContent('#saved [role=status]');
const panel = (page) => page.textContent('#saved');
const learn = (page) => button(page, 'Learn').tap();
const answer = async (page, right) => {
  if (await button(page, 'Next question').isVisible()) await button(page, 'Next question').tap();
  return (await reply(page, right)).item.id;
};
const counts = async (page) => {
  const { marks, hits } = await saved(page);
  return Object.fromEntries(all.filter((i) => marks[i.q]).map((i) => [i.id, marks[i.q] === 'yes' ? 5 : hits[i.q]]));
};
const keepAndWait = async (page) => {
  await button(page, KEEP).tap();
  await until(async () => (await status(page)).startsWith('Saved'), 'saved to account');
};
const wake = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
const record = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('life-uk-sync-1')));
const setRecord = (page, change) =>
  page.evaluate((patch) => {
    const r = JSON.parse(localStorage.getItem('life-uk-sync-1'));
    Object.assign(r, patch);
    localStorage.setItem('life-uk-sync-1', JSON.stringify(r));
  }, change);

// Holds the first request that matches, until release() is called. `seen.held` says when it has been reached.
function gate(fake, matches) {
  const seen = { held: false };
  let release;
  const open_ = new Promise((resolve) => {
    release = resolve;
  });
  const real = fake.handle.bind(fake);
  fake.handle = async (route, origin) => {
    if (!seen.held && matches(route.request())) {
      seen.held = true;
      await open_;
    }
    return real(route, origin);
  };
  return { seen, release };
}

// Stands in for navigator.locks when a lock is never granted: a request with no options waits forever, and one with a
// signal gives up when the signal aborts, as the browser does.
const stuckLocks = () => {
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: (_name, options) =>
        new Promise((_resolve, reject) => {
          if (typeof options === 'function') return;
          options.signal?.addEventListener('abort', () =>
            reject(new DOMException('The lock request was aborted.', 'AbortError')),
          );
        }),
    },
  });
};

test('undo of a progress link takes away only what the link added, not marks that arrived after it', async () => {
  const fake = new Fake();
  fake.signIn('acc-u');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await page.goto(`${url}#progress=${one.id}5`);
  await button(page, 'Add it').tap();
  // Another device's mark arrives during the minute the link is held.
  fake.account('acc-u').marks.set(two.id, 3);
  await wake(page);
  await until(async () => (await counts(page))[two.id] === 3, 'the mark from the other device arrives');
  await button(page, 'Undo adding it').tap();
  await until(async () => (await counts(page))[one.id] === undefined, 'the link is undone');
  assert.equal((await counts(page))[two.id], 3, 'the mark that arrived later was removed here');
  await sleep(2000);
  assert.equal(fake.saved('acc-u')[two.id], 3, 'the account lost the mark that arrived later');
  assert.equal(fake.saved('acc-u')[one.id], undefined, 'the undone link was sent');
  await page.close();
});

test('a link added while a send is already running is held too', async () => {
  const fake = new Fake();
  fake.signIn('acc-r');
  const page = await open({}, { fake });
  await keepAndWait(page);
  const hold = gate(fake, (request) => request.method() === 'POST' && request.url().startsWith(SCORE));
  await learn(page);
  await answer(page, true);
  await until(() => hold.seen.held, 'a send is in flight');
  // Added in the page itself, so the send in flight is not cut off by a reload.
  await page.evaluate((hash) => {
    location.hash = hash;
  }, `#progress=${two.id}4`);
  await button(page, 'Add it').tap();
  hold.release();
  await sleep(2500);
  assert.equal(fake.saved('acc-r')[two.id], undefined, 'the link was sent during its hold');
  assert.equal((await counts(page))[two.id], 4, 'the link is not on this browser');
  await page.close();
});

test('a delete waiting for its second tap is dropped when another account signs in', async () => {
  const fake = new Fake();
  fake.signIn('acc-c');
  const page = await open({}, { fake });
  await button(page, 'Delete from my account').tap();
  assert.equal(await button(page, 'Yes, delete').count(), 1);
  fake.signIn('acc-d');
  await wake(page);
  await until(async () => (await button(page, 'Yes, delete').count()) === 0, 'the confirmation is dropped');
  await page.close();
});

test('a delete queued before an account change deletes nothing from the account that signed in after it', async () => {
  const fake = new Fake();
  fake.signIn('acc-e');
  const page = await open({}, { fake });
  await keepAndWait(page);
  fake.account('acc-f').generation = 'gen-f';
  fake.account('acc-f').marks.set(two.id, 2);
  const hold = gate(fake, (request) => request.url() === `${SIGN_IN}/ticket`);
  await button(page, 'Delete from my account and this browser').tap();
  await button(page, 'Yes, delete').tap();
  await until(() => hold.seen.held, 'the delete is waiting for its ticket');
  fake.signIn('acc-f');
  await wake(page);
  await sleep(300);
  hold.release();
  await sleep(2000);
  assert.equal(fake.saved('acc-f')[two.id], 2, 'the other account lost its copy');
  assert.equal(fake.account('acc-f').generation, 'gen-f', 'the other account lost its generation');
  assert.equal(
    fake.calls.filter((call) => call.method === 'DELETE' && call.body?.includes('acc-f')).length,
    0,
    'a DELETE was sent for the other account',
  );
  await page.close();
});

test('marks saved before, but missing from this browser now, are restored from the account and not deleted', async () => {
  const fake = new Fake();
  fake.signIn('acc-s');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await learn(page);
  const id = await answer(page, true);
  await until(async () => fake.saved('acc-s')[id] === 1, 'sent');
  await page.evaluate(() => localStorage.removeItem('life-uk-study-1'));
  await page.reload();
  await until(async () => (await counts(page))[id] === 1, 'the mark comes back from the account');
  await sleep(2000);
  assert.equal(fake.saved('acc-s')[id], 1, 'the account copy was deleted');
  assert.ok(!fake.calls.some((call) => call.method === 'POST' && call.body?.includes(`"${id}":null`)), 'a delete was sent');
  await page.close();
});

test('a mark for a question this page does not know is never sent as a delete', async () => {
  const fake = new Fake();
  fake.signIn('acc-x');
  const page = await open({}, { fake });
  await keepAndWait(page);
  const current = await record(page);
  current.server.zzzzzz = 4;
  await page.evaluate((r) => localStorage.setItem('life-uk-sync-1', JSON.stringify(r)), current);
  await learn(page);
  const id = await answer(page, true);
  await until(async () => fake.saved('acc-x')[id] === 1, 'answer sent');
  assert.ok(!fake.calls.some((call) => call.body?.includes('zzzzzz')), 'the unknown question was sent');
  await page.close();
});

test('a second person whose marks cannot be saved here does not replace the first person’s marks', async () => {
  const fake = new Fake();
  fake.signIn('acc-p');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await learn(page);
  const id = await answer(page, true);
  await until(async () => fake.saved('acc-p')[id] === 1, 'sent');
  // The browser refuses to write the record from now on.
  await page.evaluate(() => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'life-uk-sync-1') throw new DOMException('full', 'QuotaExceededError');
      return real.call(this, key, value);
    };
  });
  fake.signIn('acc-q');
  await wake(page);
  await sleep(1500);
  assert.equal((await counts(page))[id], 1, 'the first person’s marks were removed here');
  await page.close();
});

test('a second person’s set-aside marks survive when the first person deletes everything', async () => {
  const fake = new Fake();
  fake.signIn('acc-b');
  fake.account('acc-b').generation = 'gen-b';
  const page = await open({}, { fake });
  await page.waitForLoadState('load');
  // The state after the first person deleted their copy and this browser's marks: nobody's marks are set aside.
  await page.evaluate(
    ([one_]) => {
      localStorage.setItem(
        'life-uk-sync-1',
        JSON.stringify({
          owner: null,
          on: false,
          generation: null,
          server: {},
          parked: {
            '': { on: false, generation: null, server: {}, counts: { [one_]: 3 } },
            'acc-b': { on: true, generation: 'gen-b', server: {}, counts: {} },
          },
          holdUntil: 0,
          undo: null,
        }),
      );
    },
    [one.q],
  );
  await page.reload();
  await until(async () => (await record(page)).owner === 'acc-b', 'second person signed in');
  assert.equal((await record(page)).parked[''].counts[one.q], 3, 'the set-aside marks were overwritten');
  await page.close();
});

test('a lock that is never granted ends with "Not saved yet" instead of waiting for ever', async () => {
  const fake = new Fake();
  fake.signIn('acc-k');
  const page = await open({}, { fake, prepare: (context) => context.addInitScript(stuckLocks) });
  await button(page, KEEP).tap();
  await until(async () => (await status(page)).startsWith('Not saved yet'), 'the wait ends', 200);
  await page.close();
});

test('a hold stored far in the future, from a clock that moved, does not stop sending', async () => {
  const fake = new Fake();
  fake.signIn('acc-m');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await setRecord(page, { holdUntil: Date.now() + 3e9 });
  await learn(page);
  const id = await answer(page, true);
  await until(async () => fake.saved('acc-m')[id] === 1, 'sent despite the far hold', 50);
  await page.close();
});

test('signing out in another tab removes the "Saved" line here', async () => {
  const fake = new Fake();
  fake.signIn('acc-g');
  const page = await open({}, { fake });
  await keepAndWait(page);
  fake.signOut();
  await wake(page);
  await until(async () => (await status(page)) === '', 'the line is cleared');
  await page.close();
});

test('a search typed by one person is cleared when another person signs in on this browser', async () => {
  const fake = new Fake();
  fake.signIn('acc-h1');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await page.evaluate(() => {
    const box = document.getElementById('find');
    box.value = 'xyzzy';
    box.dispatchEvent(new Event('input'));
  });
  fake.signIn('acc-h2');
  await wake(page);
  await until(async () => (await page.inputValue('#find')) === '', 'the search is cleared');
  await page.close();
});

test('the "Delete from this browser" button does nothing inside another page’s frame', async () => {
  const page = await open({});
  await learn(page);
  await answer(page, true);
  const marksBefore = Object.keys((await saved(page)).marks).length;
  assert.ok(marksBefore > 0, 'the answer was not kept');
  // The host is on the same origin, so the frame shares this page’s storage; a blank host would give it a separate one.
  const host = await page.context().newPage();
  const hostUrl = new URL('/framer/', url).href;
  await host.route(hostUrl, (route) => route.fulfill({ contentType: 'text/html', body: `<iframe src="${url}"></iframe>` }));
  await host.goto(hostUrl);
  await until(() => host.frames().length > 1, 'the frame has loaded', 50);
  const framed = host.frames().find((frame) => frame !== host.mainFrame());
  await framed.waitForLoadState('load');
  // Two clicks through the DOM, so the handler runs even where the button is not drawn: it must do nothing in a frame.
  await framed.evaluate(() => {
    const reset = document.getElementById('reset');
    reset.click();
    reset.click();
  });
  await sleep(1500);
  const marksAfter = Object.keys((await saved(page))?.marks ?? {}).length;
  assert.equal(marksAfter, marksBefore, 'the marks were deleted from a frame');
  await host.close();
  await page.close();
});

test('the panel with saving on: no line that contradicts "Not saved yet", and no mention of "Delete from this browser"', async () => {
  const fake = new Fake();
  fake.signIn('acc-t');
  const page = await open({}, { fake });
  await keepAndWait(page);
  const text = await panel(page);
  assert.ok(!text.includes('Your marks follow you'), 'the follow line is back under the status');
  assert.ok(!text.includes('Delete from this browser leaves'), 'the helper text is back');
  const next = await page.evaluate(() => {
    const status_ = document.querySelector('#saved [role=status]');
    return status_.nextElementSibling?.textContent;
  });
  assert.equal(next, 'Stop saving keeps both copies.');
  await page.close();
});

test('the account delete confirmation is not shown under "Saving is off"', async () => {
  const fake = new Fake();
  fake.signIn('acc-o');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await button(page, 'Stop saving on this browser').tap();
  await until(async () => (await status(page)).startsWith('Saving is off'), 'stopped');
  await button(page, 'Delete from my account').tap();
  assert.equal(await status(page), '', 'the status above the confirmation is not empty');
  assert.equal(await button(page, 'Yes, delete').count(), 1);
  await page.close();
});

test('"Not saved yet" is followed by "Your marks follow you to other browsers."', async () => {
  const fake = new Fake();
  fake.signIn('acc-w');
  const page = await open({}, { fake, prepare: (context) => context.addInitScript(stuckLocks) });
  await button(page, KEEP).tap();
  await until(async () => (await status(page)).startsWith('Not saved yet'), 'the wait ends', 200);
  assert.equal(await status(page), 'Not saved yet. Your marks follow you to other browsers.');
  await page.close();
});

test('the account delete confirmation under "Saving is off" starts with "Saving is off."', async () => {
  const fake = new Fake();
  fake.signIn('acc-x');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await button(page, 'Stop saving on this browser').tap();
  await until(async () => (await status(page)).startsWith('Saving is off'), 'stopped');
  await button(page, 'Delete from my account').tap();
  await until(async () => (await button(page, 'Yes, delete').count()) === 1, 'confirmation');
  const text = await panel(page);
  const line = text.indexOf('Saving is off.');
  assert.ok(line >= 0, 'the confirmation has no "Saving is off." line');
  assert.ok(line < text.indexOf('This deletes your saved progress from your account.'), 'the line is not above the confirmation');
  await page.close();
});
