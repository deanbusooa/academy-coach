// Progress: pick a player, rate skills 1–5, see trend chart + history.

import * as store from '../store.js';
import { h, add, setTitle, keepFocus } from '../utils/dom.js';
import { href } from '../router.js';
import { icon } from '../ui/icons.js';
import { openModal, confirmChanges } from '../ui/modal.js';
import { toastWithUndo } from '../ui/undo.js';
import { toast } from '../ui/toast.js';
import { lineChart, markerIcon } from '../ui/chart.js';
import { round1, plural } from '../utils/format.js';
import { todayISO, formatDate, formatShortDate } from '../utils/date.js';
import { sortPlayers, joinedDate } from '../models/players.js';
import {
  SKILLS,
  MAX_SCORE,
  normalizeRating,
  validateRating,
  ratingsForPlayer,
  trendSeries,
  toggleChartSkill,
  latestScores,
  average,
  changeSinceFirst,
  changeSinceLast,
  uniqueDates,
  ratingOnDate,
  ratingDateProblem,
  scoresBefore,
  ratingChanges,
  RUBRIC,
} from '../models/ratings.js';
import { skillBar } from './player-detail.js';
import { saveRatingChange, deleteRatingsOn } from '../actions.js';
import { getDraft, setDraft, clearDraft } from '../ui/drafts.js';
import { refuseDeletedRecord, setFieldError } from '../ui/form.js';
import {
  pageHead,
  backLink,
  emptyState,
  avatar,
  filterChips,
  listItemLink,
  rerenderView,
  validFilter,
} from './shared.js';

// skills: the chart's chosen skill chips (empty = All). Reset on leaving the
// page; kept across re-renders while staying on it (e.g. after a new rating).
const ui = { ageGroup: '', skills: new Set() };
globalThis.addEventListener?.('hashchange', () => {
  ui.skills = new Set();
});

export function render(container, params) {
  if (params.playerId) renderPlayer(container, params.playerId);
  else renderPicker(container);
}

// ---------- player picker ----------

function renderPicker(container) {
  setTitle('Progress');
  // Archived players' progress stays reachable from their profile page.
  const players = sortPlayers(store.getAll('players').filter((p) => !p.archived));
  const ratings = store.getAll('ratings');
  const settings = store.getSettings();

  container.append(pageHead('Progress'));
  if (!players.length) {
    container.append(
      emptyState({
        iconName: 'progress',
        text: 'Add players, then rate their skills after sessions to track progress.',
        action: h('a', { class: 'btn btn-primary', href: href('/players') }, 'Go to players'),
      }),
    );
    return;
  }

  const groups = settings.ageGroups.filter((g) => players.some((p) => p.ageGroup === g));
  // Chips only show when 2+ groups have players; otherwise nothing may filter.
  ui.ageGroup = validFilter(ui.ageGroup, groups.length > 1 ? groups : []);
  add(
    container,
    groups.length > 1
      ? filterChips({
          label: 'Age group',
          value: ui.ageGroup,
          options: groups.map((g) => ({ value: g, label: g })),
          onChange: (v) => {
            ui.ageGroup = v;
            rerenderView(container, render, {});
          },
        })
      : null,
  );

  const list = players.filter((p) => !ui.ageGroup || p.ageGroup === ui.ageGroup);
  container.append(
    h(
      'ul',
      { class: 'list' },
      list.map((p) => {
        const pr = ratingsForPlayer(ratings, p.id);
        const avg = average(latestScores(pr));
        const last = pr[pr.length - 1];
        return listItemLink(
          href(`/progress/${p.id}`),
          avatar(p.name),
          h(
            'div',
            { class: 'grow' },
            h('div', { class: 'title' }, p.name),
            h(
              'div',
              { class: 'sub' },
              last ? `Last rated ${formatDate(last.date)} · ${plural(pr.length, 'rating')}` : 'Not rated yet',
            ),
          ),
          avg !== null
            ? h('span', { class: 'score-pill' }, round1(avg).toFixed(1))
            : h('span', { class: 'badge badge-muted' }, p.ageGroup),
        );
      }),
    ),
  );
}

// ---------- single player ----------

function renderPlayer(container, playerId) {
  const player = store.get('players', playerId);
  if (!player) {
    setTitle('Progress');
    container.append(
      backLink(href('/progress'), 'Progress'),
      emptyState({ iconName: 'players', text: 'This player no longer exists.' }),
    );
    return;
  }
  setTitle(`${player.name} · Progress`);
  const ratings = ratingsForPlayer(store.getAll('ratings'), playerId);
  const latest = latestScores(ratings);
  const change = changeSinceFirst(ratings);
  const changeLast = changeSinceLast(ratings);
  const dates = uniqueDates(ratings);

  container.append(
    backLink(href(`/players/${playerId}`), player.name),
    h(
      'div',
      { class: 'page-head' },
      h('h2', {}, 'Progress'),
      h('span', { class: 'spacer' }),
      h(
        'button',
        { class: 'btn btn-primary', type: 'button', onclick: () => openRatingForm(playerId) },
        icon('star'),
        'Rate now',
      ),
    ),
  );

  if (!ratings.length) {
    container.append(
      emptyState({
        iconName: 'progress',
        text: `No ratings for ${player.name} yet. Rate their skills 1–5 after a session; each rating adds a point to the trend chart.`,
        action: h('button', { class: 'btn btn-primary', onclick: () => openRatingForm(playerId) }, 'Add first rating'),
      }),
    );
    return;
  }

  // Latest + change
  container.append(
    h(
      'section',
      { class: 'card' },
      h(
        'div',
        { class: 'card-head' },
        h('h3', {}, 'Current level'),
        h('span', { class: 'score-pill' }, round1(average(latest) ?? 0).toFixed(1)),
      ),
      h(
        'div',
        { class: 'skill-bars' },
        Object.keys(change).length
          ? h(
              'div',
              { class: 'skill-bar skill-bar-head', 'aria-hidden': 'true' },
              h('span'),
              h('span'),
              h('span'),
              h('span', { class: 'deltas' }, h('span', {}, 'vs last'), h('span', {}, 'vs first')),
            )
          : null,
        SKILLS.map((s) => {
          const bar = skillBar(s, latest[s.key]);
          bar.append(
            h(
              'span',
              { class: 'deltas' },
              deltaCell(changeLast[s.key], `${s.label} since last rating`),
              deltaCell(change[s.key], `${s.label} since first rating`),
            ),
          );
          return bar;
        }),
      ),
      Object.keys(change).length
        ? h(
            'p',
            { class: 'muted hint-line' },
            `Change since the last rating, and since the first on ${formatDate(ratings[0].date)}. Only skills that were scored count.`,
          )
        : null,
    ),
  );

  // Trend chart
  const chartCard = h('section', { class: 'card' }, h('h3', {}, 'Trend'));
  if (dates.length < 2) {
    chartCard.append(h('p', { class: 'muted' }, 'Add a second rating on another date to see the trend line.'));
  } else {
    const series = trendSeries(ratings);
    const chartWrap = h('div', { class: 'chart-wrap' });
    // Skill filter chips, like the age-group filters: All + one per skill (colour and marker).
    const legend = h('div', { class: 'chips skill-chips', role: 'group', 'aria-label': 'Skills on the chart' });
    const hidden = () => new Set(ui.skills.size ? series.map((s) => s.key).filter((k) => !ui.skills.has(k)) : []);
    // Match the viewBox to the chart's on-screen width so axis labels render near
    // real size on phones. Before it's in the page, estimate from the window.
    const chartWidth = () => Math.round(Math.min(640, Math.max(300, chartWrap.clientWidth || window.innerWidth - 64)));
    let drawnWidth = 0;
    const drawChart = () => {
      drawnWidth = chartWidth();
      chartWrap.replaceChildren(lineChart(series, { yMin: 1, yMax: MAX_SCORE, hidden: hidden(), width: drawnWidth }));
    };
    // Rotating the phone or resizing the window: redraw the chart (only the
    // chart, so focus on a skill chip stays put).
    if (typeof ResizeObserver === 'function') {
      let queued = false;
      const observer = new ResizeObserver(() => {
        if (!chartWrap.isConnected) return observer.disconnect(); // view re-rendered
        // Redraw on the next frame, not inside the callback: changing the chart's
        // size there makes WebKit report "ResizeObserver loop completed…".
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
          queued = false;
          if (chartWrap.isConnected && chartWidth() !== drawnWidth) drawChart();
        });
      });
      observer.observe(chartWrap);
    }
    const draw = () => {
      drawChart();
      const pick = (key) => {
        ui.skills = toggleChartSkill(ui.skills, key);
        draw();
      };
      keepFocus(legend, () =>
        legend.replaceChildren(
          h(
            'button',
            {
              type: 'button',
              class: 'chip',
              'aria-pressed': String(ui.skills.size === 0),
              dataset: { focusKey: 'skill-all' },
              onclick: () => pick(''),
            },
            'All',
          ),
          ...series.map((s) =>
            h(
              'button',
              {
                type: 'button',
                class: 'chip',
                'aria-pressed': String(ui.skills.has(s.key)),
                dataset: { focusKey: `skill-${s.key}` },
                onclick: () => pick(s.key),
              },
              h('span', { class: 'legend-marker', style: { color: s.color } }, markerIcon(s.marker)),
              s.label,
            ),
          ),
        ),
      );
    };
    draw();
    chartCard.append(legend, chartWrap);
  }
  container.append(chartCard);

  // History
  container.append(
    h('div', { class: 'section-label' }, 'History'),
    h(
      'ul',
      { class: 'list' },
      ratings
        .slice()
        .reverse()
        .map((r) =>
          h(
            'li',
            {},
            h(
              'button',
              { class: 'list-item', type: 'button', onclick: () => openRatingForm(playerId, r) },
              h(
                'div',
                { class: 'grow' },
                h('div', { class: 'title' }, formatDate(r.date)),
                h(
                  'div',
                  { class: 'sub' },
                  SKILLS.filter((s) => r.scores[s.key])
                    .map((s) => `${s.label} ${r.scores[s.key]}`)
                    .join(' · '),
                ),
                r.notes ? h('div', { class: 'sub' }, r.notes) : null,
              ),
              h('span', { class: 'score-pill' }, round1(average(r.scores) ?? 0).toFixed(1)),
            ),
          ),
        ),
    ),
  );
}

/** One change figure: +n / −n / 0, or blank when the skill wasn't scored twice. */
function deltaCell(d, label) {
  if (d === undefined) return h('span', { class: 'delta' });
  const text = d > 0 ? `+${d}` : d < 0 ? `−${Math.abs(d)}` : '0';
  return h(
    'span',
    { class: ['delta', d > 0 && 'up', d < 0 && 'down'], title: label, 'aria-label': `${label}: ${text}` },
    text,
  );
}

// ---------- rating form ----------

export function openRatingForm(playerId, rating = null) {
  const player = store.get('players', playerId);
  const draftKey = `rating:${playerId}:${rating?.id ?? 'new'}`;
  // The player (or the rating opened from the history) was permanently
  // deleted, e.g. in another tab: never save it back, and drop the draft.
  const deletedLabel = () =>
    !store.get('players', playerId) ? 'player' : rating && !store.get('ratings', rating.id) ? 'rating' : null;
  if (deletedLabel()) {
    refuseDeletedRecord(deletedLabel(), draftKey);
    return;
  }
  const today = todayISO();
  const name = player?.name || 'This player';
  const joined = () => joinedDate(store.get('players', playerId) || player);
  const ratedOn = (date) => ratingOnDate(store.getAll('ratings'), playerId, date);

  // The form is always about the selected date: a rated date is edited (its
  // scores chosen), any other date gets a new rating. `loadedDate` is the date
  // whose rating (or blank) the scores came from; `touched` turns true once
  // the coach changes a score or the notes. A rating records only what was
  // observed: earlier scores are hints, never chosen for a new rating.
  const state = { date: '', scores: {}, notes: '', touched: false, loadedDate: '', joinedChange: null };
  const load = (date) => {
    const r = ratedOn(date);
    Object.assign(state, { scores: { ...(r?.scores || {}) }, notes: r?.notes || '', touched: false, loadedDate: date });
  };
  const startDate = rating?.date || today;
  state.date = startDate;
  load(startDate);
  // "Unsaved changes" are measured against what the form opened with.
  const snapshot = () =>
    JSON.stringify([state.date, state.notes, SKILLS.map((s) => state.scores[s.key] ?? null), state.joinedChange]);
  const openedWith = snapshot();
  // If Back closed this form earlier with changes (R25), its in-memory draft comes back.
  const draft = getDraft(draftKey);
  if (draft) Object.assign(state, draft, { scores: { ...draft.scores } });

  const dateInput = h('input', { class: 'input', type: 'date', value: state.date, max: today, id: 'rating-date' });
  const modeLabel = h('span', { class: 'rating-mode badge', 'aria-live': 'polite' });
  const dateError = h('span', { class: 'error', hidden: true });
  const joinedText = h('span', { class: 'joined-text' });
  const joinedButton = h('button', { class: 'btn btn-sm', type: 'button' });
  const joinedNote = h('div', { class: 'joined-note', hidden: true }, joinedText, joinedButton);
  // A refused save makes the Joined note the date's error (R30), without hiding it.
  joinedText.id = 'rating-joined-note';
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
    { class: 'textarea', rows: 2, placeholder: 'What went well, what to work on…', id: 'rating-notes' },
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
    const date = state.date;
    const existing = ratedOn(date);
    // The notes box shows the notes that will be saved (a loaded date brings its own).
    if (notes.value !== state.notes) notes.value = state.notes;
    modeLabel.textContent = existing ? `Editing ${formatShortDate(date)} rating` : 'New rating';
    // Typed scores kept on a date that already has its own rating.
    const other = existing && state.loadedDate !== date;
    banner.hidden = !other;
    if (other) {
      bannerText.textContent = `${formatShortDate(date)} is already rated — saving will update it`;
      bannerButton.textContent = `Show ${formatShortDate(date)}'s scores`;
    }
    // Before the Joined date: say so, and offer to move it (applied only on save).
    const before = ratingDateProblem(date, { today, joined: joined() }) === 'before-joined';
    if (!before) state.joinedChange = null;
    joinedNote.hidden = !before;
    if (before) {
      joinedText.textContent = state.joinedChange
        ? `Joined date will change to ${formatShortDate(date)} when you save`
        : `Before ${name}'s Joined date (${formatShortDate(joined())})`;
      joinedButton.textContent = state.joinedChange
        ? 'Keep Joined date'
        : `Change Joined date to ${formatShortDate(date)}`;
    }
    if (!before || state.joinedChange) markJoinedError(false);
    // Hints: each skill's latest score before this date, with its date.
    const hints = scoresBefore(store.getAll('ratings'), playerId, date);
    for (const { s, btns, status, hint } of rows) {
      btns.forEach((b, i) => b.setAttribute('aria-pressed', String(state.scores[s.key] === i + 1)));
      status.textContent = state.scores[s.key] ? '' : 'Not observed';
      status.hidden = Boolean(state.scores[s.key]);
      const last = hints[s.key];
      hint.textContent = last ? `Last: ${last.score} · ${formatShortDate(last.date)}` : '';
      if (!last) hint.remove();
      else if (!hint.isConnected) status.before(hint);
    }
    if (del) del.hidden = !existing;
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

  const save = h('button', { class: 'btn btn-primary', type: 'button' }, icon('check'), 'Save rating');
  const del = h(
    'button',
    { class: 'btn btn-ghost left', type: 'button', style: { color: 'var(--c-bad)' } },
    icon('trash'),
    'Delete rating',
  );

  const isDirty = () => snapshot() !== openedWith;
  let keptDraft = false;
  const m = openModal({
    isDirty,
    // Back closes at once (R25): keep the form as a draft and offer to resume.
    onBackDismiss: () => {
      if (!isDirty()) return;
      keptDraft = true;
      setDraft(draftKey, { ...state, scores: { ...state.scores } });
      toast('Draft kept', { action: { label: 'Resume', onClick: () => openRatingForm(playerId, rating) } });
    },
    onClose: () => {
      if (!keptDraft) clearDraft(draftKey);
    },
    title: `${ratedOn(startDate) ? 'Edit rating' : 'Rate'} · ${player?.name || ''}`,
    body: [
      h(
        'div',
        { class: 'field' },
        h('div', { class: 'rating-date-head' }, h('label', { for: 'rating-date' }, 'Date'), modeLabel),
        dateInput,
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
      h('div', { class: 'field' }, h('label', { for: 'rating-notes' }, 'Notes'), notes),
    ],
    footer: h(
      'div',
      { class: 'form-actions' },
      del,
      h('button', { class: 'btn', type: 'button', onclick: () => m.requestClose() }, 'Cancel'),
      save,
    ),
  });
  update();

  let saving = false;
  save.addEventListener('click', async () => {
    if (saving) return;
    if (deletedLabel()) {
      refuseDeletedRecord(deletedLabel(), draftKey);
      m.close();
      return;
    }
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
    const rec = normalizeRating({ playerId, date: state.date, scores: state.scores, notes: state.notes });
    const errors = validateRating(rec);
    // Anything else (no score, an impossible score) is about the scores.
    const other = Object.entries(errors).find(([k]) => k !== 'date')?.[1];
    setFieldError(scoreGrid, scoresError, dateMsg ? '' : other);
    if (dateMsg) {
      dateInput.focus();
      return;
    }
    if (other) {
      scoreGrid.scrollIntoView({ block: 'center' });
      scoreGrid.querySelector('.score-btn')?.focus({ preventScroll: true });
      return;
    }
    // The save rule: a new rating saves at once (with Undo); amending a rating
    // (owner's rule: ratings may be shown to parents) or moving the Joined date
    // (a side effect on attendance) asks first, listing exactly what changes.
    const existing = ratedOn(state.date);
    const changes = ratingChanges(existing, rec);
    const when = formatShortDate(rec.date);
    if (state.joinedChange) {
      const from = formatShortDate(joined());
      changes.push(`Joined date ${from} → ${when} (attendance will now count from ${when})`);
    }
    if (existing && !changes.length) {
      m.close();
      toast('No changes');
      return;
    }
    saving = true;
    try {
      if (existing || state.joinedChange) {
        const ok = await confirmChanges({ title: 'Save these changes?', changes, confirmLabel: 'Save changes' });
        if (!ok) return; // back to the form, nothing lost
      }
      const result = saveRatingChange({ rating: { ...rec, id: existing?.id }, joinedOn: state.joinedChange });
      if (!result) return; // save-error toast already shown; keep form open
      m.close();
      toastWithUndo(existing ? `Updated ${name}'s ${when} rating` : `Rated ${name} for ${when}`, result.undo);
    } finally {
      saving = false;
    }
  });

  del.addEventListener('click', async () => {
    const existing = ratedOn(state.date);
    if (!existing) return;
    // Deleting is permanent: confirm, listing what goes.
    const ok = await confirmChanges({
      title: `Delete ${name}'s ${formatShortDate(existing.date)} rating?`,
      intro: "This can't be undone.",
      changes: SKILLS.filter((sk) => existing.scores?.[sk.key]).map((sk) => `${sk.label} ${existing.scores[sk.key]}`),
      confirmLabel: 'Delete rating',
      danger: true,
    });
    if (!ok) return;
    if (!deleteRatingsOn(playerId, existing.date)) return;
    m.close();
    toast('Rating deleted');
  });
}
