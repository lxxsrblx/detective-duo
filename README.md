# Detective Duo 🔍

Cold case files for two. Static site, hosted on GitHub Pages. No game server and no sign-up; progress lives in your browser. Optional live play syncs it between two players through Firebase (anonymous sign-in). Its database rules are in `database.rules.json`: paste changes into the Firebase console, then run `node tools/rules-test.mjs`. A new case has to be added to the rules (the check says so if it's missing).

## Layout

- `index.html`, `sw.js`, `manifest.webmanifest`: stay at the root (the service worker's scope depends on it)
- `src/`: app code and styles
- `assets/`: images, fonts, icons
- `cases/`: built, encrypted case files
- `tools/`: build, smoke test, offline file list

## Adding a new case

1. Copy a recent case (`cases-src/mount-kesh-1989.mjs`) to `cases-src/<new-id>.mjs` and rewrite it. The id must look like `words-1989` (lower-case words and a year): live play accepts any id of that shape, so the database rules don't change for a new case.
   - `objectives`: each has a question, a hint, and the accepted `answers` (matching ignores case and symbols). The final "Who killed…?" objective has a `theory`: the files that count as `motive`, `means` and `opportunity`.
   - `docs`: no `stage` = visible from the start. `stage: N` = unlocked when objective N is solved. Bodies are HTML; `kind` picks the paper style (`report transcript diary letter memo ledger log form list map news photo`).
   - `suspects`: `intro`, `deflect` (brush-offs), `cop` (good cop, bad cop) and `talk`: questions `{id, q, a, stage?, needs?, lie?}`. A `lie: {proof: [...], crack}` breaks when a proof file is presented.
   - `more`: per suspect, reactions to kinds of file (`about`) and to particular files (`files`), a second round of good cop, bad cop (`round2`), and a tell for each question (`tells`).
   - `links` (evidence board), `call` (the phone call), `night` (events to put in order), `scene` (the replay) and `lab` (crime-lab tests).
2. `node tools/build.mjs <new-id>` encrypts each stage with the previous answer and writes `cases/<new-id>.js` plus `cases/manifest.js`. Rebuilding a published case keeps its keys, so players keep their progress; just don't add or reorder files within a stage of a published case.
3. Commit the `cases/` output and the pictures, and push to `main`. The Pages workflow deploys it.

**`cases-src/` is git-ignored on purpose.** It contains the answers in plain text. Only the encrypted output is published,
so later documents genuinely can't be read until the right answer is entered. Keep your own backup of `cases-src/`.

Preview locally: `python3 -m http.server` then open http://localhost:8000

`node tools/test.mjs` plays a made-up case (`tools/test/case.mjs`) in headless Chrome at desktop and phone width.
The deploy runs it and stops if anything fails. Live play is checked against a stand-in database, so real connections and finger dragging still need two phones.

## App Check (optional)

Stops scripts outside this site from using the live database.

1. In the Google Cloud console for the Firebase project, create a reCAPTCHA Enterprise **website** key (score based) for the domain the site is served from.
2. In the Firebase console, under App Check, register the web app with the reCAPTCHA Enterprise provider and that key.
3. Put the key in `APPCHECK_KEY` in `src/app.js` and deploy.
4. Once App Check shows the database requests as verified, click **Enforce** for Realtime Database.

## Installable, works offline

`manifest.webmanifest` + `sw.js` make it an installable app (home-screen icon, full screen). On deploy,
`tools/precache.mjs` writes every file under `cases/` and `assets/` into `sw.js`, and the commit id is stamped
in as the cache version, so the installed app saves the whole archive and refreshes it after each push.
Nothing to do by hand when you add a case or an image. App icons live in `assets/icons/`.
