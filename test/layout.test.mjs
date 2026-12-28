import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { card, data, open, progress, reply, shoot } from './open.mjs';

test('works with storage blocked, and says so', async () => {
  const blocked = () =>
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new Error('blocked');
      },
    });
  const p = await open({}, { prepare: (context) => context.addInitScript(blocked) });
  await p.tap('#tab-learn');
  await reply(p, true);
  assert.equal(await p.locator('#learn .verdict').count(), 1);
  assert.ok(await p.locator('#blocked').isVisible());
  assert.ok(!(await (await open()).locator('#blocked').isVisible()));
});

test('fits every screen, and keeps old marks', async () => {
  const p = await open();
  for (const [name, width, colorScheme] of [
    ['narrow', 320, 'light'],
    ['dark', 390, 'dark'],
    ['wide', 1100, 'light'],
  ]) {
    const v = await open({ viewport: { width, height: 844 }, colorScheme });
    for (const tab of ['read', 'learn', 'round', 'list']) {
      await v.tap(`#tab-${tab}`);
      assert.ok(await v.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${tab} scrolls sideways`);
    }
    assert.deepEqual(
      await v.evaluate(() =>
        [...document.querySelectorAll('button,select,input:not([type=checkbox]),label.tick')]
          .filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44)
          .map((e) => e.id || e.textContent),
      ),
      [],
      'controls under 44px',
    );
    await v.tap('#tab-read');
    await shoot(v, `read-${name}`);
    await v.tap('#tab-learn');
    if (name === 'dark') {
      // The question with the most text still fits one phone screen, from the question to its last option.
      const size = (i) =>
        i.q.length +
        [...i.wrong]
          .sort((a, b) => b.length - a.length)
          .slice(0, 3)
          .join('').length +
        i.right[0].length;
      const longest = [...data.values()].sort((a, b) => size(b) - size(a))[0];
      await v.evaluate((q) => {
        const s = JSON.parse(localStorage.getItem('life-uk-study-1'));
        localStorage.setItem('life-uk-study-1', JSON.stringify({ ...s, card: q, ask: {} }));
      }, longest.q);
      await v.reload();
      assert.equal(await v.textContent('#learn .q'), longest.q);
      const tall = await v.evaluate(
        () =>
          document.querySelector('#learn .option:last-of-type').getBoundingClientRect().bottom -
          document.querySelector('#learn .q').getBoundingClientRect().top,
      );
      assert.ok(tall < 750, `longest question is ${tall}px tall`);
    }
    await shoot(v, `${name}`);
  }
  const oldQ = [...data.keys()][5];
  // Marks saved by the earlier version of the page still count.
  await p.evaluate((q) => {
    localStorage.setItem(
      'life-uk-study-1',
      JSON.stringify({
        marks: { [q]: 'yes' },
        view: 'learn',
        topic: '',
        card: q,
        last: null,
        round: null,
        find: '',
        show: 'all',
        chapter: 0,
      }),
    );
  }, oldQ);
  await p.reload();
  assert.equal(await progress(p), '1 of 477 known, 0 still learning');
  assert.notEqual((await card(p)).item.q, oldQ);
});

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
for (const [colorScheme, width] of [
  ['light', 320],
  ['dark', 320],
  ['light', 1280],
  ['dark', 1280],
]) {
  test(`accessible with extra large text, ${colorScheme} at ${width}`, async () => {
    const large = () => localStorage.setItem('text-size', 'extra-large');
    const p = await open(
      { colorScheme, viewport: { width, height: 844 }, bypassCSP: true },
      { prepare: (context) => context.addInitScript(large) },
    );
    assert.equal(await p.evaluate(() => document.documentElement.dataset.textSize), 'extra-large');
    const check = async (what) => {
      await p.evaluate(AXE);
      const found = await p.evaluate(async () => (await axe.run()).violations.map((one) => `${one.id}: ${one.nodes[0].html}`));
      assert.deepEqual(found, [], what);
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${what} scrolls sideways`);
    };
    for (const tab of ['read', 'learn', 'round', 'list']) {
      await p.tap(`#tab-${tab}`);
      await check(tab);
    }
    await p.tap('#tab-learn');
    await reply(p, false);
    await check('a wrong answer');
    await p.locator('#learn [data-do=explain]').tap();
    await check('the story behind a question');
    await shoot(p, `large-${colorScheme}-${width}`);
  });
}

test('the security policy stops injected scripts and styles', async () => {
  const p = await open();
  const ran = await p.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'globalThis.injected = true';
    document.body.append(script);
    const box = document.createElement('p');
    box.innerHTML = '<b style="color: red">x</b>';
    document.body.append(box);
    return [globalThis.injected === true, box.firstChild.style.color];
  });
  assert.equal(ran[0], false);
  // These two refusals are the point, so they are not mistakes.
  const { errors } = await import('./open.mjs');
  await p.waitForTimeout(100);
  const refused = errors.filter((one) => /Content Security Policy|content security policy/i.test(one));
  assert.ok(refused.length >= 1);
  for (const one of refused) errors.splice(errors.indexOf(one), 1);
});

test('without JavaScript the page says what is missing', async () => {
  const p = await open({ javaScriptEnabled: false });
  assert.ok(await p.locator('noscript p').isVisible());
  assert.ok(!(await (await open()).locator('noscript p').isVisible()));
});

test('nothing extra shows, and controls have a normal size', async () => {
  const p = await open();
  for (const id of ['incoming', 'blocked', 'link-box', 'learn', 'round', 'list']) {
    assert.ok(!(await p.locator(`#${id}`).isVisible()), `${id} should be hidden`);
  }
  for (const tab of ['read', 'learn', 'round', 'list']) {
    await p.tap(`#tab-${tab}`);
    const tall = await p.evaluate(() =>
      [...document.querySelectorAll('.study :is(select, input)')]
        .filter((one) => one.offsetParent && one.getBoundingClientRect().height > 60)
        .map((one) => one.id),
    );
    assert.deepEqual(tall, [], `${tab} has controls that are too tall`);
  }
});

// A closed picker cannot wrap, so a name that is too long for it is cut off.
for (const size of ['normal', 'extra-large']) {
  test(`every chapter and topic name fits the closed picker on a phone, ${size} text`, async () => {
    for (const width of [320, 375, 390]) {
      const set = (value) => localStorage.setItem('text-size', value);
      const p = await open({ viewport: { width, height: 844 } }, { prepare: (context) => context.addInitScript(set, size) });
      for (const [tab, id] of [
        ['read', 'chapter'],
        ['learn', 'topic'],
      ]) {
        await p.tap(`#tab-${tab}`);
        const cut = await p.evaluate((id) => {
          const select = document.getElementById(id);
          const style = getComputedStyle(select);
          const room = select.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
          const pen = document.createElement('canvas').getContext('2d');
          pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          return [...select.options]
            .map((o) => [o.text, Math.ceil(pen.measureText(o.text).width)])
            .filter(([, wide]) => wide > room)
            .map(([text, wide]) => `${text}: ${wide}px in ${Math.floor(room)}px`);
        }, id);
        assert.deepEqual(cut, [], `${id} cut off at ${width}px`);
      }
    }
  });
}
