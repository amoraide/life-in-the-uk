import assert from 'node:assert/strict';
import { test } from 'node:test';
import { button, card, open, progress, reply, saved, shoot } from './open.mjs';

test('multiple choice, rounds and known questions', async () => {
  const p = await open();
  await p.tap('#tab-learn');
  await p.selectOption('#topic', '');
  assert.equal(await progress(p), '0 of 477 known, 0 still learning');
  assert.equal(await p.locator('#learn .a').count(), 0);

  // Multiple choice: four options, one right, dealt afresh each time; five right answers make a question known.
  const one = await reply(p, true);
  assert.match(await p.textContent('#learn .verdict'), /^Right\. 1 of 5/);
  assert.equal(await p.locator('#learn .option.good').count(), 1);
  assert.equal(await p.locator('#learn .option.bad').count(), 0);
  assert.equal(await p.locator('#learn .option:enabled').count(), 0);
  assert.ok(
    await p.locator('[data-do=on]').evaluate((e) => {
      const b = e.getBoundingClientRect();
      return b.top >= 0 && b.bottom <= innerHeight;
    }),
    'next button off screen',
  );
  await shoot(p, 'choice-right');
  await p.reload();
  assert.match(await p.textContent('#learn .verdict'), /^Right\. 1 of 5/);
  assert.equal((await saved(p)).hits[one.item.q], 1);
  await button(p, 'Next question').tap();
  assert.notEqual(await p.textContent('#learn .q'), one.item.q);
  const two = await reply(p, false);
  assert.match(await p.textContent('#learn .verdict'), /^Not this time\. 0 of 5/);
  assert.equal(await p.locator('#learn .option.good').count(), 1);
  assert.equal(await p.locator('#learn .option.bad').count(), 1);
  if (!two.options.includes(two.item.a)) assert.equal(await p.locator('#learn .a').textContent(), two.item.a);
  await shoot(p, 'choice-wrong');
  await button(p, 'Undo last mark').tap();
  assert.equal(await p.textContent('#learn .q'), two.item.q);
  assert.equal((await saved(p)).marks[two.item.q], undefined);
  await card(p);

  // The smallest topic, answered right every time: each question needs exactly five, with changing options.
  const small = await p.evaluate(() => globalThis.studyPage.topics.sort((a, b) => a.items.length - b.items.length)[0]);
  await p.evaluate(() => localStorage.clear());
  await p.reload();
  await p.tap('#tab-learn');
  await p.selectOption('#topic', small.topic);
  const count = {},
    deals = {},
    places = new Set();
  let previous = '',
    _repeats = 0;
  for (let i = 0; i < small.items.length * 5; i++) {
    const c = await reply(p, true),
      q = c.item.q;
    count[q] = (count[q] || 0) + 1;
    places.add(c.right);
    if (q === previous) _repeats++;
    previous = q;
    const wrong = c.options
      .filter((o) => c.item.wrong.includes(o))
      .sort()
      .join('|');
    if (deals[q]) assert.notEqual(wrong, deals[q].at(-1), 'same wrong options twice running');
    deals[q] ??= [];
    deals[q].push(wrong);
    if (count[q] === 5) assert.match(await p.textContent('#learn .verdict'), /You know this one now/);
    await button(p, 'Next question').tap();
  }
  assert.deepEqual(
    Object.values(count),
    small.items.map(() => 5),
  );
  assert.equal(places.size, 4);
  assert.match(await p.textContent('#learn .q'), /You know all/);
  assert.equal(await progress(p), `${small.items.length} of 477 known, 0 still learning`);

  // Known questions: hidden unless the box is ticked, in Learn, in the story and in the list.
  await p.locator('#known-learn').tap();
  await card(p);
  assert.equal(await p.locator('#learn .option').count(), 5);
  await reply(p, false);
  assert.match(await p.textContent('#learn .verdict'), /4 of 5/);
  assert.equal(await progress(p), `${small.items.length - 1} of 477 known, 1 still learning`);
  await button(p, 'Next question').tap();
  await p.locator('#known-learn').tap();
  await reply(p, true);
  assert.match(await p.textContent('#learn .verdict'), /You know this one now/);
  await p.tap('#tab-read');
  const smallAt = await p.evaluate((t) => globalThis.studyPage.story.findIndex((c) => c.topic === t), small.topic);
  await p.selectOption('#chapter', String(smallAt));
  assert.equal(await p.locator('#read .check .item').count(), 0);
  await p.locator('#known-read').tap();
  assert.ok((await p.locator('#read .check .item').count()) > 0);
  await p.locator('#known-read').tap();
  await p.tap('#tab-list');
  await p.selectOption('#show', 'left');
  assert.equal(await p.locator('#items details').count(), 477 - small.items.length);

  // A multiple choice round.
  await p.tap('#tab-round');
  assert.equal(await p.inputValue('#how'), 'choice');
  await button(p, 'Start a round').tap();
  for (let i = 0; i < 24; i++) {
    await reply(p, i < 18, '#round');
    if (i === 3) {
      await shoot(p, 'choice-round');
      await p.reload();
      assert.match(await p.textContent('#round'), /Question 4 of 24, 3 right/);
    }
    await button(p, 'Next question').tap();
  }
  assert.match(await p.textContent('#round .q'), /^18 out of 24: a pass$/);
  assert.equal(await p.locator('#round .item').count(), 6);
});
