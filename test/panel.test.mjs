// The progress controls and the Show picker at phone widths, with extra large text. Nothing may stick out of the
// screen, be cut off inside a control, overlap another control, or make the page scroll sideways.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Fake } from './fake-service.mjs';
import { button, open, shoot } from './open.mjs';

const KEEP = 'Keep progress with your account';
const large = (context) => context.addInitScript(() => localStorage.setItem('text-size', 'extra-large'));

// Lists what is wrong with the progress controls on screen. An empty list means the panel fits.
const panelProblems = (page) =>
  page.evaluate(() => {
    const out = [];
    if (document.documentElement.scrollWidth > innerWidth) out.push('the page scrolls sideways');
    const controls = [...document.querySelectorAll('#make-link, #reset, #saved button')];
    for (const control of controls) {
      const box = control.getBoundingClientRect();
      const name = control.textContent.trim();
      if (box.left < -0.5 || box.right > innerWidth + 0.5) out.push(`${name} sticks out of the screen`);
      if (box.width < 44 || box.height < 44) out.push(`${name} is ${Math.round(box.width)}x${Math.round(box.height)}`);
      if (control.scrollWidth > control.clientWidth + 1 || control.scrollHeight > control.clientHeight + 1) {
        out.push(`${name} is cut off inside its button`);
      }
    }
    for (let i = 0; i < controls.length; i++) {
      for (let j = i + 1; j < controls.length; j++) {
        const a = controls[i].getBoundingClientRect();
        const b = controls[j].getBoundingClientRect();
        const overlap = a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
        if (overlap) out.push(`${controls[i].textContent.trim()} overlaps ${controls[j].textContent.trim()}`);
      }
    }
    for (const text of document.querySelectorAll('#saved p, #saved h3')) {
      const box = text.getBoundingClientRect();
      if (box.left < -0.5 || box.right > innerWidth + 0.5) out.push(`text sticks out: ${text.textContent.slice(0, 40)}`);
    }
    return out;
  });

// The Show picker's longest option must fit its closed box, as the chapter and topic pickers must.
const pickerProblems = (page) =>
  page.evaluate(() => {
    const select = document.getElementById('show');
    const style = getComputedStyle(select);
    const room = select.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
    const pen = document.createElement('canvas').getContext('2d');
    pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    return [...select.options]
      .map((o) => [o.text, Math.ceil(pen.measureText(o.text).width)])
      .filter(([, wide]) => wide > room)
      .map(([text, wide]) => `${text}: ${wide}px in ${Math.floor(room)}px`);
  });

const cases = [
  ['normal', null, 390],
  ['extra large', large, 390],
  ['extra large', large, 320],
];

for (const [label, prepare, width] of cases) {
  test(`saved progress panel fits at ${width}px, ${label} text`, async () => {
    const fake = new Fake();
    fake.signIn('acc-panel');
    const page = await open({ viewport: { width, height: 844 } }, { fake, prepare: prepare ?? undefined });
    const tag = `${label.replace(' ', '-')}-${width}`;
    const scrollTo = () => page.locator('#saved').evaluate((node) => node.scrollIntoView({ block: 'start' }));

    assert.deepEqual(await panelProblems(page), [], 'before opt-in');
    await button(page, KEEP).scrollIntoViewIfNeeded();
    await shoot(page, `panel-${tag}-before-opt-in`);

    await button(page, KEEP).tap();
    await page.waitForFunction(() => document.querySelector('#saved [role=status]')?.textContent.startsWith('Saved'));
    assert.deepEqual(await panelProblems(page), [], 'saved on');
    await scrollTo();
    await shoot(page, `panel-${tag}-saved-on`);

    await button(page, 'Delete from my account and this browser').tap();
    assert.deepEqual(await panelProblems(page), [], 'delete confirmation');
    await scrollTo();
    await shoot(page, `panel-${tag}-delete-confirm`);
    await page.close();
  });
}

test('the Show picker fits at 320px with extra large text', async () => {
  const page = await open({ viewport: { width: 320, height: 844 } }, { prepare: large });
  const problems = [];
  let shown = 0;
  for (const tab of ['read', 'learn', 'round', 'list']) {
    await page.tap(`#tab-${tab}`);
    if (!(await page.locator('#show').isVisible())) continue;
    shown++;
    problems.push(...(await pickerProblems(page)).map((one) => `${tab}: ${one}`));
  }
  assert.ok(shown > 0, 'the Show picker is on no tab');
  assert.deepEqual(problems, [], 'Show picker cut off');
  await page.close();
});
