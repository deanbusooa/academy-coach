# Rate players from a session, and navigation — design

**Status:** approved 7 Dec 2026, with two changes (Skip placement plus "Rate" in the summary; Back mid-run shows a toast, not a sheet). Implemented 7 Dec 2026 (plan `docs/superpowers/plans/2026-12-07-session-rating-run.md`); after a reload Back keeps following where you came from (the browser keeps that entry), and the fallback is for links and cold starts · **Tier:** feature (full process) · **Approach:** A (one sheet for the whole run; the rating form becomes a reusable panel)

## Why

After training, on the pitch, the coach wants to rate the group: one-handed, quick, with as few taps as possible. Today that means leaving the session, opening the Progress tab, finding each player, rating, and going back, once per player. Navigation also needs tidying. The Progress tab's list is replaced by rating from a session and by each player's page, and the in-app Back link should always go where the coach came from. Both matter, but **when they pull against each other, the on-the-pitch rating flow wins**, and the navigation tidy-up must not slow it down.

## Goals

1. **"Rate players" on the session page**, once the session has started. It steps through the players marked **Present or Late** (including guests from other age groups; archived players skipped), one per screen, on the rating form with the **date fixed to the session date**, and a counter: "3 of 9".
2. **"Save & next" and "Skip"** on each player, who follows the rating-form rules:
   - a new rating saves at once with no confirm;
   - an existing rating on that date opens in edit mode, and amending it confirms with the score diff;
   - **no Undo toast per player**: the end summary ("7 rated, 2 skipped, 1 updated") lists each player, with **Undo** for ratings made in this run.
3. **Session date before a player's Joined date:** the inline note with "Change Joined date to <date>" (the same confirm as the rating form), or Skip.
4. **Leaving mid-way** (Back, ×, swipe): what's saved stays saved, and the summary so far is shown. Unsaved scores for the current player follow the draft rules ("Draft kept · Resume").
5. **Ratings remember their session** (`sessionId`). History shows "Rated at <session title>".
6. **Five tabs, not six:** the Progress tab goes. A player's progress is reached from the player page. `#/progress` goes to Players; `#/progress/<id>` stays as that player's progress.
7. **Back always returns where the coach came from, named after that page** ("‹ Dean", "‹ U9 training"), including after rating flows.
8. CLAUDE.md, README and tests are updated for the new navigation, following "Where a test goes".

## Non-goals and anti-goals

- **Non-goals:**
  - a "rate any player" or "not rated recently" view (the owner will ask the coach first);
  - more than one rating per player per date (unchanged);
  - rating absent or unmarked players in the run.
- **Anti-goals:**
  - extra taps or sheet animations between players;
  - focus or scroll left where the previous player was;
  - the in-app Back link and the browser's Back or swipe disagreeing;
  - a sheet ever becoming a Back target;
  - Undo that restores half a save;
  - an existing rating changed without its diff shown first.

## Constraints

- The rating rules from PR #15 apply unchanged: `saveRatingChange` (all-or-nothing, with an undo function), the change lines (`ratingChanges`), the Joined-date choice applied on save, and one rating per player per date.
- Existing conventions apply:
  - R23 deleted-record refusal, R25 drafts on Back, R30 errors by the field;
  - 44px targets, AA contrast, buttons saying what they do, reflow at 320px, safe areas;
  - CSP (no inline script or style);
  - every write goes through the store, and cross-collection writes through `actions.js`.
- A new stored field means `normalizeRating` defaults it, and it's mentioned in Settings → Your data. No migration is needed: an old rating has no `sessionId`.
- Tests run at the fixed "now" (Wed 25 Nov 2026, 12:00) and follow "Where a test goes": rules in unit tests, flows in desktop browser tests, `@device` only for Back/swipe and layout.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | One sheet for the whole run. The rating form's insides become a reusable **panel** used by both `openRatingForm` and the run; the run swaps the panel's player in place. | Fastest on the pitch (no sheet animation, the thumb stays on the same buttons), one code path for the rules, and drafts and summary have one owner. It needs a careful refactor of `openRatingForm`, which its tests cover. |
| B | Open the existing rating form once per player. | Each player is a sheet closing and opening (animation, focus jump, a history entry each), Back lands on stale sheets, and drafts and the summary get awkward. Slower. |
| C | A page per player (`#/sessions/<id>/rate/<n>`). | Many Backs to leave, and it breaks the app's "Back closes a sheet and keeps a draft" model. |

## Design

### 0. Refactor first: the rating panel

The insides of `openRatingForm` move into a panel, `createRatingPanel({ playerId, date, fixedDate, rating, draft, onChange })`. Its parts are the date line with the mode label, the Joined note and its button, the already-rated banner, the hints, the score grid, the rubric and the notes. It returns:

```
{ el, state, validate(), changes(), joinedChange(), setPlayer(...), focusTitle(), isDirty(), snapshot(), destroy() }
```

- `openRatingForm` becomes the sheet around one panel, with its footer: Delete rating, Cancel, Save rating.
- **Gate:** every existing rating-form test (`rating-form`, `ratings`, `field-errors`, `multi-tab-forms`, `discard-changes`, `form-values`, `back-button`) passes **unchanged** before any run code is added. The refactor is its own commit.
- `fixedDate: true` shows the date as text ("Sat 21 Nov"), not an input. The run uses it.

### 1. Who is rated, and when the button shows (pure, unit-tested)

`models/sessions.js`:
- `sessionStarted(session, { today, now })`: `true` when the session date is before today, or is today and its start time (or the start of the day, if there's no time) is at or before `now`.
- `playersToRate(session, players)`: players marked `present` or `late` on the session, **including guests** (marked players from other age groups), **excluding archived players**, in register order (`sortPlayers`). Each player id appears once.

The session page shows **"Rate players (9)"** in the register card once `sessionStarted` is true. With nobody to rate, it shows no button but a muted line instead: "Mark who came (Present or Late) to rate them." *(My call: a disabled button can't explain itself on a touch screen.)*

### 2. The run (one sheet: `views/rating-run.js`)

`openRatingRun(sessionId, { startAt } = {})` opens one sheet, so one history entry for the whole run. The sheet's title is "Rate players · U9 training".

**Each player's screen:**
```
┌ Rate players · U9 training            × ┐
│ 3 of 9                                   │
│ ## Dean Smith          [Editing 21 Nov]  │  ← heading gets focus
│ Sat 21 Nov  (fixed)                      │
│ [Joined note / already-rated banner]     │
│ score grid (hints: before 21 Nov)        │
│ notes                                    │
├──────────────────────────────────────────┤
│ [Skip]                    [Save & next]  │  ← big, bottom, one-handed;
│  ↑ far left                  far right ↑ │    never adjacent
└──────────────────────────────────────────┘
```

- The counter shows "3 of 9". The player's name is a heading. The panel uses `fixedDate`.
- **Moving to the next player** (after Save & next or Skip):
  - the panel is swapped in place (`setPlayer`) and the sheet body **scrolls to the top**;
  - **focus moves to the player's name heading** (`tabindex="-1"`);
  - a polite live region announces **"Player 3 of 9, Dean Smith"**;
  - no sheet animation runs.
- **Save & next** follows the rating-form rules:
  - Validate (at least one score, by the field; the date can't be future). Before Joined without the choice, it's refused with the note, as in the form.
  - **New rating, no Joined move:** saved at once with `saveRatingChange({ rating: { …, sessionId } })`, and its `undo` is kept for the summary. **No toast.**
  - **Amending an existing rating, or moving Joined:** `confirmChanges` with the same lines as the form, shown **over the panel**. **Cancel returns to the same player with the scores intact**; "Save changes" saves and moves on.
  - **Nothing changed on an existing rating:** nothing is saved; it counts as "unchanged" and moves on.
- **Skip** moves on without saving and counts as skipped. It has **no confirm** (agreed), even with typed scores, so it sits on the **opposite side** of the footer from "Save & next" (Skip far left, Save & next far right, with the free space between them) so it isn't hit by mistake.
- **The last player** shows "Save & finish" instead of "Save & next". Saving (or skipping) the last player shows the summary.

**The summary** lives in the same sheet:
```
7 rated · 1 updated · 2 skipped
• Ava Okafor — rated         [Undo]
• Dean Smith — updated       [Undo]
• Leo Martins — skipped     [Rate]
• Mia Novak — not reached              (only when the run was left early)
[Done]
```
- Each player is listed in run order, with their outcome: rated, updated, unchanged, skipped or not reached.
- **Skipped (and not reached) players get a "Rate <name>" button.** It reopens the run at that player. After that player is saved or skipped, the run **returns to the summary** (*my call*): the coach came back for one player, not to walk the rest again.
- **Undo** appears for each rating saved in this run and calls that save's `undo()`. It works **until the sheet closes**. Undo restores the rating and any Joined move together, as one save. If undo returns false, the row says "Changed since, not undone" (`role="status"`). After an Undo, the row reads "undone".
- After the sheet closes, ratings are edited the normal way: from the player's progress, or from the session again.

**Leaving mid-way:**
- **×, Cancel or Escape:** with unsaved scores for the current player, it asks "Discard changes?" (the forms' rule). Otherwise, or after Discard, **the sheet switches to the summary so far** instead of closing.
- **Back or swipe:** it closes the run at once and never asks (R25). It does **not** open a new sheet. Instead it shows:
  - a toast with the counts so far and a **"View summary"** action (*"5 rated, 1 skipped · View summary"*), which opens the summary sheet;
  - when the current player had unsaved scores, also the usual **"Draft kept · Resume"** toast (their scores are kept as a draft).
- **Resume** reopens the run at that player, with the draft filled in and the run's results and counters intact.

**Drafts inside the run:**
- They're keyed per player and date: `rating-run:<sessionId>:<playerId>:<date>`. They're in memory only, like every draft.
- A player whose draft exists opens with it (dirty) when reached or resumed. Save, Skip or Discard clears that player's draft.
- The run's progress (player list, position, results with their undo functions) is held in memory until the summary sheet is closed, or a new run starts. So "View summary", "Resume" and the summary's Undo still work after Back closed the run.

**Edge cases:**
- **A rated player** opens in edit mode with that date's scores preselected (from another session that day, or rated by hand).
- **Running "Rate players" again** on the same session starts at the first player again (*my call*). Players rated earlier open in edit mode, and tapping Save & next without changes just moves on ("unchanged"). That's simple and predictable on the pitch. Starting at the first unrated player could be a later refinement.
- **A player permanently deleted or archived mid-run** (another tab): the run moves past them, with outcome "not available".
- **The session deleted** in another tab: the run stops and the summary shows (R23 spirit).

### 3. The rating remembers its session

- `ratings` gains `sessionId`. `normalizeRating` keeps a non-empty string, else `''`.
- The run sets it on save.
- The ordinary rating form keeps a rating's existing `sessionId` when amending (it merges onto the stored record), and leaves it empty for a new rating.
- The progress History row adds a muted second line, "Rated at U9 training": the session's title, or "<age group> training". It's omitted when there's no `sessionId` or that session no longer exists.
- Settings → Your data mentions it: ratings keep "which session they were made from".

### 4. Navigation

**Tabs:**
- `NAV` loses Progress: Players, Sessions, 1-1s, Drills, Settings.
- `#/progress/:playerId` stays (section `players`, so the Players tab is active).
- `#/progress` **redirects to `#/players` with `history.replaceState`**, so Back doesn't bounce.
- The Progress list view (`renderPicker`) is removed.
- The player page keeps its "Progress" and "View trend" links.

**Back follows the history entry:**
- Each page declares its **Back label** through `setTitle(text, { backLabel })`, which defaults to the title:
  - Players: "Players"; a player page: the player's name; progress: "<name>'s progress";
  - Sessions: "Sessions"; a session page: its title, or "<age group> training";
  - 1-1s: "1-1s"; Drills: "Drills"; Settings: "Settings".
- On every new navigation (`hashchange` into an entry with no `from`), the router stamps the **new** entry with `history.replaceState({ ...history.state, from: { hash: <previous hash>, label: <previous page's Back label> } })`. Entries reached by Back or Forward keep their stamp, so the browser's own Back and the in-app link always agree.
- `backLink(fallbackHash, fallbackLabel)`:
  - **With `history.state.from`:** it shows "‹ <from.label>"; the `href` is `from.hash` (so it still works as a link), but a click calls `history.back()`.
  - **Without it** (a link from outside, a new tab or a PWA cold start): it uses the logical parent. A reload keeps the entry's `from` (the browser keeps `history.state`), so the link still agrees with browser Back. A sheet entry left behind by a reload is stepped over in the same tap. A player page goes to Players; progress to that player; a session to Sessions.
- **Sheets are never a Back target.** A sheet's history entry keeps the page's `from` (`pushState({ ...history.state, acModal })`), so a re-render while a sheet is open still shows the right "‹ name". The router doesn't stamp sheet entries.
- **After rating flows** (the run or the form), closing the sheet returns to the page's own entry, so the link still points where the coach came from.

### 5. Docs and tests

- **CLAUDE.md:**
  - the run (`views/rating-run.js`, `createRatingPanel`);
  - `sessionId`;
  - navigation (five tabs, the Back stamp, `setTitle` back labels, `backLink` fallback);
  - the data model line.
- **README:** the tab list and "Rate players".
- **Tests, following "Where a test goes":**
  - **Unit:**
    - `sessionStarted` (before, today before and after the start time, no time);
    - `playersToRate` (present and late only, guests in, archived out, order, no duplicates);
    - `normalizeRating` `sessionId`;
    - the summary counts helper (`runSummary(results)` → "7 rated · 1 updated · 2 skipped");
    - the Back-target helper (`backTarget(state, fallback)`).
  - **Desktop browser** (flows):
    - the button shows only once started, plus the no-one-to-rate line;
    - stepping through with Save & next and Skip (counter, outcomes, stored `sessionId`);
    - focus on the name and the announcement after moving;
    - an amend confirm over the panel (Cancel keeps the scores);
    - the Joined note and choice in the run;
    - the summary counts and per-player Undo (including the Joined move);
    - × mid-run gives the summary so far;
    - History shows "Rated at";
    - the Progress tab is gone, and the `#/progress` redirects;
    - Back labels after real navigation (players → player → progress, sessions → session).
  - **`@device`:**
    - Back and swipe mid-run (closes, the counts toast with "View summary", "Draft kept · Resume" when scores were typed, Resume at the player);
    - the in-app Back link agrees with browser Back (also after a reload), and the fallback on a cold start;
    - the run sheet and summary at 320px (reflow) and their tap targets;
    - existing reflow, tap-target and contrast specs extended with the run sheet.
  - **Existing tests:** those that use the Progress tab or the `#/progress` list are updated.

## Left to the builder

- Exact visual styling of the counter and the summary rows, within the existing tokens and components (big Skip and Save buttons in the footer).
- Wording of the outcome words ("rated", "updated", "unchanged", "skipped", "not reached", "not available", "undone").
- Whether the run's live region lives in the sheet head or the body, as long as it is announced once per move.
