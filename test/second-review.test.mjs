// Tests for the second security review of saved progress (2026-12-28): undo after other marks arrive, a send already
// running when a link is added, a delete queued for the account that was signed in when it was pressed, marks the
// page cannot read, a lock that is never granted, a hold from a clock that moved, what is left after sign-out and a
// search, the framed page, and the panel text.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Fake, PROGRESS, SIGN_IN } from './fake-service.mjs';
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
  const hold = gate(fake, (request) => request.method() === 'POST' && request.url().startsWith(PROGRESS));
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

const addLink = async (page, id, count) => {
  await page.evaluate((hash) => {
    location.hash = hash;
  }, `#progress=${id}${count}`);
  await button(page, 'Add it').tap();
};

test('"Not saved yet" says the marks are kept on this browser', async () => {
  const fake = new Fake();
  fake.signIn('acc-w');
  const page = await open({}, { fake });
  await keepAndWait(page);
  // The next progress-service answer is the send of this mark; it is refused, so the page shows the note with saving on.
  fake.refuse.push({ status: 503, json: { error: 'down' } });
  await learn(page);
  await answer(page, true);
  await until(async () => (await status(page)).startsWith('Not saved yet'), 'the send fails');
  assert.equal(await status(page), 'Not saved yet. Your marks are kept on this browser.');
  await page.close();
});

test('a keep that cannot reach the account says "Try again when you are connected."', async () => {
  const fake = new Fake();
  fake.signIn('acc-kl');
  const page = await open({}, { fake });
  fake.refuse.push({ status: 503, json: { error: 'down' } });
  await button(page, KEEP).tap();
  await until(async () => (await status(page)).startsWith('Not saved yet'), 'the keep fails');
  assert.equal(await status(page), 'Not saved yet. Try again when you are connected.');
  await page.close();
});

test('the account delete confirmation under saving off has no "Saving is off." line', async () => {
  const fake = new Fake();
  fake.signIn('acc-x');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await button(page, 'Stop saving on this browser').tap();
  await until(async () => (await status(page)).startsWith('Saving is off'), 'stopped');
  await button(page, 'Delete from my account').tap();
  await until(async () => (await button(page, 'Yes, delete').count()) === 1, 'confirmation');
  const text = await panel(page);
  assert.ok(text.includes('This deletes your saved progress from your account.'), 'the confirmation is missing');
  assert.ok(!text.includes('Saving is off.'), 'the confirmation has a "Saving is off." line');
  await page.close();
});

test('the keep paragraph under saving off says it adds the marks on this page now', async () => {
  const fake = new Fake();
  fake.signIn('acc-k');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await button(page, 'Stop saving on this browser').tap();
  await until(async () => (await status(page)).startsWith('Saving is off'), 'stopped');
  assert.ok(
    (await panel(page)).includes(
      'This also adds the marks on this page now, including any made while signed out or with saving off.',
    ),
    'the keep paragraph has the old wording',
  );
  await page.close();
});

test('no write to this browser after "Delete from this browser"', async () => {
  const page = await open({});
  await learn(page);
  // Two taps, as the button asks; then an answer is clicked in the same step, before the page reloads. The option is
  // one that is still open: an answered question has disabled options, and a click on them does nothing.
  const result = await page.evaluate(() => {
    const reset = document.querySelector('#reset');
    reset.click();
    reset.click();
    const option = document.querySelector('#learn .option:not(.unsure):not([disabled])');
    option?.click();
    return { found: option !== null, stored: localStorage.getItem('life-uk-study-1') };
  });
  assert.ok(result.found, 'no open option to click: the test would prove nothing');
  assert.equal(result.stored, null, 'the page wrote progress after it was deleted');
  await page.close();
});

test('an account change during "Keep progress" uploads nothing to either account', async () => {
  const fake = new Fake();
  fake.signIn('acc-a');
  const page = await open({}, { fake });
  await learn(page);
  await answer(page, true);
  const hold = gate(fake, (request) => request.method() === 'GET' && request.url().startsWith(PROGRESS));
  await button(page, KEEP).tap();
  await until(() => hold.seen.held, 'the keep is waiting for the account copy');
  fake.signIn('acc-b');
  await wake(page);
  await sleep(300);
  hold.release();
  await sleep(2000);
  assert.deepEqual(fake.saved('acc-a'), {}, 'the first account received marks from this device');
  assert.deepEqual(fake.saved('acc-b'), {}, 'the second account received marks from this device');
  await page.close();
});

test('a study answer this browser cannot store turns saving off, and nothing unrecorded is sent', async () => {
  const fake = new Fake();
  fake.signIn('acc-s');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await page.evaluate(() => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'life-uk-study-1') throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return real.call(this, key, value);
    };
  });
  await learn(page);
  const id = await answer(page, true);
  await until(async () => (await status(page)).startsWith('Saving is off, because'), 'saving is turned off');
  assert.equal(
    await status(page),
    'Saving is off, because this browser could not store your answers. Your account keeps the copy it had.',
  );
  await sleep(1500);
  assert.equal(fake.saved('acc-s')[id], undefined, 'a mark the browser could not store was sent');
  assert.equal((await record(page)).on, false, 'saving is still on');
  // A reload drops the override: the account's copy and this browser agree that the mark is not there.
  await page.reload();
  await sleep(1000);
  assert.equal(fake.saved('acc-s')[id], undefined, 'the account copy changed after a reload');
  assert.equal((await counts(page))[id], undefined, 'the page shows a mark the browser does not keep');
  await page.close();
});

test('an undo of a link added before saving is turned on still works', async () => {
  const fake = new Fake();
  fake.signIn('acc-u');
  const page = await open({}, { fake });
  await addLink(page, two.id, 4);
  await button(page, KEEP).tap();
  await until(async () => (await record(page))?.on === true, 'saving is on');
  await button(page, 'Undo adding it').tap();
  await sleep(2500);
  assert.equal((await counts(page))[two.id], undefined, 'the link marks are still here');
  assert.equal(fake.saved('acc-u')[two.id], undefined, 'the link marks were sent');
  await page.close();
});

test('an undo after saving is turned on goes back to the account’s own mark, not the link’s', async () => {
  const fake = new Fake();
  fake.signIn('acc-v');
  fake.account('acc-v').generation = 'gen-v';
  fake.account('acc-v').marks.set(two.id, 2);
  const page = await open({}, { fake });
  await addLink(page, two.id, 4);
  await button(page, KEEP).tap();
  await until(async () => (await record(page))?.on === true, 'saving is on');
  await button(page, 'Undo adding it').tap();
  await sleep(2500);
  assert.equal(fake.saved('acc-v')[two.id], 2, 'the undo did not go back to the account’s own mark');
  assert.equal((await counts(page))[two.id], 2, 'the page does not show the account’s own mark after the undo');
  await page.close();
});

test('a second link, or the same link again, keeps the first undo', async () => {
  const page = await open({});
  await addLink(page, two.id, 4);
  await addLink(page, one.id, 3);
  await addLink(page, two.id, 4);
  await button(page, 'Undo adding it').tap();
  const after = await counts(page);
  assert.equal(after[two.id], undefined, 'the first link’s mark stayed');
  assert.equal(after[one.id], undefined, 'the second link’s mark stayed');
  await page.close();
});

test('a send waiting when another account signs in does not write into that account’s record', async () => {
  const fake = new Fake();
  fake.signIn('acc-b3');
  const page = await open({}, { fake });
  await keepAndWait(page);
  fake.signIn('acc-a3');
  await wake(page);
  await sleep(300);
  await keepAndWait(page);
  const hold = gate(fake, (request) => request.method() === 'POST' && request.url().startsWith(PROGRESS));
  await learn(page);
  await answer(page, true);
  await until(() => hold.seen.held, 'the send is waiting');
  fake.signIn('acc-b3');
  await wake(page);
  await sleep(300);
  hold.release();
  await sleep(3000);
  const rec = await record(page);
  assert.equal(rec.owner, 'acc-b3');
  assert.equal(rec.on, true, 'saving was switched off for the account that signed in');
  assert.equal(rec.generation, fake.account('acc-b3').generation, 'the other account’s generation was written here');
  await page.close();
});

test('marks set aside for nobody are kept when another set is set aside after them', async () => {
  const fake = new Fake();
  const page = await open({}, { fake });
  await page.evaluate((one) => {
    localStorage.setItem(
      'life-uk-sync-1',
      JSON.stringify({
        owner: null,
        on: false,
        generation: null,
        server: {},
        parked: {
          '': { on: false, generation: null, server: {}, counts: { [one]: 3 } },
          'acc-q': { on: false, generation: null, server: {}, counts: {} },
        },
        holdUntil: 0,
        undo: null,
      }),
    );
  }, one.q);
  await learn(page);
  await answer(page, true);
  fake.signIn('acc-q');
  await wake(page);
  await sleep(1000);
  fake.signOut();
  await wake(page);
  await sleep(500);
  fake.signIn('acc-c');
  await wake(page);
  await sleep(1000);
  assert.equal((await counts(page))[one.id], 3, 'the marks set aside for nobody were lost');
  await page.close();
});

test('the progress link is hidden when another person signs in', async () => {
  const fake = new Fake();
  fake.signIn('acc-l1');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await button(page, 'Copy a progress link').tap();
  await until(async () => (await page.inputValue('#link')).includes('#progress='), 'the link is shown');
  fake.signIn('acc-l2');
  await wake(page);
  await until(async () => (await page.isVisible('#link-box')) === false, 'the link box is hidden');
  assert.equal(await page.inputValue('#link'), '', 'the previous person’s link is still in the box');
  await page.close();
});

test('a hold a little ahead of this clock still holds sending', async () => {
  const fake = new Fake();
  fake.signIn('acc-h');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await setRecord(page, { holdUntil: Date.now() + 90000 });
  await learn(page);
  const id = await answer(page, true);
  await sleep(2500);
  assert.equal(fake.saved('acc-h')[id], undefined, 'a send went out during its hold');
  await page.close();
});

test('a send whose lock times out is tried again later', async () => {
  const fake = new Fake();
  fake.signIn('acc-rt');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await page.evaluate(() => {
    globalThis.realLocks = navigator.locks;
  });
  await page.evaluate(stuckLocks);
  await learn(page);
  const id = await answer(page, true);
  await until(async () => (await status(page)).startsWith('Not saved yet'), 'the lock wait ends', 200);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: globalThis.realLocks });
  });
  await until(() => fake.saved('acc-rt')[id] !== undefined, 'the retry sent the mark', 600);
  await page.close();
});

test('a delete that cannot get its lock ends with "Could not delete" and changes nothing', async () => {
  const fake = new Fake();
  fake.signIn('acc-d');
  const page = await open({}, { fake });
  await keepAndWait(page);
  const before = await counts(page);
  fake.account('acc-d').marks.set(two.id, 1);
  const serverBefore = JSON.stringify(fake.saved('acc-d'));
  await page.evaluate(stuckLocks);
  await button(page, 'Delete from my account and this browser').tap();
  await button(page, 'Yes, delete').tap();
  await until(async () => (await status(page)).startsWith('Could not delete'), 'the lock wait ends', 200);
  assert.deepEqual(await counts(page), before, 'local marks changed');
  assert.equal(JSON.stringify(fake.saved('acc-d')), serverBefore, 'the account copy changed');
  await page.close();
});

test('an undo never lowers the account’s higher mark to a link’s lower count', async () => {
  const fake = new Fake();
  fake.signIn('acc-w');
  fake.account('acc-w').generation = 'gen-w';
  fake.account('acc-w').marks.set(two.id, 4);
  const page = await open({}, { fake });
  await addLink(page, two.id, 2);
  await button(page, KEEP).tap();
  await until(async () => (await record(page))?.on === true, 'saving is on');
  await button(page, 'Undo adding it').tap();
  await sleep(2500);
  assert.equal(fake.saved('acc-w')[two.id], 4, 'the undo lowered the account’s mark');
  assert.equal((await counts(page))[two.id], 4, 'the page does not show the account’s higher mark');
  await page.close();
});

test('a merged undo keeps an answer given between the two links', async () => {
  const page = await open({});
  await addLink(page, two.id, 4);
  await learn(page);
  // Answer right on the question the first link set, so its count goes from 4 to 5.
  let id = await answer(page, true);
  for (let tries = 0; id !== two.id && tries < 60; tries++) id = await answer(page, true);
  assert.equal(id, two.id, 'the question the link set did not come up');
  assert.equal((await counts(page))[two.id], 5, 'the answer did not raise the mark to 5');
  await addLink(page, one.id, 3);
  await button(page, 'Undo adding it').tap();
  const after = await counts(page);
  assert.equal(after[one.id], undefined, 'the second link’s mark stayed');
  assert.equal(after[two.id], 5, 'the undo of the second link took away the answer given between the links');
  await page.close();
});

test('a storage failure noted while sign-in is still answering stays on the page', async () => {
  const fake = new Fake();
  fake.signIn('acc-f');
  const page = await open({}, { fake });
  await keepAndWait(page);
  // Every sign-in answer is held until release(), so the page's own answers come before any sign-in answer.
  let reached = false;
  let release;
  const released = new Promise((resolve) => {
    release = resolve;
  });
  const real = fake.handle.bind(fake);
  fake.handle = async (route, origin) => {
    if (route.request().url().startsWith(`${SIGN_IN}/me`)) {
      reached = true;
      await released;
    }
    return real(route, origin);
  };
  await page.reload();
  await until(() => reached, 'the page is waiting for sign-in');
  await page.evaluate(() => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'life-uk-study-1') throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return real.call(this, key, value);
    };
  });
  await learn(page);
  await answer(page, true);
  // The storage stop has happened before sign-in answers: the page says so, and saving is off in the record.
  await until(
    async () => !(await page.evaluate(() => document.getElementById('blocked').hidden)),
    'the page says it cannot store',
  );
  assert.equal((await record(page)).on, false, 'saving was not turned off before sign-in answered');
  release();
  await until(async () => (await status(page)).startsWith('Saving is off, because'), 'saving is turned off');
  assert.equal(
    await status(page),
    'Saving is off, because this browser could not store your answers. Your account keeps the copy it had.',
  );
  assert.equal((await record(page)).on, false, 'saving is still on');
  await page.close();
});

test('a send that finishes after saving was stopped does not say "Saved"', async () => {
  const fake = new Fake();
  fake.signIn('acc-q');
  const page = await open({}, { fake });
  await keepAndWait(page);
  const hold = gate(fake, (request) => request.method() === 'POST' && request.url().startsWith(PROGRESS));
  await learn(page);
  await answer(page, true);
  await until(() => hold.seen.held, 'the send is waiting');
  await button(page, 'Stop saving on this browser').tap();
  hold.release();
  await sleep(2000);
  assert.equal(await status(page), 'Saving is off on this browser. Your progress stays here and in your account.');
  assert.equal((await record(page)).on, false, 'saving is still on');
  await page.close();
});

test('a keep waiting for the sign-in ticket does not turn saving on for someone who signs in after it', async () => {
  const fake = new Fake();
  fake.signIn('acc-a');
  const page = await open({}, { fake });
  await learn(page);
  await answer(page, true);
  const hold = gate(fake, (request) => request.method() === 'POST' && request.url() === `${SIGN_IN}/ticket`);
  await button(page, KEEP).tap();
  await until(() => hold.seen.held, 'the keep is waiting for a ticket');
  fake.signIn('acc-b');
  await wake(page);
  await sleep(300);
  hold.release();
  await sleep(2000);
  const posts = fake.progressCalls().filter((call) => call.method === 'POST');
  assert.deepEqual(posts, [], 'marks were sent after the account changed');
  assert.deepEqual(fake.saved('acc-b'), {}, 'the second account received marks from this device');
  assert.notEqual((await record(page)).on, true, 'saving was turned on for the second account');
  await page.close();
});

// Makes the first request that creates a copy (an empty upload with no generation) fail with 503, or lose its reply
// after the server has made the copy ('lost').
function creation(fake, how) {
  const real = fake.handle.bind(fake);
  const seen = { creates: 0 };
  fake.handle = async (route, origin) => {
    const request = route.request();
    const body =
      request.method() === 'POST' && request.url().startsWith(PROGRESS) ? JSON.parse(request.postData() ?? '{}') : null;
    if (body?.generation === null && !seen.done) {
      seen.done = true;
      const cors = { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true', vary: 'Origin' };
      if (how === 'lost') {
        // The server makes the copy, then its reply is lost: the browser only sees a 503 from its side.
        await real({ request: () => request, fulfill: () => {}, abort: () => {} }, origin);
      } else {
        fake.calls.push({
          host: 'progress',
          method: 'POST',
          path: new URL(request.url()).pathname,
          body: request.postData() ?? null,
        });
      }
      return route.fulfill({ status: 503, headers: { ...cors, 'content-type': 'application/json' }, json: { error: 'down' } });
    }
    return real(route, origin);
  };
  return seen;
}
const creates = (fake) =>
  fake.progressCalls().filter((call) => call.method === 'POST' && JSON.parse(call.body ?? '{}').generation === null);

test('a turn-on whose copy cannot be made stays off, keeps the marks here, and says to try again', async () => {
  const fake = new Fake();
  fake.signIn('acc-x');
  const page = await open({}, { fake });
  await learn(page);
  const id = await answer(page, true);
  creation(fake, '503');
  await button(page, KEEP).tap();
  await until(async () => (await status(page)) === 'Not saved yet. Try again when you are connected.', 'the try-again line');
  assert.equal((await record(page)).on, false, 'saving was turned on without a copy');
  assert.equal(fake.account('acc-x').generation, null, 'a copy was made');
  assert.ok((await counts(page))[id] !== undefined, 'the mark on this browser was lost');
  await page.close();
});

test('a copy made for one browser is not remade by another browser after it is deleted', async () => {
  const fake = new Fake();
  fake.signIn('acc-y');
  const x = await open({}, { fake });
  await learn(x);
  await answer(x, true);
  creation(fake, '503');
  await button(x, KEEP).tap();
  await until(async () => (await status(x)) === 'Not saved yet. Try again when you are connected.', 'browser X failed');
  // Browser Y turns saving on, then deletes the account's copy.
  const y = await open({}, { fake });
  await keepAndWait(y);
  await button(y, 'Delete from my account and this browser').tap();
  await button(y, 'Yes, delete').tap();
  await until(() => fake.account('acc-y').generation === null, 'the copy was deleted');
  // Browser X wakes, and reloads: it must not make a copy on its own.
  await wake(x);
  await x.reload();
  await sleep(2500);
  assert.equal(fake.account('acc-y').generation, null, 'browser X made a copy without the button being pressed again');
  assert.equal(creates(fake).length, 2, 'only the copy Y made, and the failed one, were requested');
  assert.equal((await record(x)).on, false, 'saving came back on in browser X');
  await x.close();
  await y.close();
});

test('a lost reply to the copy request does not make a second copy when the button is pressed again', async () => {
  const fake = new Fake();
  fake.signIn('acc-l');
  const page = await open({}, { fake });
  await learn(page);
  const id = await answer(page, true);
  creation(fake, 'lost');
  await button(page, KEEP).tap();
  await until(async () => (await status(page)) === 'Not saved yet. Try again when you are connected.', 'the try-again line');
  const copy = fake.account('acc-l').generation;
  assert.notEqual(copy, null, 'the server made no copy');
  assert.equal((await record(page)).on, false, 'saving was turned on after a lost reply');
  await keepAndWait(page);
  assert.equal(fake.account('acc-l').generation, copy, 'a second copy replaced the first');
  assert.equal(creates(fake).length, 1, 'the copy was requested twice');
  await until(async () => fake.saved('acc-l')[id] === (await counts(page))[id], 'the mark reached the account');
  await page.close();
});

test('a visitor with no marks yet gets a copy when saving is turned on', async () => {
  const fake = new Fake();
  fake.signIn('acc-n');
  const page = await open({}, { fake });
  await keepAndWait(page);
  assert.notEqual(fake.account('acc-n').generation, null, 'no copy was made');
  assert.equal((await record(page)).on, true, 'saving is not on');
  await page.close();
});

test('a record that is on without a copy uploads nothing by itself', async () => {
  const fake = new Fake();
  fake.signIn('acc-r');
  const page = await open({}, { fake });
  await page.evaluate(() =>
    localStorage.setItem(
      'life-uk-sync-1',
      JSON.stringify({ owner: 'acc-r', on: true, generation: null, server: {}, parked: {}, holdUntil: 0, undo: null }),
    ),
  );
  await page.reload();
  await learn(page);
  await answer(page, true);
  await sleep(2500);
  assert.equal(creates(fake).length, 0, 'the record uploaded a copy by itself');
  assert.equal(fake.account('acc-r').generation, null, 'a copy exists');
  await page.close();
});

test('a turn-on with a progress link held sends no link marks while the hold lasts', async () => {
  const fake = new Fake();
  fake.signIn('acc-h');
  const page = await open({}, { fake });
  await addLink(page, two.id, 4);
  await button(page, KEEP).tap();
  await until(async () => (await record(page))?.on === true, 'saving is on');
  await sleep(2500);
  assert.notEqual(fake.account('acc-h').generation, null, 'no copy was made');
  assert.equal(fake.saved('acc-h')[two.id], undefined, 'the held link mark was sent');
  assert.deepEqual(
    creates(fake).map((call) => JSON.parse(call.body).marks),
    [{}],
    'the copy was not made empty',
  );
  await page.close();
});

test('a turn-on waiting for its copy does not turn saving on for someone who signs in after it', async () => {
  const fake = new Fake();
  fake.signIn('acc-a');
  const page = await open({}, { fake });
  await learn(page);
  await answer(page, true);
  const hold = gate(
    fake,
    (request) =>
      request.method() === 'POST' &&
      request.url().startsWith(PROGRESS) &&
      JSON.parse(request.postData() ?? '{}').generation === null,
  );
  await button(page, KEEP).tap();
  await until(() => hold.seen.held, 'the copy is being made');
  fake.signIn('acc-b');
  await wake(page);
  await sleep(300);
  hold.release();
  await sleep(2000);
  assert.deepEqual(fake.saved('acc-b'), {}, 'the second account received marks from this device');
  assert.notEqual((await record(page)).on, true, 'saving was turned on for the second account');
  await page.close();
});
