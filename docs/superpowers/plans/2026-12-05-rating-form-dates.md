# Rating form: dates, modes, clear saves — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The rating form only accepts the player's Joined date through today, shows whether it is adding or editing that date's rating, takes hints from before that date, and saves clearly: Undo for new ratings, and a diff confirm for amendments or a Joined-date move, with Undo restoring everything at once.

**Architecture:**
- Pure helpers in `models/players.js` and `models/ratings.js` (unit-tested).
- One all-or-nothing save with a snapshot undo in `actions.js`.
- Two generic UI helpers: `ui/undo.js` `toastWithUndo` and `ui/modal.js` `confirmChanges`.
- `openRatingForm` in `views/progress.js`, reworked to use them.

**Tech Stack:** vanilla JS ES modules, localStorage store, node unit tests (`tests/tests.js`), Playwright (`tests/e2e`, `./fixtures.js` fixed clock: Wed 25 Nov 2026 12:00).

**Spec:** `docs/superpowers/specs/2026-12-05-rating-form-dates-design.md`

## Global Constraints

- Allowed rating dates run from the Joined date to today (local). Future dates are refused with "Pick today or an earlier date".
- Copy (exact):
  - "Before {name}'s Joined date ({d})";
  - "Change Joined date to {d}";
  - "Joined date will change to {d} when you save";
  - "Keep Joined date";
  - "{d} is already rated — saving will update it";
  - "Show {d}'s scores";
  - "New rating";
  - "Editing {d} rating";
  - "Last: {score} · {d}".

  Dates are `formatShortDate`.
- Change lines:
  - "{Skill} {a} → {b}";
  - "{Skill} cleared";
  - "{Skill} set to {b}";
  - "Notes changed" / "Notes added" / "Notes cleared";
  - "Joined date {old} → {new} (attendance will now count from {new})".
- Confirm: title "Save these changes?", button "Save changes".
- Delete confirm: title "Delete {name}'s {d} rating?", intro "This can't be undone.", button "Delete rating" (danger).
- Toasts:
  - "Rated {name} for {d}" or "Updated {name}'s {d} rating", each with an Undo action;
  - "Undone";
  - "Couldn't undo — it was changed since" (error);
  - "No changes";
  - "Rating deleted".
- Undo toast duration: 8000 ms.
- Conventions: no stored-field changes; R23 deleted-record refusal, R25 drafts and R30 field errors stay; new file `js/ui/undo.js` added to `sw.js` ASSETS; 44px targets; AA contrast; buttons say what they do.
- Workflow: `npm run test:quick` after each task; `npm run test:all` before the PR; one commit per task.

## Review Focus

1. **Legacy data with no `joinedOn`:** the range starts at the local day of `createdAt` (Task 1, `joinedDate` fallback test).
2. **Undo after the record changed elsewhere (another tab):** refused with the error toast, nothing restored (Task 2 unit test, Task 3 e2e).
3. **Two ratings on one date (old data):** an amendment diffs against the kept one, the duplicate is removed, and Undo brings it back (Task 2 unit test).
4. **Joined-date choice made, then the date moved after Joined:** the choice is dropped, so the confirm has no Joined line (Task 4 e2e).
5. **Back mid-edit, then Resume:** the draft keeps the date, scores, touched state and Joined choice (Task 5 e2e).

---

### Task 1: Pure date/mode/diff helpers

**Files:**
- Modify: `js/models/players.js`, `js/models/ratings.js`, `js/models/sessions.js` (attendance uses `joinedDate`)
- Test: `tests/tests.js`

**Interfaces — Produces:**
- `joinedDate(player) → 'YYYY-MM-DD'` (`joinedOn`, else `localDateOf(createdAt)`).
- `ratingDateProblem(date, { today, joined }) → 'missing' | 'future' | 'before-joined' | null`.
- `ratingOnDate(ratings, playerId, date) → rating | null` (when there are several, the most recently updated).
- `scoresBefore(ratings, playerId, date) → { [skillKey]: { score, date } }`.
- `ratingChanges(before, after) → string[]` (`before` may be null; `after` has `scores` and `notes`).

- [ ] **Step 1: Failing unit tests**
  - `joinedDate({joinedOn:'2026-11-03'})` → `'2026-11-03'`; `joinedDate({createdAt: <local 2026-11-01 09:00 ISO>})` → `'2026-11-01'`.
  - `ratingDateProblem`, with `today = '2026-11-25'` and `joined = '2026-11-03'`:
    - `''` → `'missing'`;
    - `'2026-11-26'` → `'future'`;
    - `'2026-11-02'` → `'before-joined'`;
    - `'2026-11-03'` and `'2026-11-25'` → `null`.
  - `ratingOnDate` finds the rating on that date for that player only, else `null`.
  - `scoresBefore`, with ratings 20 Nov {dribbling 4, passing 3}, 28 Nov {dribbling 5} and 2 Dec {passing 4}:
    - at 2 Dec → `{dribbling:{score:5,date:'2026-11-28'}, passing:{score:3,date:'2026-11-20'}}`;
    - at 20 Nov → `{}`.
  - `ratingChanges({scores:{defending:5,passing:3},notes:'a'}, {scores:{defending:4,shooting:3},notes:''})` → `['Defending 5 → 4','Passing cleared','Shooting set to 3','Notes cleared']`.
  - Identical inputs → `[]`.
  - `before = null` → set lines plus "Notes added" if there are notes.
- [ ] **Step 2:** `npm test` shows those tests failing.
- [ ] **Step 3:** Implement. `playerAttendance` uses `joinedDate(player)`.
- [ ] **Step 4:** `npm test` passes; `npm run test:quick` exits 0.
- [ ] **Step 5:** Commit "Ratings: pure helpers for date range, mode, hints before a date, change lines".

### Task 2: All-or-nothing save with snapshot undo

**Files:** Modify `js/actions.js`; Test `tests/tests.js`

**Interfaces — Consumes:** Task 1 `ratingOnDate`. **Produces:**
- `saveRatingChange({ rating, joinedOn = null }) → { saved, undo } | null`. `rating` is normalized, with `playerId` and `date`.
- `undo() → boolean`.
- `deleteRating(id) → boolean`.

- [ ] **Step 1: Failing unit tests** (in-memory store):
  - **New rating:** it is saved; `undo()` → `true` and the rating is gone.
  - **Amendment** of the 2 Dec rating (same date, no id): it keeps the existing `id`/`createdAt` and stores the new scores; `undo()` restores the old scores.
  - **Two ratings on 2 Dec (legacy):** after the save only one remains; `undo()` restores both.
  - **`joinedOn: '2026-11-01'`:** the player's `joinedOn` is updated in the same save (one subscriber notification); `undo()` restores the old `joinedOn` **and** the rating together.
  - **Undo after a later change** (upsert the rating again after the save): `undo()` → `false`, nothing changed.
  - **Storage full** (memoryStorage that throws): returns `null`, store unchanged.
  - **`deleteRating(id)`:** the rating is removed and the function returns `true`.
- [ ] **Step 2:** `npm test` shows those tests failing.
- [ ] **Step 3:** Implement.
  - Snapshot the target date's ratings for the player, and the player, before `store.batch`.
  - `undo` checks that each saved record's `updatedAt` still matches. Then, in one batch, it re-upserts the snapshots (or removes the new rating) and restores `joinedOn`.
  - `saveRating` stays (it's used elsewhere); `saveRatingChange` reuses its same-day rule.
- [ ] **Step 4:** `npm test` passes; `npm run test:quick` exits 0.
- [ ] **Step 5:** Commit "Ratings: one save for rating + Joined date, with all-or-nothing Undo".

### Task 3: Generic Undo toast and change-list confirm

**Files:**
- Create: `js/ui/undo.js`.
- Modify: `js/ui/modal.js`, `js/ui/toast.js` (accept `duration` for action toasts if it doesn't already), `sw.js` ASSETS.
- Test: `tests/e2e/save-helpers.spec.js`.

**Interfaces — Produces:**
- `toastWithUndo(message, undo: () => boolean)`.
- `confirmChanges({ title, intro = '', changes: string[], confirmLabel, danger = false }) → Promise<boolean>`. It renders `<ul class="change-list">` with `<li>` per change, and focus starts on Cancel.

- [ ] **Step 1: Failing e2e test.** Import the modules in the page (`await import('/js/ui/undo.js')`) with **non-rating** input:
  - `confirmChanges({title:'Rename?',changes:['5 players','3 sessions'],confirmLabel:'Rename everywhere'})` → the dialog lists exactly those two `li`, Cancel is focused, and it resolves `false` on Cancel and `true` on confirm.
  - `toastWithUndo('Moved', () => true)`: clicking Undo shows "Undone".
  - `toastWithUndo('Moved', () => false)`: clicking Undo shows "Couldn't undo — it was changed since".
- [ ] **Step 2:** `npx playwright test --project=desktop tests/e2e/save-helpers.spec.js` fails.
- [ ] **Step 3:** Implement. `node-only` ASSETS check passes with the new file.
- [ ] **Step 4:** That spec passes on all projects; `npm run test:quick` exits 0.
- [ ] **Step 5:** Commit "UI: generic toastWithUndo and confirmChanges".

### Task 4: Rating form — date range, Joined date, modes, hints

**Files:** Modify `js/views/progress.js` (`openRatingForm`), `css/views.css` (mode pill, banner); Test `tests/e2e/rating-form.spec.js`.

**Interfaces — Consumes:** Task 1 helpers. Form state: `touched` (bool), `joinedChange` (`null | date`).

Test setup (shared by Tasks 4–5; the fixed "today" is Wed 25 Nov 2026): demo data, with Leo's ratings replaced by A 10 Nov {dribbling 4, passing 3}, B 18 Nov {dribbling 5} and C 22 Nov {passing 4, defending 5}, and `joinedOn` 3 Nov.

- [ ] **Step 1: Failing e2e tests:**
  - **Future:** date 26 Nov → save refused, "Pick today or an earlier date" by the field, `aria-invalid`.
  - **Before Joined:** date 1 Nov:
    - the note reads "Before Leo Martins's Joined date (3 Nov)" and the button "Change Joined date to 1 Nov";
    - Save without pressing it is refused with that note as the field error;
    - after pressing, the note reads "Joined date will change to 1 Nov when you save" and "Keep Joined date" reverses it;
    - after pressing, changing the date to 20 Nov drops the choice.
  - **Mode label:**
    - "Rate now" on 25 Nov (unrated) → "New rating", no Delete button;
    - opening the 22 Nov history row → "Editing 22 Nov rating", Passing 4 and Defending 5 pressed, "Delete rating" shown.
  - **Untouched date change:** from 25 Nov to 22 Nov loads C's scores; then to 21 Nov gives a blank form, "New rating".
  - **Touched date change:**
    - press Fitness 3, then change to 22 Nov → Fitness 3 is kept, Passing/Defending are not loaded, and the banner reads "22 Nov is already rated — saving will update it";
    - "Show 22 Nov's scores" loads C and removes the banner.
  - **Hints:** at 22 Nov → Dribbling "Last: 5 · 18 Nov", Passing "Last: 3 · 10 Nov"; at 10 Nov → no hints.
- [ ] **Step 2:** Those tests fail on desktop.
- [ ] **Step 3:** Implement. Date input `max` = today. The mode pill is next to the Date label with `aria-live="polite"`. The banner uses `role="status"`.
- [ ] **Step 4:** They pass on all projects; reflow/tap/contrast/labels specs still pass; `npm run test:quick` exits 0.
- [ ] **Step 5:** Commit "Rating form: date range, Joined-date choice, mode by date, dated hints".

### Task 5: Rating form — saves, Undo, confirm, delete

**Files:** Modify `js/views/progress.js`; Test `tests/e2e/rating-form.spec.js`. Update the existing specs that expect the silent replace or the old toasts (`ratings.spec.js`, `multi-tab-forms.spec.js`, `field-errors.spec.js`, `button-labels.spec.js` as needed).

**Interfaces — Consumes:** Task 2 `saveRatingChange`, `deleteRating`; Task 3 `toastWithUndo`, `confirmChanges`; Task 1 `ratingChanges`.

- [ ] **Step 1: Failing e2e tests:**
  - **New rating (21 Nov, Shooting 3):** saved at once with no dialog; toast "Rated Leo Martins for 21 Nov"; Undo → the rating is gone, "Undone".
  - **Amendment (22 Nov):**
    - Defending 5 → 4 and Passing cleared, then Save → the confirm "Save these changes?" lists exactly `['Defending 5 → 4','Passing cleared']`;
    - Cancel → the form is still open with the edits;
    - Save changes → stored; toast "Updated Leo Martins's 22 Nov rating"; Undo restores Defending 5, Passing 4.
  - **No changes:** open 22 Nov, Save → no dialog, toast "No changes", the stored record is unchanged.
  - **Joined move:** 1 Nov, Change Joined date, Shooting 3, Save → the confirm lists "Shooting set to 3" and "Joined date 3 Nov → 1 Nov (attendance will now count from 1 Nov)"; Save changes → both stored; Undo → the rating is removed **and** `joinedOn` is back to 3 Nov.
  - **Undo refused after another tab changed the rating:** error toast, nothing restored.
  - **Delete 22 Nov:** the confirm "Delete Leo Martins's 22 Nov rating?" lists its scores with intro "This can't be undone."; "Delete rating" → gone from the History list and the chart (the 22 Nov point is no longer in any series).
  - **Back mid-edit (touched, Joined choice made), Resume:** the date, scores, touched banner and Joined note are all restored.
- [ ] **Step 2:** They fail.
- [ ] **Step 3:** Implement. Delete appears whenever the selected date is rated. The deleted-record refusal (R23) keeps working.
- [ ] **Step 4:** `npm run test:quick` exits 0; the rating-form spec passes on all projects.
- [ ] **Step 5:** Commit "Rating form: Undo for new ratings, diff confirm for amendments and Joined moves, confirmed delete".

### Task 6: Docs — the save rule and the follow-up list

**Files:** Modify `CLAUDE.md`, `docs/review-2026-11.md`, and the spec status.

- [ ] **Step 1:** Re-check each follow-up against the code (are they still breaking the rule?):
  - add/edit forms' plain toasts;
  - the paid toggle;
  - Mark rest present;
  - rename age group.
- [ ] **Step 2:** Add CLAUDE.md:
  - the save rule under Conventions (verbatim from spec goal 4, with the ratings exception);
  - `toastWithUndo` and `confirmChanges` in the `js/ui/` row;
  - `saveRatingChange` in the `actions.js` row;
  - a rating-form line in the `progress.js` row.
- [ ] **Step 3:** Add review rows R32–R35 with the owner's chosen treatment for each:
  - add/edit forms → Undo;
  - paid toggle → Undo;
  - "Mark rest present" → Undo, "Marked 7 present · Undo";
  - rename age group → a confirm with counts "5 players, 3 sessions, 2 drills".
- [ ] **Step 4:** `npm run test:all` exits 0.
- [ ] **Step 5:** Commit "Docs: app-wide save rule; follow-ups R32–R35"; push; open the PR; stop.
