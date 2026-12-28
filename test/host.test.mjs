// The study progress service's address, checked against a literal rather than a shared constant, so a wrong host
// cannot pass by matching itself. Reads files only: no browser needed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const EXPECTED = 'https://lituk-service.amoraide.dev';
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the page script sends saved progress to the study progress service', () => {
  const script = read('../site/saved-progress.js');
  assert.match(script, new RegExp(`const PROGRESS = '${EXPECTED.replace(/\./g, '\\.')}';`));
});

test('the content security policy allows connections to the same study progress service', () => {
  const html = read('../site/index.html');
  const csp = /connect-src ([^;]+);/.exec(html)?.[1] ?? '';
  assert.ok(csp.split(' ').includes(EXPECTED), `connect-src is "${csp}"`);
});

test('the test fake answers at the same address as the page', () => {
  assert.match(read('./fake-service.mjs'), new RegExp(`export const PROGRESS = '${EXPECTED.replace(/\./g, '\\.')}';`));
});
