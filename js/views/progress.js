// Progress: pick a player, rate skills 1–5, see trend chart + history.

import * as store from '../store.js';
import { h, add, setTitle, keepFocus } from '../utils/dom.js';
import { href } from '../router.js';
import { icon } from '../ui/icons.js';
import { openModal, confirmDialog } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { lineChart, markerIcon } from '../ui/chart.js';
import { round1, plural } from '../utils/format.js';
import { todayISO, formatDate, formatShortDate } from '../utils/date.js';
import { sortPlayers } from '../models/players.js';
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
  ratingOn,
  RUBRIC,
} from '../models/ratings.js';
import { skillBar } from './player-detail.js';
import { saveRating } from '../actions.js';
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
  const isEdit = Boolean(rating);
  const draftKey = `rating:${playerId}:${rating?.id ?? 'new'}`;
  // The player (or the rating being edited) was permanently deleted, e.g. in
  // another tab: never save it back (an orphan or recreated rating), drop the draft.
  const deletedLabel = () =>
    !store.get('players', playerId) ? 'player' : isEdit && !store.get('ratings', rating.id) ? 'rating' : null;
  if (deletedLabel()) {
    refuseDeletedRecord(deletedLabel(), draftKey);
    return;
  }
  // A rating records only what was observed this time. New ratings start with
  // every skill "Not observed"; the previous score is shown as a hint, never saved.
  const prev = latestScores(
    ratingsForPlayer(
      store.getAll('ratings').filter((r) => r.id !== rating?.id),
      playerId,
    ),
  );
  const scores = { ...(rating ? rating.scores : {}) };

  // "Unsaved changes" are measured against the real rating. If Back closed this
  // form earlier with changes (R25), that in-memory draft is filled back in.
  const openedWith = JSON.stringify([
    rating?.date || todayISO(),
    rating?.notes || '',
    SKILLS.map((s) => scores[s.key] ?? null),
  ]);
  const draft = getDraft(draftKey);
  if (draft) {
    for (const k of Object.keys(scores)) delete scores[k];
    Object.assign(scores, draft.scores);
  }

  const dateInput = h('input', {
    class: 'input',
    type: 'date',
    value: draft?.date ?? (rating?.date || todayISO()),
    required: true,
    id: 'rating-date',
  });
  const notes = h(
    'textarea',
    { class: 'textarea', rows: 2, placeholder: 'What went well, what to work on…', id: 'rating-notes' },
    draft?.notes ?? (rating?.notes || ''),
  );
  // Errors sit by the field they're about (R30): the date, or the score grid.
  const dateError = h('span', { class: 'error', hidden: true });
  const scoresError = h('span', { class: 'error', hidden: true });

  // One rating per player per date: warn when the chosen date already has one.
  const dateHint = h('p', { class: 'hint-line warn-text', hidden: true, role: 'status' });
  const updateDateHint = () => {
    const other = ratingOn(store.getAll('ratings'), playerId, dateInput.value, rating?.id);
    dateHint.hidden = !other;
    dateHint.textContent = other
      ? `${player?.name || 'This player'} already has a rating on ${formatDate(other.date)}. Saving replaces it.`
      : '';
  };
  dateInput.addEventListener('input', updateDateHint);
  dateInput.addEventListener('change', updateDateHint);
  updateDateHint();

  const rows = SKILLS.map((s) => {
    const status = h('span', { class: 'score-status' });
    const showStatus = () => {
      status.textContent = scores[s.key] ? '' : 'Not observed';
      status.hidden = Boolean(scores[s.key]);
    };
    const btns = [1, 2, 3, 4, 5].map((n) =>
      h(
        'button',
        {
          type: 'button',
          class: 'score-btn',
          'aria-label': `${s.label} ${n}`,
          'aria-pressed': String(scores[s.key] === n),
          onclick: () => {
            scores[s.key] = scores[s.key] === n ? undefined : n; // tap again: back to "Not observed"
            btns.forEach((b, i) => b.setAttribute('aria-pressed', String(scores[s.key] === i + 1)));
            showStatus();
          },
        },
        String(n),
      ),
    );
    showStatus();
    return h(
      'div',
      { class: 'score-row', dataset: { skill: s.key } },
      h(
        'span',
        { class: 'score-label' },
        h('span', { class: 'legend-marker', style: { color: s.color } }, markerIcon(s.marker)),
        s.label,
        prev[s.key]
          ? h(
              'span',
              { class: 'score-last', title: 'Score at the previous rating (not saved again)' },
              `Last: ${prev[s.key]}`,
            )
          : null,
        status,
      ),
      h('div', { class: 'score-btns', role: 'group', 'aria-label': s.label }, btns),
    );
  });

  const scoreGrid = h('div', { class: 'score-grid', role: 'group', 'aria-label': 'Scores' }, rows);
  const save = h('button', { class: 'btn btn-primary', type: 'button' }, icon('check'), 'Save rating');
  const del = isEdit
    ? h(
        'button',
        { class: 'btn btn-ghost left', type: 'button', style: { color: 'var(--c-bad)' } },
        icon('trash'),
        'Delete rating',
      )
    : null;

  // Unsaved changes = date, notes or any score differ from when the form opened.
  const formState = () => JSON.stringify([dateInput.value, notes.value, SKILLS.map((s) => scores[s.key] ?? null)]);

  const isDirty = () => formState() !== openedWith;
  let keptDraft = false;
  const m = openModal({
    isDirty,
    // Back closes at once (R25): keep the scores as a draft and offer to resume.
    onBackDismiss: () => {
      if (!isDirty()) return;
      keptDraft = true;
      setDraft(draftKey, { date: dateInput.value, notes: notes.value, scores: { ...scores } });
      toast('Draft kept', { action: { label: 'Resume', onClick: () => openRatingForm(playerId, rating) } });
    },
    onClose: () => {
      if (!keptDraft) clearDraft(draftKey);
    },
    title: `${isEdit ? 'Edit rating' : 'Rate'} · ${player?.name || ''}`,
    body: [
      h('div', { class: 'field' }, h('label', { for: 'rating-date' }, 'Date'), dateInput, dateHint, dateError),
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

  save.addEventListener('click', () => {
    if (deletedLabel()) {
      refuseDeletedRecord(deletedLabel(), draftKey);
      m.close();
      return;
    }
    const rec = normalizeRating({ ...(rating || {}), playerId, date: dateInput.value, scores, notes: notes.value });
    const errors = validateRating(rec);
    setFieldError(dateInput, dateError, errors.date);
    // Anything else (no score, an impossible score) is about the scores.
    const other = Object.entries(errors).find(([k]) => k !== 'date')?.[1];
    setFieldError(scoreGrid, scoresError, other);
    if (errors.date) {
      dateInput.focus();
      return;
    }
    if (other) {
      scoreGrid.scrollIntoView({ block: 'center' });
      scoreGrid.querySelector('.score-btn')?.focus({ preventScroll: true });
      return;
    }
    const result = saveRating(rec); // replaces any other rating on the same date
    if (!result) return; // save-error toast already shown; keep form open
    m.close();
    toast(
      result.replaced
        ? `Replaced ${player?.name || ''}'s rating for ${formatShortDate(rec.date)}`
        : isEdit
          ? 'Rating updated'
          : `Rated ${player?.name || ''} for ${formatShortDate(rec.date)}`,
    );
  });

  del?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Delete this rating?',
      message: formatDate(rating.date),
      confirmLabel: 'Delete rating',
      danger: true,
    });
    if (!ok) return;
    if (!store.remove('ratings', rating.id)) return;
    m.close();
    toast('Rating deleted');
  });
}
