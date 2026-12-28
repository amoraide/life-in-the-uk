// Behaviour behind the security review of a9a7ddb: two tabs, offline, account switch with a send refused, delete with
// saving off, a link held across tabs and reloads, answers while saving is turned on, and the framed page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Fake, PROGRESS } from './fake-service.mjs';
import { all, button, open, reply, saved, url } from './open.mjs';

const [one, two] = all;
const KEEP = 'Keep progress with your account';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const syncRecord = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('life-uk-sync-1')));
const until = async (check, what = 'condition') => {
  for (let k = 0; k < 100; k++) {
    if (await check()) return;
    await sleep(100);
  }
  assert.fail(`timed out waiting for ${what}`);
};
const status = (page) => page.textContent('#saved [role=status]');
const learn = (page) => button(page, 'Learn').tap();
// Moves on from a question already answered, then answers the next one and returns its id.
const answer = async (page, right) => {
  if (await button(page, 'Next question').isVisible()) await button(page, 'Next question').tap();
  return (await reply(page, right)).item.id;
};
const counts = async (page) => {
  const { marks, hits } = await saved(page);
  return Object.fromEntries(all.filter((i) => marks[i.q]).map((i) => [i.id, marks[i.q] === 'yes' ? 5 : hits[i.q]]));
};
// Sends to the study progress service only. The sign-in ticket is also a POST, so it is not counted.
const posts = (fake) => fake.calls.filter((call) => call.host === 'progress' && call.method === 'POST').length;
const keepAndWait = async (page) => {
  await button(page, KEEP).tap();
  await until(async () => (await status(page)).startsWith('Saved'), 'saved to account');
};

test('two tabs in one browser: answers from both tabs reach the account copy, and both tabs stay on', async () => {
  const fake = new Fake();
  fake.signIn('acc-t');
  const first = await open({}, { fake });
  await keepAndWait(first);
  const second = await first.context().newPage();
  await second.goto(url);
  await until(async () => (await status(second)).startsWith('Saved'), 'second tab connected');
  await learn(first);
  const a = await answer(first, true);
  await until(async () => fake.saved('acc-t')[a] === 1, 'first tab sent');
  await learn(second);
  const b = await answer(second, true);
  await until(async () => fake.saved('acc-t')[b] === 1, 'second tab sent');
  assert.equal(fake.saved('acc-t')[a], 1, 'the first tab’s answer is still in the account');
  assert.equal((await syncRecord(second)).on, true, 'the second tab is still keeping progress');
  await first.close();
  await second.close();
});

test('two tabs in one browser: a change in one tab does not reload the other', async () => {
  const first = await open({});
  const second = await first.context().newPage();
  await second.goto(url);
  await second.evaluate(() => {
    window.stillHere = 'yes';
  });
  await button(first, 'All questions').tap();
  await sleep(1000);
  assert.equal(await second.evaluate(() => window.stillHere), 'yes', 'the other tab was reloaded');
  await first.close();
  await second.close();
});

test('offline: a change says it is not saved yet, and is sent once the connection is back', async () => {
  const fake = new Fake();
  fake.signIn('acc-f');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await page.context().setOffline(true);
  await learn(page);
  const id = await answer(page, true);
  await until(async () => (await status(page)).startsWith('Not saved yet'), 'says not saved yet');
  assert.equal(fake.saved('acc-f')[id], undefined, 'nothing sent while offline');
  await page.context().setOffline(false);
  await until(async () => fake.saved('acc-f')[id] === 1, 'sent once online');
  await until(async () => (await status(page)).startsWith('Saved'), 'status says saved');
  await page.close();
});

test('account changed while a send is refused: the marks stay on, and are still sent', async () => {
  const fake = new Fake();
  fake.signIn('acc-c');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await learn(page);
  fake.refuse.push({ status: 409, json: { error: 'account' } });
  const id = await answer(page, true);
  await until(async () => fake.saved('acc-c')[id] === 1, 'sent after the refusal');
  assert.equal((await syncRecord(page)).on, true, 'saving is still on in this browser');
  await page.close();
});

test('delete with saving off: the account copy goes, this browser keeps its marks, and nothing is uploaded', async () => {
  const fake = new Fake();
  fake.signIn('acc-o');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await learn(page);
  const id = await answer(page, true);
  await until(async () => fake.saved('acc-o')[id] === 1, 'sent');
  await button(page, 'Stop saving on this browser').tap();
  await until(async () => (await status(page)).startsWith('Saving is off'), 'stopped');
  const before = posts(fake);
  await button(page, 'Delete from my account').tap();
  await button(page, 'Yes, delete').tap();
  await until(async () => (await status(page)).startsWith('Your saved progress was deleted from your account.'), 'deleted');
  assert.deepEqual(fake.saved('acc-o'), {}, 'the account copy is gone');
  assert.equal((await counts(page))[id], 1, 'the marks on this browser are kept');
  assert.equal(posts(fake), before, 'nothing was uploaded to delete');
  await page.close();
});

test('delete with saving on: the account copy and this browser’s marks both go', async () => {
  const fake = new Fake();
  fake.signIn('acc-b');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await learn(page);
  const id = await answer(page, true);
  await until(async () => fake.saved('acc-b')[id] === 1, 'sent');
  await button(page, 'Delete from my account and this browser').tap();
  await button(page, 'Yes, delete').tap();
  await until(async () => (await status(page)).startsWith('Your saved progress was deleted from your account and'), 'deleted');
  assert.deepEqual(fake.saved('acc-b'), {});
  assert.equal((await counts(page))[id], undefined, 'this browser’s marks are gone too');
  await page.close();
});

test('a progress link is held across tabs and reloads, and its undo stays', async () => {
  const fake = new Fake();
  fake.signIn('acc-h');
  const first = await open({}, { fake });
  await keepAndWait(first);
  const before = posts(fake);
  await first.goto(`${url}#progress=${two.id}5`);
  await button(first, 'Add it').tap();
  const second = await first.context().newPage();
  await second.goto(url);
  await sleep(2500);
  assert.equal(posts(fake), before, 'nothing sent while the link is held');
  assert.ok(await button(second, 'Undo adding it').isVisible(), 'the undo is still offered after a reload');
  assert.equal((await counts(second))[two.id], 5);
  // Let the hold run out, as it would after a minute.
  await second.evaluate(() => {
    const record = JSON.parse(localStorage.getItem('life-uk-sync-1'));
    record.holdUntil = 0;
    record.undo = null;
    localStorage.setItem('life-uk-sync-1', JSON.stringify(record));
  });
  await second.reload();
  await until(async () => fake.saved('acc-h')[two.id] === 5, 'sent after the hold');
  await first.close();
  await second.close();
});

test('answers given while saving is being turned on are sent too', async () => {
  const fake = new Fake();
  fake.signIn('acc-g');
  const page = await open({}, { fake });
  await learn(page);
  const first = await answer(page, true);
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let held = false;
  const real = fake.handle.bind(fake);
  fake.handle = async (route, origin) => {
    // Holds the first send to the study progress service only (not the sign-in ticket before it).
    if (!held && route.request().method() === 'POST' && route.request().url().startsWith(PROGRESS)) {
      held = true;
      await gate;
    }
    return real(route, origin);
  };
  await button(page, KEEP).tap();
  await until(() => held, 'first send held');
  const second = await answer(page, true);
  release();
  await until(async () => fake.saved('acc-g')[first] === 1 && fake.saved('acc-g')[second] === 1, 'both answers sent');
  await page.close();
});

test('keeping progress does not discard marks set aside for a signed-out visitor', async () => {
  const fake = new Fake();
  fake.signIn('acc-p');
  const page = await open({}, { fake });
  await page.evaluate((q) => {
    localStorage.setItem(
      'life-uk-sync-1',
      JSON.stringify({
        owner: null,
        on: false,
        generation: null,
        unsent: {},
        server: {},
        parked: { '': { on: false, generation: null, unsent: {}, server: {}, counts: { [q]: 5 } } },
        holdUntil: 0,
        undo: null,
      }),
    );
  }, one.q);
  await page.reload();
  await keepAndWait(page);
  assert.equal((await syncRecord(page)).parked[''].counts[one.q], 5, 'the set-aside marks are still there');
  await page.close();
});

test('a second person on this browser starts with no round from the first', async () => {
  const fake = new Fake();
  fake.signIn('acc-r');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await button(page, '24-question round').tap();
  await button(page, 'Start a round').tap();
  await until(async () => (await saved(page)).round !== null, 'round started');
  fake.signIn('acc-s');
  await page.reload();
  await until(async () => (await syncRecord(page))?.parked?.['acc-r'], 'first person set aside');
  assert.equal((await saved(page)).round, null, 'the first person’s round is not on screen');
  await page.close();
});

test('a link added with saving off does not mention the account', async () => {
  const page = await open({});
  await page.goto(`${url}#progress=${two.id}5`);
  await button(page, 'Add it').tap();
  assert.doesNotMatch(await page.textContent('#added-text'), /account/);
  await page.close();
});

test('the account panel is not drawn inside another page’s frame', async () => {
  const fake = new Fake();
  fake.signIn('acc-x');
  const page = await open({}, { fake });
  // The host page is a new page: a page that has loaded the study page keeps its Content-Security-Policy.
  const host = await page.context().newPage();
  await host.setContent(`<iframe src="${url}" width="390" height="844"></iframe>`);
  await page.close();
  const framed = await host.waitForSelector('iframe').then((frame) => frame.contentFrame());
  await framed.waitForSelector('#saved', { state: 'attached' });
  await sleep(2000); // the page starts, asks who is signed in, and draws (or not) its panel
  assert.equal(await framed.locator('#saved').evaluate((node) => node.children.length), 0);
  await host.close();
});

test('before opting in: the text says “optional” once', async () => {
  const fake = new Fake();
  fake.signIn('acc-y');
  const page = await open({}, { fake });
  await sleep(500);
  const text = await page.textContent('#saved');
  assert.equal(text.match(/optional/gi)?.length ?? 0, 1);
  await page.close();
});
