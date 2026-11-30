import { h } from '../utils/dom.js';
import { icon as svgIcon } from './icons.js';

/**
 * Show a short message.
 * type: 'info' (it worked; status) | 'error' (it did NOT work; alert).
 * icon: optional icon name, e.g. 'warning' for "saved, but note…" messages,
 * which stay type 'info' because the action succeeded.
 * action: optional { label, onClick } button (e.g. "Resume"); the toast then
 * stays up longer and closes when the button is used.
 */
export function toast(message, { type = 'info', icon = null, action = null, duration } = {}) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const button = action
    ? h(
        'button',
        {
          type: 'button',
          class: 'toast-action',
          onclick: () => {
            el.remove();
            action.onClick();
          },
        },
        action.label,
      )
    : null;
  const el = h(
    'div',
    {
      class: ['toast', type === 'error' && 'error', icon && 'has-icon', action && 'has-action'],
      role: type === 'error' ? 'alert' : 'status',
      dataset: icon ? { icon } : null,
    },
    icon ? svgIcon(icon, 'toast-icon') : null,
    h('span', {}, message),
    button,
  );
  root.append(el);
  setTimeout(() => el.remove(), duration ?? (action ? 8000 : 2600));
}
