import assert from 'node:assert/strict';
import { test } from 'node:test';
import { all, button, open, progress, saved, shoot, url } from './open.mjs';

const [one, two, three, four] = all;
const keep = (page, state) =>
  page.evaluate((value) => localStorage.setItem('life-uk-study-1', JSON.stringify(value)), state).then(() => page.reload());

test('a progress link carries marks to another browser and keeps the higher count', async () => {
  const from = await open();
  await keep(from, { marks: { [one.q]: 'yes', [two.q]: 'no', [three.q]: 'no' }, hits: { [one.q]: 5, [two.q]: 3, [three.q]: 1 } });
  await button(from, 'Copy a progress link').tap();
  const link = await from.inputValue('#link');
  assert.equal(link, `${url}#progress=${one.id}5${two.id}3${three.id}1`);

  const to = await open();
  await keep(to, { marks: { [two.q]: 'no', [three.q]: 'no', [four.q]: 'yes' }, hits: { [two.q]: 1, [three.q]: 4, [four.q]: 5 } });
  await to.goto(link);
  assert.match(await to.textContent('#incoming-text'), /^This link holds progress on 3 questions, 1 of them known/);
  assert.equal((await saved(to)).marks[one.q], undefined, 'nothing is added before it is agreed');
  assert.match(await to.textContent('#incoming-text'), /You can undo it for a minute\./);
  await shoot(to, 'progress-link');
  await button(to, 'Add it').tap();
  const { marks, hits } = await saved(to);
  assert.deepEqual(
    [one, two, three, four].map(({ q }) => [marks[q], hits[q]]),
    [
      ['yes', 5],
      ['no', 3],
      ['no', 4],
      ['yes', 5],
    ],
  );
  assert.equal(new URL(to.url()).hash, '');
  assert.equal(await progress(to), '2 of 477 known, 2 still learning');
});

test('a link can be turned down', async () => {
  const p = await open({}, { address: `${url}#progress=${one.id}5` });
  await button(p, 'No, leave it').tap();
  assert.equal(await progress(p), '0 of 477 known, 0 still learning');
  assert.equal(new URL(p.url()).hash, '');
});

test('damaged and unknown links add nothing', async () => {
  for (const bad of ['', 'zz', `${one.id}9`, `${one.id}5${two.id}`, `${one.id}5<img src=x>`, '0000005']) {
    const p = await open({}, { address: `${url}#progress=${bad}` });
    assert.match(await p.textContent('#incoming-text'), /damaged or incomplete/, bad);
    assert.ok(!(await button(p, 'Add it').isVisible()));
    await button(p, 'Close').tap();
    assert.deepEqual((await saved(p)).marks, {});
  }
});

test('a full link stays short enough to send', async () => {
  const p = await open();
  await keep(p, { marks: Object.fromEntries(all.map(({ q }) => [q, 'yes'])) });
  await button(p, 'Copy a progress link').tap();
  const link = await p.inputValue('#link');
  assert.ok(link.length < 3500, String(link.length));
  const other = await open({}, { address: link });
  await button(other, 'Add it').tap();
  assert.equal(await progress(other), '477 of 477 known, 0 still learning');
});

test('deleting progress takes two taps', async () => {
  const p = await open();
  await keep(p, { marks: { [one.q]: 'yes' }, hits: { [one.q]: 5 } });
  await button(p, 'Delete from this browser').tap();
  await p.locator('#make-link').focus();
  assert.equal(await p.textContent('#reset'), 'Delete from this browser', 'the first tap is forgotten');
  assert.equal(await progress(p), '1 of 477 known, 0 still learning');
  await p.locator('#reset').tap();
  await Promise.all([p.waitForEvent('load'), button(p, 'Tap again to delete from this browser').tap()]);
  assert.equal(await progress(p), '0 of 477 known, 0 still learning');
});
