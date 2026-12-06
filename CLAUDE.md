# Academy Coach

Browser-only app for a football coach: roster, group sessions + attendance, 1-1 bookings, skill progress, drill library.
Plain HTML/CSS/vanilla JS (ES modules). **No frameworks, no dependencies, no build step, no backend.** Data lives in `localStorage`; JSON export/import is the backup story. Installable PWA that works offline (coaches use it on the pitch, on phones).

## Run & test

- Serve over HTTP (ES modules and the service worker don't work from `file://`):
  `npm start` (= `npx serve -l 8080 .`) or `python -m http.server 8080`, then open http://localhost:8080
- Unit tests: `npm test` (Node, no deps) or open `/tests/index.html` in the browser. Tests use in-memory storage.
  `tests/node-only.js` holds checks that read the source tree (e.g. `sw.js` ASSETS vs files on disk) and only runs under `npm test`.
- Browser tests (Playwright, the only devDependency): `npm run test:e2e`. Specs live in `tests/e2e/*.spec.js`. `desktop` (Chromium) runs every test; `phone` (Pixel 7, Chromium) and `iphone` (iPhone 14, WebKit) run only tests tagged `@device` (see **Where a test goes**). CI uses 4 workers. Run `npm run test:e2e:install` once (Chromium + WebKit; without it every Chromium test fails at launch); `PW_CHANNEL=chrome` swaps in your installed Chrome for the Chromium projects. The tests serve the app on port 4173 (`tests/e2e/serve.mjs`); `PW_PORT` overrides it. The tests never reuse a server already on that port (`reuseExistingServer: false`), so a busy port makes the run fail before any test ("…is already used"), with `failedTests: []` in `test-results/.last-run.json`. The service worker is blocked by default; the offline test opts in with `test.use({ serviceWorkers: 'allow' })`.
- **Tests run at a fixed "now"** (Wednesday 25 Nov 2026, 12:00 local), so none depends on the real date, weekday or time: unit tests via `tests/fixed-clock.js` (imported first by `tests/tests.js`; each reading moves on 1 ms), browser tests via `tests/e2e/fixtures.js` (Playwright clock installed on every context; time runs on from there). Specs import `{ test, expect }` from `./fixtures.js`, never `@playwright/test` (`tests/node-only.js` checks). Try other moments with `TEST_NOW=2026-12-31T23:30 npm test` / `PW_NOW=… npm run test:e2e`; build dates in tests from the page (`isoDaysFromToday`) or `FIXED_NOW`, never the machine clock.
- Lint: `npm run lint` (ESLint + `prettier --check`), `npm run lint:fix` to fix. Markdown isn't formatted.
- CI (`.github/workflows/ci.yml`): on every push/PR, job **lint-unit** (lint + unit tests) runs alongside the **e2e** matrix (one job per Playwright project: `e2e (desktop)`, `e2e (phone)`, `e2e (iphone)`; browsers cached per Playwright version; each browser/apt install try is capped at 140s with one retry, 5 min per step, because a stuck apt mirror once hung a job for 15 min), then **test**, the required check, which fails unless all of them succeeded. On `main` the **deploy** job (needs **test**) builds `_site`, stamps the version, deploys to Pages, then `scripts/check-live.mjs` fails the run unless the live site serves that build.
- Dependabot (`.github/dependabot.yml`) opens grouped weekly PRs for npm and Actions. How changes get to `main`: see **Workflow** below.
- Settings → "Load demo data" seeds a sample squad. Only offered (and only allowed) when every collection is empty (`store.isEmpty()`).
- **Where a test goes:**
  - **Logic → a unit test** (`tests/tests.js`). That covers anything you can check by calling a function: models, actions, store, date and money rules, end times and clashes, change lines, which ratings count. Checks that only read the source or `index.html` (meta tags, `sw.js` ASSETS, CSS tokens) go in `tests/node-only.js`.
  - **A browser test** (`tests/e2e`) only for real UI behaviour: what the coach sees and taps, wiring a form to its rules, focus, drafts, multi-tab. Keep the rules themselves in unit tests, and let the browser test walk through them once rather than one test per rule.
  - **Tag `@device` only** when the result can differ by screen or browser engine: layout and reflow, safe areas, tap targets, Back/swipe, native date/time/select controls, the share sheet, CSP, contrast, the service worker and offline load, unit-in-browser. A whole file: `test.describe('@device', () => { … })`. One test: `test('…', { tag: '@device' }, …)`. Tagged tests run on phone, desktop and iphone; everything else runs on **desktop only** (`grep: /@device/` on the phone and iphone projects in `playwright.config.js`).
  - **Before adding a browser test,** check it doesn't repeat one that already exists (`npx playwright test --list`).

## Workflow

- **Two tiers:**
  - **Small fix / tidy-up:** no brainstorming or plan. Write the failing test first, then the fix.
  - **Feature or tricky bug:** use the full Superpowers process (brainstorm → plan → test-driven implementation → review).
  - If unsure which tier, ask the owner in one line.
- **One branch and one PR per batch**, one commit per item inside it.
- **Local testing:** after each item run `npm run test:quick` (lint + unit + desktop Playwright). Run `npm run test:all` once before opening the PR.
- **After opening a PR: stop.** Don't watch CI and don't merge (not even `gh pr merge`). The owner reviews and merges on GitHub; GitHub notifies them of the result.
- **Always:** test first; CI must be green to merge; no direct pushes to `main` (it's protected: required checks must pass and changes land only through a PR, admins included).

## Architecture

```
index.html ─▶ js/app.js ─▶ router.js ─▶ views/*.js ─▶ models/*.js   (pure logic)
                                          │          └▶ actions.js  (multi-collection writes)
                                          └────────────▶ store.js   (only module touching localStorage)
```

| Path | Role |
|---|---|
| `js/store.js` | Single state object under key `academyCoach.v1`. `getAll/get/upsert/remove/removeWhere/batch/updateSettings/subscribe/snapshot/replaceAll`. Every write persists, then notifies subscribers. Has `schemaVersion` + `migrate()`. Also keeps the "undo import" copy under `academyCoach.v1.undo-import` (`saveUndoCopy`/`getUndoCopyInfo`/`restoreUndoCopy`/`discardUndoCopy`); `resetAll` removes it and any `.corrupt-*` copies. The copy is dropped on load once older than `UNDO_MAX_AGE_DAYS` (7), and `actions.deletePlayer` clears it (it would still hold the deleted player). On load/import, `normalizeState()` runs every record through its model's `normalizeX()` (keeping `id`/`createdAt`/`updatedAt`), so views can trust record shapes. Store imports only the pure normalisers from models; models never import the store. |
| `js/router.js` | Hash router. Routes `{ path: '/x/:id', view, section }`. Calls `view.render(container, params, query)`. `href(path, query)` builds links. |
| `js/app.js` | Route table, nav, `store.subscribe(() => router.refresh())`, SW registration. |
| `js/models/*.js` | **Pure** domain functions: `normalizeX`, `validateX` (returns `{field: message}`), filters, derived stats. No DOM, no store. |
| `js/actions.js` | Writes with rules or cascades: delete player (refused while refunds are due), archive (cancels upcoming 1-1s), cancel booking, save rating (one per player per date; `saveRatingChange({ rating, joinedOn })` also moves the Joined date in the same save and returns `{ saved, undo }`, with an all-or-nothing Undo that puts records back exactly via `store.restore`), `deleteRatingsOn(playerId, date)` (every rating on that date), bulk-delete long-archived players, delete drill, rename age group. |
| `js/backup.js` | `validateBackup` (pure); optional encryption (`encryptBackup`/`decryptBackup`: AES-GCM-256, PBKDF2-SHA256 600k iterations, JSON wrapper with `encrypted: true`; on read, iterations must be 100k–5M and salt/IV exactly 16/12 bytes, else the "format" error); `prepareBackup` (build/encrypt ahead of the save tap) + `exportBackup` (share sheet on touch devices, else download; injectable deps); `latestChangeAt`/`compareBackupAge` for the import warning; `readBackupFile`. |
| `js/views/progress.js` | The rating form is always about the selected date: a rated date is edited (its scores chosen, "Editing <date> rating", Delete shown), any other date gets a new rating ("New rating"). Dates run from Joined (`players.joinedDate`) to today: future refused; a new rating before Joined is refused unless the coach uses "Change Joined date to <date>" (applied on save, confirmed), while an existing rating there can still be amended. Changing the date before touching anything loads that date; after touching, the typed scores stay with a "<date> is already rated" banner. Hints come from before the selected date (`scoresBefore`), with their dates. A new rating saves with Undo; amending or moving Joined confirms with `ratingChanges` lines. The trend chart's skill filter is chips like the age-group filters ("All" + one per skill, with colour and marker). `toggleChartSkill` (models/ratings.js) holds the rules: from All a skill shows only that skill, more skills add, a chosen one is removed, the last one removed (or All) returns to All, so the chart is never empty. The choice (`ui.skills`) survives re-renders and resets on leaving the page (`hashchange`). |
| `js/ui/` | `form.js` (config-driven forms + `openFormModal`, whose Save/Delete buttons default to "Save/Delete <recordLabel>"; `setFieldError(control, messageEl, message)` for errors by a field, with `aria-invalid`/`aria-describedby`; `leftAction` for the footer's left button, `warn(record)` for confirm-to-save warnings such as booking clashes), `modal.js` (bottom sheet / dialog + `confirmDialog`, `cancelLabel: null` for one-button notices, and `confirmChanges` for a confirm listing change lines: the save rule), `undo.js` (`toastWithUndo(message, undo)`: a toast with Undo, the save rule), `toast.js` (optional `icon`, optional `action` button), `drafts.js` (in-memory form drafts kept when Back closes a form), `chart.js` (SVG line chart), `icons.js`. |
| `js/views/` | One module per screen. `shared.js` holds common bits (page head, chips, search, FAB, empty state). |
| `js/utils/` | `dom.js` (`h()`, `add()`, `setTitle`), `date.js`, `format.js`. |
| `js/version.js` | `APP_VERSION` ('dev' locally, the commit SHA when deployed), shown in Settings → About. |
| `css/` | `base.css` (tokens + layout), `components.css` (reusable), `views.css` (screen-specific). |
| `sw.js` | Precaches the app shell at install. Deployed: serves the shell only from that versioned cache (atomic updates; version = commit SHA, stamped by CI). `'dev'`: network-first with cache fallback. |

### Data model (collections in the store)

```
players   { id, name, ageGroup, position, parentName, parentPhone, parentEmail, notes, archived, archivedAt, joinedOn }
          // archivedAt: set by archivePlayer, cleared on restore; drives "delete archived older than N months".
          // joinedOn: ISO date attendance counts from (falls back to the createdAt local day).
          // archived: hidden from roster/registers/pickers (activePlayers, filterPlayers, sessionRoster), history kept.
          // Archive is the normal "remove" and cancels (never deletes) upcoming 1-1s (actions.archivePlayer);
          // permanent delete is only offered on an archived player's page.
drills    { id, name, durationMin, equipment[], coachingPoints[], ageGroups[] (empty = all), notes }
sessions  { id, date, time, ageGroup, location, title, drillIds[] (ordered), attendance{ playerId: 'present'|'late'|'absent' }, notes }
bookings  { id, playerId, date, startTime, durationMin, focusArea, price, paid, location, notes,
            responsibleAdult, handover, status, refundDue, refundedAt, cancelledAt }
          // responsibleAdult defaults to the parent contact (defaultResponsibleAdult); handover = drop-off/collection notes.
          // Edit form: removalAction() → 'cancel' (paid, not started), 'delete-mistake' (paid, started/past), 'delete' (unpaid).
          // Overlaps are allowed but need "Book anyway" (clashWarning via openFormModal's warn hook).
          // status 'booked' | 'cancelled'. Cancelled (e.g. by archiving the player) stays on record but the model's
          // calendar/totals/owed/clash helpers skip it. refundDue = cancelled while paid; markRefunded() settles it.
ratings   { id, playerId, date, scores{ dribbling, passing, firstTouch, shooting, defending, fitness: 1..5 (each optional) }, notes }
          // One per player per date (actions.saveRating replaces). scores holds ONLY skills observed that time:
          // never pre-fill a new rating from earlier scores (show them as hints). RUBRIC explains 1/3/5.
settings  { ageGroups[], currency, defaultPrice, defaultDuration }
meta      { lastExportAt, createdAt }
```
All records also get `createdAt`/`updatedAt` from `store.upsert`. IDs come from `crypto.randomUUID()`.

### Render cycle

Any store write re-renders the **whole current view** (scroll position kept). So:
- View-local UI state (search text, filters, tabs) lives in a module-level `ui` object, never in the DOM.
- Typing in a search box must not write to the store. Re-render only the list part (see `views/players.js`).
- Modals live outside `#view`, so they survive re-renders. Read fresh data with `store.get()` inside handlers rather than closing over stale records.
- **Keyboard focus survives re-renders** only for elements with `data-focus-key` (unique per page, stable across renders, e.g. `att-<playerId>`). The router wraps every render in `keepFocus()`. For in-view re-renders use `rerenderView(container, render)` from `views/shared.js`, or `keepFocus(el, fn)` for a partial one. Give any new control that triggers a re-render a focus key.
- **Other tabs:** the store listens for `storage` events and reloads + notifies, so another tab's write re-renders this one. Don't cache store data across renders. If another tab saves data from a **newer** schema, this tab can't read it: the store goes read-only (`isBlocked()`, every write refused without touching storage) and `app.js` shows "Updated in another tab — reload to continue" with a Reload button (review R21).
- **Edit forms** pass `current: () => store.get(…)` to `openFormModal`. Saving writes only the fields edited in the form onto the record as stored *now*, so a change made meanwhile (archived in another tab, a field edited elsewhere) isn't undone by the form's older copy. Drafts hold only edited fields for the same reason (review R23). If `current()` returns nothing, the record was permanently deleted meanwhile: the save is refused with "This <`recordLabel`> was deleted on another tab — your changes weren't saved", the form closes and its draft is dropped (opening or resuming it does the same). Pass `recordLabel` ('player', 'drill', 'session', '1-1 booking'). If a field is edited in a different shape from how it is stored, pass `toFormValues(record)` (the drill form: equipment/coaching points arrays → one line per item); it is applied to `values` and every `current()` read, so the form starts from, compares with, drafts onto and saves over the form shape. Without it the stored array reaches the textarea as run-together text ("BibsPop-up goalsBalls"). The rating form (`openRatingForm`, built without `openFormModal`) does the same via `refuseDeletedRecord` when its player or rating is gone.
- Writes return `null`/`false` if saving failed (state rolled back, toast shown by the `store.onSaveError` handler in `app.js`). Check the result before navigating or showing a success toast. `openFormModal`'s `onSave` returns `false` to keep the sheet open.

## UI conventions

- **Pages and sheets scroll vertically only** (WCAG 1.4.10 Reflow): at 320 CSS px nothing may scroll sideways. Fix overflow where it starts, **never with `overflow-x: hidden`**:
  - Long words, emails and URLs break: `body` sets `overflow-wrap: anywhere` (`.btn` and the nav opt out with `normal`; their labels are short).
  - Flex/grid children holding text can shrink: `min-width: 0` (`.grow`, inputs). No fixed widths wider than 320px.
  - Chip rows wrap (`.chips`). Badges wrap within `max-width: 100%`; in list rows a badge (or `.badge-stack`) takes at most 30%.
  - Rows with several icon buttons: `.list-item.has-actions` with the buttons in one `.row-actions`, so they move to a second line together when the title needs the room.
  - Paired fields (date + time) sit side by side only from 560px (`.form-row.cols-2`/`.cols-3`); below that they stack.
  - Don't fit by squeezing: a truncated title keeps a readable width, and the brand never breaks.
  - Top bar: below **360px** the brand shows only the logo mark (its link keeps the "Academy Coach home" label); from 360px the wordmark appears. The page title shrinks with an ellipsis (`min-width: 0`), so a different font (CI's Linux fonts, other phones) can't push it out. `reflow.spec.js` checks this with an extra-wide letter-spacing.
- **The only sideways scroller is a deliberate swipe strip**, marked `data-swipe-strip` (the filter chips from `filterChips()`). It scrolls inside itself, never widens the page, and shows it: thin scrollbar and an edge fade; a long chip wraps inside it.
- `tests/e2e/reflow.spec.js` seeds long names, emails and words, opens every page and sheet at 320 and 375px on all three projects, and fails on any sideways scroll, unmarked scroller or squeezed title. Add new screens and sheets to it.
- **Native date/time inputs** (iOS gives them a wide built-in minimum, which made forms pan sideways): every `input[type=date|time|datetime-local|month]` is `appearance: none; -webkit-appearance: none; display: block; width: 100%; min-width: 0; box-sizing: border-box`, and form grid/flex children (`.form`, `.form-row > *`, `.field`) have `min-width: 0`. Keep it that way for any new date/time field.
- **Safe areas, all four sides, portrait and landscape** (`viewport-fit=cover` is set): use the tokens `--safe-top/right/bottom/left` (`env(safe-area-inset-*, 0px)`), never `env()` directly, and pad with `max(<normal padding>, var(--safe-*))`. Applied to the top bar, bottom tabs, the side rail (which grows by the left inset; in landscape the notch is on the left), page content, bottom sheets (rows and buttons) and centred dialogs (backdrop padding), toasts (centred between the insets) and the blocked banner. Anything new that is fixed to an edge needs the same.
- **Nothing under the + button**: `fab()` (views/shared.js) also adds an empty `.fab-spacer` at the end of the page, so the last row and its badge scroll clear of the +, the tabs and the home indicator. Append it last. (Not `:has()`: it needs iOS 15.4+ and didn't apply in CI's WebKit.)
- **No mid-word breaks in labels**: UI labels (`.stat .label`, `.field > .label`, `.section-label`, `.kv dt`) use `overflow-wrap: normal`; give them room instead (stat cards are at least 9.5rem, two per row on phones). `overflow-wrap: anywhere` is for user data.
- **Fixed choices and durations use a native `<select>`** (iOS shows it as a scroll wheel), never a custom picker component. Minutes pickers use `minuteOptions(list, value)` from `views/shared.js` (1-1: `BOOKING_LENGTHS`, drills: `DRILL_MINUTES`) with `numeric: true` on the field; a stored value that isn't in the list is offered as "<n> min (current)", so editing never changes it.
- **Real-iPhone check for native controls**: Playwright's WebKit isn't iOS Safari. Date/time inputs, pickers, safe areas and the system font can only be fully checked on a real iPhone, in portrait and landscape. `tests/e2e/iphone-layout.spec.js` pins the CSS that fixes them, fakes the insets through the `--safe-*` tokens, and widens the font to catch mid-word breaks.
- **Tap targets at least 44×44 CSS px** (`--tap`): buttons, links, chips, toggles, score buttons and icon buttons. A smaller visual (a chip, an icon) gets padding or a larger hit area, never a smaller target: the shared rule at the end of `components.css` gives `.chip`, `.btn-sm`, `.segmented button` and `.brand` an invisible centred `::after` of at least `--tap` (add a new small control to that list). Neighbouring small targets keep 8px apart. `tap-targets.spec.js` measures every control (phone).
- **Form text at least 16px** (`font-size: 16px` on inputs, selects and textareas): smaller text makes iOS zoom the page on focus.
- **WCAG AA contrast, in light and dark themes**: 4.5:1 for normal text, 3:1 for large text (≥ 24px, or ≥ 18.7px bold) and for control borders, focus rings and icons that carry meaning. Check new token pairs (text on surface, muted text, badges, white text on fills, the top bar's translucent text) in both themes. Text on a green fill uses `--c-on-pitch` (white in light, dark on the bright dark-mode green), on a red fill `--c-on-bad`; green text uses `--c-pitch-ink`; field outlines `--c-field-border`. The `contrast` test in `node-only.js` lists every token pair (add new ones there) and `contrast.spec.js` measures rendered text in both themes.
- **Status is never shown by colour alone**: paid/unpaid, present/late/absent, refund due, errors and the active tab also say it in text, an icon or `aria-pressed`/`aria-current`, so colour-blind coaches and screen readers get it too. Chart series also differ by marker shape (`SKILLS[].marker`, drawn by `ui/chart.js`, shown on the skill chips via `markerIcon`).
- **The right mobile keyboard**: `type="tel"` + `inputmode="tel"` for phones, `type="email"` + `inputmode="email"` for emails, `inputmode="decimal"` for money, `inputmode="numeric"` for whole numbers, and `autocomplete` where it helps. Fixed choices are a native `<select>`, not typing.
- **Errors appear next to the field they're about** (the form's inline `{ field: message }`, which is focused and scrolled into view), not only in a toast or at the bottom of the sheet. A toast is for results ("Saved"), not for "fix this field".
- **Buttons say what they do**: a verb and its object ("Save rating", "Delete drill", "Archive & cancel 2 1-1s", "Mark rest present"), not "OK"/"Yes". Icon-only buttons have an `aria-label` saying the same. Where the visible text stays short ("Edit"), the `aria-label` adds the item and **contains the visible text** ("Edit player Leo Martins"; WCAG 2.5.3, so voice control works). Destructive buttons name what will be lost. `button-labels.spec.js` fails on a bare name or a name that hides the visible text.

## Conventions

- **ES modules, named exports, kebab-case filenames.** Views export `render(container, params, query)`.
- **Content-Security-Policy** (meta tag in `index.html`): only the app's own files load or run. No inline `<script>`, `on*=` attributes, `eval`/`new Function`, or `style="…"` attributes; set styles through `h()`'s `style` object (CSSOM is allowed). Anything from another origin (fonts, CDNs, APIs) needs the policy changed on purpose. `tests/e2e/csp.spec.js` walks every screen and fails on any violation; add new screens to it.
- **No `innerHTML` with user data.** Build DOM with `h(tag, props, ...children)`. Strings become text nodes. (Exception: static SVG paths in `ui/icons.js`.)
- Native `el.append(x)` / `replaceChildren(x)` turn `null` into the text "null" and arrays into "[object …]". Use `add(el, ...)` from `dom.js` when a child can be null, and spread arrays: `replaceChildren(...list)`.
- **Dates:** store ISO `YYYY-MM-DD` strings and `HH:MM` times. Parse with `date.parseISO` (local), never `new Date('YYYY-MM-DD')` (UTC, so the day shifts). Weeks start Monday.
- **Money:** stored as numbers; display only via `formatMoney(amount, settings.currency)`.
- **Validation:** `normalizeX()` then `validateX()` in the model. Forms show the returned `{field: message}` inline.
- **Cross-collection changes** go in `actions.js`, wrapped in `store.batch()` (one save, one re-render). Anything that must only happen once the batch has saved (e.g. removing the undo-import copy after a delete) goes in `batch(fn, { afterSave })`, never inside `fn`.
- **CSS:** mobile-first; breakpoints 560/640/768/1024px. Use tokens from `base.css` (`--c-*`, `--s-*`, `--r-*`), with no hard-coded colours in components. Dark mode is automatic via `prefers-color-scheme` and the tokens. Tap targets ≥ 44px (`--tap`). Inputs use 16px font (prevents iOS zoom).
- Inline custom properties must go through `h(..., { style: { '--dot': c } })`. `h()` uses `setProperty` for `--*` keys, because plain assignment silently drops them.
- Accessibility: buttons for actions and links for navigation; `aria-pressed` on toggles; `aria-label` on icon-only buttons. Open dialogs through `ui/modal.js` (it sets `inert` on everything behind the top dialog and returns focus to the opener).
- **Modals and the Back button:** each open modal pushes a same-URL history entry (`{ acModal: depth }`), so Back closes the top sheet. Closing a modal any other way steps back over its entry, and `onClose` (so `confirmDialog`'s answer) waits for that, so it's safe to navigate after awaiting a confirm. Navigating while a form is open (e.g. inside `onSave`) just closes it.
- **Unsaved changes:** forms pass `isDirty`. X, Cancel, Escape and backdrop taps go through `requestClose()` and ask "Discard changes?". **Back never asks:** on iOS the swipe-back has finished navigating before `popstate` fires, so a question would only flicker (review R25). Instead Back closes at once and `onBackDismiss` keeps the values as an in-memory draft (`ui/drafts.js`, never written to storage), with a "Draft kept / Resume" toast. Reopening the same form restores the draft; Save, Discard or closing it unchanged clears it. Give every `openFormModal` a `draftKey` like `player:<id|new>` (and `reopen` if the view adds behaviour after opening, as `openBookingForm` does). Don't remove the global `:focus-visible` ring. Animations must be decorative: `prefers-reduced-motion` switches them off.
- Stored data is unencrypted on the device, and in backups unless the coach chooses an encrypted one. Don't add fields or prompts that invite medical or other sensitive data. If you add a stored field, mention it in Settings → Your data (`yourDataCard` in `views/settings.js`).
- Destructive actions confirm first and say what will be lost. Bulk or permanent deletes skip players with refunds due.
- **Save rule (app-wide):**
  - **New records** save at once, with a toast and **Undo** (`toastWithUndo(message, undo)`, `ui/undo.js`).
  - **Deliberate edits** in an Edit form (the coach can see what they're changing) save at once with a toast and **Undo**, and no confirm.
  - **Confirm, listing the changes** (`confirmChanges({ title, intro, changes, confirmLabel, danger })`, `ui/modal.js`) only when a save (a) replaces data the coach isn't looking at (saving onto an already rated date, imports), (b) deletes something, (c) changes other data as a side effect (Joined date → attendance), or (d) applies bulk changes.
  - **Owner's exceptions:** amending an existing **rating** always confirms with the score diff (ratings may be shown to parents), and "Mark rest present" uses Undo rather than a confirm (it only fills empty marks).
  - Undo restores the whole save at once and refuses if anything changed since (see `actions.saveRatingChange`).
  - Forms that don't follow the rule yet are listed in `docs/review-2026-11.md` (R32–R38).

## How to…

- **Add a screen:** create `js/views/foo.js` exporting `render`, add `{ path, view, section }` to `routes` in `app.js` (and to `NAV` if it needs a tab), add the file to `ASSETS` in `sw.js`.
- **Add a stored field:** default it in the model's `normalizeX`; validate in `validateX`; add it to the form config in the view. If old data needs transforming, bump `SCHEMA_VERSION` in `store.js`, add a step in `migrate()`, and add a test.
- **Add/rename any static file:** add it to `ASSETS` in `sw.js` (`tests/node-only.js` fails otherwise). **Never edit `CACHE_VERSION` or `APP_VERSION`**: both stay `'dev'` in the repo and the deploy job stamps the commit SHA into `sw.js` and `js/version.js` (`scripts/stamp-version.mjs`); Settings → About shows it. Deployed builds serve the shell only from the cache `addAll` filled at install (all-or-nothing), so updates are atomic: a new build arrives only with a new version, all files at once. In `'dev'` the shell is network-first (local edits show up; cache is the offline fallback).
- **Add a skill:** append to `SKILLS` in `models/ratings.js` (key, label, colour token) and add a `--c-skill-N` token in both themes.

## Testing checklist (manual, phone-sized viewport)

Load demo data → add a player (validation shows) → plan a session, add drills, reorder → tap attendance tiles → add/toggle-paid a 1-1 booking, check responsible adult, try a clashing time ("Book anyway"), change weeks → rate a player (starts "Not observed") and check the chart → archive a player with a paid upcoming 1-1 and settle the refund → export encrypted, import it (wrong then right passphrase), undo the import → reload (data persists) → go offline and reload (app still loads). On a real iPhone, repeat the forms in landscape (notch on the left): date/time fields and minute pickers open natively and nothing pans sideways or hides under the notch or the +.
