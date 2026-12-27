// Optional saved progress for the study page. Nothing goes to the score service until a signed-in person presses
// "Keep progress with your account". Each account's marks are kept apart from marks that belong to nobody, and from
// other accounts, in this browser. The study page keeps the marks on screen; this file keeps who they belong to, the
// saved-copy generation, and the changes that have not been sent yet.
(() => {
  const SIGN_IN = 'https://auth.amoraide.dev';
  // The score service's public address. It must match the connect-src entry in the page's Content-Security-Policy.
  const SCORE = 'https://score.amoraide.dev';
  const PRIVACY = 'https://auth.amoraide.dev/privacy';
  const KEY = 'life-uk-sync-1';
  const WAIT = 1500;
  const HOLD = 60000;
  const BATCH = 100;
  const PATIENCE = 8000;

  const isCount = (c) => Number.isInteger(c) && c >= 0 && c <= 5;
  const el = (tag, props = {}, ...kids) => {
    const made = Object.assign(document.createElement(tag), props);
    made.append(...kids);
    return made;
  };
  const button = (text, act, className = '') => {
    const made = el('button', { type: 'button', textContent: text, className });
    made.dataset.act = act;
    return made;
  };

  const NOTES = {
    later: 'Not saved yet. Your marks are kept here and will be sent once you are signed in and connected.',
    saved: 'Saved to your account.',
    stopped: 'Saving is off on this browser. Your progress stays here and in your account.',
    moved:
      'Saving stopped, because your saved progress was changed or deleted somewhere else. Your marks here are kept. Press the button to ask again.',
    account: 'Saving stopped. Sign in again, then press the button to ask again. Your marks here are kept.',
    deleted: 'Your saved progress was deleted from your account and from this browser.',
    'delete-failed':
      'Could not delete your saved progress. Nothing on this browser was deleted. Try again when you are connected.',
    nosave: 'This browser will not keep anything, so saving cannot be turned on.',
  };

  // Reads what is stored, and drops anything that is not the shape this file writes.
  function load() {
    let value = null;
    try {
      value = JSON.parse(localStorage.getItem(KEY));
    } catch {}
    const good = value && typeof value === 'object';
    const owner = good && typeof value.owner === 'string' && value.owner ? value.owner : null;
    const unsent = good && value.unsent && typeof value.unsent === 'object' && !Array.isArray(value.unsent) ? value.unsent : {};
    const parked = good && value.parked && typeof value.parked === 'object' && !Array.isArray(value.parked) ? value.parked : {};
    return {
      owner,
      on: good && owner !== null && value.on === true,
      generation: good && typeof value.generation === 'string' ? value.generation : null,
      unsent: Object.fromEntries(
        Object.entries(unsent).filter(([id, c]) => typeof id === 'string' && (c === null || isCount(c))),
      ),
      parked,
    };
  }

  /** Marks counts by question text, and the page's own functions for reading and showing them. */
  function createSavedProgress({ items, readMarks, showMarks, root }) {
    const toQ = new Map(items.map((i) => [i.id, i.q]));
    const toId = new Map(items.map((i) => [i.q, i.id]));
    let sync = load();
    let seen = readMarks();
    let me; // undefined until the sign-in page answers, null for nobody, else {id, username}
    let note = '';
    let focusNote = false;
    let confirming = false;
    let busy = false;
    let holdUntil = 0;
    let timer = 0;

    const blank = () => ({ on: false, generation: null, unsent: {} });

    function persist() {
      const text = JSON.stringify(sync);
      try {
        if (localStorage.getItem(KEY) !== text) localStorage.setItem(KEY, text);
        return true;
      } catch {
        return false;
      }
    }

    // Shows these counts on the page. They are not changes to send.
    function show(counts) {
      seen = { ...counts };
      showMarks(counts);
      persist();
    }

    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(flush, Math.max(WAIT, holdUntil - Date.now()));
    }

    // Called by the page after any change to the marks.
    function changed() {
      const now = readMarks();
      let touched = false;
      for (const q of new Set([...Object.keys(seen), ...Object.keys(now)])) {
        if ((seen[q] ?? null) === (now[q] ?? null)) continue;
        if (sync.on && sync.owner) {
          sync.unsent[toId.get(q)] = now[q] ?? null;
          touched = true;
        }
      }
      seen = { ...now };
      persist();
      if (touched) schedule();
    }

    async function whoIs() {
      try {
        const response = await fetch(`${SIGN_IN}/me`, {
          credentials: 'include',
          cache: 'no-store',
          signal: AbortSignal.timeout(PATIENCE),
        });
        if (response.status === 401 || response.status === 403) return null;
        if (!response.ok) return undefined;
        const answer = await response.json();
        if (answer?.signedIn === false) return null;
        if (answer?.signedIn === true && typeof answer.id === 'string' && answer.id) {
          return { id: answer.id, username: typeof answer.username === 'string' ? answer.username : null };
        }
      } catch {}
      return undefined;
    }

    async function ticket() {
      try {
        const response = await fetch(`${SIGN_IN}/ticket`, {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          signal: AbortSignal.timeout(PATIENCE),
        });
        if (!response.ok) return null;
        const answer = await response.json();
        return typeof answer?.ticket === 'string' && answer.ticket ? answer.ticket : null;
      } catch {
        return null;
      }
    }

    /** Calls the score service. Returns {status, json}; status 0 when it could not be reached. */
    async function call(method, body, token) {
      const headers = { authorization: `Bearer ${token}` };
      if (body !== undefined) headers['content-type'] = 'application/json';
      try {
        const response = await fetch(`${SCORE}/study/marks`, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          cache: 'no-store',
          credentials: 'omit',
          signal: AbortSignal.timeout(PATIENCE),
        });
        const json = response.status === 204 ? null : await response.json().catch(() => null);
        return { status: response.status, json };
      } catch {
        return { status: 0, json: null };
      }
    }

    /** The saved marks for the signed-in account, as {generation, counts}; null when they cannot be trusted. */
    async function fetchMarks() {
      const token = await ticket();
      const got = token ? await call('GET', undefined, token) : null;
      const body = got?.json;
      const counts = {};
      if (
        got?.status !== 200 ||
        !body ||
        body.account !== me.id ||
        !(body.generation === null || typeof body.generation === 'string') ||
        !body.marks ||
        typeof body.marks !== 'object' ||
        Array.isArray(body.marks)
      ) {
        note = 'later';
        return null;
      }
      for (const [id, count] of Object.entries(body.marks)) {
        if (!isCount(count)) {
          note = 'later';
          return null;
        }
        if (toQ.has(id)) counts[toQ.get(id)] = count;
      }
      return { generation: body.generation, counts };
    }

    const forSend = (counts) => Object.fromEntries(Object.entries(counts).map(([q, c]) => [toId.get(q), c]));

    // Sends what has changed, in batches. Anything refused stops saving or waits, and never sends for another account.
    async function flush() {
      if (busy || !sync.on || !me || sync.owner !== me.id || Date.now() < holdUntil || !navigator.onLine) return;
      if (!Object.keys(sync.unsent).length) return;
      busy = true;
      try {
        const token = await ticket();
        if (!token) {
          note = 'later';
          return;
        }
        for (const ids of chunks(Object.keys(sync.unsent))) {
          const marks = Object.fromEntries(ids.map((id) => [id, sync.unsent[id]]));
          const got = await call('POST', { account: me.id, generation: sync.generation, marks }, token);
          if (got.status === 200 && typeof got.json?.generation === 'string') {
            for (const id of ids) if (sync.unsent[id] === marks[id]) delete sync.unsent[id];
            sync.generation = got.json.generation;
            note = 'saved';
            persist();
            continue;
          }
          if (got.status === 409) {
            stopSaving(got.json?.error === 'account' ? 'account' : 'moved');
            return;
          }
          note = 'later';
          return;
        }
      } finally {
        busy = false;
        paint();
      }
    }

    function* chunks(list) {
      for (let k = 0; k < list.length; k += BATCH) yield list.slice(k, k + BATCH);
    }

    function stopSaving(reason) {
      sync = { ...sync, on: false, generation: null, unsent: {} };
      note = reason;
      persist();
      paint();
    }

    // Turns saving on for the signed-in account. It takes the marks on this browser that belong to nobody, and keeps
    // the higher count where both copies have a question.
    async function keep() {
      if (!me || busy || (sync.owner !== null && sync.owner !== me.id)) return;
      if (!persist()) {
        note = 'nosave';
        return;
      }
      busy = true;
      focusNote = true;
      try {
        const got = await fetchMarks();
        if (!got) return;
        const local = readMarks();
        const parked = { ...sync.parked };
        delete parked[''];
        if (got.generation === null) {
          const made = await call('POST', { account: me.id, generation: null, marks: forSend(local) }, await ticket());
          if (made.status !== 200 || typeof made.json?.generation !== 'string') {
            note = 'later';
            return;
          }
          sync = { owner: me.id, parked, on: true, generation: made.json.generation, unsent: {} };
          note = 'saved';
          persist();
          return;
        }
        const merged = { ...local };
        for (const q of Object.keys(got.counts)) merged[q] = Math.max(merged[q] ?? -1, got.counts[q]);
        const unsent = {};
        for (const q of Object.keys(merged)) {
          if (merged[q] !== got.counts[q]) unsent[toId.get(q)] = merged[q];
        }
        sync = { owner: me.id, parked, on: true, generation: got.generation, unsent };
        show(merged);
        note = 'saved';
        persist();
      } finally {
        busy = false;
        paint();
      }
      await flush();
    }

    /** Stops saving here. Both copies stay. */
    function stopHere() {
      if (!sync.owner) return;
      stopSaving('stopped');
      paint();
    }

    /** Deletes the saved copy. Nothing on this browser changes unless the account's copy is deleted. */
    async function removeSaved() {
      if (!me || sync.owner !== me.id || busy) return;
      busy = true;
      confirming = false;
      focusNote = true;
      try {
        const token = await ticket();
        const got = token ? await call('DELETE', { account: me.id }, token) : null;
        if (got?.status !== 204) {
          note = 'delete-failed';
          return;
        }
        sync = { ...blank(), owner: null, parked: sync.parked };
        show({});
        note = 'deleted';
      } finally {
        busy = false;
        paint();
      }
    }

    /** Brings in the saved copy, for changes made on another device. Changes not yet sent keep their values. */
    async function pull() {
      if (busy || !sync.on || !me || sync.owner !== me.id) return;
      busy = true;
      try {
        const got = await fetchMarks();
        if (!got) return;
        if (got.generation !== sync.generation) {
          stopSaving('moved');
          return;
        }
        const next = { ...readMarks() };
        for (const i of items) {
          if (sync.unsent[i.id] !== undefined) continue;
          if (got.counts[i.q] === undefined) delete next[i.q];
          else next[i.q] = got.counts[i.q];
        }
        if (!same(next, readMarks())) show(next);
      } finally {
        busy = false;
      }
    }

    /** Moves marks when a different account signs in here. The first account's record is set aside, untouched. */
    function switchTo(id) {
      const own = sync.parked[id];
      if (!own && sync.owner === null) return;
      const nobody = sync.parked[''];
      sync.parked[sync.owner ?? ''] = { on: sync.on, generation: sync.generation, unsent: sync.unsent, counts: readMarks() };
      if (own) {
        delete sync.parked[id];
        sync = {
          owner: id,
          parked: sync.parked,
          on: own.on === true,
          generation: own.generation ?? null,
          unsent: own.unsent ?? {},
        };
        show(own.counts ?? {});
      } else {
        delete sync.parked[''];
        sync = { owner: null, parked: sync.parked, ...blank() };
        show(nobody?.counts ?? {});
      }
      persist();
    }

    async function reconcile() {
      const found = await whoIs();
      if (found === undefined) {
        paint();
        return;
      }
      me = found;
      if (me && me.id !== sync.owner) switchTo(me.id);
      paint();
      if (me && sync.on) {
        await pull();
        await flush();
      }
    }

    // A progress link is held for a minute, so it can be undone before it is sent.
    const checkpoint = () => ({ counts: readMarks(), unsent: { ...sync.unsent } });
    function restore(before) {
      holdUntil = 0;
      sync.unsent = before.unsent;
      show(before.counts);
      persist();
      paint();
    }
    function hold() {
      holdUntil = Date.now() + HOLD;
      schedule();
    }

    function paint(focusSelector) {
      if (me === undefined) {
        root.replaceChildren();
        return;
      }
      const mine = me !== null && sync.owner === me.id;
      const nodes = [el('p', { role: 'status', tabIndex: -1, textContent: NOTES[note] ?? '' })];
      if (sync.owner && sync.on) {
        nodes.push(
          el('p', {
            className: 'soft',
            textContent: 'Deleting progress on this browser leaves your saved copy in your account.',
          }),
        );
      }
      if (me === null) {
        if (sync.owner && sync.on) {
          nodes.push(
            el('p', {
              textContent:
                'You are signed out. Your progress stays on this browser, and changes wait to be saved when you sign in to this account.',
            }),
          );
        }
      } else if (mine && sync.on) {
        nodes.push(el('p', { textContent: 'Your progress is saved to your account, so it follows you to other browsers.' }));
        if (confirming) {
          nodes.push(
            el('p', {
              textContent: 'Delete your saved progress from your account and from this browser? This cannot be undone.',
            }),
            el('div', { className: 'row' }, button('Delete it', 'delete', 'main'), button('Keep it', 'cancel')),
          );
        } else {
          nodes.push(
            el(
              'div',
              { className: 'row' },
              button('Stop saving on this browser', 'stop'),
              button('Delete my saved progress', 'ask'),
            ),
          );
        }
      } else {
        nodes.push(
          el('p', { textContent: 'Optional. Keep your progress with your account, so it follows you to other browsers.' }),
          el(
            'p',
            {},
            'If you do, the page saves, for each question you have answered, the question and how many right answers you have, from 0 to 5, linked to your account. Nothing else is saved: no answers, rounds, searches or times. Nothing is sent until you press the button. Read the ',
            el('a', { href: PRIVACY, textContent: 'privacy page' }),
            ' for how it is kept.',
          ),
          el('div', { className: 'row' }, button('Keep progress with your account', 'keep', 'main')),
        );
      }
      root.replaceChildren(...nodes);
      const target =
        (focusSelector && root.querySelector(focusSelector)) || (focusNote ? root.querySelector('[role=status]') : null);
      focusNote = false;
      target?.focus();
    }

    root.addEventListener('click', (event) => {
      const made = event.target.closest('button');
      if (!made || !root.contains(made)) return;
      const act = made.dataset.act;
      if (act === 'keep') keep();
      else if (act === 'stop') stopHere();
      else if (act === 'ask') {
        confirming = true;
        paint('[data-act=delete]');
      } else if (act === 'cancel') {
        confirming = false;
        focusNote = true;
        paint();
      } else if (act === 'delete') removeSaved();
    });

    async function start() {
      paint();
      addEventListener('online', reconcile);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) reconcile();
      });
      await reconcile();
    }

    return { start, changed, checkpoint, restore, hold, reconcile };
  }

  globalThis.createSavedProgress = createSavedProgress;
  globalThis.SAVED_PROGRESS_KEY = KEY;
})();
