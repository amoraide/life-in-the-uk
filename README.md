# life-in-the-uk

An unofficial study page for the Life in the UK Test, at https://amoraide.dev/life-in-the-uk/. It has a story to read,
multiple choice, flashcards and 24-question rounds. It is a static page. Progress stays in the visitor's browser. A signed-in visitor can choose to keep it with their account
too; until they press that button, nothing is sent to the study progress service.

## Folders

- `content`: the questions, the story that explains them, and the options for multiple choice.
- `tools`: `build.py` checks the content and writes `site/data.js`. `guessability.py` looks for options that give the answer away.
- `site`: what gets published. `data.js` is generated, so change `content` and build again. `saved-progress.js` is the
  optional saved progress: it asks sign-in who is signed in (`/me`) on every load, and asks for a ticket (`/ticket`) and calls the study progress
  service (`/study/marks`) only once a signed-in visitor has pressed "Keep progress with your account". Its design is in `~/docs/life-in-the-uk/optional-sync-plan.md`.
- `test`: tests of the build, and of the page in a real browser.

The colors, settings and account link come from the main site while the page loads (`/design-system.css`, `/theme.js`,
`/account.js`), so a change there reaches this page without publishing it again.

The menu and footer links are built into `site/index.html`. Once the page has loaded, `site/load-bar.js` asks the main site
for `/shared/bar.js`, which replaces them if they have changed. If that file is missing, broken or slow, the built-in links
stay. The tests use a stand-in for it. `BAR_FILE=path` tests the real one too.

## Commands

    npm ci --ignore-scripts
    npm run build
    npm run lint
    npm test

The browser tests use Chrome and get the shared files from the live site. `SITE_FILES=folder` takes them from a copy of the
main site instead, `BROWSER=webkit` uses Safari's engine, and `SHOTS=folder` saves pictures.

The chapter and topic pickers show each chapter's `short:` name, because a longer one is cut off on a phone.

To change a question: edit `content/questions.txt`. Its id comes from its wording, so the build names every place that
still has the old id. `python3 tools/build.py ids "Topic name"` lists the ids.

A push to `main` publishes the `site` folder once every check passes.
