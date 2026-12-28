// Sends a visitor from the old address to https://lituk.amoraide.dev/, with the marks kept in this browser.
// The marks travel after '#', which is never sent to a server. The new page asks before adding them.
// The old marks are only read, never changed or deleted.
(async () => {
  const NEW = 'https://lituk.amoraide.dev/';
  const LINK = '#progress=';
  const MARKS = 'life-uk-study-1';
  const OFFERED = 'life-uk-moved-1'; // "<times> <marks sent>", so the same offer is not repeated forever
  const TIMES = 3; // not 1: the first offer is lost if the tab is closed, or sign-in drops the address
  const MOST = 2000; // far more than there are questions
  const PATIENCE = 3000;

  // The same wording and hash as the question ids the study page was built with.
  async function id(question) {
    const text = question.trim().split(/\s+/).join(' ').toLowerCase();
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(hash, 0, 3), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  // The part of a progress link after "#progress=", or '' when there is nothing to carry. Throws on damaged storage.
  async function stored() {
    const text = localStorage.getItem(MARKS);
    if (!text || text.length > 1_000_000) return '';
    const { marks, hits } = JSON.parse(text);
    if (!marks || typeof marks !== 'object' || Array.isArray(marks)) return '';
    const seen = Object.entries(marks).filter(([, mark]) => mark === 'yes' || mark === 'no');
    if (seen.length > MOST) return '';
    const parts = seen.map(async ([question, mark]) => {
      // As study.js counts them: known is 5, anything else 0 to 4.
      const count = mark === 'yes' ? 5 : Math.min(4, Math.max(0, Math.floor(+hits?.[question]) || 0));
      return (await id(question)) + count;
    });
    return (await Promise.all(parts)).join('');
  }

  // True while these marks have been sent fewer than TIMES times, and counts this one. If nothing can be written,
  // they are sent every time: an extra question is better than lost progress.
  function offer(body) {
    try {
      const [times, sent] = String(localStorage.getItem(OFFERED)).split(' ');
      const before = sent === body ? Number(times) || 0 : 0;
      if (before >= TIMES) return false;
      localStorage.setItem(OFFERED, `${before + 1} ${body}`);
    } catch {}
    return true;
  }

  // A progress link opened here goes on unchanged. Other hashes and query strings mean nothing to the new page.
  const incoming = location.hash.startsWith(LINK) ? location.hash : '';
  let target = NEW + incoming;
  let gone = false;
  const go = () => {
    if (gone) return;
    gone = true;
    location.replace(target);
  };
  const late = setTimeout(go, PATIENCE);
  try {
    const body = await stored();
    // Both a link and stored marks: one link holds both, and the new page keeps the higher count of a question.
    // A damaged link goes on alone, so that it cannot spoil the stored marks.
    const joins = !incoming || /^#progress=([0-9a-f]{6}[0-5])+$/.test(incoming);
    if (!gone && body && joins && offer(body)) target = NEW + (incoming || LINK) + body;
  } catch {}
  clearTimeout(late);
  go();
})();
