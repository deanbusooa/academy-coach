// Rate players from a session: one sheet, one player per screen (the rating
// panel with the date fixed to the session's), Save & next / Skip, then a
// summary in the same sheet with Undo per rating made in this run.
// Built for the pitch: one hand, few taps. Skip and Save & next sit at
// opposite ends of the footer so Skip (no confirm) isn't hit by mistake.

import * as store from '../store.js';
import { h } from '../utils/dom.js';
import { icon } from '../ui/icons.js';
import { openModal, confirmChanges } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { getDraft, setDraft, clearDraft } from '../ui/drafts.js';
import { playersToRate, sessionLabel } from '../models/sessions.js';
import { runSummary } from '../models/ratings.js';
import { saveRatingChange } from '../actions.js';
import { createRatingPanel } from './rating-panel.js';
import { tooSoonAfter } from '../utils/tap-guard.js';

/**
 * The run's progress, kept in memory until its summary closes or a new run
 * starts, so "View summary", "Resume" and Undo still work after Back closed it.
 * { sessionId, date, label, results: [{ playerId, name, outcome, undo, note }], index, returnToSummary, open }
 */
let run = null;

const draftKey = (r, playerId) => `rating-run:${r.sessionId}:${playerId}:${r.date}`;

/**
 * Open the run for a session.
 * @param {string} sessionId
 * @param {{ startAt?: string, summary?: boolean, only?: string[] }} [opts]
 *   only: a new run over just these players (the session's Ratings card: who's
 *   not rated yet), starting at `startAt` if given;
 *   startAt: continue this session's run at that player (Resume, "Rate <name>");
 *   summary: show this session's run summary ("View summary").
 *   Without either, a new run starts at the first player. A toast's action that
 *   comes late is safe: nothing happens while this session's run sheet is open,
 *   "View summary" after the summary closed just says so, and "Resume" after
 *   that starts a new run at the player (their draft is still kept).
 */
export function openRatingRun(sessionId, { startAt = null, summary = false, only = null } = {}) {
  if (run?.open && run.sessionId === sessionId) return;
  const session = store.get('sessions', sessionId);
  const continuing = !only && run && run.sessionId === sessionId && (startAt || summary);
  if (summary && !continuing) {
    toast('That summary has closed');
    return;
  }
  if (!continuing) {
    if (!session) return;
    const players = playersToRate(session, store.getAll('players')).filter((p) => !only || only.includes(p.id));
    if (!players.length) return;
    run = {
      sessionId,
      date: session.date,
      label: sessionLabel(session),
      results: players.map((p) => ({ playerId: p.id, name: p.name, outcome: 'not reached', undo: null, note: '' })),
      index: 0,
      returnToSummary: false,
    };
  }
  const r = run;
  r.open = true;

  let mode = 'player'; // or 'summary'
  let panel = null;
  let keepRun = false; // Back closed the run mid-way: keep it for View summary / Resume
  let saving = false;

  const content = h('div', { class: 'run-content' });
  const footer = h('div', { class: 'run-actions' });
  const current = () => r.results[r.index];

  const m = openModal({
    title: `Rate players · ${r.label}`,
    body: content,
    footer,
    isDirty: () => mode === 'player' && Boolean(panel?.isDirty()),
    // ×, Cancel, Escape mid-run: what's saved stays saved; show the summary so far.
    beforeClose: () => {
      if (mode === 'summary') return true;
      clearDraft(draftKey(r, current().playerId));
      showSummary();
      return false;
    },
    // Back or swipe mid-run closes at once (R25): keep typed scores as a draft
    // and offer the summary in a toast.
    onBackDismiss: () => {
      if (mode !== 'player') return;
      keepRun = true;
      const counts = runSummary(
        r.results.filter((x) => x.outcome !== 'not reached'),
        ', ',
      );
      toast(counts || 'Nobody rated yet', {
        action: { label: 'View summary', onClick: () => openRatingRun(r.sessionId, { summary: true }) },
      });
      const { playerId } = current();
      if (panel?.isDirty()) {
        setDraft(draftKey(r, playerId), { ...panel.state, scores: { ...panel.state.scores } });
        toast('Draft kept', {
          action: { label: 'Resume', onClick: () => openRatingRun(r.sessionId, { startAt: playerId }) },
        });
      }
    },
    onClose: () => {
      r.open = false;
      if (!keepRun && run === r) run = null;
    },
  });
  const body = m.el.querySelector('.modal-body');

  function showPlayer(i) {
    r.index = i;
    const res = current();
    const session = store.get('sessions', r.sessionId);
    if (!session) {
      showSummary(); // the session was deleted (e.g. in another tab): stop here
      return;
    }
    const player = store.get('players', res.playerId);
    if (!player || player.archived) {
      res.outcome = 'not available';
      advance();
      return;
    }
    mode = 'player';
    const key = draftKey(r, res.playerId);
    panel = createRatingPanel({
      playerId: res.playerId,
      date: r.date,
      fixedDate: true,
      sessionId: r.sessionId,
      draft: getDraft(key),
      idPrefix: 'run',
    });
    const n = r.results.length;
    // Focus on the name is the move's one announcement: its name carries the position.
    const heading = h(
      'h2',
      { class: 'run-player', tabindex: '-1', 'aria-label': `Player ${i + 1} of ${n}, ${player.name}` },
      player.name,
    );
    content.replaceChildren(h('p', { class: 'run-counter muted' }, `${i + 1} of ${n}`), heading, panel.el);
    panel.update();
    const last = r.returnToSummary || i === n - 1;
    footer.replaceChildren(
      h('button', { class: 'btn', type: 'button', onclick: onSkip }, 'Skip'),
      h(
        'button',
        { class: 'btn btn-primary', type: 'button', onclick: onSave },
        icon('check'),
        last ? 'Save & finish' : 'Save & next',
      ),
    );
    body.scrollTop = 0;
    shownAt = performance.now();
    // After the sheet's own first-field focus (on opening), so the name wins.
    requestAnimationFrame(() => heading.focus({ preventScroll: true }));
  }

  function advance() {
    if (r.returnToSummary || r.index + 1 >= r.results.length) showSummary();
    else showPlayer(r.index + 1);
  }

  // A double tap must advance only one player: the footer is rebuilt in place,
  // so the second tap would land on the next player's button. Ignore taps for a
  // moment after a move (utils/tap-guard.js; browser tests can switch it off).
  let shownAt = -Infinity;
  const tooSoon = () => tooSoonAfter(shownAt, performance.now());

  function onSkip() {
    if (saving || tooSoon()) return;
    const res = current();
    clearDraft(draftKey(r, res.playerId));
    if (res.outcome === 'not reached') res.outcome = 'skipped';
    advance();
  }

  async function onSave() {
    if (saving || tooSoon()) return;
    const res = current();
    if (!store.get('players', res.playerId) || !store.get('sessions', r.sessionId)) {
      showPlayer(r.index); // gone meanwhile: showPlayer moves past it
      return;
    }
    const check = panel.validate();
    if (!check.ok) {
      check.focus();
      return;
    }
    const rec = panel.toRecord();
    const existing = panel.existing();
    const changes = panel.changes();
    const joinedOn = panel.joinedChange();
    if (existing && !changes.length) {
      res.outcome = 'unchanged';
      clearDraft(draftKey(r, res.playerId));
      advance();
      return;
    }
    saving = true;
    try {
      // The rating form's save rule: amending, or moving Joined, confirms the
      // exact changes over the panel; Cancel returns here with the scores kept.
      if (existing || joinedOn) {
        const ok = await confirmChanges({ title: 'Save these changes?', changes, confirmLabel: 'Save changes' });
        if (!ok) return;
      }
      const result = saveRatingChange({ rating: { ...rec, id: existing?.id }, joinedOn });
      if (!result) return; // save-error toast already shown; stay on this player
      Object.assign(res, { outcome: existing ? 'updated' : 'rated', undo: result.undo, note: '' });
      clearDraft(draftKey(r, res.playerId));
      advance();
    } finally {
      saving = false;
    }
  }

  /** The summary; `focusPlayerId` keeps focus on that player's row (after an Undo). */
  function showSummary(focusPlayerId = null) {
    mode = 'summary';
    panel = null;
    r.returnToSummary = false;
    const head = h('h2', { class: 'run-summary-head', tabindex: '-1' }, runSummary(r.results) || 'Nothing saved');
    const rows = r.results.map((res) => {
      const actions = [];
      if (res.undo && (res.outcome === 'rated' || res.outcome === 'updated')) {
        actions.push(
          h(
            'button',
            {
              class: 'btn btn-sm',
              type: 'button',
              'aria-label': `Undo ${res.name}'s rating`,
              onclick: () => {
                if (res.undo()) Object.assign(res, { outcome: 'undone', undo: null, note: '' });
                else Object.assign(res, { undo: null, note: 'Changed since, not undone' }); // nothing to retry
                showSummary(res.playerId);
              },
            },
            'Undo',
          ),
        );
      }
      if (res.outcome === 'skipped' || res.outcome === 'not reached') {
        actions.push(
          h(
            'button',
            {
              class: 'btn btn-sm',
              type: 'button',
              'aria-label': `Rate ${res.name}`,
              onclick: () => {
                r.returnToSummary = true;
                showPlayer(r.results.indexOf(res));
              },
            },
            'Rate',
          ),
        );
      }
      return h(
        'li',
        { class: 'run-row list-item has-actions', tabindex: '-1', dataset: { player: res.playerId } },
        h(
          'div',
          { class: 'grow' },
          h('div', { class: 'title' }, res.name),
          h('div', { class: 'sub' }, res.outcome),
          res.note ? h('div', { class: 'sub run-note', role: 'status' }, res.note) : null,
        ),
        actions.length ? h('div', { class: 'row-actions' }, actions) : null,
      );
    });
    content.replaceChildren(h('div', { class: 'run-summary' }, head, h('ul', { class: 'list' }, rows)));
    footer.replaceChildren(
      h('span', {}),
      h(
        'button',
        { class: 'btn btn-primary', type: 'button', 'aria-label': 'Done rating players', onclick: () => m.close() },
        'Done',
      ),
    );
    body.scrollTop = 0;
    const focusRow = focusPlayerId && content.querySelector(`.run-row[data-player="${CSS.escape(focusPlayerId)}"]`);
    requestAnimationFrame(() => (focusRow || head).focus({ preventScroll: focusRow ? false : true }));
  }

  if (summary && continuing) showSummary();
  else if (startAt) {
    const i = r.results.findIndex((x) => x.playerId === startAt);
    showPlayer(i < 0 ? 0 : i);
  } else showPlayer(0);
}
