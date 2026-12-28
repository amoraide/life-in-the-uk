# life-in-the-uk

**The study page has moved to https://lituk.amoraide.dev/.**

This repo now publishes only a small page at the old address, https://amoraide.dev/life-in-the-uk/, which sends
visitors to the new one. The study page's code and content are in this repo's history, up to commit `f662d3c`.

The page runs no script. It does not read, send or delete the marks a browser kept for the old address: they stay there
until the browser's data for amoraide.dev is cleared.

## Folders

- `site`: what gets published.
- `test`: tests of the page in a real browser.

## Commands

    npm ci --ignore-scripts
    npm run lint
    npm test

The browser tests use Chrome. `BROWSER=webkit` uses Safari's engine, and `SHOTS=folder` saves pictures.

A push to `main` publishes the `site` folder once every check passes.
