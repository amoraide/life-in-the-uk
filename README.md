# life-in-the-uk

**The study page has moved to https://lituk.amoraide.dev/.**

This repo now publishes only a small page at the old address, https://amoraide.dev/life-in-the-uk/, which sends
visitors to the new one. The study page's code and content are in this repo's history, up to commit `f662d3c`.

## What the old address does

- It reads the marks this browser kept for the old address and opens the new page with them after `#`, which is never
  sent to a server. The new page asks before adding them.
- Marks are kept apart by account: `#moved=<set>[;<set>...]`, where a set is `<marks>` for marks that belong to nobody
  or `<account id>:<marks>`, and marks are six hex digits and a count from 0 to 5, repeated. At most 6 sets and
  100,000 characters.
- A `#progress=` or `#moved=` link opened at the old address goes on alone and unchanged.
- The same marks are sent by themselves three times (counted in `localStorage` as `life-uk-moved-1`). After that, or if
  whose they are cannot be told, or if not all of them fit, the page stays and has buttons to bring them, to go on
  without them, and to delete the copy kept at the old address.
- Without marks, or if they cannot be read, it goes to the plain address. Without JavaScript there is a plain link.

It must stay a page. A redirect made by the server would stop the script, and the marks would not be carried over.
Keep it published for at least a year from the move.

## Folders

- `site`: what gets published.
- `test`: tests of the script and of the page in a real browser. `fixtures` holds every question with its id, and the
  study page's script as it was, to check that it reads the links.

## Commands

    npm ci --ignore-scripts
    npm run lint
    npm test

The browser tests use Chrome. `BROWSER=webkit` uses Safari's engine, and `SHOTS=folder` saves pictures.

A push to `main` publishes the `site` folder once every check passes.
