// Optional saved progress for the study page. Nothing goes to the study progress service until a signed-in person presses
// "Keep progress with your account". Marks are kept apart per account, and from marks that belong to nobody, in this
// browser. The study page keeps the marks on screen. This file keeps one record in localStorage: who the marks belong
// to, the saved-copy generation, what the account's copy is known to hold, and a link hold with its undo. Every tab and
// every reload reads that record, and each step re-reads it after waiting, so no tab writes back an older copy.
(() => {
  const SIGN_IN = 'https://auth.amoraide.dev';
  // The study progress service's public address. It must match the connect-src entry in the page's Content-Security-Policy.
  const PROGRESS = 'https://lituk-service.amoraide.dev';
  const PRIVACY = 'https://auth.amoraide.dev/privacy';
  const KEY = 'life-uk-sync-1';
  const LOCK = 'life-uk-sync-1';
  const WAIT = 1500;
  const RETRY = 30000;
  const HOLD = 60000;
  const BATCH = 100;
  const PATIENCE = 8000;
  const LOCK_WAIT = 10000; // longest wait for another tab's task before the page says it is not saved yet

  const isCount = (c) => Number.isInteger(c) && c >= 0 && c <= 5;
  const plain = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
  const countsOf = (o) => Object.fromEntries(Object.entries(plain(o)).filter(([id, c]) => typeof id === 'string' && isCount(c)));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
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
    later: 'Not saved yet. Your marks are kept on this browser.',
    saved: 'Saved to your account.',
    stopped: 'Saving is off on this browser. Your progress stays here and in your account.',
    moved:
      'Saving stopped, because your saved progress was changed or deleted somewhere else. Your marks here are kept. Pressing the button adds the marks on this browser to your account again.',
    account: 'Not saved yet, because the signed-in account changed. Your marks here are kept.',
    deleted: 'Your saved progress was deleted from your account and from this browser.',
    'deleted-account': 'Your saved progress was deleted from your account. The marks on this browser are kept.',
    'delete-failed':
      'Could not delete your saved progress. Nothing on this browser was deleted. Try again when you are connected.',
    nosave: 'This browser will not keep anything, so saving cannot be turned on.',
    'keep-later': 'Not saved yet. Try again when you are connected.',
    storage: 'Saving is off, because this browser could not store your answers. Your account keeps the copy it had.',
  };

  const blankRecord = () => ({ owner: null, on: false, generation: null, server: {}, parked: {}, holdUntil: 0, undo: null });

  // Changes a question's count from one step to another: a pair of counts, null when the mark is absent.
  const isStep = (step) => Array.isArray(step) && step.length === 2 && step.every((c) => c === null || isCount(c));
  const stepsOf = (o) =>
    Object.fromEntries(Object.entries(plain(o)).filter(([q, step]) => typeof q === 'string' && isStep(step)));
  // A time is only believed when it is at most two holds away: a clock that moved back a little keeps a hold or an
  // undo, and a clock that moved back, or edited storage, cannot keep sending paused for days.
  const soon = (time) => Number.isFinite(time) && time - Date.now() <= 2 * HOLD;

  // Reads the record, and drops anything that is not the shape this file writes.
  function load() {
    let value = null;
    try {
      value = JSON.parse(localStorage.getItem(KEY));
    } catch {}
    const v = plain(value);
    const owner = typeof v.owner === 'string' && v.owner ? v.owner : null;
    const parked = {};
    for (const [id, p] of Object.entries(plain(v.parked))) {
      const x = plain(p);
      parked[id] = {
        on: x.on === true,
        generation: typeof x.generation === 'string' ? x.generation : null,
        server: countsOf(x.server),
        counts: countsOf(x.counts),
      };
    }
    const undo = plain(v.undo);
    return {
      owner,
      on: owner !== null && v.on === true,
      generation: typeof v.generation === 'string' ? v.generation : null,
      server: countsOf(v.server),
      parked,
      holdUntil: soon(v.holdUntil) ? v.holdUntil : 0,
      undo: soon(undo.until)
        ? {
            until: undo.until,
            owner: typeof undo.owner === 'string' ? undo.owner : null,
            changes: stepsOf(undo.changes),
          }
        : null,
    };
  }

  let gone = false; // set by forget(): nothing is written again until the page reloads
  let queue = Promise.resolve();

  // One task at a time: across tabs when the browser has Web Locks, and within this tab when it does not.
  // A task that waits longer than LOCK_WAIT for the lock is dropped and rejected, so the page can say so.
  function exclusive(task) {
    if (navigator.locks?.request) return navigator.locks.request(LOCK, { signal: AbortSignal.timeout(LOCK_WAIT) }, task);
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  }

  // Writes the record. False when this browser refuses storage, or the progress was deleted from this browser.
  function write(next) {
    if (gone) return false;
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
      return true;
    } catch {
      return false;
    }
  }

  // Changes the record in one step, from what is stored at that moment.
  function edit(change) {
    const next = change(load());
    write(next);
    return next;
  }

  /** Marks counts by question text, and the page's own functions for reading and showing them. */
  // storeLost: the page's own marks could not be read at load, so the record's copy cannot be trusted to show what is missing.
  function createSavedProgress({ items, readMarks, showMarks, root, storeLost = false }) {
    const toQ = new Map(items.map((i) => [i.id, i.q]));
    const toId = new Map(items.map((i) => [i.q, i.id]));
    const framedHere = window.top !== window;
    let me; // undefined until the sign-in page answers, null for nobody, else {id, username}
    let note = '';
    let focusNote = false;
    let confirming = null; // null, 'both' (account and this browser) or 'account': a delete waiting for its second press
    let timer = 0;

    const idsNow = () =>
      Object.fromEntries(
        Object.entries(readMarks())
          .filter(([q]) => toId.has(q))
          .map(([q, c]) => [toId.get(q), c]),
      );

    // What this browser has that the account's copy does not: id to count, or null for a mark to remove.
    const pending = (s, local = idsNow()) => {
      const out = {};
      // Only questions this page knows are compared: an id it does not know is not sent, and not deleted either.
      for (const id of new Set([...Object.keys(local), ...Object.keys(s.server)])) {
        if (!toQ.has(id)) continue;
        const want = local[id] ?? null;
        if ((s.server[id] ?? null) !== want) out[id] = want;
      }
      return out;
    };

    function whoIs() {
      return fetch(`${SIGN_IN}/me`, {
        credentials: 'include',
        cache: 'no-store',
        signal: AbortSignal.timeout(PATIENCE),
      })
        .then(async (response) => {
          if (response.status === 401 || response.status === 403) return null;
          if (!response.ok) return undefined;
          const answer = await response.json();
          if (answer?.signedIn === false) return null;
          if (answer?.signedIn === true && typeof answer.id === 'string' && answer.id) {
            return { id: answer.id, username: typeof answer.username === 'string' ? answer.username : null };
          }
          return undefined;
        })
        .catch(() => undefined);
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

    /** Calls the study progress service. Returns {status, json}; status 0 when it could not be reached. */
    async function call(method, body, token) {
      const headers = { authorization: `Bearer ${token}` };
      if (body !== undefined) headers['content-type'] = 'application/json';
      try {
        const response = await fetch(`${PROGRESS}/study/marks`, {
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

    /** The account's saved copy as {generation, ids} (counts by question id); null when it cannot be trusted. */
    async function fetchMarks(failNote = 'later') {
      const token = await ticket();
      const got = token ? await call('GET', undefined, token) : null;
      const body = got?.json;
      if (
        got?.status !== 200 ||
        !body ||
        body.account !== me.id ||
        !(body.generation === null || typeof body.generation === 'string') ||
        !body.marks ||
        typeof body.marks !== 'object' ||
        Array.isArray(body.marks)
      ) {
        note = failNote;
        return null;
      }
      const ids = {};
      for (const [id, count] of Object.entries(body.marks)) {
        if (!isCount(count)) {
          note = failNote;
          return null;
        }
        if (toQ.has(id)) ids[id] = count;
      }
      return { generation: body.generation, ids };
    }

    // The page's status line, drawn again after every step that changes it.
    const failed = () => {
      note = 'later';
      paint();
    };

    function schedule(delay = WAIT) {
      clearTimeout(timer);
      timer = setTimeout(() => flush(), delay);
    }

    // Called by the page after any change to the marks. Changes are not remembered here: they are the difference
    // between this browser's marks and the account's copy, which the next send works out.
    function changed() {
      const s = load();
      if (me && s.on && s.owner === me.id && Object.keys(pending(s)).length) {
        if (!navigator.onLine) note = 'later';
        else if (note === 'saved') note = '';
        schedule(WAIT);
      }
      paint();
    }

    function flush(retry = true) {
      // A task dropped for its lock is tried again, as a failed send is.
      return exclusive(() => sendTask(retry)).catch(() => {
        failed();
        schedule(RETRY);
      });
    }

    // Sends what this browser has that the account's copy does not, one batch at a time. Each step reads the record
    // again, so a stop, a hold, a switch of account or a change in another tab is seen before the next send.
    async function sendTask(retry) {
      let s = load();
      // A record that is on without a generation sends nothing: only the turn-on, which makes the copy, may do that.
      if (!me || !s.on || s.owner !== me.id || s.generation === null) return;
      // The account this send is for. If another account signs in while it waits, its results are not written for that one.
      const who = me.id;
      const shown = (text) => {
        if (me?.id === who) note = text;
        paint();
      };
      if (s.holdUntil > Date.now()) return schedule(s.holdUntil - Date.now());
      if (!Object.keys(pending(s)).length && s.generation !== null) return shown('saved');
      if (!navigator.onLine) {
        shown('later');
        return schedule(RETRY);
      }
      const token = await ticket();
      if (!token) {
        shown('later');
        return schedule(RETRY);
      }
      for (;;) {
        // Read again before every batch: a link held while this loop was sending must not go out with it.
        s = load();
        if (!me || me.id !== who || !s.on || s.owner !== who || s.generation === null) return;
        if (s.holdUntil > Date.now()) return schedule(s.holdUntil - Date.now());
        const todo = pending(s);
        const ids = Object.keys(todo).slice(0, BATCH);
        if (!ids.length && s.generation !== null) return shown('saved');
        const marks = Object.fromEntries(ids.map((id) => [id, todo[id]]));
        const got = await call('POST', { account: who, generation: s.generation, marks }, token);
        if (got.status === 200 && typeof got.json?.generation === 'string') {
          const after = edit((r) => {
            if (!r.on || r.owner !== who) return r;
            for (const id of ids) {
              if (marks[id] === null) delete r.server[id];
              else r.server[id] = marks[id];
            }
            r.generation = got.json.generation;
            return r;
          });
          // "Saved" only while saving is still on here: a stop during the send is not hidden behind it.
          if (after.on && after.owner === who && !Object.keys(pending(after)).length) shown('saved');
          else paint();
          continue;
        }
        if (got.status === 409 && got.json?.error === 'generation') {
          // Another device changed the copy, or another tab has just sent. Only a change elsewhere stops saving.
          const now = load();
          if (now.owner !== who) return;
          if (now.on && now.generation !== s.generation) continue;
          return stopSaving('moved');
        }
        if (got.status === 409) {
          // The study progress service saw another account. Nothing is sent, and the record keeps what it had.
          shown('account');
          if (retry) setTimeout(() => reconcile(false), 0);
          return;
        }
        shown('later');
        return schedule(RETRY);
      }
    }

    function stopSaving(reason) {
      edit((r) => ({ ...r, on: false, generation: null, server: {}, holdUntil: 0 }));
      note = reason;
      paint();
    }

    // Brings in changes made on another device, then sends this browser's own.
    async function syncTask(retry) {
      const s = load();
      if (!me || !s.on || s.owner !== me.id) return;
      const got = await fetchMarks();
      if (!got) return paint();
      const r = load();
      if (!me || !r.on || r.owner !== me.id) return;
      if (got.generation !== r.generation) return stopSaving('moved');
      const local = idsNow();
      const todo = pending(r, local);
      // What the account's copy holds now: our own unsent marks keep the value the copy had, the rest follow the copy.
      const server = {};
      for (const id of new Set([...Object.keys(r.server), ...Object.keys(got.ids)])) {
        if (id in todo) {
          if (id in r.server) server[id] = r.server[id];
        } else if (id in got.ids) server[id] = got.ids[id];
      }
      const next = readMarks();
      for (const id of new Set([...Object.keys(local), ...Object.keys(got.ids)])) {
        if (id in todo) continue;
        const q = toQ.get(id);
        if (got.ids[id] === undefined) delete next[q];
        else next[q] = got.ids[id];
      }
      edit((x) => ({ ...x, server }));
      if (!same(next, readMarks())) showMarks(next);
      paint();
      return sendTask(retry);
    }

    /** Moves marks when a different account signs in here. The first account's record is set aside, untouched. */
    // Returns false, and changes nothing on the page, when the record cannot be written.
    function switchTo(id) {
      const s = load();
      const own = s.parked[id];
      if (!own && s.owner === null) return true;
      const parked = { ...s.parked };
      // Nobody's marks are set aside only when there are some: an empty set must not replace marks set aside earlier.
      if (s.owner !== null || Object.keys(readMarks()).length) {
        const key = s.owner ?? '';
        const counts = readMarks();
        // Marks set aside for nobody are merged with these, keeping the higher count, so an earlier set is not lost.
        if (key === '' && parked[''])
          for (const [q, c] of Object.entries(parked[''].counts)) counts[q] = Math.max(counts[q] ?? -1, c);
        parked[key] = { on: s.on, generation: s.generation, server: s.server, counts };
      }
      if (own) {
        delete parked[id];
        if (!write({ owner: id, parked, on: own.on, generation: own.generation, server: own.server, holdUntil: 0, undo: null }))
          return false;
        showMarks(own.counts, { fresh: true });
      } else {
        const nobody = parked[''];
        delete parked[''];
        if (!write({ ...blankRecord(), parked })) return false;
        showMarks(nobody?.counts ?? {}, { fresh: true });
      }
      return true;
    }

    async function reconcile(retry = true) {
      const found = await whoIs();
      if (found === undefined) return paint();
      const before = me;
      me = found;
      // Another account, or nobody: what was shown for the last one, a line or a confirmation, does not carry over.
      if (before !== undefined && before?.id !== me?.id) {
        note = '';
        confirming = null;
      }
      if (me && me.id !== load().owner && !switchTo(me.id)) note = 'nosave';
      paint();
      if (me && load().on) await exclusive(() => syncTask(retry)).catch(failed);
    }

    // Turns saving on for the signed-in account. It takes the marks on this browser, and keeps the higher count where
    // the account's copy and this browser both have a question.
    function keep() {
      if (!me) return;
      if (!write(load())) {
        note = 'nosave';
        return paint();
      }
      const who = me.id; // the account the button was pressed for, even if another tab or account changes it first
      exclusive(() => keepTask(who)).catch(failed);
    }

    // For each question the account holds, an undo goes back to the account's own count, and never takes it away or
    // raises it: each end of the change is at least the account's count (null counts as lowest).
    const floorAt = (changes, ids) => {
      const top = (a, b) => (a === null ? b : b === null ? a : Math.max(a, b));
      const out = {};
      for (const [q, [was, is]] of Object.entries(changes)) {
        const held = ids[toId.get(q)] ?? null;
        const w = top(was, held);
        const i = top(is, held);
        if (w !== i) out[q] = [w, i];
      }
      return out;
    };

    async function keepTask(who) {
      let got = await fetchMarks('keep-later');
      if (!got) return paint();
      const r = load();
      if (!me || me.id !== who || (r.owner !== null && r.owner !== who)) return paint();
      if (got.generation === null) {
        // Nothing is saved for this account yet. An empty copy is made first, and saving is turned on only once it
        // exists. The marks on this browser follow in sendTask, so a link's hold still applies to them.
        const token = await ticket();
        const made = token ? await call('POST', { account: who, generation: null, marks: {} }, token) : null;
        if (made?.status !== 200 || typeof made.json?.generation !== 'string') {
          note = 'keep-later';
          return paint();
        }
        // Checked again: the account may have changed while the copy was made.
        const now = load();
        if (!me || me.id !== who || (now.owner !== null && now.owner !== who)) return paint();
        got = { generation: made.json.generation, ids: {} };
      }
      const local = readMarks();
      const merged = { ...local };
      for (const [id, count] of Object.entries(got.ids)) {
        const q = toQ.get(id);
        merged[q] = Math.max(merged[q] ?? -1, count);
      }
      edit((x) => ({
        ...x,
        owner: me.id,
        on: true,
        generation: got.generation,
        server: got.generation === null ? {} : got.ids,
        // A link added before this browser was turned on is undone the same way, down to the account's own counts.
        undo:
          x.undo && (x.undo.owner === null || x.undo.owner === who)
            ? { ...x.undo, owner: who, changes: floorAt(x.undo.changes, got.ids) }
            : x.undo,
      }));
      if (!same(merged, local)) showMarks(merged);
      await sendTask(true);
    }

    function stopHere() {
      if (!me || load().owner !== me.id) return;
      stopSaving('stopped');
    }

    // Deletes the account's copy. 'both' also clears this browser's marks; 'account' keeps them, and stops saving.
    async function removeTask(scope, who) {
      if (!me || me.id !== who) {
        note = 'delete-failed';
        return;
      }
      const token = await ticket();
      // Checked again after the wait: the account may have changed while the ticket was fetched.
      if (!me || me.id !== who) {
        note = 'delete-failed';
        return;
      }
      const got = token ? await call('DELETE', { account: who }, token) : null;
      if (got?.status !== 204) {
        note = 'delete-failed';
        return;
      }
      const owned = load().owner === who;
      if (scope === 'both' && owned) {
        edit((r) => ({ ...blankRecord(), parked: r.parked }));
        showMarks({}, { fresh: true });
        note = 'deleted';
        return;
      }
      if (owned) edit((r) => ({ ...r, on: false, generation: null, server: {}, holdUntil: 0 }));
      note = 'deleted-account';
    }

    function removeSaved(scope) {
      if (!me) return;
      const who = me.id;
      confirming = null;
      focusNote = true;
      exclusive(() => removeTask(scope, who))
        .catch(() => {
          note = 'delete-failed';
        })
        .finally(paint);
    }

    // A progress link is held for a minute before anything is sent, so it can be undone. The hold and the undo are
    // in the record, so every tab and every reload sees them.
    const checkpoint = () => ({ owner: load().owner, counts: readMarks() });

    // Holds the marks changed since `before`, and keeps only what the link changed: question to [before, after].
    // Marks that arrive later are not part of the undo.
    // A second link, or the same one again, while an undo is still open: the undo keeps the oldest value of each question.
    function hold(before) {
      const until = Date.now() + HOLD;
      const now = readMarks();
      edit((r) => {
        const prior = r.undo && r.undo.until > Date.now() && r.undo.owner === before.owner ? r.undo.changes : {};
        const changes = {};
        for (const q of new Set([...Object.keys(before.counts), ...Object.keys(now), ...Object.keys(prior)])) {
          // The first link's "was" is kept only while the question still has the count that link set. An answer given
          // between the two links is not taken away by the undo.
          const was = q in prior && (before.counts[q] ?? null) === prior[q][1] ? prior[q][0] : (before.counts[q] ?? null);
          const is = now[q] ?? null;
          if (was !== is) changes[q] = [was, is];
        }
        return { ...r, holdUntil: until, undo: { until, owner: before.owner, changes } };
      });
      schedule(WAIT);
      return until;
    }

    function pendingUndo() {
      const r = load();
      return r.undo && r.undo.until > Date.now() && r.undo.owner === r.owner ? r.undo : null;
    }

    // Puts back only the questions that still hold the count the link set. Others changed since, and keep their count.
    function restore() {
      const r = load();
      const u = r.undo;
      if (!u || u.until <= Date.now() || u.owner !== r.owner) return false;
      const next = readMarks();
      for (const [q, [was, is]] of Object.entries(u.changes)) {
        if ((next[q] ?? null) !== is) continue;
        if (was === null) delete next[q];
        else next[q] = was;
      }
      edit((x) => ({ ...x, undo: null, holdUntil: 0 }));
      showMarks(next);
      paint();
      return true;
    }

    // This browser could not store a study answer: saving is turned off, so nothing unrecorded is sent.
    function storageFailed() {
      if (load().on) stopSaving('storage');
    }

    const keeping = () => load().on;

    function paint(focusSelector) {
      if (framedHere || me === undefined) return root.replaceChildren();
      const s = load();
      const mine = me !== null && s.owner === me.id;
      if (confirming === 'both' && !(mine && s.on)) confirming = null;
      if (confirming === 'account' && mine && s.on) confirming = null;
      if (me === null) confirming = null;
      const keepingHere = s.on && s.owner !== null;
      const nodes = [];
      if (me !== null || keepingHere) nodes.push(el('h3', { textContent: 'Your account (optional)' }));
      // While a delete is asked for, the status line is left empty: it would sit above the confirmation.
      nodes.push(el('p', { role: 'status', tabIndex: -1, textContent: confirming ? '' : (NOTES[note] ?? '') }));
      const confirmation = (scope) => [
        el('p', {
          textContent:
            scope === 'both'
              ? 'This deletes your saved progress from your account and from this browser. It cannot be undone.'
              : 'This deletes your saved progress from your account. The marks on this browser stay here. It cannot be undone.',
        }),
        el('div', { className: 'row' }, button('Yes, delete', 'delete', 'main'), button('Keep it', 'cancel')),
      ];
      if (me === null) {
        if (keepingHere) {
          nodes.push(
            el('p', {
              textContent:
                'You are signed out. Answers you give now stay on this browser and are not sent until you sign in again.',
            }),
          );
        }
      } else if (mine && s.on) {
        if (confirming) nodes.push(...confirmation(confirming));
        else
          nodes.push(
            el('p', {
              className: 'soft',
              textContent: 'Stop saving keeps both copies.',
            }),
            el(
              'div',
              { className: 'row' },
              button('Stop saving on this browser', 'stop'),
              button('Delete from my account and this browser', 'ask-both'),
            ),
          );
      } else if (confirming) {
        nodes.push(...confirmation(confirming));
      } else {
        nodes.push(
          el('p', {
            textContent:
              'Keep your progress with your account, so it follows you to other browsers. This also adds the marks on this page now, including any made while signed out or with saving off.',
          }),
          el(
            'p',
            { className: 'soft' },
            'For each question you answer, this saves the question and how many right answers you have, from 0 to 5, linked to your account. Nothing else: no answers, rounds, searches or times. Nothing is sent until you press the button. Read the ',
            el('a', { href: PRIVACY, textContent: 'privacy page' }),
            '.',
          ),
          el('div', { className: 'row' }, button('Keep progress with your account', 'keep', 'main')),
          el('p', { className: 'soft', textContent: 'Deleting from your account keeps the marks on this browser.' }),
          el('div', { className: 'row' }, button('Delete from my account', 'ask-account')),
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
      else if (act === 'ask-both' || act === 'ask-account') {
        confirming = act === 'ask-both' ? 'both' : 'account';
        paint('[data-act=delete]');
      } else if (act === 'cancel') {
        confirming = null;
        focusNote = true;
        paint();
      } else if (act === 'delete') removeSaved(confirming ?? 'account');
    });

    // Another tab changed the record: draw it again, and send anything this tab can.
    function refresh() {
      paint();
      if (me) schedule(WAIT);
    }

    async function start() {
      // With the page's marks unreadable, the record's copy is no guide: nothing is sent as a delete. The account's copy
      // is read instead, and it brings the marks back.
      if (storeLost && load().on) edit((r) => ({ ...r, server: {} }));
      paint();
      addEventListener('online', () => reconcile());
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) reconcile();
      });
      addEventListener('storage', (e) => {
        if (e.key === KEY) refresh();
      });
      await reconcile();
    }

    return { start, changed, checkpoint, hold, pendingUndo, restore, keeping, reconcile, storageFailed };
  }

  // Forgets this browser's record. Nothing is written by this page afterwards.
  function forget() {
    gone = true;
    try {
      localStorage.removeItem(KEY);
    } catch {}
  }

  globalThis.createSavedProgress = createSavedProgress;
  globalThis.SAVED_PROGRESS_KEY = KEY;
  globalThis.forgetSavedProgress = forget;
})();
