# Rating form: dates, modes, clear saves — design

**Status:** approved 5 Dec 2026, with two changes (hint dates; the follow-up list) · implemented (plan `docs/superpowers/plans/2026-12-05-rating-form-dates.md`) · **Tier:** feature (full process) · **Approach:** A (rework in place, logic in pure functions)

## Why

While testing, the coach saw Leo's chart drop 5 → 4 on 3 Dec and went to fix **2 Dec**. The form showed **3 Dec's** scores as hints, so he couldn't see what 2 Dec actually was. Future dates and dates before the player's Joined date were also accepted. Both mistakes matter: **rating the wrong date** and **overwriting a rating without seeing it**.

The fix makes the form **clear rather than blocking**: a mode label next to the date, that date's own scores preselected, hints from *before* that date, and a list of changes before anything existing is overwritten. Only two things are hard-blocked: future dates, and dates before Joined (unless the coach chooses to move the Joined date).

## Goals

1. **Date range:** a rating date is the player's Joined date … today (local). A future date is refused.
2. **Before Joined:** an inline note under the date, *"Before Leo's Joined date (3 Dec)"*, with a button **"Change Joined date to 1 Dec"**. The change applies only on save and appears in the save confirm with its effect (*"attendance will now count from 1 Dec"*). Without it, the save is refused with that note.
3. **Mode by date,** shown next to the date: **"New rating"** or **"Editing 2 Dec rating"**.
   - Opening on a date that has a rating → edit mode: its scores and notes are preselected, and "Delete rating" is shown.
   - Changing the date before touching anything → that date's rating loads (or a blank form).
   - Changing the date *after* scores or notes were touched, to a rated date → the typed values stay, and a banner says *"2 Dec is already rated — saving will update it"* with **"Show 2 Dec's scores"**.
   - **Hints** come from before the selected date, not from the latest rating, and show **the date of each score**: *"Last: 5 · 28 Nov"*. Skills can come from different earlier ratings.
4. **Save rule, app-wide** (recorded in CLAUDE.md, applied to ratings now):
   - New records save at once, with a toast and **Undo**.
   - Deliberate edits in an Edit form save at once, with a toast and **Undo**, and no confirm.
   - A **confirm listing the changes** comes only when a save (a) replaces data the coach isn't looking at (saving onto an already rated date, imports), (b) deletes something, (c) changes other data as a side effect (Joined date → attendance), or (d) changes many records at once.
   - **Exception (owner's choice):** amending an existing **rating** always confirms with the score diff, because ratings may be shown to parents.
   - Forms that break this rule are listed in `docs/review-2026-11.md`. Fixing them is not part of this work.
5. **Delete rating:** a confirm (permanent, no Undo), after which the rating is gone from the history and the chart.

## Non-goals and anti-goals

- **Non-goals:** changing any other form's save behaviour (they're listed only); a booking or rating history view; an undo stack beyond the last save's toast.
- **Anti-goals:**
  - The coach can't tell which date they're editing.
  - An existing rating changes without its old → new scores being shown first.
  - A Joined date moves silently.
  - Undo restores half of a save.
  - The form blocks ordinary use with extra steps (no date-picking step first).

## Constraints

Existing conventions apply:
- the R23 deleted-record refusal;
- R25 drafts on Back;
- errors by the field with `aria-invalid`/`aria-describedby` (R30);
- 44px targets, buttons saying what they do, AA contrast;
- one rating per player per date (`actions.saveRating` replaces same-day duplicates);
- no stored-field changes, so no migration.

Dates are local ISO strings, and tests run at the fixed "now" (Wed 25 Nov 2026, 12:00).

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Rework `openRatingForm` in place. The rules go into pure helpers in `models/ratings.js` / `models/players.js`, one all-or-nothing save in `actions.js`, and two generic UI helpers. | The form stays custom (it already is), every rule is unit-testable, and the browser tests check what the coach sees. |
| B | Move the rating form onto `openFormModal`. | That needs score grids, date-driven modes and side-effect confirms in the generic form, which is a lot of new general machinery for one form, with risk to every other form. |
| C | Pick the date first, then open New or Edit. | Very clear, but slower on the pitch and more blocking than wanted. |

## Design

### Pure helpers (unit-tested)

`models/players.js`
- `joinedDate(player)`: `player.joinedOn`, else the local day of `createdAt`. The same fallback as attendance, which will use this helper too.

`models/ratings.js`
- `ratingDateProblem(date, { today, joined })` → `'missing' | 'future' | 'before-joined' | null`.
- `ratingOnDate(ratings, playerId, date)` → that date's rating or `null`. It decides the mode.
- `scoresBefore(ratings, playerId, date)` → for each skill, `{ score, date }`: the most recent score **from a rating dated before `date`**, with that rating's date (for the hints). It's per skill rather than "the one previous rating" (agreed), so a skill missed last time still shows its last known score, and the date shows where each came from.
- `ratingChanges(before, after)` → change lines, in `SKILLS` order: `"Defending 5 → 4"`, `"Passing cleared"`, `"Shooting set to 3"`, then `"Notes changed"` / `"Notes added"` / `"Notes cleared"`. It returns `[]` when nothing changed.

### One save, all-or-nothing, with its own undo (`actions.js`)

`saveRatingChange({ rating, joinedOn })`:
- One `store.batch`. It writes the rating, keeping `actions.saveRating`'s same-day rule: it keeps the existing record's `id`/`createdAt` and removes duplicates. If `joinedOn` is given, it sets the player's Joined date.
- It returns `{ saved, undo }` or `null` if the save failed.
- `undo()` restores the snapshot taken just before the save, in **one** batch: the rating's previous version (or its removal, if it was new), any removed same-day duplicates, and the player's previous `joinedOn`. So Undo is all-or-nothing, exactly like the save.
- `undo()` first checks that the records are unchanged since the save (`updatedAt`). If not, it refuses and returns `false`, so it never undoes someone else's later change (another tab).

`deleteRating(id)` is a plain removal for the confirmed, permanent delete.

### Generic UI helpers (other forms can adopt them later, unchanged)

- `ui/undo.js` → `toastWithUndo(message, undo)`.
  - It shows `message` with an **Undo** button, and stays longer than a normal toast (8 s).
  - Undo calls `undo()`. A truthy result shows "Undone"; a false one shows the error toast "Couldn't undo — it was changed since".
  - It knows nothing about ratings.
- `ui/modal.js` → `confirmChanges({ title, intro, changes, confirmLabel, danger })` → `Promise<boolean>`.
  - A `confirmDialog` whose body is the intro plus the change lines as a list. Focus starts on Cancel, as with every confirm.
  - Generic: it takes a description and an array of lines.

### The form (`views/progress.js`, `openRatingForm`)

**Date field:**
- `max` = today, so the native picker won't offer the future.
- Next to the label sits the **mode label**: "New rating" or "Editing 2 Dec rating". Its `aria-live` makes it announce when the date changes.

**Opening:**
- "Rate now" opens on today. History rows open on that row's date.
- In both cases the mode comes from the date: a rated date preselects its scores and notes and shows **Delete rating**.

**Touched:** this turns true when any score or the notes change, and resets when a date's rating is loaded.

**On date change:**
- **Not touched:** that date's rating loads, or the form goes blank. Mode, hints and the Delete button update.
- **Touched, new date rated:** the typed values stay, and the banner *"2 Dec is already rated — saving will update it"* appears with **"Show 2 Dec's scores"**. That button loads the date's rating and clears touched. The mode label reads "Editing 2 Dec rating".
- **Touched, new date not rated:** the values stay, and the mode is "New rating".
- **Hints** always use `scoresBefore(selected date)` and read *"Last: 5 · 28 Nov"*: the score, then the short date of the rating it came from.

**Date problems,** shown under the date (R30):
- **Future:** "Pick today or an earlier date". Save is refused.
- **Before Joined:** the note *"Before Leo's Joined date (3 Dec)"* plus **"Change Joined date to 1 Dec"**.
  - Pressing it records the choice (nothing is saved yet). The note becomes *"Joined date will change to 1 Dec when you save"*, with **"Keep Joined date"** to undo the choice.
  - If the date changes again, the choice is dropped.
  - Saving without the choice is refused, with the note as the field error.

**Save:**
1. Validate: the date (as above) and at least one score (unchanged rule).
2. Collect the change lines:
   - **Amending** (the date has a rating): `ratingChanges(existing, form)`. If it's empty and the Joined date isn't moving, close with "No changes" and save nothing.
   - **Joined date moving:** add *"Joined date 3 Dec → 1 Dec (attendance will now count from 1 Dec)"*.
3. If there are change lines (an amendment, or a Joined date move), ask `confirmChanges` with title "Save these changes?", the lines, and the confirm button **"Save changes"**. Cancel returns to the form with nothing lost.
4. Call `saveRatingChange`, close the form, then `toastWithUndo`: "Rated Leo for 2 Dec" for a new rating or "Updated Leo's 2 Dec rating" for an amendment, in both cases with Undo.

**Delete rating** (edit mode):
- `confirmChanges` with title "Delete Leo's 2 Dec rating?", the scores being deleted as lines, the intro "This can't be undone.", and **"Delete rating"** in red.
- Then it removes the rating, closes the form, and toasts "Rating deleted". The history and chart update through the normal re-render.

**Drafts (R25)** keep the date, scores, notes, touched and the Joined-date choice. The deleted-record refusal stays.

**No moving a rating to another date** (agreed):
- The form is always about the selected date. Opening 2 Dec, typing, and changing the date to 4 Dec saves to 4 Dec (new, or an amendment with a confirm) and leaves 2 Dec as it was. Today that moves the rating.
- To fix a rating entered on the wrong date, the coach saves the right date, then deletes the wrong one.
- *Why:* a move overwrites the target and silently empties the source. That's the "unseen change" this work removes.

### Docs

- **CLAUDE.md:** the app-wide save rule (goal 4) under Conventions; `confirmChanges` and `toastWithUndo` in the `js/ui/` row; `saveRatingChange` in the `actions.js` row.
- **`docs/review-2026-11.md`:** new rows for the forms and actions that break the rule, each with the treatment the owner chose. I'll confirm each in the code during implementation; not fixed in this work.
  - **Add/edit player, drill, session, 1-1:** they save with a plain toast. → **Undo** (new records and deliberate edits).
  - **Paid toggle:** no Undo. → **Undo**.
  - **"Mark rest present":** fills only empty marks, so it's fast on the pitch. → **Undo**, not a confirm: *"Marked 7 present · Undo"*. (An owner's exception to rule (d).)
  - **Rename age group:** a side effect across records with no confirm. → **confirm with counts**: *"5 players, 3 sessions, 2 drills"*.

## Tests (written first)

**Unit (`tests/tests.js`):**
- `joinedDate`;
- `ratingDateProblem`: future, before-joined, OK, missing;
- `ratingOnDate`;
- `scoresBefore`: the per-skill most recent before the date, with its date, ignoring that date and later ones;
- `ratingChanges`: changed, cleared, set, notes, none;
- `saveRatingChange`: a new rating; an amendment; a same-day duplicate removed; Joined date set; Undo restores both in one batch; Undo refused after a later change; a failed save rolls back.

**Browser (`tests/e2e/rating-form.spec.js`), one test per row:**
- a future date is refused;
- before Joined: the note and button; save refused without the button; with it, the confirm lists the Joined line and attendance effect; both are saved; Undo restores both;
- mode label for new and editing; opening on a rated date preselects its scores and shows Delete;
- date change untouched loads the rating or blank;
- date change touched onto a rated date keeps the values and shows the banner, and "Show 2 Dec's scores" loads them;
- the 2 Dec scenario: hints come from before the selected date, each with its date ("Last: 5 · 28 Nov");
- a new rating saves at once, its toast's Undo removes it;
- an amendment confirms with exact diff lines ("Defending 5 → 4 · Passing cleared"), Cancel keeps the form, Save changes saves, Undo restores;
- no changes means nothing saved;
- Delete confirms, then the rating is gone from the history and chart;
- the helpers are generic: `confirmChanges`/`toastWithUndo` exercised with non-rating input.

The existing ratings, multi-tab, back-button, field-errors and label tests keep passing; the ones that assert the old silent replace are updated.

## Left to the builder

- Exact wording of toasts and the banner, within the phrasing above.
- Layout of the mode label: a pill next to the date label. It must not break the 320px reflow, contrast or tap-target tests.
- Whether `confirmChanges` renders lines as a `<ul>` (preferred) or bullet text.
