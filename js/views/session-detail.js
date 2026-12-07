// One group session: drill plan (pick from library, reorder) + attendance register.

import * as store from '../store.js';
import { h, add, setTitle } from '../utils/dom.js';
import { href } from '../router.js';
import { icon } from '../ui/icons.js';
import { openModal } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { formatDuration, plural } from '../utils/format.js';
import { formatDate, todayISO, nowTime } from '../utils/date.js';
import {
  sessionDrills,
  totalDuration,
  moveDrill,
  removeDrillAt,
  sessionRoster,
  attendanceSummary,
  nextAttendance,
  setAttendance,
  markUnmarked,
  ATTENDANCE_LABEL,
  sessionLabel,
  sessionStarted,
  sessionRatings,
  rateButtonLabel,
} from '../models/sessions.js';
import { openRatingRun } from './rating-run.js';
import { openRatingForm } from './progress.js';
import { SKILLS } from '../models/ratings.js';
import { markerIcon } from '../ui/chart.js';
import { filterDrills, equipmentFor } from '../models/drills.js';
import { openSessionForm } from './sessions.js';
import { drillCard, openDrillForm } from './drills.js';
import { backLink, emptyState } from './shared.js';

export function render(container, { id }) {
  const session = store.get('sessions', id);
  if (!session) {
    setTitle('Session');
    container.append(
      backLink(href('/sessions'), 'Sessions'),
      emptyState({ iconName: 'sessions', text: 'This session no longer exists.' }),
    );
    return;
  }
  setTitle(`${session.ageGroup} session`, { backLabel: sessionLabel(session) });

  const drills = store.getAll('drills');
  const planned = sessionDrills(session, drills);
  const mins = totalDuration(session, drills);

  add(
    container,
    backLink(href('/sessions'), 'Sessions'),
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        { class: 'grow' },
        h('h2', {}, session.title || `${session.ageGroup} training`),
        h(
          'div',
          { class: 'row muted' },
          h('span', { class: 'badge' }, session.ageGroup),
          formatDate(session.date),
          session.time ? ` · ${session.time}` : '',
          session.location ? ` · ${session.location}` : '',
        ),
      ),
      h(
        'button',
        {
          class: 'btn btn-sm',
          dataset: { focusKey: 'edit' },
          'aria-label': `Edit session ${session.title || `${session.ageGroup} training`}`,
          onclick: () => openSessionForm(session),
        },
        icon('edit'),
        'Edit',
      ),
    ),
    session.notes ? h('p', { class: 'pre-line muted' }, session.notes) : null,
  );

  // ---- Register first: it's what the coach needs on the pitch.
  container.append(registerCard(session));

  // ---- Plan
  const planCard = h(
    'section',
    { class: 'card' },
    h(
      'div',
      { class: 'card-head' },
      h('h3', {}, 'Session plan'),
      h('span', { class: 'badge badge-muted' }, `${plural(planned.length, 'drill')} · ${formatDuration(mins)}`),
    ),
    planned.length
      ? h(
          'div',
          { class: 'drill-list' },
          planned.map((d, i) =>
            drillCard(d, {
              index: i,
              showEdit: false,
              extra: h(
                'span',
                { class: 'reorder', onclick: (e) => e.preventDefault() },
                h(
                  'button',
                  {
                    class: 'btn btn-ghost btn-icon btn-sm',
                    type: 'button',
                    'aria-label': `Move ${d.name} up`,
                    disabled: i === 0,
                    dataset: { focusKey: `up-${d.id}` },
                    onclick: () => store.upsert('sessions', moveDrill(session, i, -1)),
                  },
                  icon('arrow-up'),
                ),
                h(
                  'button',
                  {
                    class: 'btn btn-ghost btn-icon btn-sm',
                    type: 'button',
                    'aria-label': `Move ${d.name} down`,
                    disabled: i === planned.length - 1,
                    dataset: { focusKey: `down-${d.id}` },
                    onclick: () => store.upsert('sessions', moveDrill(session, i, 1)),
                  },
                  icon('arrow-down'),
                ),
                h(
                  'button',
                  {
                    class: 'btn btn-ghost btn-icon btn-sm',
                    type: 'button',
                    'aria-label': `Remove ${d.name}`,
                    onclick: () => store.upsert('sessions', removeDrillAt(session, i)),
                  },
                  icon('x'),
                ),
              ),
            }),
          ),
        )
      : h('p', { class: 'muted' }, 'No drills yet.'),
    h(
      'div',
      { class: 'row', style: { marginTop: 'var(--s-3)' } },
      h(
        'button',
        { class: 'btn btn-primary', type: 'button', onclick: () => openDrillPicker(session.id) },
        icon('plus'),
        'Add drills',
      ),
    ),
  );
  container.append(planCard);
  add(container, ratingsCard(session, store.getAll('players')));

  const kit = equipmentFor(planned);
  if (kit.length) {
    container.append(
      h(
        'section',
        { class: 'card' },
        h('h3', {}, 'Kit list'),
        h(
          'ul',
          { class: 'points' },
          kit.map((k) => h('li', {}, k)),
        ),
      ),
    );
  }
}

/** Once the session has started: "Rate players (N)" for who came, or how to get there. */
function rateAction(session, players) {
  if (!sessionStarted(session, { today: todayISO(), now: nowTime() })) return null;
  const { rated, notRated } = sessionRatings(session, players, store.getAll('ratings'));
  const n = rated.length + notRated.length;
  if (!n) return h('p', { class: 'muted rate-hint' }, 'Mark who came (Present or Late) to rate them.');
  // Part-way through: carry on with who's left. Otherwise everyone, from the first.
  const only = rated.length && notRated.length ? notRated.map((p) => p.id) : null;
  return h(
    'button',
    {
      class: 'btn btn-pitch rate-players',
      type: 'button',
      dataset: { focusKey: 'rate-players' },
      onclick: () => openRatingRun(session.id, { only }),
    },
    icon('progress'),
    rateButtonLabel(rated.length, n),
  );
}

/**
 * Ratings made from this session: "Ratings · 7 of 9 rated", a row per rated
 * player (each skill's marker and score, "–" when not observed; tap to edit),
 * and who's not rated yet with a Rate button (the run, starting there).
 */
function ratingsCard(session, players) {
  if (!sessionStarted(session, { today: todayISO(), now: nowTime() })) return null;
  const { rated, notRated } = sessionRatings(session, players, store.getAll('ratings'));
  const total = rated.length + notRated.length;
  if (!total) return null;
  const ratedRows = rated.map(({ player, rating, separate }) =>
    h(
      'li',
      {},
      h(
        'button',
        {
          class: 'list-item rated-row',
          type: 'button',
          dataset: { focusKey: `rated-${player.id}` },
          onclick: () =>
            openRatingForm(player.id, store.get('ratings', rating.id) || rating, {
              session: { id: session.id, date: session.date },
            }),
        },
        h(
          'div',
          { class: 'rated-who' },
          h('div', { class: 'title' }, player.name),
          // Made by hand or at another session that day: it counts, but say so.
          separate ? h('div', { class: 'sub' }, 'Rated separately') : null,
        ),
        h(
          'span',
          { class: 'rated-scores' },
          SKILLS.map((s) =>
            h(
              'span',
              { class: 'rated-score' },
              h('span', { class: 'legend-marker', style: { color: s.color } }, markerIcon(s.marker)),
              h('span', { class: 'visually-hidden' }, `${s.label} `),
              rating.scores?.[s.key]
                ? String(rating.scores[s.key])
                : [h('span', { 'aria-hidden': 'true' }, '–'), h('span', { class: 'visually-hidden' }, 'not observed')],
            ),
          ),
        ),
      ),
    ),
  );
  return h(
    'section',
    { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', {}, `Ratings · ${rated.length} of ${total} rated`)),
    rated.length ? h('ul', { class: 'list' }, ratedRows) : null,
    notRated.length
      ? h(
          'div',
          { class: 'not-rated' },
          h('div', { class: 'section-label' }, 'Not rated'),
          h(
            'ul',
            { class: 'list' },
            notRated.map((p) =>
              h(
                'li',
                { class: 'list-item has-actions' },
                h('div', { class: 'grow' }, h('div', { class: 'title' }, p.name)),
                h(
                  'div',
                  { class: 'row-actions' },
                  h(
                    'button',
                    {
                      class: 'btn btn-sm',
                      type: 'button',
                      dataset: { focusKey: `rate-${p.id}` },
                      'aria-label': `Rate ${p.name}`,
                      onclick: () => openRatingRun(session.id, { only: notRated.map((x) => x.id), startAt: p.id }),
                    },
                    'Rate',
                  ),
                ),
              ),
            ),
          ),
        )
      : null,
  );
}

function registerCard(session) {
  const players = store.getAll('players');
  const roster = sessionRoster(players, session);
  const sum = attendanceSummary(session, roster);

  const card = h(
    'section',
    { class: 'card' },
    h(
      'div',
      { class: 'card-head' },
      h('h3', {}, 'Register'),
      roster.length
        ? h(
            'button',
            {
              class: 'btn btn-sm',
              type: 'button',
              dataset: { focusKey: 'all-present' },
              // Fills in only players without a mark: Late/Absent already taken stay.
              // Stays enabled when nobody is left, so keyboard focus isn't dropped.
              onclick: () => {
                const fresh = store.get('sessions', session.id);
                const ids = roster.map((p) => p.id);
                const count = ids.filter((id) => !fresh.attendance?.[id]).length;
                if (!count) {
                  toast('Everyone already has a mark');
                  return;
                }
                if (store.upsert('sessions', markUnmarked(fresh, ids)))
                  toast(`${plural(count, 'player')} marked present`);
              },
            },
            icon('check'),
            'Mark rest present',
          )
        : null,
    ),
  );

  if (!roster.length) {
    card.append(
      h(
        'p',
        { class: 'muted' },
        `No ${session.ageGroup} players on the roster yet. `,
        h('a', { href: href('/players') }, 'Add players'),
      ),
    );
    return card;
  }

  add(
    card,
    h(
      'div',
      { class: 'att-summary' },
      h('span', { class: 'badge badge-ok' }, `${sum.present} present`),
      h('span', { class: 'badge badge-warn' }, `${sum.late} late`),
      h('span', { class: 'badge badge-bad' }, `${sum.absent} absent`),
      sum.unmarked ? h('span', { class: 'badge badge-muted' }, `${sum.unmarked} unmarked`) : null,
    ),
    rateAction(session, players),
    h('p', { class: 'muted hint-line' }, 'Tap a player: present → late → absent → clear'),
    h(
      'div',
      { class: 'att-grid' },
      roster.map((p) => {
        const status = session.attendance?.[p.id] || '';
        return h(
          'button',
          {
            type: 'button',
            dataset: { focusKey: `att-${p.id}` },
            class: ['att-tile', status && `is-${status}`],
            'aria-label': `${p.name}: ${status ? ATTENDANCE_LABEL[status] : 'not marked'}. Tap to change.`,
            onclick: () => {
              const fresh = store.get('sessions', session.id);
              store.upsert('sessions', setAttendance(fresh, p.id, nextAttendance(fresh.attendance?.[p.id])));
            },
          },
          h('span', { class: 'att-name' }, p.name),
          h('span', { class: 'att-status' }, status ? ATTENDANCE_LABEL[status] : '—'),
          p.ageGroup !== session.ageGroup ? h('span', { class: 'att-guest' }, p.ageGroup) : null,
        );
      }),
    ),
    guestPicker(session, players, roster),
  );
  return card;
}

/** Add a player from another age group (e.g. playing up). */
function guestPicker(session, players, roster) {
  const inRoster = new Set(roster.map((p) => p.id));
  const others = players.filter((p) => !p.archived && !inRoster.has(p.id)).sort((a, b) => a.name.localeCompare(b.name));
  if (!others.length) return null;
  const select = h(
    'select',
    { class: 'select', 'aria-label': 'Add guest player' },
    h('option', { value: '' }, '+ Add player from another group…'),
    others.map((p) => h('option', { value: p.id }, `${p.name} (${p.ageGroup})`)),
  );
  select.addEventListener('change', () => {
    if (!select.value) return;
    const fresh = store.get('sessions', session.id);
    store.upsert('sessions', setAttendance(fresh, select.value, 'present'));
  });
  return h('div', { style: { marginTop: 'var(--s-3)' } }, select);
}

function openDrillPicker(sessionId) {
  const session = store.get('sessions', sessionId);
  const state = { query: '', allAges: false, selected: new Set() };
  const listEl = h('div', { class: 'picker-list' });
  const addBtn = h('button', { class: 'btn btn-primary', type: 'button' }, 'Add drills');

  const refresh = () => {
    const all = store.getAll('drills');
    const list = filterDrills(all, { query: state.query, ageGroup: state.allAges ? '' : session.ageGroup });
    const already = new Set(store.get('sessions', sessionId)?.drillIds || []);
    listEl.replaceChildren(
      ...(list.length
        ? list.map((d) => {
            // A drill already in the plan can't be added twice (R14): repeats would
            // also repeat the reorder buttons' focus keys.
            const inPlan = already.has(d.id);
            const cb = h('input', { type: 'checkbox', checked: !inPlan && state.selected.has(d.id), disabled: inPlan });
            cb.addEventListener('change', () => {
              if (cb.checked) state.selected.add(d.id);
              else state.selected.delete(d.id);
              updateBtn();
            });
            return h(
              'label',
              { class: ['picker-item', inPlan && 'is-in-plan'] },
              cb,
              h(
                'span',
                { class: 'grow' },
                h('span', { class: 'title' }, d.name),
                h(
                  'span',
                  { class: 'sub' },
                  [formatDuration(d.durationMin), d.equipment.join(', ')].filter(Boolean).join(' · '),
                ),
              ),
              inPlan ? h('span', { class: 'badge badge-muted' }, 'In plan') : null,
            );
          })
        : [h('p', { class: 'muted' }, all.length ? 'No drills match.' : 'Your drill library is empty.')]),
    );
  };
  const updateBtn = () => {
    addBtn.textContent = state.selected.size ? `Add ${plural(state.selected.size, 'drill')}` : 'Add drills';
    addBtn.disabled = !state.selected.size;
  };

  const search = h('input', {
    class: 'input',
    type: 'search',
    placeholder: 'Search drills',
    'aria-label': 'Search drills',
  });
  search.addEventListener('input', () => {
    state.query = search.value;
    refresh();
  });
  const allAges = h('input', { type: 'checkbox' });
  allAges.addEventListener('change', () => {
    state.allAges = allAges.checked;
    refresh();
  });

  const m = openModal({
    title: 'Add drills',
    body: [
      search,
      h(
        'div',
        { class: 'row', style: { justifyContent: 'space-between' } },
        h('label', { class: 'switch' }, allAges, `Show drills for all ages (not just ${session.ageGroup})`),
      ),
      listEl,
    ],
    footer: h(
      'div',
      { class: 'form-actions' },
      h(
        'button',
        {
          class: 'btn left',
          type: 'button',
          onclick: () =>
            openDrillForm(null, {
              onSaved: (d) => {
                state.selected.add(d.id);
                refresh();
                updateBtn();
              },
            }),
        },
        icon('plus'),
        'Create drill',
      ),
      h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, 'Cancel'),
      addBtn,
    ),
  });

  addBtn.addEventListener('click', () => {
    const fresh = store.get('sessions', sessionId);
    // Keep the order the drills appear in the picker; skip any added meanwhile.
    const order = filterDrills(store.getAll('drills'), {})
      .map((d) => d.id)
      .filter((x) => state.selected.has(x) && !fresh.drillIds.includes(x));
    if (!order.length) {
      m.close(); // everything picked was added meanwhile
      return;
    }
    if (!store.upsert('sessions', { ...fresh, drillIds: [...fresh.drillIds, ...order] })) return;
    toast(`Added ${plural(order.length, 'drill')}`);
    m.close();
  });

  refresh();
  updateBtn();
}
