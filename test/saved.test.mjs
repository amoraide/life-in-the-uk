// Optional saved progress, against a fake sign-in and a fake study progress service (fake-service.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Fake } from './fake-service.mjs';
import { all, button, open, reply, saved, shoot, url } from './open.mjs';

const [one, two, three, four] = all;
const KEEP = 'Keep progress with your account';
const syncRecord = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('life-uk-sync-1')));
const seed = async (page, state) => {
  await page.evaluate((value) => localStorage.setItem('life-uk-study-1', JSON.stringify(value)), state);
  await page.reload();
};
const until = async (check, what = 'condition') => {
  for (let k = 0; k < 100; k++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`timed out waiting for ${what}`);
};
const showPanel = (page) => page.locator('#saved').evaluate((node) => node.scrollIntoView({ block: 'start' }));
const status = (page) => page.textContent('#saved [role=status]');
const learn = async (page) => button(page, 'Learn').tap();
// Answers one question on the Learn tab and returns its id, so the test checks the question that was answered.
const answer = async (page, right) => (await reply(page, right)).item.id;
// Marks on this page as counts by question id.
const counts = async (page) => {
  const { marks, hits } = await saved(page);
  return Object.fromEntries(all.filter((i) => marks[i.q]).map((i) => [i.id, marks[i.q] === 'yes' ? 5 : hits[i.q]]));
};
const keepAndWait = async (page) => {
  await button(page, KEEP).tap();
  await until(async () => (await status(page)).startsWith('Saved'), 'saved to account');
};

test('signed out: nothing is sent, and no keep button is shown', async () => {
  const fake = new Fake();
  const page = await open({}, { fake });
  await learn(page);
  await answer(page, true);
  await new Promise((resolve) => setTimeout(resolve, 2000));
  assert.equal(fake.progressCalls().length, 0);
  assert.ok(!(await button(page, KEEP).isVisible()));
  await page.close();
});

test('signed in without opting in: nothing is sent, and the keep button explains what is stored', async () => {
  const fake = new Fake();
  fake.signIn('acc-a');
  const page = await open({}, { fake });
  await learn(page);
  await answer(page, true);
  await new Promise((resolve) => setTimeout(resolve, 2000));
  assert.equal(fake.progressCalls().length, 0);
  assert.match(await page.textContent('#saved'), /how many right answers you have, from 0 to 5, linked to your account/);
  assert.ok(await button(page, KEEP).isVisible());
  await showPanel(page);
  await shoot(page, 'saved-before-opt-in');
  await page.close();
});

test('first turn-on keeps the higher count, and upgrades marks saved before this change', async () => {
  const fake = new Fake();
  fake.signIn('acc-b');
  const server = fake.account('acc-b');
  server.generation = 'gen-1';
  server.marks.set(one.id, 2);
  server.marks.set(two.id, 4);
  server.marks.set(three.id, 3);
  const page = await open({}, { fake });
  // What a visitor saved before this change: the plain study store, with no sync record.
  await seed(page, { marks: { [one.q]: 'yes', [two.q]: 'no', [four.q]: 'no' }, hits: { [one.q]: 5, [two.q]: 1, [four.q]: 2 } });
  assert.equal((await syncRecord(page))?.owner ?? null, null);
  await keepAndWait(page);
  assert.deepEqual(await counts(page), { [one.id]: 5, [two.id]: 4, [three.id]: 3, [four.id]: 2 });
  assert.deepEqual(fake.saved('acc-b'), { [one.id]: 5, [two.id]: 4, [three.id]: 3, [four.id]: 2 });
  await showPanel(page);
  await shoot(page, 'saved-on');
  await page.close();
});

test('two devices: marks follow the account, and a change on one reaches the other on its next load', async () => {
  const fake = new Fake();
  fake.signIn('acc-c');
  const first = await open({}, { fake });
  await keepAndWait(first);
  await learn(first);
  const id = await answer(first, true);
  await until(async () => fake.saved('acc-c')[id] === 1, 'first device sent its mark');

  const second = await open({}, { fake });
  await keepAndWait(second);
  assert.deepEqual(await counts(second), { [id]: 1 });

  await learn(second);
  const other = await answer(second, true);
  await until(async () => fake.saved('acc-c')[other] === 1, 'second device sent its mark');
  await first.reload();
  await until(async () => (await counts(first))[other] === 1, 'first device shows the second device’s mark');
  await first.close();
  await second.close();
});

test('two people on one browser never mix: the first account is set aside, not merged', async () => {
  const fake = new Fake();
  fake.signIn('acc-d');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await learn(page);
  const id = await answer(page, true);
  await until(async () => fake.saved('acc-d')[id] === 1, 'first person sent');

  fake.signIn('acc-e');
  await page.reload();
  // Wait until the switch is recorded, so the check below runs after the page has set the first person aside.
  await until(async () => (await syncRecord(page))?.parked?.['acc-d'], 'first person set aside');
  assert.equal((await counts(page))[id], undefined, 'second person does not see the first person’s marks');
  assert.ok(await button(page, KEEP).isVisible());
  const record = await syncRecord(page);
  assert.equal(record.owner, null);
  assert.equal(record.parked['acc-d'].on, true, 'first person’s record is kept, still on');

  await keepAndWait(page);
  assert.equal(fake.saved('acc-e')[id], undefined, 'the first person’s mark is not sent for the second');
  assert.equal(fake.saved('acc-d')[id], 1);
  await page.close();
});

test('sign-out keeps marks on the device; changes made signed out are sent when the account returns', async () => {
  const fake = new Fake();
  fake.signIn('acc-f');
  const page = await open({}, { fake });
  await keepAndWait(page);
  fake.signOut();
  await page.reload();
  assert.match(await page.textContent('#saved'), /You are signed out/);
  await learn(page);
  const id = await answer(page, true);
  await new Promise((resolve) => setTimeout(resolve, 2500));
  assert.equal(
    fake.progressCalls().filter((c) => c.method === 'POST' && c.body?.includes(id)).length,
    0,
    'nothing sent while signed out',
  );
  fake.signIn('acc-f');
  await page.reload();
  await until(async () => fake.saved('acc-f')[id] === 1, 'sent on return');
  assert.equal((await counts(page))[id], 1, 'marks kept through sign-out');
  await page.close();
});

test('server refusals: each one keeps the marks on the device and says what happened', async () => {
  for (const [code, json, text] of [
    [409, { error: 'generation' }, /Saving stopped, because your saved progress was changed/],
    [401, { error: 'ticket' }, /Not saved yet/],
    [413, { error: 'too-large' }, /Not saved yet/],
    [429, { error: 'busy' }, /Not saved yet/],
    [503, { error: 'down' }, /Not saved yet/],
  ]) {
    const fake = new Fake();
    fake.signIn('acc-g');
    const page = await open({}, { fake });
    await keepAndWait(page);
    fake.refuse.push({ status: code, json });
    await learn(page);
    const id = await answer(page, true);
    await until(async () => text.test(await status(page)), `${code} message`);
    if (code === 503) {
      await showPanel(page);
      await shoot(page, 'saved-error');
    }
    assert.equal((await counts(page))[id], 1, `${code}: mark kept on the device`);
    await page.close();
  }
});

test('a malformed answer from the study progress service changes nothing on the device', async () => {
  const fake = new Fake();
  fake.signIn('acc-h');
  fake.account('acc-h').generation = 'gen-h';
  fake.account('acc-h').marks.set(one.id, 5);
  const page = await open({}, { fake });
  fake.refuse.push({ status: 200, raw: '{"account":"someone-else","generation":"gen-h","marks":{}}', json: null });
  await button(page, KEEP).tap();
  await until(async () => /Not saved yet/.test(await status(page)), 'refusal shown');
  assert.deepEqual(await counts(page), {}, 'nothing from the bad answer was merged');
  await page.close();
});

test('delete on one device: the old device is refused, and asks again instead of sending its marks back', async () => {
  const fake = new Fake();
  fake.signIn('acc-i');
  const old = await open({}, { fake });
  await keepAndWait(old);
  await learn(old);
  const id = await answer(old, true);
  await until(async () => fake.saved('acc-i')[id] === 1, 'old device sent');

  const device = await open({}, { fake });
  await keepAndWait(device);
  await button(device, 'Delete from my account and this browser').tap();
  await button(device, 'Yes, delete').tap();
  await until(async () => (await status(device)).startsWith('Your saved progress was deleted'), 'deleted');
  assert.deepEqual(fake.saved('acc-i'), {});

  // The old device comes back: its load asks the account, which has no copy, so it stops and sends nothing.
  await old.reload();
  await until(async () => /changed or deleted somewhere else/.test(await status(old)), 'old device refused');
  assert.equal((await syncRecord(old)).on, false);
  assert.equal((await counts(old))[id], 1, 'the old device keeps its marks on this browser');
  assert.deepEqual(fake.saved('acc-i'), {}, 'the old device did not send its marks back');
  await old.close();
  await device.close();
});

test('a failed delete deletes nothing on this browser', async () => {
  const fake = new Fake();
  fake.signIn('acc-j');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await learn(page);
  const id = await answer(page, true);
  await until(async () => fake.saved('acc-j')[id] === 1, 'sent');
  fake.refuse.push({ status: 503, json: { error: 'down' } });
  await button(page, 'Delete from my account and this browser').tap();
  await button(page, 'Yes, delete').tap();
  await until(async () => /Could not delete your saved progress/.test(await status(page)), 'failure shown');
  assert.equal((await counts(page))[id], 1, 'marks are still here');
  assert.equal(fake.saved('acc-j')[id], 1, 'the saved copy is still there');
  await page.close();
});

test('undo to unseen removes the saved mark', async () => {
  const fake = new Fake();
  fake.signIn('acc-k');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await learn(page);
  const id = await answer(page, true);
  await until(async () => fake.saved('acc-k')[id] === 1, 'sent');
  await button(page, 'Undo last mark').tap();
  await until(async () => fake.saved('acc-k')[id] === undefined, 'removed on the server');
  await page.close();
});

test('a progress link can be undone before it is sent', async () => {
  const fake = new Fake();
  fake.signIn('acc-l');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await page.goto(`${url}#progress=${one.id}5`);
  await button(page, 'Add it').tap();
  assert.equal((await counts(page))[one.id], 5);
  await button(page, 'Undo adding it').tap();
  assert.equal((await counts(page))[one.id], undefined);
  await new Promise((resolve) => setTimeout(resolve, 2500));
  assert.equal(fake.saved('acc-l')[one.id], undefined, 'never sent');
  await page.close();
});

test('stop saving on this browser: marks stay here and in the account, nothing more is sent', async () => {
  const fake = new Fake();
  fake.signIn('acc-m');
  const page = await open({}, { fake });
  await keepAndWait(page);
  await button(page, 'Stop saving on this browser').tap();
  await until(async () => /Saving is off on this browser/.test(await status(page)), 'stopped message');
  await showPanel(page);
  await shoot(page, 'saved-stopped');
  await learn(page);
  const id = await answer(page, true);
  await new Promise((resolve) => setTimeout(resolve, 2000));
  assert.equal(fake.saved('acc-m')[id], undefined, 'nothing sent after stopping');
  assert.equal((await counts(page))[id], 1, 'marks stay on this browser');
  await page.close();
});

// An outage of the progress service: nothing about it may turn saving off or lose an unsent mark.
const OUTAGES = {
  'a 404': { status: 404, json: { error: 'not-found' } },
  'a 503 with a JSON error': { status: 503, json: { error: 'down' } },
  'a network failure': { abort: true },
};

// Turns saving on, takes the service down, and answers two questions. Then the page asks for the account's copy
// again while the service is still down, as it does when the connection returns.
const unsentDuringOutage = async (fake, id, outage) => {
  fake.signIn(id);
  const page = await open({}, { fake });
  await keepAndWait(page);
  const { generation } = fake.account(id);
  fake.down = outage;
  await learn(page);
  const marks = [await answer(page, true)];
  await button(page, 'Next question').tap();
  marks.push(await answer(page, true));
  await until(async () => (await status(page)).startsWith('Not saved yet'), 'says not saved yet');
  const asked = () => fake.progressCalls().filter((c) => c.method === 'GET').length;
  const before = asked();
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await until(async () => asked() > before, 'asked while down');
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal((await syncRecord(page)).on, true, 'saving is still on');
  assert.equal((await syncRecord(page)).generation, generation);
  assert.match(await status(page), /^Not saved yet/);
  assert.deepEqual(fake.saved(id), {}, 'nothing reached the account');
  return { page, generation, marks };
};

const recover = async (fake, page) => {
  fake.down = null;
  await page.evaluate(() => dispatchEvent(new Event('online')));
};

for (const [name, outage] of Object.entries(OUTAGES)) {
  test(`${name}: saving stays on, and everything unsent is sent when the service is back`, async () => {
    const fake = new Fake();
    const { page, generation, marks } = await unsentDuringOutage(fake, 'acc-down', outage);
    await recover(fake, page);
    await until(async () => (await status(page)).startsWith('Saved'), 'saved after recovery');
    assert.deepEqual(fake.saved('acc-down'), Object.fromEntries(marks.map((id) => [id, 1])));
    assert.equal(fake.account('acc-down').generation, generation);
    assert.equal((await syncRecord(page)).on, true);
    await page.close();
  });
}

test('a service that comes back with no copy (generation null) stops saving, and the marks stay here', async () => {
  const fake = new Fake();
  const { page, marks } = await unsentDuringOutage(fake, 'acc-gone', OUTAGES['a 503 with a JSON error']);
  fake.account('acc-gone').generation = null;
  await recover(fake, page);
  await until(async () => (await status(page)).startsWith('Saving stopped'), 'saving stopped');
  assert.equal((await syncRecord(page)).on, false);
  assert.deepEqual(fake.saved('acc-gone'), {}, 'nothing was sent');
  const here = await counts(page);
  for (const id of marks) assert.equal(here[id], 1, 'the mark is still in this browser');
  await page.close();
});
