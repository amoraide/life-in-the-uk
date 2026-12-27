import assert from 'node:assert/strict';
import { test } from 'node:test';
import { all, button, card, data, open, reply, saved, shoot, story } from './open.mjs';

const scene = (item) => story[item.read[0]].scenes[item.read[1]].title;

/** Opens the story from the question on screen, checks the place, and comes back. */
async function thereAndBack(p, link, item) {
  await link.scrollIntoViewIfNeeded();
  const before = await p.evaluate(() => scrollY);
  await link.tap();
  assert.equal(await p.evaluate(() => document.activeElement.textContent), scene(item));
  assert.equal(await p.inputValue('#chapter'), String(item.read[0]));
  assert.ok((await p.locator('mark.found').count()) > 0);
  assert.ok(
    await p
      .locator('mark.found')
      .first()
      .evaluate((mark) => mark.closest('.scene').contains(document.activeElement)),
  );
  const seen = await p
    .locator('mark.found')
    .first()
    .evaluate((mark) => {
      const { top, bottom } = mark.getBoundingClientRect();
      return (
        top >= document.querySelector('header').offsetHeight &&
        bottom <= document.querySelector('.back').getBoundingClientRect().top
      );
    });
  assert.ok(seen, 'the answer is on screen, not under the bar or the button');
  await button(p, 'Back to the question').tap();
  assert.ok(Math.abs((await p.evaluate(() => scrollY)) - before) <= 2, 'back at the same place');
  assert.equal(await p.locator('.back:visible').count(), 0);
}

test('every question leads to a scene that answers it', () => {
  for (const [n, item] of all.entries()) {
    const facts = story[item.read[0]].scenes[item.read[1]].paras.flatMap(
      (para) => para.parts ?? (Array.isArray(para) ? para : []),
    );
    assert.ok(
      facts.some((fact) => Array.isArray(fact) && fact[1] === n),
      item.q,
    );
  }
});

test('a wrong answer links to the story, a right one does not', async () => {
  const p = await open();
  await p.tap('#tab-learn');
  await reply(p, true);
  assert.equal(await p.locator('#learn [data-do=explain]').count(), 0);
  await button(p, 'Next question').tap();
  const { item } = await reply(p, false);
  await shoot(p, 'wrong-phone');
  await thereAndBack(p, p.locator('#learn [data-do=explain]'), item);
  assert.equal(await p.textContent('#learn .q'), item.q);
  assert.match(await p.textContent('#learn .verdict'), /^Not this time/);
  // The way back survives a reload, and goes when another tab is chosen.
  await p.locator('#learn [data-do=explain]').tap();
  await shoot(p, 'story-from-question');
  await p.reload();
  assert.equal(await p.locator('.back:visible').count(), 1);
  await p.tap('#tab-read');
  assert.equal(await p.locator('.back:visible').count(), 0);
});

test("I don't know shows the answer and counts as wrong", async () => {
  const p = await open();
  await p.tap('#tab-learn');
  const { item } = await card(p);
  await button(p, "I don't know").tap();
  assert.match(await p.textContent('#learn .verdict'), /^Here is the answer\. 0 of 5/);
  assert.equal(await p.locator('#learn .option.good').count(), 1);
  assert.equal(await p.locator('#learn .option.bad').count(), 0);
  assert.equal((await saved(p)).marks[item.q], 'no');
  await p.reload();
  assert.match(await p.textContent('#learn .verdict'), /^Here is the answer/);
  await thereAndBack(p, p.locator('#learn [data-do=explain]'), item);
});

test('flashcards link to the story after the answer', async () => {
  const p = await open();
  await p.tap('#tab-learn');
  await p.selectOption('#how', 'cards');
  assert.equal(await p.locator('#learn [data-do=explain]').count(), 0);
  await button(p, 'Show answer').tap();
  await thereAndBack(p, p.locator('#learn [data-do=explain]'), data.get(await p.textContent('#learn .q')));
  assert.equal(await p.locator('#learn .a').count(), 1);
});

test('a round is not lost by reading, and its missed list links too', async () => {
  const p = await open();
  await p.tap('#tab-round');
  await button(p, 'Start a round').tap();
  const missed = [];
  for (let i = 0; i < 24; i++) {
    const { item } = await card(p, '#round');
    if (i % 6 === 0) {
      missed.push(item);
      await button(p, "I don't know").tap();
      if (i === 6) await thereAndBack(p, p.locator('#round [data-do=explain]'), item);
      assert.equal((await saved(p)).round.got.length, i);
    } else await reply(p, true, '#round');
    await button(p, 'Next question').tap();
  }
  assert.equal(await p.textContent('#round .q'), '20 out of 24: a pass');
  assert.equal(await p.locator('#round [data-do=explain]').count(), 4);
  await thereAndBack(p, p.locator('#round [data-do=explain]').nth(3), missed[3]);
  assert.equal(await p.textContent('#round .q'), '20 out of 24: a pass');
});
