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
    removeItem: (key) => call('removeItem', () => kept.delete(key)),
    clear: () => assert.fail('the script cleared storage'),
  };
}

const marksOf = (marks, hits = {}) => ({ 'life-uk-study-1': JSON.stringify({ marks, hits }) });

const STAYS = 'stays';

/**
 * Runs the script. Resolves to the address it moves to, or to STAYS when it shows the buttons instead. `seen` is filled
 * with the stand-in page: its parts, the addresses moved to, and press(), which clicks a button.
 */
function visit({ hash = '', search = '', store = storage(), crypto = webcrypto, timer = setTimeout, framed, seen = {} } = {}) {
  return new Promise((resolve) => {
    const context = createContext({ crypto, TextEncoder, Uint8Array, setTimeout: timer, clearTimeout });
    const parts = {};
    const part = (name) => {
      if (parts[name]) return parts[name];
      const made = { textContent: '', listeners: [], focus: () => {}, addEventListener: (_, act) => made.listeners.push(act) };
      let hidden = ['own', 'choices', 'sure'].includes(name);
      Object.defineProperty(made, 'hidden', {
        get: () => hidden,
        set: (value) => {
          hidden = value;
          if (name === 'choices' && !value) resolve(STAYS);
        },
      });
      parts[name] = made;
      return made;
    };
    const moves = [];
    Object.assign(seen, {
      part,
      moves,
      press: (name, detail = 1) => {
        for (const act of part(name).listeners) act({ detail });
      },
    });
    context.document = { getElementById: part };
    context.window = context;
    context.top = framed ? {} : context;
    context.location = {
      hash,
      search,
      replace: (address) => {
        moves.push(address);
        resolve(address);
      },
    };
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
  const found = studyPage().readLink(new URL(address).hash.replace('#moved=', '#progress='));
  return found && Object.fromEntries(found);
};

test('the ids the script computes are every id in the data file', async () => {
  assert.ok(questions.length > 300);
  const address = await visit({ store: storage(marksOf(Object.fromEntries(questions.map(([q]) => [q, 'yes'])))) });
  const ids = [...new URL(address).hash.slice('#moved='.length).matchAll(/(.{6})5/g)].map((m) => m[1]);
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
  assert.equal(address, studyPage(marks, hits).progressLink().replace('#progress=', '#moved='));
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
    assert.equal(await visit({ store }), `${NEW}#moved=${firstId}${count}`, JSON.stringify(hit));
  }
  const store = storage({ 'life-uk-study-1': JSON.stringify({ marks: { [first]: 'no' }, hits: null }) });
  assert.equal(await visit({ store }), `${NEW}#moved=${firstId}0`);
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
  for (let n = 0; n < 5; n++) assert.equal(await visit({ store: full }), `${NEW}#moved=${firstId}5`);
});

test('a progress link opened at the old address goes on unchanged', async () => {
  const hash = `#progress=${secondId}3`;
  assert.equal(await visit({ hash }), NEW + hash);
  assert.equal(await visit({ hash, store: 'blocked' }), NEW + hash);
  assert.equal(await visit({ hash: '#progress=damaged' }), `${NEW}#progress=damaged`);
});

test('an incoming link goes on alone: stored marks are not mixed into it, and wait for the next visit', async () => {
  const store = storage(marksOf({ [first]: 'yes' }));
  for (const hash of [`#progress=${secondId}5`, `#moved=acc-b:${secondId}5`, '#progress=abc']) {
    const seen = {};
    assert.equal(await visit({ hash, store, seen }), NEW + hash);
    assert.equal(seen.part('own').hidden, true, 'the page does not call a stranger’s link your progress');
  }
  assert.equal(store.kept.size, 1, 'no offer was counted');
  const seen = {};
  assert.equal(await visit({ store, seen }), `${NEW}#moved=${firstId}5`);
  assert.equal(seen.part('own').hidden, false);
});

test('other hashes and query strings are dropped', async () => {
  assert.equal(await visit({ hash: '#read', search: '?utm=1' }), NEW);
  const store = storage(marksOf({ [first]: 'yes' }));
  assert.equal(await visit({ hash: '#x', search: '?a=b', store }), `${NEW}#moved=${firstId}5`);
});

test('after three sends of the same marks the page stays; changed marks are sent again', async () => {
  const marks = marksOf({ [first]: 'yes' });
  const store = storage(marks);
  const link = `${NEW}#moved=${firstId}5`;
  for (const expected of [link, link, link, STAYS, STAYS]) assert.equal(await visit({ store }), expected);
  assert.equal(store.kept.get('life-uk-study-1'), marks['life-uk-study-1'], 'the marks are not touched');
  const seen = {};
  assert.equal(await visit({ store, seen }), STAYS);
  assert.deepEqual([seen.moves, seen.part('own').hidden, seen.part('going').hidden], [[], true, true]);
  seen.press('bring');
  seen.press('go');
  assert.deepEqual(seen.moves, [link, NEW]);
  assert.equal(seen.part('own').hidden, false);
  store.kept.set('life-uk-study-1', marksOf({ [second]: 'yes' })['life-uk-study-1']);
  assert.equal(await visit({ store }), `${NEW}#moved=${secondId}5`);
});

const sync = (record) => ({ 'life-uk-sync-1': typeof record === 'string' ? record : JSON.stringify(record) });
const held = (counts) => ({ on: true, generation: 'g', server: {}, counts });

test('marks owned by an account arrive labelled with it', async () => {
  for (const owner of ['acc-a', '1b4e28ba-2fa1-41d2-883f-0016d3cca427']) {
    const store = storage({ ...marksOf({ [first]: 'yes' }), ...sync({ owner, parked: {} }) });
    assert.equal(await visit({ store }), `${NEW}#moved=${owner}:${firstId}5`);
  }
});

test('sets put aside keep their owners, on screen first, then nobody’s, then the others', async () => {
  const parked = { 'acc-b': held({ [first]: 1 }), '': held({ [second]: 2 }), 'acc-c': held({ [first]: 3, [second]: 9 }) };
  const store = storage({ ...marksOf({ [first]: 'yes' }), ...sync({ owner: 'acc-a', parked }) });
  assert.equal(await visit({ store }), `${NEW}#moved=acc-a:${firstId}5;${secondId}2;acc-b:${firstId}1;acc-c:${firstId}3`);
});

test('signed out: nobody’s set aside marks join those on screen, and the higher count stays', async () => {
  const marks = marksOf({ [first]: 'no', [second]: 'no' }, { [first]: 4, [second]: 1 });
  const parked = { '': held({ [first]: 2, [second]: 3 }) };
  const store = storage({ ...marks, ...sync({ owner: null, parked }) });
  assert.equal(await visit({ store }), `${NEW}#moved=${firstId}4${secondId}3`);
});

test('account ids that could be read as part of the link are skipped', async () => {
  for (const bad of ['a:b', 'a;b', 'a b', 'x'.repeat(65)]) {
    const parked = { [bad]: held({ [second]: 5 }) };
    const store = storage({ ...marksOf({ [first]: 'yes' }), ...sync({ owner: bad, parked }) });
    assert.equal(await visit({ store }), NEW, bad);
  }
});

test('more than six sets: the page stays and says so, and brings the first six', async () => {
  const parked = Object.fromEntries(Array.from({ length: 7 }, (_, n) => [`acc-${n}`, held({ [first]: 1 })]));
  parked[''] = held({ [second]: 2 });
  const store = storage({ ...marksOf({ [first]: 'yes' }), ...sync({ owner: 'me', parked }) });
  const seen = {};
  assert.equal(await visit({ store, seen }), STAYS);
  assert.match(seen.part('why').textContent, /Not all/);
  seen.press('bring');
  const sets = seen.moves[0].split('#moved=')[1].split(';');
  assert.equal(sets.length, 6);
  assert.deepEqual(sets.slice(0, 3), [`me:${firstId}5`, `${secondId}2`, `acc-0:${firstId}1`]);
});

test('an unreadable record of whose marks these are: nothing is sent until asked', async () => {
  for (const record of ['{', 'null', '[]', '{"owner":5}', '{"parked":[]}']) {
    const store = storage({ ...marksOf({ [first]: 'yes' }), ...sync(record) });
    const seen = {};
    assert.equal(await visit({ store, seen }), STAYS, record);
    assert.deepEqual(seen.moves, []);
    assert.match(seen.part('why').textContent, /cannot tell whose/);
    assert.equal(store.kept.has('life-uk-moved-1'), false);
    seen.press('bring');
    assert.deepEqual(seen.moves, [`${NEW}#moved=${firstId}5`]);
  }
});

test('damaged marks on screen do not stop the sets put aside', async () => {
  const parked = { 'acc-b': held({ [first]: 1 }), 'acc-c': null, 'acc-d': { counts: 'x' } };
  const store = storage({ 'life-uk-study-1': '{', ...sync({ owner: null, parked }) });
  assert.equal(await visit({ store }), `${NEW}#moved=acc-b:${firstId}1`);
});

const spent = () =>
  storage(
    {
      ...marksOf({ [first]: 'yes' }),
      ...sync({ owner: 'acc-a', parked: {} }),
      'life-uk-moved-1': `3 #moved=acc-a:${firstId}5`,
      'life-uk-other-app': 'kept',
      theme: 'dark',
    },
    [],
  );

test('delete needs two presses, can be called off, and leaves other keys alone', async () => {
  const store = spent();
  const seen = {};
  assert.equal(await visit({ store, seen }), STAYS);
  seen.press('delete');
  assert.equal(seen.part('sure').hidden, false);
  assert.equal(store.kept.size, 5);
  seen.press('no');
  assert.equal(seen.part('sure').hidden, true);
  seen.press('delete');
  seen.press('yes', 2); // the second half of a double click
  assert.equal(store.kept.size, 5);
  seen.press('yes');
  assert.deepEqual([...store.kept.keys()], ['life-uk-other-app', 'theme']);
  assert.match(seen.part('done').textContent, /has been deleted/);
  assert.deepEqual(seen.moves, []);
});

test('no button does anything inside a frame', async () => {
  const store = spent();
  const seen = {};
  assert.equal(await visit({ store, seen, framed: true }), STAYS);
  for (const name of ['bring', 'go', 'delete', 'yes']) seen.press(name);
  assert.equal(store.kept.size, 5);
  assert.equal(seen.part('sure').hidden, true);
  assert.deepEqual(seen.moves, []);
});

test('the decoder check can fail: a changed link does not give the same marks', async () => {
  const address = await visit({ store: storage(marksOf({ [first]: 'yes' })) });
  assert.deepEqual(decode(address), { [first]: 5 });
  assert.equal(decode(address.slice(0, -1)), null);
  assert.equal(decode(`${address.slice(0, -1)}9`), null);
  assert.notDeepEqual(decode(`${address.slice(0, -1)}4`), { [first]: 5 });
});
