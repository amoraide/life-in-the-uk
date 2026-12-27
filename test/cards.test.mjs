import assert from 'node:assert/strict';
import { test } from 'node:test';
import { button, card, open, progress, shoot } from './open.mjs';

test('flashcards, rounds, the list and broken saved data', async () => {
  const p = await open();
  await p.tap('#tab-learn');
  await p.selectOption('#how', 'cards');
  const first = await p.textContent('#learn .q');
  await button(p, 'Show answer').tap();
  assert.equal(await p.locator('#learn .a').count(), 1);
  await button(p, 'I knew it').tap();
  assert.equal(await progress(p), '1 of 477 known, 0 still learning');
  assert.notEqual(await p.textContent('#learn .q'), first);
  await button(p, 'Undo last mark').tap();
  assert.equal(await p.textContent('#learn .q'), first);
  assert.equal(await progress(p), '0 of 477 known, 0 still learning');
  await button(p, 'Still learning').tap();
  await p.reload();
  assert.equal(await progress(p), '0 of 477 known, 1 still learning');
  await shoot(p, 'learn-phone');

  const play = async (right) => {
    for (let i = 0; i < 24; i++) {
      await button(p, 'Show answer').tap();
      await button(p, i < right ? 'I knew it' : 'Still learning').tap();
    }
    return p.textContent('#round .q');
  };
  await button(p, '24-question round').tap();
  await button(p, 'Start a round').tap();
  await button(p, 'Show answer').tap();
  await button(p, 'I knew it').tap();
  await p.reload();
  assert.match(await p.textContent('#round'), /Question 2 of 24, 1 right/);
  await button(p, 'Start again').tap();
  await button(p, 'Start a round').tap();
  assert.equal(await play(18), '18 out of 24: a pass');
  await button(p, 'Start another round').tap();
  assert.equal(await play(17), '17 out of 24: not a pass yet');
  assert.equal(await p.locator('#round .item').count(), 7);

  await button(p, 'All questions').tap();
  assert.equal(await p.locator('#items details').count(), 477);
  await p.fill('#find', 'magna carta');
  const n = await p.locator('#items details').count();
  assert.ok(n > 0 && n < 477);
  await p.fill('#find', 'welsh parliament 96');
  const changed = p.locator('#items details').first();
  await changed.locator('summary').tap();
  assert.deepEqual(
    await changed
      .locator('.dated div')
      .allInnerTexts()
      .then((a) => a.map((t) => t.replace(/\s+/g, ' '))),
    ['Latest 96 members Correct as of December 2026', '2013 book 60 members Correct until May 2026'],
  );
  await shoot(p, 'dated-phone');
  await p.fill('#find', 'magna carta');
  assert.equal(await p.locator('#items .dated').count(), 0);
  await p.fill('#find', 'zzzz<b>');
  assert.match(await p.textContent('#found'), /No questions match/);
  await p.fill('#find', '');
  await button(p, 'Show all answers').tap();
  assert.equal(await p.locator('#items details[open]').count(), 477);
  await shoot(p, 'list-phone');

  // Finishing a topic, broken saved data, and storage switched off.
  await button(p, 'Learn').tap();
  await p.selectOption('#topic', { index: 1 });
  for (let i = 0; i < 200 && (await button(p, 'Show answer').count()); i++) {
    await button(p, 'Show answer').tap();
    await button(p, 'I knew it').tap();
  }
  assert.match(await p.textContent('#learn .q'), /You know all/);
  for (const bad of [
    '{not json',
    '{"marks":null,"hits":7,"recent":"x","ask":{"learn":{"q":"gone","options":[1]}},"how":"odd","withKnown":"yes","round":{"qs":["gone"],"got":[]},"view":"nope","last":{"q":"gone"}}',
  ]) {
    await p.evaluate((v) => localStorage.setItem('life-uk-study-1', v), bad);
    await p.reload();
    await button(p, 'Learn').tap();
    await card(p);
  }
});
