// Small building blocks shared by several views.

import { h, keepFocus } from '../utils/dom.js';
import { backTarget } from '../router.js';
import { icon } from '../ui/icons.js';
import { initials } from '../utils/format.js';
import { sortPlayers } from '../models/players.js';

export function pageHead(title, ...right) {
  return h('div', { class: 'page-head' }, h('h2', {}, title), h('span', { class: 'spacer' }), ...right);
}

/**
 * "‹ <page>": back to where the coach came from (the history entry's `from`,
 * so it agrees with the browser's Back), else to the logical parent
 * (`fallbackHash`, `fallbackLabel`) after a cold start or a link from outside.
 */
export function backLink(fallbackHash, fallbackLabel = 'Back') {
  const t = backTarget(history.state, { hash: fallbackHash, label: fallbackLabel });
  const onclick = t.viaHistory
    ? (e) => {
        e.preventDefault();
        // A page link is only tappable with no sheet open, so an `acModal` here is a
        // sheet entry left behind (a reload, or a form that navigated while open):
        // step over it as well as the page's own entry, or the tap would do nothing.
        history.go(-((history.state?.acModal || 0) + 1));
      }
    : undefined;
  return h('a', { class: 'back-link', href: t.hash, onclick }, icon('chevron-left'), t.label);
}

export function emptyState({ iconName = 'ball', text, action }) {
  return h('div', { class: 'empty' }, icon(iconName), h('p', {}, text), action || null);
}

/**
 * The floating + button, plus an empty spacer that reserves room at the end of
 * the page so the last row (and its badge) can scroll clear of the +. Append it
 * last. A spacer rather than `.view:has(> .fab)`: :has() needs iOS 15.4+ and
 * didn't apply in CI's WebKit.
 */
export function fab(label, onclick) {
  const parts = document.createDocumentFragment();
  parts.append(
    h('div', { class: 'fab-spacer', 'aria-hidden': 'true' }),
    h(
      'button',
      { class: 'fab', type: 'button', 'aria-label': label, title: label, onclick, dataset: { focusKey: 'fab' } },
      icon('plus'),
    ),
  );
  return parts;
}

export function avatar(name) {
  return h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(name));
}

/**
 * Filter chips: options = [{ value, label }]; first chip is "All". A deliberate
 * sideways swipe strip ([data-swipe-strip]) so a long list of groups doesn't
 * push the page down; it scrolls inside itself, never the page.
 */
export function filterChips({ options, value, onChange, allLabel = 'All', label = 'Filter' }) {
  const all = [{ value: '', label: allLabel }, ...options];
  return h(
    'div',
    { class: 'chips', role: 'group', 'aria-label': label, dataset: { swipeStrip: '' } },
    all.map((o) =>
      h(
        'button',
        {
          type: 'button',
          class: 'chip',
          dataset: { focusKey: `chip-${label}-${o.value}` },
          'aria-pressed': String(o.value === value),
          onclick: () => onChange(o.value),
        },
        o.label,
      ),
    ),
  );
}

export function searchBox({ value, placeholder, onInput }) {
  const input = h('input', {
    class: 'input',
    type: 'search',
    value,
    placeholder,
    'aria-label': placeholder,
    oninput: (e) => onInput(e.target.value),
  });
  return h('div', { class: 'search' }, icon('search'), input);
}

/**
 * A view's remembered filter if it is still one of the choices on screen,
 * else '' (show everything). Views keep filters in module state across
 * re-renders, so a group can vanish (last session deleted, last player
 * archived, change in another tab) while still filtering an empty list
 * with no chip left to clear it.
 */
export function validFilter(value, offered) {
  return value && offered.includes(value) ? value : '';
}

/** Re-render a view in place (e.g. after a filter chip), keeping keyboard focus. */
export function rerenderView(container, render, ...args) {
  keepFocus(container, () => {
    container.replaceChildren();
    render(container, ...args);
  });
}

/** Select options for active players (plus `keepId`, e.g. the archived player on an existing booking). */
export function playerOptions(players, keepId = null) {
  return sortPlayers(players.filter((p) => !p.archived || p.id === keepId)).map((p) => ({
    value: p.id,
    label: `${p.name}${p.ageGroup ? ` (${p.ageGroup})` : ''}${p.archived ? ' · archived' : ''}`,
  }));
}

/**
 * Options for a minutes picker (a native <select>; iOS shows it as a wheel):
 * each length as "12 min". A stored value that isn't in the list is added as
 * "<n> min (current)" (or another `note`), in order, so opening and saving a
 * form never changes it silently.
 */
export function minuteOptions(list, value, note = 'current') {
  const options = list.map((m) => ({ value: m, label: `${m} min` }));
  const n = Number(value);
  if (Number.isFinite(n) && n > 0 && !list.includes(n)) {
    options.push({ value: n, label: `${n} min (${note})` });
    options.sort((a, b) => a.value - b.value);
  }
  return options;
}

/** The end of every permanent-delete confirm: what else goes, and that it's final (R11). */
export const DELETE_ALSO_REMOVES = 'Any undo-import copy and set-aside data are removed too. This cannot be undone.';

/** Age groups from settings plus any extra value currently in use. */
export function ageGroupOptions(settings, ...extra) {
  const set = [...settings.ageGroups];
  for (const g of extra) if (g && !set.includes(g)) set.push(g);
  return set;
}

export function listItemLink(hrefValue, ...content) {
  return h('li', {}, h('a', { class: 'list-item', href: hrefValue }, ...content, icon('chevron-right', 'chev')));
}
