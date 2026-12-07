// The rating form's insides (date, mode, Joined note, banner, hints, scores,
// rubric, notes, errors), shared by the rating form (views/progress.js) and
// the session rating run (views/rating-run.js). The sheet around it (title,
// footer, Save/Delete, drafts) belongs to the caller.

import * as store from '../store.js';
import { h } from '../utils/dom.js';
import { markerIcon } from '../ui/chart.js';
import { todayISO, formatShortDate, formatDate } from '../utils/date.js';
import { joinedDate } from '../models/players.js';
import {
  SKILLS,
  normalizeRating,
  validateRating,
  ratingOnDate,
  ratingDateProblem,
  scoresBefore,
  ratingChanges,
  RUBRIC,
} from '../models/ratings.js';
import { setFieldError } from '../ui/form.js';

/**
 * @param {object} opts
 * @param {string} opts.playerId
 * @param {string} opts.date       the date the panel opens on
 * @param {boolean} [opts.fixedDate] show the date as text, not a field (the session rating run)
 * @param {string} [opts.sessionId] the session the rating is made from; when not given, an
 *   amended rating keeps the session it was made from
 * @param {object} [opts.draft]    state kept by Back (R25), restored over the opened values
 * @param {string} [opts.idPrefix] prefix for element ids (unique per open panel)
 * @param {Function} [opts.onUpdate] called after every update (e.g. to show Delete)
 */
export function createRatingPanel({
  playerId,
  date,
  fixedDate = false,
  sessionId = null,
  draft = null,
  idPrefix = 'rating',
  onUpdate = () => {},
}) {
  const today = todayISO();
  const player = store.get('players', playerId);
  const name = player?.name || 'This player';
  const joined = () => joinedDate(store.get('players', playerId) || player);
  const ratedOn = (d) => ratingOnDate(store.getAll('ratings'), playerId, d);

  // The panel is always about the selected date: a rated date is edited (its
  // scores chosen), any other date gets a new rating. `loadedDate` is the date
  // whose rating (or blank) the scores came from; `touched` turns true once
  // the coach changes a score or the notes. A rating records only what was
  // observed: earlier scores are hints, never chosen for a new rating.
  const state = { date: '', scores: {}, notes: '', touched: false, loadedDate: '', joinedChange: null };
  const load = (d) => {
    const r = ratedOn(d);
    Object.assign(state, { scores: { ...(r?.scores || {}) }, notes: r?.notes || '', touched: false, loadedDate: d });
  };
  state.date = date;
  load(date);
  // "Unsaved changes" are measured against what the panel opened with.
  const snapshot = () =>
    JSON.stringify([state.date, state.notes, SKILLS.map((s) => state.scores[s.key] ?? null), state.joinedChange]);
  const openedWith = snapshot();
  if (draft) Object.assign(state, draft, { scores: { ...draft.scores } });

  const dateId = `${idPrefix}-date`;
  const notesId = `${idPrefix}-notes`;
  const dateInput = h('input', { class: 'input', type: 'date', value: state.date, max: today, id: dateId });
  // In the form the mode changes with the date, so it's announced; with a fixed
  // date (the run) it never changes, and the move is announced by the run.
  const modeLabel = h('span', { class: 'rating-mode badge', 'aria-live': fixedDate ? null : 'polite' });
  const dateError = h('span', { class: 'error', hidden: true });
  const joinedText = h('span', { class: 'joined-text' });
  const joinedButton = h('button', { class: 'btn btn-sm', type: 'button' });
  const joinedNote = h('div', { class: 'joined-note', hidden: true }, joinedText, joinedButton);
  // A refused save makes the Joined note the date's error (R30), without hiding it.
  joinedText.id = `${idPrefix}-joined-note`;
  const markJoinedError = (on) => {
    if (on) {
      dateInput.setAttribute('aria-invalid', 'true');
      dateInput.setAttribute('aria-describedby', joinedText.id);
    } else if (dateInput.getAttribute('aria-describedby') === joinedText.id) {
      dateInput.removeAttribute('aria-invalid');
      dateInput.removeAttribute('aria-describedby');
    }
    joinedNote.classList.toggle('invalid', on);
  };
  const bannerText = h('span', {});
  const bannerButton = h('button', { class: 'btn btn-sm', type: 'button' });
  const banner = h('div', { class: 'rating-banner', role: 'status', hidden: true }, bannerText, bannerButton);
  const notes = h(
    'textarea',
    { class: 'textarea', rows: 2, placeholder: 'What went well, what to work on…', id: notesId },
    state.notes,
  );
  const scoresError = h('span', { class: 'error', hidden: true });

  const rows = SKILLS.map((s) => {
    const status = h('span', { class: 'score-status' });
    const hint = h('span', { class: 'score-last', title: 'Score at an earlier rating (not saved again)' });
    const btns = [1, 2, 3, 4, 5].map((n) =>
      h(
        'button',
        {
          type: 'button',
          class: 'score-btn',
          'aria-label': `${s.label} ${n}`,
          onclick: () => {
            state.scores[s.key] = state.scores[s.key] === n ? undefined : n; // tap again: back to "Not observed"
            state.touched = true;
            update();
          },
        },
        String(n),
      ),
    );
    const row = h(
      'div',
      { class: 'score-row', dataset: { skill: s.key } },
      h(
        'span',
        { class: 'score-label' },
        h('span', { class: 'legend-marker', style: { color: s.color } }, markerIcon(s.marker)),
        s.label,
        hint,
        status,
      ),
      h('div', { class: 'score-btns', role: 'group', 'aria-label': s.label }, btns),
    );
    return { s, row, btns, status, hint };
  });
  const scoreGrid = h(
    'div',
    { class: 'score-grid', role: 'group', 'aria-label': 'Scores' },
    rows.map((r) => r.row),
  );

  /** Bring everything that depends on the date and the scores up to date. */
  function update() {
    const d = state.date;
    const existing = ratedOn(d);
    // The notes box shows the notes that will be saved (a loaded date brings its own).
    if (notes.value !== state.notes) notes.value = state.notes;
    modeLabel.textContent = existing ? `Editing ${formatShortDate(d)} rating` : 'New rating';
    // Typed scores kept on a date that already has its own rating.
    const other = existing && state.loadedDate !== d;
    banner.hidden = !other;
    if (other) {
      bannerText.textContent = `${formatShortDate(d)} is already rated — saving will update it`;
      bannerButton.textContent = `Show ${formatShortDate(d)}'s scores`;
    }
    // Before the Joined date: say so, and offer to move it (applied only on save).
    const before = ratingDateProblem(d, { today, joined: joined() }) === 'before-joined';
    if (!before) state.joinedChange = null;
    joinedNote.hidden = !before;
    if (before) {
      joinedText.textContent = state.joinedChange
        ? `Joined date will change to ${formatShortDate(d)} when you save`
        : `Before ${name}'s Joined date (${formatShortDate(joined())})`;
      joinedButton.textContent = state.joinedChange
        ? 'Keep Joined date'
        : `Change Joined date to ${formatShortDate(d)}`;
    }
    if (!before || state.joinedChange) markJoinedError(false);
    // Hints: each skill's latest score before this date, with its date.
    const hints = scoresBefore(store.getAll('ratings'), playerId, d);
    for (const { s, btns, status, hint } of rows) {
      btns.forEach((b, i) => b.setAttribute('aria-pressed', String(state.scores[s.key] === i + 1)));
      status.textContent = state.scores[s.key] ? '' : 'Not observed';
      status.hidden = Boolean(state.scores[s.key]);
      const last = hints[s.key];
      hint.textContent = last ? `Last: ${last.score} · ${formatShortDate(last.date)}` : '';
      if (!last) hint.remove();
      else if (!hint.isConnected) status.before(hint);
    }
    onUpdate();
  }

  dateInput.addEventListener('change', () => {
    state.date = dateInput.value;
    state.joinedChange = null; // a Joined-date choice belongs to the date it was made for
    setFieldError(dateInput, dateError, '');
    if (!state.touched) load(state.date);
    update();
  });
  notes.addEventListener('input', () => {
    state.notes = notes.value;
    state.touched = true;
  });
  bannerButton.addEventListener('click', () => {
    load(state.date);
    notes.value = state.notes;
    update();
  });
  joinedButton.addEventListener('click', () => {
    state.joinedChange = state.joinedChange ? null : state.date;
    update();
  });

  const el = h(
    'div',
    { class: 'rating-panel' },
    h(
      'div',
      { class: 'field' },
      fixedDate
        ? h('div', { class: 'rating-date-head' }, h('span', { class: 'label' }, 'Date'), modeLabel)
        : h('div', { class: 'rating-date-head' }, h('label', { for: dateId }, 'Date'), modeLabel),
      fixedDate ? h('div', { class: 'rating-fixed-date' }, formatDate(date)) : dateInput,
      dateError,
      joinedNote,
      banner,
    ),
    h(
      'p',
      { class: 'muted hint-line' },
      'Score only what you saw this session. Leave the rest as "Not observed"; tap a score again to clear it.',
    ),
    h('div', { class: 'score-block field' }, scoreGrid, scoresError),
    h(
      'dl',
      { class: 'rubric', 'aria-label': 'What the scores mean' },
      RUBRIC.map((r) => [h('dt', {}, String(r.score)), h('dd', {}, r.text)]),
    ),
    h('div', { class: 'field' }, h('label', { for: notesId }, 'Notes'), notes),
  );

  const toRecord = () =>
    normalizeRating({
      playerId,
      date: state.date,
      scores: state.scores,
      notes: state.notes,
      sessionId: sessionId ?? ratedOn(state.date)?.sessionId ?? '',
    });

  /**
   * Show the date and score errors by their fields (R30). Returns whether the
   * rating can be saved, and `focus()` to move to the first problem.
   */
  function validate() {
    const problem = ratingDateProblem(state.date, { today, joined: joined() });
    const dateMsg =
      problem === 'missing'
        ? 'Pick a date'
        : problem === 'future'
          ? 'Pick today or an earlier date'
          : problem === 'before-joined' && !state.joinedChange && !ratedOn(state.date)
            ? joinedText.textContent // only a NEW rating is blocked before Joined; an existing one can be amended
            : '';
    setFieldError(dateInput, dateError, problem === 'before-joined' ? '' : dateMsg);
    if (problem === 'before-joined') markJoinedError(Boolean(dateMsg));
    const errors = validateRating(toRecord());
    // Anything else (no score, an impossible score) is about the scores.
    const other = Object.entries(errors).find(([k]) => k !== 'date')?.[1];
    setFieldError(scoreGrid, scoresError, dateMsg ? '' : other);
    // With a fixed date the only date problem is the Joined date: go to its button.
    if (dateMsg) return { ok: false, focus: () => (fixedDate ? joinedButton : dateInput).focus() };
    if (other)
      return {
        ok: false,
        focus: () => {
          scoreGrid.scrollIntoView({ block: 'center' });
          scoreGrid.querySelector('.score-btn')?.focus({ preventScroll: true });
        },
      };
    return { ok: true, focus: () => {} };
  }

  /** The confirm's change lines: the score diff, plus the Joined move if chosen. */
  function changes() {
    const list = ratingChanges(ratedOn(state.date), toRecord());
    if (state.joinedChange) {
      const when = formatShortDate(state.date);
      list.push(`Joined date ${formatShortDate(joined())} → ${when} (attendance will now count from ${when})`);
    }
    return list;
  }

  return {
    el,
    state,
    name,
    update,
    validate,
    changes,
    toRecord,
    joinedChange: () => state.joinedChange,
    existing: () => ratedOn(state.date),
    snapshot,
    isDirty: () => snapshot() !== openedWith,
  };
}
