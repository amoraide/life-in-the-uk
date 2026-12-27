import assert from 'node:assert/strict';
import { test } from 'node:test';
import { open, shoot } from './open.mjs';

test('the story covers every question and leads to practice', async () => {
  const p = await open();
  // Read: every chapter opens, every question is reachable from the story, and practice follows on.
  assert.equal(await p.locator('#chapter option').count(), 15);
  const met = new Set();
  let notes = 0;
  for (let i = 0; i < 15; i++) {
    await p.selectOption('#chapter', String(i));
    assert.ok((await p.locator('#read .scene').count()) > 1);
    notes += await p.locator('#read .asof').count();
    for (const text of await p.locator('#read .check .item summary').allTextContents()) met.add(text);
  }
  assert.equal(met.size, 477);
  assert.ok(
    await p.evaluate(() => {
      const paras = globalThis.studyPage.story.flatMap((c) => c.scenes.flatMap((s) => s.paras));
      return paras.some((x) => x.kind === 'ul') && paras.some((x) => x.kind === 'svg');
    }),
  );
  assert.equal(notes, 21);
  await p.selectOption('#chapter', '11');
  const senedd = p.locator('#read li', { hasText: 'The Senedd in Cardiff' });
  assert.match(
    await senedd.locator('.asof').innerText(),
    /^Correct as of December 2026: 96 members\n2013 book, correct until May 2026: 60 members$/,
  );
  await senedd.scrollIntoViewIfNeeded();
  await shoot(p, 'story-dated');
  await p.selectOption('#chapter', '13');
  await p.locator('#read li', { hasText: 'Not proven' }).scrollIntoViewIfNeeded();
  await shoot(p, 'story-law');
  await p.evaluate(() => scrollTo(0, 0));
  await p.selectOption('#chapter', '1');
  const box = p.locator('#read .check').first();
  await box.locator('summary').first().tap();
  assert.ok(!(await box.locator('.a').first().isVisible()));
  await box.locator('.item summary').first().tap();
  assert.ok(await box.locator('.a').first().isVisible());
  await p.reload();
  assert.equal(await p.inputValue('#chapter'), '1');
  await shoot(p, 'read-phone');
  await p.locator('[data-do=next]').tap();
  assert.equal(await p.inputValue('#chapter'), '2');
  assert.equal(await p.evaluate(() => scrollY), 0);
  const practised = await p.evaluate(() => globalThis.studyPage.story[2].topic);
  await p.locator('[data-do=practise]').tap();
  assert.equal(await p.inputValue('#topic'), practised);
});
