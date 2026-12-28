// Sends a visitor from the old address to https://lituk.amoraide.dev/, with the marks kept in this browser.
// The marks travel after '#', which is never sent to a server. The new page asks before adding them.
// Marks are kept apart by account: "#moved=<set>[;<set>...]", where a set is "<marks>" for marks that belong to
// nobody, or "<account id>:<marks>". The old marks are only read, unless the visitor asks for them to be deleted.
(async () => {
  const NEW = 'https://lituk.amoraide.dev/';
  const LINK = '#moved=';
  const INCOMING = ['#progress=', '#moved='];
  const MARKS = 'life-uk-study-1';
  const SYNC = 'life-uk-sync-1'; // the study page's record of whose the marks are
  const OFFERED = 'life-uk-moved-1'; // "<times> <link sent>", so the same offer is not repeated forever
  const TIMES = 3; // not 1: the first offer is lost if the tab is closed, or sign-in drops the address
  const MOST = 2000; // marks in one stored record: far more than there are questions
  const MOST_SETS = 6;
  const MOST_LENGTH = 100_000;
  const PATIENCE = 3000;
  const USER = /^[A-Za-z0-9_-]{1,64}$/; // nothing that could be read as part of the link's own punctuation

  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

  // The same wording and hash as the question ids the study page was built with.
  async function id(question) {
    const text = question.trim().split(/\s+/).join(' ').toLowerCase();
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(hash, 0, 3), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  // The marks on screen, as [question, count] pairs. Damaged ones are none.
  function marksIn(text) {
    try {
      if (!text || text.length > 1_000_000) return [];
      const { marks, hits } = JSON.parse(text);
      if (!isObject(marks)) return [];
      const seen = Object.entries(marks).filter(([, mark]) => mark === 'yes' || mark === 'no');
      if (seen.length > MOST) return [];
      // As study.js counts them: known is 5, anything else 0 to 4.
      return seen.map(([question, mark]) => [
        question,
        mark === 'yes' ? 5 : Math.min(4, Math.max(0, Math.floor(+hits?.[question]) || 0)),
      ]);
    } catch {
      return [];
    }
  }

  // Who the marks on screen belong to, and the sets put aside. Null when that cannot be told.
  function ownership(text) {
    if (text === null) return { owner: null, parked: {} };
    try {
      if (text.length > 5_000_000) return null;
      const record = JSON.parse(text);
      if (!isObject(record)) return null;
      const { owner = null, parked = {} } = record;
      if ((owner !== null && typeof owner !== 'string') || !isObject(parked)) return null;
      return { owner: owner || null, parked };
    } catch {
      return null;
    }
  }

  // A set put aside, as [question, count] pairs.
  function countsIn(set) {
    if (!isObject(set?.counts)) return [];
    const seen = Object.entries(set.counts).filter(([, c]) => Number.isInteger(c) && c >= 0 && c <= 5);
    return seen.length > MOST ? [] : seen;
  }

  // Adds pairs to a set by question id, keeping the higher count.
  async function add(set, pairs) {
    for (const [question, count] of await Promise.all(pairs.map(async ([q, c]) => [await id(q), c]))) {
      set.set(question, Math.max(count, set.get(question) ?? 0));
    }
  }

  // The link's fragment ('' when there is nothing to carry), whether any set did not fit, and whether whose the marks
  // are cannot be told. Throws when storage cannot be read.
  async function stored() {
    const active = marksIn(localStorage.getItem(MARKS));
    const record = ownership(localStorage.getItem(SYNC));
    const { owner, parked } = record ?? { owner: null, parked: {} };
    // By account id, '' for nobody, in the order they are given room: on screen, then nobody's, then the others.
    const sets = new Map();
    const into = async (who, pairs) => {
      if (who !== '' && !USER.test(who)) return;
      if (!sets.has(who)) sets.set(who, new Map());
      await add(sets.get(who), pairs);
    };
    await into(owner ?? '', active);
    const others = Object.keys(parked).filter((who) => who !== '');
    for (const who of ['', ...others]) {
      if (Object.hasOwn(parked, who)) await into(who, countsIn(parked[who]));
    }
    const fitted = [];
    let length = LINK.length;
    let left = false;
    for (const [who, set] of sets) {
      if (!set.size) continue;
      const text = (who && `${who}:`) + Array.from(set, ([question, count]) => question + count).join('');
      const longer = length + text.length + (fitted.length ? 1 : 0);
      if (fitted.length >= MOST_SETS || longer > MOST_LENGTH) left = true;
      else {
        fitted.push(text);
        length = longer;
      }
    }
    return { body: fitted.length ? LINK + fitted.join(';') : '', left, unknown: !record };
  }

  // True while this link has been sent fewer than TIMES times, and counts this one. If nothing can be written,
  // it is sent every time: an extra question is better than lost progress.
  function offer(body) {
    try {
      const [times, sent] = String(localStorage.getItem(OFFERED)).split(' ');
      const before = sent === body ? Number(times) || 0 : 0;
      if (before >= TIMES) return false;
      localStorage.setItem(OFFERED, `${before + 1} ${body}`);
    } catch {}
    return true;
  }

  const part = (name) => document.getElementById(name);

  // Says that a prompt on the new page is about the visitor's own progress: only for a link built here.
  const send = (body) => {
    part('own').hidden = false;
    location.replace(NEW + body);
  };

  // Stays on this page and lets the visitor choose.
  function ask(body, why) {
    const press = (name, act) =>
      part(name).addEventListener('click', (event) => {
        // Not in a frame, where another site could place these under the pointer; not the second half of a double click.
        if (window.top === window && !(event.detail > 1)) act();
      });
    const sure = (is) => {
      part('ask').hidden = is;
      part('sure').hidden = !is;
      part(is ? 'no' : 'delete').focus();
    };
    press('bring', () => send(body));
    press('go', () => location.replace(NEW));
    press('delete', () => sure(true));
    press('no', () => sure(false));
    press('yes', () => {
      let said = 'The copy at this address has been deleted.';
      try {
        for (const key of [MARKS, SYNC, OFFERED]) localStorage.removeItem(key);
      } catch {
        said = 'This browser did not let the copy be deleted. Clear the data for amoraide.dev in your browser settings.';
      }
      part('sure').hidden = true;
      part('done').textContent = said;
      part('done').focus();
    });
    part('going').hidden = true;
    part('why').textContent = why;
    part('choices').hidden = false;
  }

  // A link opened here goes on alone and unchanged: stored marks are never mixed into it, and wait for the next visit.
  // Other hashes and query strings mean nothing to the new page.
  if (INCOMING.some((start) => location.hash.startsWith(start))) return location.replace(NEW + location.hash);

  let gone = false;
  const late = setTimeout(() => {
    gone = true;
    location.replace(NEW);
  }, PATIENCE);
  let found = { body: '' };
  try {
    found = await stored();
  } catch {}
  clearTimeout(late);
  if (gone) return;
  const { body, left, unknown } = found;
  if (!body) return location.replace(NEW);
  const why = [
    unknown && 'This browser cannot tell whose progress is kept here, so nothing has been sent. Bring it only if it is yours.',
    left && 'Not all the progress kept here fits in one link. Bringing it sends what fits, and the rest stays at this address.',
  ].filter(Boolean);
  if (!why.length) {
    if (offer(body)) return send(body);
    why.push('Your progress has been sent to the new page a few times already, so you are not taken there automatically.');
  }
  ask(body, why.join(' '));
})();
