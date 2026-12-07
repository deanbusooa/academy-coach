# Rate players from a session, and navigation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rate everyone who came to a session in one quick run (one sheet, one player per screen, a summary with Undo), drop the Progress tab, and make Back always return where the coach came from, named after that page.

**Architecture:**
- The rating form's insides become a reusable panel (`views/rating-panel.js`) used by `openRatingForm` and by the new run (`views/rating-run.js`).
- Rules are pure functions in models (unit-tested); saves go through the existing `actions.saveRatingChange`.
- Navigation stamps each new history entry with `from: { hash, label }` (router), and `backLink` follows it, or falls back to the logical parent.

**Tech Stack:** vanilla JS ES modules, localStorage store, node unit tests, Playwright (desktop for flows, `@device` for Back/swipe and layout; fixed "now" Wed 25 Nov 2026 12:00).

**Spec:** `docs/superpowers/specs/2026-12-07-session-rating-run-and-navigation-design.md`

## Global Constraints

- **Copy (exact):**
  - "Rate players (N)";
  - "Mark who came (Present or Late) to rate them.";
  - the counter "3 of 9", and the announcement "Player 3 of 9, {name}";
  - "Skip" (footer far left), "Save & next" (far right), "Save & finish" on the last player;
  - the sheet title "Rate players · {session label}";
  - the summary heading "7 rated · 1 updated · 2 skipped" (only non-zero parts, in this order: rated, updated, unchanged, skipped, not reached, not available);
  - the Back toast "5 rated, 1 skipped · View summary" (same parts joined with ", "; the action is "View summary");
  - outcome words: rated, updated, unchanged, skipped, not reached, not available, undone;
  - the summary row buttons "Undo" and "Rate {name}", and "Done";
  - the Undo failure "Changed since, not undone";
  - the History line "Rated at {session label}".
- **Session label:** `session.title || \`${session.ageGroup} training\``.
- **Back labels:**
  - Players → "Players"; a player page → the player's name; progress → "{name}'s progress";
  - Sessions → "Sessions"; a session page → the session label;
  - 1-1s → "1-1s"; Drills → "Drills"; Settings → "Settings".
- **Draft key in the run:** `rating-run:{sessionId}:{playerId}:{date}`.
- **Stored field:** `ratings.sessionId` (string, `''` when none). No migration. It's mentioned in Settings → Your data.
- **Conventions:**
  - R23, R25 drafts, R30 field errors, 44px targets, AA contrast, reflow at 320px, CSP;
  - "Where a test goes": rules in unit tests, flows on desktop, `@device` only for Back/swipe and layout;
  - new files go in `sw.js` ASSETS.
- **Workflow:** `npm run test:quick` after each task; `npm run test:all` before the PR; one commit per task.

## Review Focus

1. **A player marked Present but since archived:** not in the run (Task 2 unit test, `playersToRate`).
2. **A session today with a start time still in the future:** no "Rate players" button yet (Task 2 unit test, `sessionStarted`; Task 4 e2e).
3. **Undo in the summary after the rating was changed elsewhere:** the row says "Changed since, not undone" and nothing changes (Task 4 e2e).
4. **A reload on a player page reached from a session:** Back falls back to "‹ Players" (Task 3, `@device` e2e).
5. **A sheet open while the page re-renders:** the in-app "‹ {name}" stays the page it came from (Task 3 e2e).

---

### Task 1: Rating panel (refactor only)

**Files:** Create `js/views/rating-panel.js`; Modify `js/views/progress.js`, `sw.js` (ASSETS).

**Interfaces — Produces:**

```
createRatingPanel({ playerId, date, fixedDate = false, rating = null, draft = null, idPrefix = 'rating' })
  → { el, footerNeeds, state, update(), validate() → { ok, focus() }, changes() → string[],
      joinedChange() → date|null, existing() → rating|null, toRecord() → normalized rating,
      isDirty(), snapshot(), setPlayer({ playerId, date, rating, draft }), focusTitle(), destroy() }
```

The panel holds everything inside today's form body: the date (an input, or plain text when `fixedDate`), the mode label, the Joined note and button, the banner, the hints, the score grid, the rubric, the notes and the field errors. The sheet chrome stays in `openRatingForm`: the title, the footer, Delete, Save, draft keeping and the deleted-record refusal.

- [ ] **Step 1:** Run the gate before the change: `npx playwright test tests/e2e/rating-form.spec.js tests/e2e/ratings.spec.js tests/e2e/field-errors.spec.js tests/e2e/multi-tab-forms.spec.js tests/e2e/discard-changes.spec.js tests/e2e/back-button.spec.js` and `npm test`. Expected: all pass. Record the counts.
- [ ] **Step 2:** Move the code into `createRatingPanel`. `openRatingForm` keeps its exported signature and behaviour.
- [ ] **Step 3:** Run the same gate. Expected: the **same counts pass, with no test file changed** (`git diff --stat tests` is empty). Run `npm run test:quick`; it exits 0.
- [ ] **Step 4:** Commit "Rating form: insides become a reusable panel (no behaviour change)".

### Task 2: Pure rules for the run and Back

**Files:** Modify `js/models/sessions.js`, `js/models/ratings.js`, `js/router.js`; Test `tests/tests.js`.

**Interfaces — Produces:**
- `sessionStarted(session, { today, now }) → boolean`: `now` is `'HH:MM'`; a session with no time counts as `'00:00'`.
- `playersToRate(session, players) → player[]`.
- `normalizeRating(...)` now returns `sessionId` (`''` default).
- `runSummary(results, sep = ' · ') → string`. `results` is `[{ playerId, name, outcome }]`, and the outcome is one of the outcome words.
- `backTarget(state, fallback) → { hash, label, viaHistory: boolean }`, where `fallback` is `{ hash, label }`.

- [ ] **Step 1: Failing unit tests**
  - **`sessionStarted`**, with `today '2026-11-25'` and `now '12:00'`:
    - 24 Nov 18:00 → true;
    - 25 Nov 11:59 → true; 25 Nov 12:00 → true; 25 Nov 12:01 → false;
    - 25 Nov with no time → true;
    - 26 Nov → false.
  - **`playersToRate`:** with marks `{a:'present', b:'late', c:'absent', g:'present' (guest, other age group), x:'present' (archived)}` and an unmarked roster player `d` → names of a, b, g in `sortPlayers` order; no c, d or x.
  - **`normalizeRating`:** `{ sessionId: 's1' }` → `'s1'`; missing or non-string → `''`.
  - **`runSummary`:**
    - `[rated, rated, updated, skipped, skipped]` → `'2 rated · 1 updated · 2 skipped'`;
    - with `sep ', '` → `'2 rated, 1 updated, 2 skipped'`;
    - `[]` → `''`;
    - an `'undone'` outcome isn't counted.
  - **`backTarget`:**
    - `({ from: { hash: '#/sessions/s1', label: 'U9 training' } }, fb)` → `{ hash: '#/sessions/s1', label: 'U9 training', viaHistory: true }`;
    - `(null, fb)` → `{ ...fb, viaHistory: false }`;
    - `({ acModal: 1 }, fb)` → fallback.
- [ ] **Step 2:** `npm test` shows them failing.
- [ ] **Step 3:** Implement in the named files (`backTarget` in `router.js`, exported).
- [ ] **Step 4:** `npm test` passes; `npm run test:quick` exits 0.
- [ ] **Step 5:** Commit "Rules: session started, players to rate, rating sessionId, run summary, Back target".

### Task 3: Navigation — five tabs, redirects, Back follows where you came from

**Files:** Modify `js/app.js` (NAV, routes), `js/router.js` (the stamp, the `#/progress` redirect), `js/utils/dom.js` (`setTitle(text, { backLabel })`), `js/views/shared.js` (`backLink`), `js/ui/modal.js` (push keeps `from`), and the views' `setTitle`/`backLink` calls. Remove `renderPicker` from `progress.js`. Tests: `tests/e2e/navigation.spec.js` (desktop), plus a `@device` block in it. Update specs that open the Progress tab or `#/progress`: stale-filter's Progress test is removed (that list is gone), and reflow, contrast, tap-targets, csp and button-labels page lists drop `/progress`.

**Interfaces — Consumes:** `backTarget` (Task 2). **Produces:** `backLink(fallbackHash, fallbackLabel)` (same signature) and `setTitle(text, { backLabel } = {})`.

- [ ] **Step 1: Failing e2e tests** (`navigation.spec.js`):
  - **The tab bar** has exactly Players, Sessions, 1-1s, Drills, Settings.
  - **Redirects:**
    - `#/progress` ends on `#/players`, and browser Back from there doesn't land on `#/progress`;
    - `#/progress/<leo>` shows Leo's progress with the Players tab current.
  - **Labels after real navigation:**
    - Players → Leo → Progress shows "‹ Leo Martins"; clicking it shows Leo's page with "‹ Players";
    - Sessions → a session → (a player link from the register, if present, else skip) shows "‹ {session label}".
  - **A sheet open during a re-render:** on Leo's page reached from Players, open Edit and trigger a store write from another tab. After closing the sheet, the link still reads "‹ Players".
  - **`@device` block:**
    - browser Back (`page.goBack()`) and the in-app link go to the same place (Leo's progress → Leo's page);
    - after `page.reload()` on Leo's page, the link reads "‹ Players" (fallback);
    - an open sheet: one Back closes the sheet, not the page.
- [ ] **Step 2:** They fail on desktop.
- [ ] **Step 3:** Implement as the spec's section 4 says.
  - **Router:** on each `hashchange` whose entry has no `from` and no `acModal`, `replaceState({ ...history.state, from: { hash: prevHash, label: prevBackLabel } })`. `prevBackLabel` is the label `setTitle` recorded for the page being left.
  - **Redirect** `#/progress` with `replaceState` to `#/players`.
  - **`backLink`** uses `backTarget(history.state, fallback)`. When `viaHistory`, a click does `preventDefault()` then `history.back()`.
- [ ] **Step 4:** The navigation spec passes on all projects. Updated specs pass; `npm run test:quick` exits 0.
- [ ] **Step 5:** Commit "Navigation: five tabs, #/progress redirects, Back follows where you came from".

### Task 4: The rating run

**Files:** Create `js/views/rating-run.js` (`openRatingRun(sessionId, { startAt, returnToSummary } = {})`). Modify:
- `js/views/session-detail.js` (the button or the muted line in the register card);
- `js/views/rating-panel.js` (`fixedDate`, `focusTitle`, the heading with the name);
- `js/views/progress.js` (History's "Rated at" line; `openRatingForm` keeps `sessionId` when amending);
- `css/views.css` (counter, footer spacing, summary rows);
- `js/views/settings.js` (Your data: "which session they were made from");
- `sw.js` ASSETS.

Test: `tests/e2e/rating-run.spec.js` (desktop).

**Interfaces — Consumes:** Task 1 panel; Task 2 `sessionStarted`, `playersToRate`, `runSummary`; `actions.saveRatingChange` (returns `{ saved, undo }`); `ui/modal.js` `confirmChanges`. **Produces:** `openRatingRun`, and the in-memory run state `{ sessionId, playerIds, index, results: [{ playerId, name, outcome, undo }] }` used by Task 5.

**Setup for the tests:**
- Demo data. Use the past U9 session with marks, or set marks via storage: 3 present (one guest from U11), 1 late, 1 absent, 1 present but archived.
- One of the present players already has a rating on the session date.
- One present player's Joined date is after the session date.

- [ ] **Step 1: Failing e2e tests**
  - **The button:**
    - On a past session, the register card shows "Rate players (N)", where N is present plus late, not archived.
    - On a session later today, there's no button.
    - With nobody present or late, the line "Mark who came (Present or Late) to rate them." shows.
  - **Stepping through:**
    - "1 of N" shows, and the date shows as text (no date input).
    - The first player's name heading is focused, and the live region reads "Player 1 of N, {name}".
    - Score, then **Save & next**: no dialog; the rating is stored with `sessionId` and date = session date. The counter reads "2 of N", the body is scrolled to the top, and focus is on the new name.
    - **Skip:** nothing is stored.
    - The last player shows "Save & finish".
  - **Footer:** Skip's box is at the far left and Save & next's at the far right, with a gap between them of at least 25% of the footer width (not adjacent).
  - **Already rated on that date:** "Editing {date} rating" with the scores preselected. Changing one, then Save & next: the diff confirm lists the exact lines over the panel. **Cancel:** the same player, scores intact. **Save changes:** moves on.
  - **Joined after the session date:** the note and "Change Joined date to {d}". Choosing it and saving confirms with the Joined line, and both are stored. Or Skip.
  - **Summary:**
    - The heading reads exactly from `runSummary`.
    - The rows show the outcomes; Undo on a rated row removes that rating (the row reads "undone"); Undo on the Joined player restores both.
    - **Undo after an other-tab change** shows "Changed since, not undone".
    - "Rate {name}" on a skipped row reopens the run at that player. Saving returns to the summary with that row now "rated".
    - **Done** closes it.
  - **× mid-run:** with typed scores, "Discard changes?" is asked; after Discard, or with nothing typed, the same sheet shows the summary so far, with "not reached" rows.
  - **History:** the player's progress History shows "Rated at {session label}" for run ratings and nothing for hand-made ones. Amending a run rating in the ordinary form keeps its `sessionId`.
- [ ] **Step 2:** They fail.
- [ ] **Step 3:** Implement.
  - **Panel swap:** the run swaps the panel with `setPlayer`, then calls `focusTitle()` and sets the live region text.
  - **Undo** functions are kept per result.
  - **Archived or deleted players mid-run** are skipped with "not available". **A deleted session** stops the run and shows the summary.
- [ ] **Step 4:** The run spec passes on desktop; `npm run test:quick` exits 0.
- [ ] **Step 5:** Commit "Rate players from a session: one sheet, Save & next / Skip, summary with Undo".

### Task 5: Leaving the run by Back or swipe

**Files:** Modify `js/views/rating-run.js`. Test: `@device` block in `tests/e2e/rating-run.spec.js`.

**Interfaces — Consumes:** the Task 4 run state; `ui/drafts.js`; `toast` with an action.

- [ ] **Step 1: Failing `@device` tests:**
  - After saving 2 players and skipping 1, **Back** (`history.back()`) closes the run (no dialog) and shows the toast "2 rated, 1 skipped" with **View summary**. Clicking it opens the summary sheet with those rows.
  - With typed scores for the current player, Back also shows "Draft kept · Resume". **Resume** reopens the run at that player with the scores pressed, and the counter and earlier results intact. Saving there continues.
  - Undo in the summary opened via View summary works.
- [ ] **Step 2:** They fail.
- [ ] **Step 3:** Implement `onBackDismiss` for the run: set the draft under the run key, and show the two toasts. The run state stays in memory until the summary sheet closes or a new run starts.
- [ ] **Step 4:** They pass on all projects; `npm run test:quick` exits 0.
- [ ] **Step 5:** Commit "Rate players: Back mid-run keeps a draft and offers the summary".

### Task 6: Layout, accessibility and docs

**Files:**
- Modify `tests/e2e/reflow.spec.js`, `tap-targets.spec.js`, `contrast.spec.js` and `button-labels.spec.js`, adding the run sheet (a player screen and the summary);
- Modify `CLAUDE.md` and `README.md`;
- Modify the spec's Status.

- [ ] **Step 1:** Add the run sheet's player screen and summary to the reflow (320/375), tap-target (phone), contrast (light and dark) and button-label lists. Run them and fix any CSS cause found (no `overflow-x: hidden`).
- [ ] **Step 2:** Update the docs.
  - **CLAUDE.md:**
    - architecture rows for `rating-panel.js` and `rating-run.js`;
    - the run summary in the progress row;
    - `sessionId` in the data model;
    - navigation (five tabs, the `from` stamp, `setTitle` back labels, the `backLink` fallback);
    - the testing checklist line for "Rate players".
  - **README:** the tabs, and "Rate players".
- [ ] **Step 3:** `npm run test:all` exits 0.
- [ ] **Step 4:** Commit "Run sheet in the layout and accessibility checks; docs for rating from a session and the new navigation". Then push, open the PR, and stop.
