// Modal that renders as a bottom sheet on phones and a centred dialog on
// larger screens (see .modal in components.css).

import { h } from '../utils/dom.js';
import { icon } from './icons.js';

const open = [];
let nextId = 0;

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && open.length) open[open.length - 1].requestClose();
});

/**
 * Only the top-most modal is interactive: every other top-level element
 * (the app, lower modals) gets `inert`, so Tab, screen readers and taps can't
 * reach it. The toast region stays live so messages are still announced.
 */
function syncInert() {
  const top = open[open.length - 1]?.backdrop ?? null;
  for (const el of document.body.children) {
    if (el.tagName === 'SCRIPT' || el.id === 'toast-root' || el.id === 'blocked-banner') continue;
    el.inert = Boolean(top) && el !== top;
  }
}

// ---------- Back button ----------
// Each open modal owns one history entry (same URL, state { acModal: depth }),
// so the browser/Android Back button closes the top sheet instead of changing
// page. When a modal is closed another way (Save, Cancel, X) while its entry
// is current, we step back over that entry ourselves; those pops are ours to
// ignore, and the modal's onClose waits for them so that code navigating right
// after a confirm isn't undone by our own history.back().

let ownPops = 0;
const afterOwnPop = [];

window.addEventListener('popstate', (e) => {
  if (ownPops > 0) {
    ownPops--;
    afterOwnPop.shift()?.();
    return;
  }
  // Changing location.hash also fires popstate. If the URL is no longer the
  // one the modals opened on, the page itself moved on (e.g. Save → player
  // page): just close them. Otherwise this is Back over a modal's own entry.
  const top = open[open.length - 1];
  if (top && location.href !== top.openedOn) {
    while (open.length) open[open.length - 1].close({ fromHistory: true });
    return;
  }
  const depth = Number.isInteger(e.state?.acModal) ? e.state.acModal : 0;
  closeAbove(depth);
});

/**
 * Back was pressed: close modals above `depth` at once. No "Discard changes?"
 * here: on iOS the swipe-back has already finished navigating before popstate
 * fires, so a question would only flicker (R25). Forms keep a draft instead
 * (onBackDismiss).
 */
function closeAbove(depth) {
  while (open.length > depth) {
    const top = open[open.length - 1];
    top.onBackDismiss?.();
    top.close({ fromHistory: true });
  }
}

/** Where to put focus back: the opener, or its re-rendered twin (same data-focus-key). */
function returnFocus(opener, key) {
  const target = opener?.isConnected
    ? opener
    : key
      ? document.querySelector(`[data-focus-key="${CSS.escape(key)}"]`)
      : null;
  target?.focus?.({ preventScroll: true });
}

/**
 * Open a dialog: a bottom sheet on phones, a centred dialog on wider screens.
 * @param {{ title: string, body: Node|Node[], footer?: Node, onClose?: () => void,
 *           isDirty?: () => boolean, onBackDismiss?: () => void }} opts
 *   isDirty: for forms. When it returns true, dismissing (backdrop tap, Escape,
 *   the X, or a Cancel button wired to requestClose) asks "Discard changes?" first.
 *   onBackDismiss: called just before Back closes this modal (no question is
 *   asked on Back); forms use it to keep a draft.
 *   beforeClose: called by requestClose (X, Cancel, Escape, backdrop) after any
 *   "Discard changes?"; return false to stay open (the rating run shows its
 *   summary instead of closing). Not called on Back or close().
 * @returns {{ close: () => void, requestClose: () => Promise<boolean>, el: HTMLElement }}
 *   close(): close now (e.g. after saving). requestClose(): close unless the
 *   coach chooses to keep editing; resolves to whether it closed.
 */
export function openModal({ title, body, footer, onClose, isDirty, onBackDismiss, beforeClose }) {
  const previouslyFocused = document.activeElement;
  const previousKey = previouslyFocused?.closest?.('[data-focus-key]')?.dataset.focusKey ?? null;
  const titleId = `modal-title-${++nextId}`;

  const closeBtn = h('button', { class: 'btn btn-ghost btn-icon', type: 'button', 'aria-label': 'Close' }, icon('x'));
  const dialog = h(
    'div',
    { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
    h('div', { class: 'modal-head' }, h('h3', { id: titleId }, title), closeBtn),
    h('div', { class: 'modal-body' }, body),
    footer ? h('div', { class: 'modal-foot' }, footer) : null,
  );
  const backdrop = h('div', { class: 'modal-backdrop' }, dialog);

  let closed = false;
  let depth = 0; // this modal's history entry: { acModal: depth }
  const api = {
    el: dialog,
    backdrop,
    openedOn: location.href,
    onBackDismiss,
    /** Close now. `fromHistory`: Back already removed our history entry. */
    close({ fromHistory = false } = {}) {
      if (closed) return;
      closed = true;
      backdrop.remove();
      open.splice(open.indexOf(api), 1);
      syncInert();
      if (!open.length) document.body.style.overflow = '';
      returnFocus(previouslyFocused, previousKey);

      // Still on our own entry (no navigation since we opened): step back over it.
      // If the page navigated meanwhile (e.g. Save → player page), leave history alone.
      let finished = false;
      const finish = () => {
        if (!finished) {
          finished = true;
          onClose?.();
        }
      };
      if (!fromHistory && history.state?.acModal === depth) {
        ownPops++;
        afterOwnPop.push(finish);
        history.back();
        setTimeout(finish, 1000); // only if the popstate never comes (normally a few ms)
      } else {
        finish();
      }
    },
    async requestClose() {
      if (closed || asking) return false;
      if (isDirty?.()) {
        asking = true;
        const discard = await confirmDialog({
          title: 'Discard changes?',
          message: "What you've entered in this form hasn't been saved.",
          confirmLabel: 'Discard',
          cancelLabel: 'Keep editing',
          danger: true,
        });
        asking = false;
        if (!discard) return false;
      }
      if (beforeClose?.() === false) return false;
      api.close();
      return true;
    },
  };
  let asking = false;

  closeBtn.addEventListener('click', () => api.requestClose());
  backdrop.addEventListener('mousedown', (e) => {
    if (e.target === backdrop) api.requestClose();
  });

  document.body.append(backdrop);
  document.body.style.overflow = 'hidden';
  open.push(api);
  depth = open.length;
  // Keep the page's `from` (router.js) so a re-render under the sheet still
  // shows the right Back link; a sheet is never a Back target itself.
  history.pushState({ ...history.state, acModal: depth }, '');
  syncInert();

  // Focus the first field (or the close button) for keyboard users.
  requestAnimationFrame(() => {
    const first = dialog.querySelector('input:not([type=hidden]), select, textarea') || closeBtn;
    // Avoid popping the keyboard on phones for long forms; focus only on wider screens.
    if (window.matchMedia('(min-width: 640px)').matches || first === closeBtn) first.focus({ preventScroll: true });
  });

  return api;
}

/**
 * Promise-based confirmation dialog; resolves true when confirmed.
 * Pass cancelLabel: null for a single-button notice.
 */
export function confirmDialog({
  title = 'Are you sure?',
  message = '',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
} = {}) {
  return ask({ title, body: h('p', { class: 'pre-line' }, message), confirmLabel, cancelLabel, danger });
}

/**
 * Confirm a save that changes existing data, listing exactly what changes
 * (the app-wide save rule): `changes` are lines such as "Defending 5 → 4"
 * or "5 players". Generic: nothing here knows what is being changed.
 * @returns {Promise<boolean>} true when confirmed
 */
export function confirmChanges({ title, intro = '', changes = [], confirmLabel, danger = false }) {
  const body = [
    intro ? h('p', {}, intro) : null,
    h(
      'ul',
      { class: 'change-list' },
      changes.map((line) => h('li', {}, line)),
    ),
  ];
  return ask({ title, body, confirmLabel, cancelLabel: 'Cancel', danger });
}

function ask({ title, body, confirmLabel, cancelLabel, danger }) {
  return new Promise((resolve) => {
    let result = false;
    const cancel = cancelLabel ? h('button', { class: 'btn', type: 'button' }, cancelLabel) : null;
    const ok = h('button', { class: ['btn', danger ? 'btn-danger' : 'btn-pitch'], type: 'button' }, confirmLabel);
    const m = openModal({
      title,
      body,
      footer: h('div', { class: 'form-actions' }, cancel, ok),
      onClose: () => resolve(result),
    });
    cancel?.addEventListener('click', () => m.close());
    ok.addEventListener('click', () => {
      result = true;
      m.close();
    });
    // Focus the safe choice (Cancel / Keep editing), so Enter or a stray tap
    // never confirms something destructive. One-button notices focus OK.
    requestAnimationFrame(() => (cancel ?? ok).focus());
  });
}
