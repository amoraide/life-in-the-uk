// The redirect script, run on its own with a stand-in browser. The links it makes are read by the study page's own
// code, copied unchanged from commit f662d3c into fixtures/.
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const SCRIPT = read('../site/move.js');
const OLD = read('./fixtures/study-f662d3c.js');
// Every question and its id, as in the data file of commit f662d3c.
const questions = JSON.parse(read('./fixtures/questions.json'));
const NEW = 'https://lituk.amoraide.dev/';
const [[first, firstId], [second, secondId]] = questions;

/** Stands in for localStorage. `throws` names the calls that fail. */
function storage(values = {}, throws = []) {
  const kept = new Map(Object.entries(values));
  const call = (name, work) => {
    if (throws.includes(name)) throw new Error('SecurityError');
    return work();
  };
  return {
    kept,
    getItem: (key) => call('getItem', () => kept.get(key) ?? null),
    setItem: (key, value) => call('setItem', () => kept.set(key, String(value))),
    removeItem: () => assert.fail('the script removed something'),
    clear: () => assert.fail('the script cleared storage'),
  };
}

const marksOf = (marks, hits = {}) => ({ 'life-uk-study-1': JSON.stringify({ marks, hits }) });

/** Runs the script and returns the address it moves to. */
function visit({ hash = '', search = '', store = storage(), crypto = webcrypto, timer = setTimeout } = {}) {
  return new Promise((resolve) => {
    const context = createContext({ crypto, TextEncoder, Uint8Array, setTimeout: timer, clearTimeout });
    context.location = { hash, search, replace: resolve };
    if (store === 'blocked') {
      Object.defineProperty(context, 'localStorage', {
        get() {
          throw new Error('SecurityError');
        },
      });
    } else context.localStorage = store;
    runInContext(SCRIPT, context);
  });
}

/** The study page's own progressLink and readLink. */
function studyPage(marks = {}, hits = {}) {
  const hitsLine = OLD.split('\n').find((line) => line.startsWith('  const hits = '));
  const links = OLD.slice(OLD.indexOf("  const LINK = '#progress=';"), OLD.indexOf('  let incoming = null;'));
  assert.ok(hitsLine && links.includes('function readLink'));
  const context = createContext({
    all: questions.map(([q, id]) => ({ q, id })),
    state: { marks, hits },
    location: { origin: 'https://lituk.amoraide.dev', pathname: '/' },
  });
  return runInContext(`const NEEDED = 5;\n${hitsLine}\n${links}\n({ progressLink, readLink })`, context);
}

const decode = (address) => {
  const found = studyPage().readLink(new URL(address).hash);
  return found && Object.fromEntries(found);
};

test('the ids the script computes are every id in the data file', async () => {
  assert.ok(questions.length > 300);
  const address = await visit({ store: storage(marksOf(Object.fromEntries(questions.map(([q]) => [q, 'yes'])))) });
  const ids = [...new URL(address).hash.slice('#progress='.length).matchAll(/(.{6})5/g)].map((m) => m[1]);
  assert.deepEqual(
    ids,
    questions.map(([, id]) => id),
  );
});

test('the link is the one the study page builds, and its decoder reads back the same marks', async () => {
  const marks = {};
  const hits = {};
  const expected = {};
  questions.forEach(([q], n) => {
    if (n % 7 === 6) return; // not seen
    const count = n % 6;
    marks[q] = count === 5 ? 'yes' : 'no';
    hits[q] = count;
    expected[q] = count;
  });
  const address = await visit({ store: storage(marksOf(marks, hits)) });
  assert.equal(address, studyPage(marks, hits).progressLink());
  assert.deepEqual(decode(address), expected);
});

test('counts that are out of range or of the wrong type are read as the study page reads them', async () => {
  for (const [hit, count] of [
    [99, 4],
    [-3, 0],
    [2.9, 2],
    ['3', 3],
    ['x', 0],
    [null, 0],
    [{}, 0],
    [1e308, 4],
  ]) {
    const store = storage(marksOf({ [first]: 'no' }, { [first]: hit }));
    assert.equal(await visit({ store }), `${NEW}#progress=${firstId}${count}`, JSON.stringify(hit));
  }
  const store = storage({ 'life-uk-study-1': JSON.stringify({ marks: { [first]: 'no' }, hits: null }) });
  assert.equal(await visit({ store }), `${NEW}#progress=${firstId}0`);
});

test('no marks or damaged marks: the plain address', async () => {
  const bad = [
    '',
    '{',
    'null',
    '7',
    '"text"',
    '[]',
    '{}',
    '{"marks":null}',
    '{"marks":"yes"}',
    '{"marks":["yes","no"]}',
    '{"marks":{}}',
    JSON.stringify({ marks: { [first]: true, [second]: 5 } }),
    JSON.stringify({ marks: { [first]: 'no' }, hits: { [first]: { toString: 1, valueOf: 1 } } }),
    JSON.stringify({ marks: { [first]: 'yes' }, padding: 'x'.repeat(1_000_001) }),
    JSON.stringify({ marks: Object.fromEntries(Array.from({ length: 2001 }, (_, n) => [n, 'yes'])) }),
  ];
  for (const text of bad) {
    assert.equal(await visit({ store: storage({ 'life-uk-study-1': text }) }), NEW, text.slice(0, 80));
  }
  assert.equal(await visit(), NEW);
});

test('blocked storage or crypto that is missing, failing or stuck: still moves on', async () => {
  const marks = marksOf({ [first]: 'yes' });
  assert.equal(await visit({ store: 'blocked' }), NEW);
  assert.equal(await visit({ store: storage(marks, ['getItem']) }), NEW);
  for (const crypto of [null, {}, { subtle: { digest: () => Promise.reject(new Error('no')) } }]) {
    assert.equal(await visit({ crypto, store: storage(marks) }), NEW);
  }
  const stuck = { subtle: { digest: () => new Promise(() => {}) } };
  const store = storage(marks);
  assert.equal(await visit({ crypto: stuck, store, timer: (work) => setTimeout(work, 5) }), NEW);
  assert.equal(store.kept.size, 1, 'an offer that was not made is not counted');
  // Storage that reads but cannot be written still carries the marks, every time.
  const full = storage(marks, ['setItem']);
  for (let n = 0; n < 5; n++) assert.equal(await visit({ store: full }), `${NEW}#progress=${firstId}5`);
});

test('a progress link opened at the old address goes on unchanged', async () => {
  const hash = `#progress=${secondId}3`;
  assert.equal(await visit({ hash }), NEW + hash);
  assert.equal(await visit({ hash, store: 'blocked' }), NEW + hash);
  assert.equal(await visit({ hash: '#progress=damaged' }), `${NEW}#progress=damaged`);
});

test('a link and stored marks: both arrive, and the higher count stays', async () => {
  const store = storage(marksOf({ [first]: 'no', [second]: 'no' }, { [first]: 4, [second]: 1 }));
  const address = await visit({ hash: `#progress=${firstId}2${secondId}3`, store });
  assert.deepEqual(decode(address), { [first]: 4, [second]: 3 });
});

test('a damaged link is not joined to the stored marks, which are offered next time', async () => {
  const store = storage(marksOf({ [first]: 'yes' }));
  assert.equal(await visit({ hash: '#progress=abc', store }), `${NEW}#progress=abc`);
  assert.equal(await visit({ store }), `${NEW}#progress=${firstId}5`);
});

test('other hashes and query strings are dropped', async () => {
  assert.equal(await visit({ hash: '#read', search: '?utm=1' }), NEW);
  const store = storage(marksOf({ [first]: 'yes' }));
  assert.equal(await visit({ hash: '#x', search: '?a=b', store }), `${NEW}#progress=${firstId}5`);
});

test('the same marks are offered three times, then not again; changed marks are offered again', async () => {
  const marks = marksOf({ [first]: 'yes' });
  const store = storage(marks);
  const link = `${NEW}#progress=${firstId}5`;
  for (const expected of [link, link, link, NEW, NEW]) assert.equal(await visit({ store }), expected);
  assert.equal(store.kept.get('life-uk-study-1'), marks['life-uk-study-1'], 'the marks are not touched');
  const hash = `#progress=${secondId}1`;
  assert.equal(await visit({ hash, store }), NEW + hash);
  store.kept.set('life-uk-study-1', marksOf({ [second]: 'yes' })['life-uk-study-1']);
  assert.equal(await visit({ store }), `${NEW}#progress=${secondId}5`);
});

test('the decoder check can fail: a changed link does not give the same marks', async () => {
  const address = await visit({ store: storage(marksOf({ [first]: 'yes' })) });
  assert.deepEqual(decode(address), { [first]: 5 });
  assert.equal(decode(address.slice(0, -1)), null);
  assert.equal(decode(`${address.slice(0, -1)}9`), null);
  assert.notDeepEqual(decode(`${address.slice(0, -1)}4`), { [first]: 5 });
});
