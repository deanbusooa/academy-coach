# Academy Coach ⚽

Academy Coach is a training companion for football coaches who run kids' group sessions and 1-1 coaching. It runs in the browser on your phone or computer. There's no account, and all data stays on your device.

- **Players:** your roster with age group, position, the date they joined, parent contact (tap to call), and notes. Players who leave can be archived: they drop off the roster and registers, and their history is kept.
- **Group sessions:** plan a session from your drill library, see the total time and kit list, and take the register on the pitch with one tap per player. Once the session has started, **Rate players** steps through everyone who came, one per screen (Save & next or Skip), and ends with a summary where you can undo any rating you just made.
- **1-1 sessions:** a weekly calendar of bookings, with paid/unpaid tracking, weekly totals, and a list of everyone who still owes you. Each booking records the responsible adult (the parent contact by default) and drop-off / collection notes. A booking that overlaps another needs a "Book anyway" confirmation. Cancelled paid sessions are listed under **Refunds due** until you mark them refunded.
- **Progress** (from a player's page): rate players 1–5 on dribbling, passing, first touch, shooting, defending, and fitness, then see their trend over time. Each rating records only the skills you observed that session; the last score is shown as a hint, and a short rubric explains 1, 3 and 5. You see the change since the last rating and since the first, and which session a rating was made at.
- **Drill library:** drills with duration, equipment, coaching points, and suitable age groups.
- **Backup:** export everything to a JSON file, optionally encrypted with a passphrase, and import it on another device. An import can be undone.
- **Works offline:** you can install it to your home screen.

## Running it

The app has to be served over HTTP. Opening `index.html` directly won't work.

```bash
npm start                    # serves on http://localhost:8080 (uses npx serve)
# or
python -m http.server 8080
```

To use it on your phone, open the hosted version (see **Deploying** below) and choose **Add to Home Screen**.

To try it with sample data, open **Settings → Load demo data**.

## Tests

```bash
npm install                  # once: installs Playwright, the only dev dependency
npm run test:e2e:install     # once: downloads the test browsers (Chromium + WebKit)
npm test                     # unit tests in Node (no browser needed)
npm run test:e2e             # browser tests: Android phone, desktop and iPhone (WebKit)
npm run test:all             # both
npm run test:quick           # lint + unit + desktop browser tests (fast check while working)
```

The browser tests run on Chromium (Android phone and desktop layouts) and WebKit (the Safari engine, iPhone layout). To use your installed Chrome for the Chromium runs instead of the downloaded one, run `PW_CHANNEL=chrome npm run test:e2e`.

The tests start their own small web server on port 4199 (set `PW_PORT` to use another). If another program is already using that port, the run stops with a message saying so: leave that program alone and pick another port, e.g. `PW_PORT=4200 npm run test:e2e`.

They cover the full coach workflow (including backup and restore), encrypted backups and undoing an import, offline loading, two open tabs, keyboard-only use of the register, archiving and refunds, booking clashes and safeguarding fields, ratings, the privacy settings, and age-group rules. You can also open `/tests/index.html` in the browser while the app is served, to run the unit tests there.

GitHub Actions runs lint (`npm run lint`: ESLint + Prettier) and both test suites on every push and pull request. `main` is protected: changes go in through a pull request, which can only be merged once the tests pass. Dependabot opens weekly update PRs.

## Deploying

Every merge to `main` that passes the tests is published to GitHub Pages by `.github/workflows/ci.yml`. After deploying, the workflow checks that the live site really serves the new version and fails if it doesn't. Only the app files are published (`index.html`, `manifest.webmanifest`, `sw.js`, `css/`, `js/`, `assets/`).

One-time setup: in the GitHub repo, go to **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**. The app is then at `https://<user>.github.io/academy-coach/`. GitHub Pages on a private repository needs a paid GitHub plan.

Updates reach installed phones all at once. The deploy stamps the commit into `CACHE_VERSION` in `sw.js` and `APP_VERSION` in `js/version.js` (`scripts/stamp-version.mjs`), so there's no version to bump by hand; leave both as `'dev'` in the repo. **Settings → About** shows which version a phone is running. If you add or rename an app file, add it to `ASSETS` in `sw.js` (a test checks this).

## Your data

Everything is saved in this browser's local storage on this device. There is no account, server, analytics or tracking. Clearing browser data deletes it. **Settings → Your data** lists what is stored, where, and how to delete it.

The data holds children's names and parents' contact details, so treat it carefully:

- **Back up regularly.** **Export backup** makes a plain JSON file that anyone with the file can read. **Export encrypted…** asks for a passphrase (at least 8 characters) and encrypts the file with AES-GCM. Use that before emailing a backup or storing it in the cloud. If you forget the passphrase, nobody can open the file.
- **Importing** a backup replaces everything on the device. First the app shows when the backup was exported next to your latest change, and warns if the backup is older. It also keeps your current data as an undo copy: **Settings → Undo last import** puts it back.
- **Old players:** archived players can be deleted in bulk once they've been archived for 6, 12 or 24 months (Settings → Your data). Players who still have a refund due are kept.
- **Delete all data** removes everything, including the undo copy.
- Don't store medical or other sensitive details in notes.

On a phone or tablet, **Export backup** opens the share sheet. Choose **Save to Files** (iPhone/iPad) or a cloud drive, or email the file to yourself. On a computer it downloads normally.

### iPhone and iPad: home-screen app

- **Separate data:** if you added Academy Coach to your home screen, that app has its own storage, separate from Safari. Players you entered in a Safari tab don't appear in the home-screen app, or the other way round. To move data across, export from one and import into the other.
- **Downloads don't work there:** iOS ignores file downloads inside home-screen apps, which is why export uses the share sheet. Choose **Save to Files** so the backup isn't lost.
- **Import:** **Settings → Import backup** opens the Files picker. Choose the backup `.json` you saved. For an encrypted backup (`.encrypted.json`) you'll be asked for its passphrase.

See [CLAUDE.md](CLAUDE.md) for the architecture and code conventions.
