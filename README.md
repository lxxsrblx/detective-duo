# Detective Duo 🔍

Cold case files for two. Static site, hosted on GitHub Pages. No game server and no sign-up; progress lives in your browser. Optional live play syncs it between two players through Firebase (anonymous sign-in). Its database rules are in `database.rules.json`: paste changes into the Firebase console, then run `node tools/rules-test.mjs`. A new case has to be added to the rules (the check says so if it's missing).

## Layout

- `index.html`, `sw.js`, `manifest.webmanifest`: stay at the root (the service worker's scope depends on it)
- `src/`: app code and styles
- `assets/`: images, fonts, icons
- `cases/`: built, encrypted case files
- `tools/`: build, smoke test, offline file list

## Adding a new case

1. Copy `cases-src/pell-island-1994.mjs` to `cases-src/<new-id>.mjs` and rewrite it:
   - `objectives`: each has a question, a hint, and the accepted `answers` (any spelling/punctuation works; matching ignores case and symbols). On the final "Who killed…?" objective, `proof: ["Doc title", ...]` lists the files that convict: the player must pick the suspect and one of them.
- Rebuilding a published case re-encrypts it, which resets players' progress in that case.
   - `docs`: no `stage` = visible from the start. `stage: N` = unlocked when objective N is solved.
   - `suspects[].talk`: interview questions `{id, q, a, stage?, needs?, lie?}`. Add `lie: {proof: ["Doc title", ...], crack: "..."}` to make the answer a lie that breaks when the player presents one of the proof documents. `stage` = unlocked after that objective (must be >= the proof docs' stage). `needs` = only offered after another lie (by id) is cracked. `intro` and `deflect` give the suspect flavour.
   - `links`: evidence-board connections `{a, b, text}`, where each side is `"d:<doc title>"` or `"s:<suspect name>"`. They unlock automatically once both ends exist.
   - `kind` picks the paper style: `report transcript diary letter memo ledger log form list map news`. Bodies are HTML.
2. `node tools/build.mjs`: encrypts each stage with the previous answer and writes `cases/<new-id>.js` plus `cases/manifest.js`.
3. Commit the `cases/` output and push to `main`. The Pages workflow deploys it.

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
