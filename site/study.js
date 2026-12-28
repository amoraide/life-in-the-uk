// The study page. data.js, which tools/build.py writes, sets globalThis.studyPage = {topics, story}.
// The security policy allows no inline styles, so the HTML made here must not use style attributes.
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const { topics, story } = globalThis.studyPage;
  const all = topics.flatMap((t) => t.items.map((i) => ({ ...i, topic: t.topic })));
  const byQuestion = new Map(all.map((i) => [i.q, i]));
  const position = new Map(all.map((i, n) => [i.q, n]));
  const storeName = 'life-uk-study-1';

  // Everything worth keeping: marks by question text, the open card and the current round.
  const state = {
    marks: {},
    view: 'read',
    topic: '',
    card: null,
    last: null,
    round: null,
    find: '',
    show: 'all',
    chapter: 0,
    how: 'choice',
    withKnown: false,
    hits: {},
    recent: [],
    shownWrong: {},
    ask: {},
    back: null,
  };
  try {
    Object.assign(state, JSON.parse(localStorage.getItem(storeName)) || {});
  } catch {}
  for (const k of ['marks', 'hits', 'shownWrong', 'ask']) if (!state[k] || typeof state[k] !== 'object') state[k] = {};
  if (!Array.isArray(state.recent)) state.recent = [];
  if (state.how !== 'cards') state.how = 'choice';
  state.withKnown = state.withKnown === true;
  if (
    state.round &&
    !(Array.isArray(state.round.qs) && Array.isArray(state.round.got) && state.round.qs.every((q) => byQuestion.has(q)))
  )
    state.round = null;
  if (!topics.some((t) => t.topic === state.topic)) state.topic = '';
  if (!['read', 'learn', 'round', 'list'].includes(state.view)) state.view = 'read';
  if (!story[state.chapter]) state.chapter = 0;
  // Where "Back to the question" leads, while the story is open to explain an answer.
  if (
    !(
      state.view === 'read' &&
      ['learn', 'round'].includes(state.back?.view) &&
      all[state.back.n] &&
      Number.isFinite(state.back.y)
    )
  )
    state.back = null;
  // Saved progress (saved-progress.js) is started before the first draw. Until then nothing is sent.
  let saved = null;
  // Set when "Delete from this browser" is used: nothing on this page writes the marks again, even a load still running.
  let forgotten = false;
  // True when the marks could not be read at load, though saved progress may be on: see saved-progress.js.
  let storeLost = false;
  try {
    storeLost = JSON.parse(localStorage.getItem(storeName)) === null;
  } catch {
    storeLost = true;
  }
  const save = () => {
    if (forgotten) return;
    try {
      localStorage.setItem(storeName, JSON.stringify(state));
    } catch {
      // Not stored, so nothing unrecorded is sent: saving is turned off here.
      $('blocked').hidden = false;
      saved?.storageFailed();
      return;
    }
    saved?.changed();
  };
  // The marks on this page as counts by question text (0 to 4 started, 5 known), and back again.
  const counts = () => {
    const out = {};
    for (const i of all) {
      if (state.marks[i.q] === 'yes') out[i.q] = NEEDED;
      else if (state.marks[i.q] === 'no') out[i.q] = Math.min(NEEDED - 1, Math.max(0, Math.floor(+state.hits[i.q]) || 0));
    }
    return out;
  };
  // Shows counts from the saved progress. `fresh` is for another person's marks on this browser: the last person's
  // round, answers and search history go too.
  const showCounts = (c, { fresh = false } = {}) => {
    for (const i of all) {
      const n = c[i.q];
      if (n == null) {
        delete state.marks[i.q];
        delete state.hits[i.q];
      } else {
        state.marks[i.q] = n >= NEEDED ? 'yes' : 'no';
        state.hits[i.q] = n;
      }
    }
    if (fresh) {
      state.round = null;
      state.ask = {};
      state.recent = [];
      state.shownWrong = {};
      state.back = null;
      state.card = null;
      state.find = '';
      $('find').value = '';
      $('link').value = '';
      $('link-box').hidden = true;
      pick();
    }
    state.last = null;
    save();
    draw();
  };
  const shown = { learn: false, round: false };

  const shuffle = (list) => {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const inTopic = () => all.filter((i) => !state.topic || i.topic === state.topic);

  const isKnown = (i) => state.marks[i.q] === 'yes';
  const wanted = (i) => state.withKnown || !isKnown(i);
  const anyOf = (list) => list[Math.floor(Math.random() * list.length)];

  // Choose the next question. Ones already started come back more often, so they can reach
  // five right answers, but never straight away while others are left.
  function pick() {
    const pool = inTopic().filter(wanted);
    const recent = state.recent.slice(-Math.min(10, Math.floor(pool.length / 2)) || Infinity);
    const others = pool.filter((i) => i.q !== state.card);
    const rested = others.filter((i) => !recent.includes(i.q));
    const from = rested.length ? rested : others.length ? others : pool;
    const group = (mark) => from.filter((i) => (state.marks[i.q] || 'new') === mark);
    const known = group('yes'),
      started = group('no'),
      unseen = group('new');
    const startedShare = Math.min(0.85, pool.filter((i) => state.marks[i.q] === 'no').length / 20);
    let list = Math.random() < known.length / from.length ? known : Math.random() < startedShare ? started : unseen;
    if (!list.length) list = started.length ? started : unseen.length ? unseen : known;
    state.card = list.length ? anyOf(list).q : null;
    if (state.card) state.recent = [...state.recent, state.card].slice(-10);
    state.ask.learn = null;
    shown.learn = false;
  }

  // Five right answers make a question known. A wrong one takes one away.
  const NEEDED = 5;
  const hits = (q) => (state.marks[q] === 'yes' ? NEEDED : Math.min(NEEDED - 1, Math.max(0, Math.floor(+state.hits[q]) || 0)));
  function score(q, right) {
    state.last = { q, was: state.marks[q] || null, hits: hits(q) };
    state.hits[q] = Math.min(NEEDED, Math.max(0, hits(q) + (right ? 1 : -1)));
    state.marks[q] = state.hits[q] >= NEEDED ? 'yes' : 'no';
  }
  function setMark(q, mark, count) {
    state.marks[q] = mark;
    state.hits[q] = mark === 'yes' ? NEEDED : count;
  }

  // The four options on screen and the one chosen ('' for "I don't know"), kept so that a reload does not deal new ones.
  // Wrong options differ from the ones shown the time before.
  function asked(view, i) {
    const a = state.ask[view];
    if (
      a &&
      a.q === i.q &&
      Array.isArray(a.options) &&
      a.options.length === 4 &&
      new Set(a.options).size === 4 &&
      a.options.every((o) => i.right.includes(o) || i.wrong.includes(o)) &&
      a.options.filter((o) => i.right.includes(o)).length === 1 &&
      (a.chose == null || a.chose === '' || a.options.includes(a.chose))
    )
      return a;
    const before = [].concat(state.shownWrong[i.q] || []);
    const wrong = [
      ...shuffle(i.wrong.filter((o) => !before.includes(o))),
      ...shuffle(i.wrong.filter((o) => before.includes(o))),
    ].slice(0, 3);
    state.shownWrong[i.q] = wrong;
    state.ask[view] = { q: i.q, options: shuffle([anyOf(i.right), ...wrong]), chose: null };
    return state.ask[view];
  }
  function drawOptions(view, i) {
    const a = asked(view, i),
      done = a.chose != null,
      right = i.right.includes(a.chose);
    const rows = a.options
      .map((o, k) => {
        const good = i.right.includes(o),
          sign = !done ? '' : good ? 'Right answer' : o === a.chose ? 'Your answer' : '';
        return `<button class="option${sign ? (good ? ' good' : ' bad') : ''}" data-option="${k}"${done ? ' disabled' : ''}>${esc(o)}${sign ? `<span>${good ? '\u2713' : '\u2717'} ${sign}</span>` : ''}</button>`;
      })
      .join('');
    const count = hits(i.q);
    const unsure = done ? '' : '<button class="option unsure" data-option="none">I don\'t know</button>';
    return `<div class="options">${rows}${unsure}</div>${done ? `<p class="verdict" tabindex="-1"><b>${right ? 'Right.' : a.chose === '' ? 'Here is the answer.' : 'Not this time.'}</b> ${count >= NEEDED ? 'You know this one now.' : `${count} of ${NEEDED} right answers towards known.`}</p>${a.options.includes(i.a) ? extra(i) : answer(i)}${right ? '' : explain(i)}` : ''}`;
  }
  const howSelect = () =>
    `<label for="how">Answer by<select id="how"><option value="choice"${state.how === 'choice' ? ' selected' : ''}>Multiple choice</option><option value="cards"${state.how === 'cards' ? ' selected' : ''}>Flashcards</option></select></label>`;
  const knownBox = (id) =>
    `<label class="tick" for="${id}"><input type="checkbox" id="${id}" data-known${state.withKnown ? ' checked' : ''}>Include questions I know</label>`;

  // An answer that has changed since the book also shows both versions, each with its date.
  const dated = (i) =>
    i.now
      ? `<dl class="dated">${[
          ['Latest', i.now],
          ['2013 book', i.book],
        ]
          .map(([name, [words, when]]) => `<div><dt>${name}</dt><dd>${esc(words)}<span>Correct ${esc(when)}</span></dd></div>`)
          .join('')}</dl>`
      : '';
  const extra = (i) => dated(i) + (i.n ? `<p class="soft">${esc(i.n)}</p>` : '');
  const answer = (i) => `<p class="a">${esc(i.a)}</p>${extra(i)}`;
  // Opens the story where it explains this question.
  const explain = (i) => `<p><button data-do="explain" data-n="${position.get(i.q)}">Read the story behind this</button></p>`;
  const choices = (open) =>
    open
      ? '<button class="main grow" data-do="yes">I knew it</button><button class="grow" data-do="no">Still learning</button>'
      : '<button class="main grow" data-do="reveal">Show answer</button>';

  function drawProgress() {
    const known = all.filter((i) => state.marks[i.q] === 'yes').length;
    const learning = all.filter((i) => state.marks[i.q] === 'no').length;
    $('progress').textContent = `${known} of ${all.length} known, ${learning} still learning`;
  }

  // A story part is plain text or [words shown, position of the question it answers].
  const spans = (parts) =>
    parts
      .map((x) => (Array.isArray(x) ? `<mark${state.back?.n === x[1] ? ' class="found"' : ''}>${esc(x[0])}</mark>` : esc(x)))
      .join('');
  // A paragraph is a list of parts, or {kind: ul/ol, parts} for a list item, or {kind: svg}.
  // A changed fact gets a small dated line under the last paragraph that mentions it.
  const footnotes = (paras, k) => {
    const facts = (p) => (p.parts || (Array.isArray(p) ? p : [])).filter(Array.isArray).map((x) => x[1]);
    const later = new Set(paras.slice(k + 1).flatMap(facts));
    return [...new Set(facts(paras[k]))]
      .filter((n) => all[n].now && !later.has(n))
      .map((n) => {
        const { now, book } = all[n],
          [words, when] = now;
        return `<small class="asof">Correct ${esc(when)}: ${esc(words)}<br>2013 book, correct ${esc(book[1])}: ${esc(book[0])}</small>`;
      })
      .join('');
  };
  const drawParas = (paras) =>
    paras
      .map((p, k) => {
        if (Array.isArray(p)) return `<p>${spans(p)}${footnotes(paras, k)}</p>`;
        if (p.kind === 'svg') return `<figure role="img" aria-label="${esc(p.alt)}">${p.svg}</figure>`;
        const open = paras[k - 1]?.kind !== p.kind ? `<${p.kind}>` : '',
          close = paras[k + 1]?.kind !== p.kind ? `</${p.kind}>` : '';
        return `${open}<li>${spans(p.parts)}${footnotes(paras, k)}</li>${close}`;
      })
      .join('');
  function drawRead() {
    const c = story[state.chapter],
      next = story[state.chapter + 1];
    const options = story
      .map((s, k) => `<option value="${k}"${k === state.chapter ? ' selected' : ''}>${k + 1}. ${esc(s.short)}</option>`)
      .join('');
    const scenes = c.scenes
      .map((s, at) => {
        const asked = [
          ...new Set(
            s.paras
              .flatMap((p) => p.parts || (Array.isArray(p) ? p : []))
              .filter(Array.isArray)
              .map((p) => p[1]),
          ),
        ].map((n) => all[n]);
        const ask = asked.filter(wanted),
          hidden = asked.length - ask.length;
        const text = drawParas(s.paras);
        const quiz = !asked.length
          ? ''
          : !ask.length
            ? `<p class="soft">You know ${asked.length === 1 ? 'the question' : `all ${asked.length} questions`} from this part.</p>`
            : `<details class="check"><summary>Could you answer ${ask.length === 1 ? 'this' : `these ${ask.length}`}?${hidden ? ` <span class="soft">${hidden} known hidden</span>` : ''}</summary>${ask.map((i) => `<details class="item"><summary>${esc(i.q)}</summary>${answer(i)}</details>`).join('')}</details>`;
        return `<div class="scene" data-scene="${at}"><p class="when">${esc(s.when)}</p><h3 tabindex="-1">${esc(s.title)}</h3>${text}${quiz}</div>`;
      })
      .join('');
    $('read').innerHTML = `<div class="pickers"><label for="chapter">Chapter<select id="chapter">${options}</select></label></div>
<div class="card top"><h2 class="q" tabindex="-1">${esc(c.title)}</h2><p class="soft">${esc(c.when)}. Highlighted words are answers to test questions.</p>${knownBox('known-read')}</div>
<div class="story">${scenes}<div class="row after"><button class="main grow" data-do="practise">Practise this chapter</button>${next ? `<button class="grow" data-do="next">Next: ${esc(next.title)}</button>` : ''}</div></div>${state.back ? '<div class="back"><button class="main" data-do="back">Back to the question</button></div>' : ''}`;
  }

  function drawLearn() {
    const pool = inTopic(),
      known = pool.filter((i) => state.marks[i.q] === 'yes').length;
    const i = byQuestion.get(state.card);
    // The picker shows the chapter's short name; a longer one is cut off on a phone.
    const short = (topic) => story.find((c) => c.topic === topic).short;
    const options = topics
      .map((t) => `<option value="${esc(t.topic)}"${t.topic === state.topic ? ' selected' : ''}>${esc(short(t.topic))}</option>`)
      .join('');
    const choose = state.how === 'choice',
      done = choose && i && asked('learn', i).chose != null;
    const buttons = !i
      ? ''
      : done
        ? '<button class="main grow" data-do="on">Next question</button>'
        : (choose ? '' : choices(shown.learn)) + (shown.learn && !choose ? '' : '<button data-do="skip">Skip</button>');
    $('learn').innerHTML = `<div class="card">
<div class="pickers"><label for="topic">Topic<select id="topic"><option value="">All topics</option>${options}</select></label>${howSelect()}${knownBox('known-learn')}</div>
<progress max="${pool.length}" value="${known}" aria-label="${known} of ${pool.length} known"></progress>
${
  i
    ? `<p class="soft">${esc(i.topic)}</p><p class="q" tabindex="-1">${esc(i.q)}</p>${choose ? drawOptions('learn', i) : shown.learn ? answer(i) + explain(i) : ''}`
    : `<p class="q" tabindex="-1">You know all ${pool.length} of these.</p><p>Choose another topic, tick the box above to go over them again, or take a round.</p>`
}
<div class="row end">${buttons}${state.last ? '<button data-do="undo">Undo last mark</button>' : ''}</div></div>`;
  }

  function drawRound() {
    const r = state.round;
    if (!r) {
      $('round').innerHTML =
        `<div class="card"><p class="q" tabindex="-1">Can you get 18 out of 24?</p><p>Questions come at random from every topic, including ones you know.</p><p>${state.how === 'choice' ? 'Pick one of four answers, as in the real test.' : 'Answer in your head, show the answer, then mark yourself honestly.'}</p><div class="pickers">${howSelect()}</div><div class="row end"><button class="main" data-do="start">Start a round</button></div></div>`;
      return;
    }
    const n = r.got.length,
      right = r.got.filter(Boolean).length;
    if (n < r.qs.length) {
      const i = byQuestion.get(r.qs[n]),
        choose = r.how === 'choice',
        done = choose && asked('round', i).chose != null;
      $('round').innerHTML =
        `<div class="card"><p class="soft">Question ${n + 1} of ${r.qs.length}, ${right} right so far</p><progress max="${r.qs.length}" value="${n}" aria-hidden="true"></progress><p class="q" tabindex="-1">${esc(i.q)}</p>${choose ? drawOptions('round', i) : shown.round ? answer(i) + explain(i) : ''}<div class="row end">${done ? '<button class="main grow" data-do="on">Next question</button>' : choose ? '' : choices(shown.round)}<button data-do="stop">Start again</button></div></div>`;
      return;
    }
    const missed = r.qs.filter((_q, k) => !r.got[k]).map((q) => byQuestion.get(q));
    $('round').innerHTML =
      `<div class="card"><p class="q" tabindex="-1">${right} out of ${r.qs.length}: ${right >= 18 ? 'a pass' : 'not a pass yet'}</p><p>${right >= 18 ? 'The pass mark is 18.' : `You needed ${18 - right} more to reach 18.`}</p><div class="pickers">${howSelect()}</div><div class="row end"><button class="main" data-do="start">Start another round</button></div></div>${missed.length ? `<h2>Go over these ${missed.length}</h2>${missed.map((i) => `<div class="item"><p class="missed"><b>${esc(i.q)}</b></p><p>${esc(i.a)}</p>${extra(i)}${explain(i)}</div>`).join('')}` : ''}`;
  }

  const markText = { yes: 'You know this', no: 'Still learning' };
  function drawList() {
    const words = $('find').value.trim().toLowerCase().split(/\s+/).filter(Boolean),
      show = $('show').value;
    let count = 0;
    $('items').innerHTML = topics
      .map((t) => {
        const rows = t.items.filter((i) => {
          const text = `${i.q} ${i.a} ${i.n} ${i.now || ''} ${i.book || ''} ${t.topic}`.toLowerCase();
          return (
            words.every((w) => text.includes(w)) &&
            (show === 'all' || (show === 'left' && !isKnown(i)) || (state.marks[i.q] || 'new') === show)
          );
        });
        count += rows.length;
        return rows.length
          ? `<h2>${esc(t.topic)}</h2>${rows.map((i) => `<details class="item"><summary>${esc(i.q)}</summary><p>${esc(i.a)}</p>${extra(i)}<p class="row"><button data-mark="${state.marks[i.q] === 'yes' ? 'no' : 'yes'}" data-q="${esc(i.q)}">${state.marks[i.q] === 'yes' ? 'Mark as still learning' : 'Mark as known'}</button><span class="soft">${markText[state.marks[i.q]] || 'Not seen yet'}</span></p></details>`).join('')}`
          : '';
      })
      .join('');
    $('found').textContent = count
      ? `${count} question${count === 1 ? '' : 's'}`
      : 'No questions match. Try fewer words or show everything.';
  }

  // Shows where the story explains a question, and remembers the way back.
  function openStory(n) {
    const [chapter, scene] = all[n].read;
    state.back = { view: state.view, n, y: scrollY };
    state.view = 'read';
    state.chapter = chapter;
    draw();
    const place = $('read').querySelector(`[data-scene="${scene}"]`);
    place.scrollIntoView({ block: 'start' });
    place.querySelector('h3').focus({ preventScroll: true });
    place.querySelector('.found')?.scrollIntoView({ block: 'nearest' });
  }

  function draw(focus) {
    for (const v of ['read', 'learn', 'round', 'list']) {
      $(v).hidden = v !== state.view;
      $(`tab-${v}`).setAttribute('aria-pressed', v === state.view);
    }
    drawProgress();
    ({ read: drawRead, learn: drawLearn, round: drawRound, list: drawList })[state.view]();
    save();
    if (!focus) return;
    const box = $(state.view),
      verdict = box.querySelector('.verdict');
    (verdict || box.querySelector('.q'))?.focus({ preventScroll: true });
    // Keep the next thing to read or tap on screen on a phone.
    if (verdict) box.querySelector('[data-do=on]').scrollIntoView({ block: 'nearest' });
    else if (box.querySelector('.options')) box.querySelector('.q').scrollIntoView({ block: 'nearest' });
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const act = b.dataset.do;
    if (b.dataset.view) {
      state.view = b.dataset.view;
      state.back = null;
      if (state.view === 'learn' && (!state.card || !wanted(byQuestion.get(state.card)))) pick();
      draw();
    } else if (b.dataset.option) {
      const view = state.view,
        a = state.ask[view];
      if (a.chose != null) return;
      a.chose = b.dataset.option === 'none' ? '' : a.options[+b.dataset.option];
      score(a.q, byQuestion.get(a.q).right.includes(a.chose));
      if (view === 'round') state.last = null;
      draw(true);
    } else if (act === 'on') {
      if (state.view === 'round') {
        const a = state.ask.round;
        state.round.got.push(byQuestion.get(a.q).right.includes(a.chose));
        state.ask.round = null;
      } else pick();
      draw(true);
    } else if (act === 'stop') {
      state.round = state.ask.round = null;
      draw(true);
    } else if (b.dataset.mark) {
      const box = b.closest('details'),
        q = b.dataset.q;
      setMark(q, b.dataset.mark, 0);
      state.last = null;
      b.dataset.mark = state.marks[q] === 'yes' ? 'no' : 'yes';
      b.textContent = state.marks[q] === 'yes' ? 'Mark as still learning' : 'Mark as known';
      box.querySelector('span').textContent = markText[state.marks[q]];
      drawProgress();
      save();
    } else if (b.id === 'open-all' || b.id === 'close-all') {
      document.querySelectorAll('#items details').forEach((d) => {
        d.open = b.id === 'open-all';
      });
    } else if (act === 'practise') {
      state.topic = story[state.chapter].topic;
      state.view = 'learn';
      state.back = null;
      pick();
      draw(true);
      scrollTo(0, 0);
    } else if (act === 'explain') {
      openStory(+b.dataset.n);
    } else if (act === 'back') {
      const { view, n, y } = state.back;
      state.view = view;
      state.back = null;
      draw(true);
      scrollTo(0, y);
      $(view).querySelector(`[data-do=explain][data-n="${n}"]`)?.focus({ preventScroll: true });
    } else if (act === 'next') {
      state.chapter++;
      draw(true);
      scrollTo(0, 0);
    } else if (act === 'start') {
      state.round = {
        qs: shuffle(all)
          .slice(0, 24)
          .map((i) => i.q),
        got: [],
        how: state.how,
      };
      state.ask.round = null;
      shown.round = false;
      draw(true);
    } else if (act === 'reveal') {
      shown[state.view] = true;
      draw(true);
    } else if (act === 'skip') {
      pick();
      draw(true);
    } else if (act === 'undo') {
      const { q, was, hits: count } = state.last;
      if (was) state.marks[q] = was;
      else delete state.marks[q];
      state.hits[q] = count || 0;
      state.ask.learn = null;
      if (state.topic && byQuestion.get(q)?.topic !== state.topic) state.topic = '';
      state.card = q;
      state.last = null;
      shown.learn = true;
      draw(true);
    } else if (act === 'yes' || act === 'no') {
      if (state.view === 'round') {
        const q = state.round.qs[state.round.got.length];
        state.round.got.push(act === 'yes');
        setMark(q, act, Math.max(0, hits(q) - 1));
        state.last = null;
        shown.round = false;
      } else {
        state.last = { q: state.card, was: state.marks[state.card] || null, hits: hits(state.card) };
        setMark(state.card, act, Math.max(0, hits(state.card) - 1));
        pick();
      }
      draw(true);
    }
  });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'topic') {
      state.topic = e.target.value;
      pick();
      draw();
      $('topic').focus();
    }
    if (e.target.id === 'chapter') {
      state.chapter = +e.target.value;
      draw();
      $('chapter').focus();
    }
    if (e.target.id === 'how') {
      state.how = e.target.value;
      if (state.ask.learn?.chose != null) pick();
      draw();
      $(state.view).querySelector('#how').focus();
    }
    if (e.target.matches('[data-known]')) {
      const id = e.target.id;
      state.withKnown = e.target.checked;
      if (state.ask.learn?.chose == null && (!state.card || !wanted(byQuestion.get(state.card)))) pick();
      draw();
      $(id).focus();
    }
    if (e.target.id === 'show') {
      state.show = e.target.value;
      drawList();
      save();
    }
  });
  $('find').addEventListener('input', () => {
    state.find = $('find').value;
    drawList();
    save();
  });

  $('find').value = state.find || '';
  $('show').value = ['all', 'left', 'no', 'new', 'yes'].includes(state.show) ? state.show : 'all';
  if (!byQuestion.has(state.card) || !wanted(byQuestion.get(state.card))) pick();
  if (state.last && !byQuestion.has(state.last.q)) state.last = null;
  saved = globalThis.createSavedProgress({
    items: all.map((i) => ({ id: i.id, q: i.q })),
    readMarks: counts,
    showMarks: showCounts,
    root: $('saved'),
    storeLost,
  });
  saved.start();
  draw();
  // Another tab changed the marks: reload, so this tab cannot write back old values. A change to the saved-progress
  // record alone is drawn again by saved-progress.js. A page restored from the back-forward cache is reloaded.
  const marksOf = (text) => {
    try {
      const v = JSON.parse(text);
      return JSON.stringify([v?.marks, v?.hits]);
    } catch {
      return null;
    }
  };
  addEventListener('storage', (e) => {
    if (e.key === storeName && marksOf(e.newValue) !== JSON.stringify([state.marks, state.hits])) location.reload();
  });
  addEventListener('pageshow', (e) => {
    if (e.persisted) location.reload();
  });

  // A progress link carries the marks to another browser. It holds, for each question seen, its id and how many right
  // answers it has (5 is known). The part of an address after # is never sent to a server.
  const LINK = '#progress=';
  const progressLink = () =>
    location.origin +
    location.pathname +
    LINK +
    all
      .filter((i) => state.marks[i.q])
      .map((i) => i.id + hits(i.q))
      .join('');

  /** The marks in a link as a Map of question to count, or null when the link is damaged. */
  function readLink(hash) {
    const text = hash.slice(LINK.length);
    if (!/^([0-9a-f]{6}[0-5])+$/.test(text)) return null;
    const byId = new Map(all.map((i) => [i.id, i.q])),
      found = new Map();
    for (const [, id, count] of text.matchAll(/(.{6})(.)/g)) {
      const q = byId.get(id);
      if (q) found.set(q, Math.max(found.get(q) ?? 0, +count));
    }
    return found;
  }

  let incoming = null;
  function offerLink() {
    if (!location.hash.startsWith(LINK)) return;
    incoming = readLink(location.hash);
    const known = incoming ? [...incoming.values()].filter((count) => count === NEEDED).length : 0;
    $('incoming-text').textContent = incoming?.size
      ? `This link holds progress on ${incoming.size} question${incoming.size === 1 ? '' : 's'}, ${known} of them known. Add it to the progress on this browser? Where both have a question, the higher count stays. You can undo it for a minute.`
      : 'This progress link is damaged or incomplete, so nothing was added. Copy the whole link and try again.';
    $('incoming-add').hidden = !incoming?.size;
    $('incoming-no').textContent = incoming?.size ? 'No, leave it' : 'Close';
    $('incoming').hidden = false;
    $('incoming-text').focus();
  }
  function closeLink() {
    history.replaceState(null, '', location.pathname + location.search);
    incoming = null;
    $('incoming').hidden = true;
  }
  $('incoming-no').addEventListener('click', closeLink);
  // The box that offers to undo a link. Its time limit is kept in the saved-progress record, so a reload shows it again.
  let addedTimer = 0;
  function showAdded(until) {
    $('added-text').textContent = saved.keeping()
      ? 'Progress from the link is added to this browser. It is not sent to your account for a minute.'
      : 'Progress from the link is added to this browser.';
    $('added').hidden = false;
    clearTimeout(addedTimer);
    addedTimer = setTimeout(
      () => {
        $('added').hidden = true;
      },
      Math.max(0, until - Date.now()),
    );
  }
  $('incoming-add').addEventListener('click', () => {
    const before = saved.checkpoint();
    for (const [q, count] of incoming) {
      if (!state.marks[q] || count > hits(q)) setMark(q, count === NEEDED ? 'yes' : 'no', count);
    }
    state.last = null;
    closeLink();
    draw();
    // Held for a minute before anything is sent, so this can be undone.
    showAdded(saved.hold(before));
    $('added-undo').focus();
  });
  $('added-undo').addEventListener('click', () => {
    clearTimeout(addedTimer);
    saved.restore();
    $('added').hidden = true;
    draw();
    $('progress').focus();
  });
  const undoing = saved.pendingUndo();
  if (undoing) showAdded(undoing.until);
  addEventListener('hashchange', offerLink);

  $('make-link').addEventListener('click', async () => {
    $('link').value = progressLink();
    $('link-box').hidden = false;
    $('link').select();
    let copied = true;
    try {
      await navigator.clipboard.writeText($('link').value);
    } catch {
      copied = false;
    }
    $('link-done').textContent = copied
      ? 'Copied. Open it in the other browser.'
      : 'Copy the link above, then open it in the other browser.';
  });

  // Deleting takes a second tap. Using anything else on the page makes the button forget the first one. The blur event
  // cannot tell that: Safari takes the focus off a button when it is tapped.
  let sure = false;
  const askAgain = (on) => {
    sure = on;
    $('reset').textContent = on ? 'Tap again to delete from this browser' : 'Delete from this browser';
  };
  for (const event of ['click', 'focusin']) {
    document.addEventListener(event, (e) => {
      if (e.target !== $('reset')) askAgain(false);
    });
  }
  // Inside another page's frame, this button is not drawn and does nothing: a page cannot be tricked into deleting.
  const framedHere = window.top !== window;
  if (framedHere) $('reset').hidden = true;
  $('reset').addEventListener('click', () => {
    if (framedHere) return;
    if (!sure) {
      askAgain(true);
      return;
    }
    // Nothing in this page writes again once the record is forgotten, so no send can bring the marks back.
    forgotten = true;
    globalThis.forgetSavedProgress();
    try {
      localStorage.removeItem(storeName);
    } catch {}
    location.reload();
  });

  offerLink();
})();
