# life-in-the-uk

**The study page has moved to https://lituk.amoraide.dev/.**

This repo now publishes only a small page at the old address, https://amoraide.dev/life-in-the-uk/, which sends
visitors to the new one. The study page's code and content are in this repo's history, up to commit `f662d3c`.

## What the old address does

- It reads the marks this browser kept for the old address and opens the new page with them after `#`, which is never
  sent to a server. The new page asks before adding them. The old marks are not changed or deleted.
- A progress link made for the old address still works. If this browser also has marks of its own, both go in one link,
  and the higher count of each question stays.
- The same marks are offered three times. After that a visit goes to the plain address. The count is kept in
  `localStorage` as `life-uk-moved-1`; removing it brings the offer back.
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
