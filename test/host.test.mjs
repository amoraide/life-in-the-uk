// The score service's address, checked against a literal rather than a shared constant, so a wrong host cannot pass
// by matching itself. Reads files only: no browser needed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const EXPECTED = 'https://scores.amoraide.dev';
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the page script sends saved progress to the score service at scores.amoraide.dev', () => {
  const script = read('../site/saved-progress.js');
  assert.match(script, new RegExp(`const SCORE = '${EXPECTED.replace(/\./g, '\\.')}';`));
});

test('the content security policy allows connections to the same score service', () => {
  const html = read('../site/index.html');
  const csp = /connect-src ([^;]+);/.exec(html)?.[1] ?? '';
  assert.ok(csp.split(' ').includes(EXPECTED), `connect-src is "${csp}"`);
});

test('the test fake answers at the same address as the page', () => {
  assert.match(read('./fake-service.mjs'), new RegExp(`export const SCORE = '${EXPECTED.replace(/\./g, '\\.')}';`));
});
