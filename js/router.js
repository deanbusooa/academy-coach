import { keepFocus, pageBackLabel } from './utils/dom.js';

// Minimal hash router.
// Routes look like { path: '/players/:id', view, section } (section = which nav tab is active),
// or { path: '/old', redirect: '/new' } (replaces the entry, so Back doesn't bounce).
// Each new history entry is stamped with `from: { hash, label }`: the page it was
// reached from and that page's Back label (setTitle), which backLink follows.
// URLs look like #/players/abc?tab=x — params and query are passed to render().

function compile(path) {
  const keys = [];
  const pattern = path
    .split('/')
    .map((seg) => {
      if (seg.startsWith(':')) {
        keys.push(seg.slice(1));
        return '([^/]+)';
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return { regex: new RegExp(`^${pattern}/?$`), keys };
}

/**
 * Where a Back link goes: the page this history entry came from (stamped as
 * `state.from` by the router), else the logical parent (`fallback`).
 * `viaHistory` means Back can simply step back in the browser history.
 */
export function backTarget(state, fallback) {
  const from = state?.from;
  if (from?.hash) return { hash: from.hash, label: from.label || fallback.label, viaHistory: true };
  return { ...fallback, viaHistory: false };
}

export function parseHash(hash) {
  const raw = (hash || '').replace(/^#/, '') || '/';
  const [path, qs = ''] = raw.split('?');
  const query = Object.fromEntries(new URLSearchParams(qs));
  return { path: path || '/', query };
}

export function matchRoute(routes, path) {
  for (const route of routes) {
    route._c ??= compile(route.path);
    const m = route._c.regex.exec(path);
    if (m) {
      const params = {};
      try {
        route._c.keys.forEach((k, i) => {
          params[k] = decodeURIComponent(m[i + 1]);
        });
      } catch {
        return null; // malformed %-escape (e.g. a hand-edited URL): treat as no match → fallback route
      }
      return { route, params };
    }
  }
  return null;
}

/** Build a hash URL: href('/bookings', { week: '2026-11-23' }) → '#/bookings?week=2026-11-23' */
export function href(path, query) {
  const qs = query
    ? new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString()
    : '';
  return `#${path}${qs ? `?${qs}` : ''}`;
}

export function navigate(path, query) {
  location.hash = href(path, query);
}

/**
 * Start listening to hash changes.
 * @returns {{ refresh: () => void, current: () => object }}
 */
export function startRouter({ routes, container, fallback = '/', onRoute }) {
  let current = null;

  function render({ keepScroll = false } = {}) {
    const { path, query } = parseHash(location.hash);
    const found = matchRoute(routes, path);
    if (!found) {
      location.replace(href(fallback));
      return;
    }
    if (found.route.redirect) {
      history.replaceState(history.state, '', href(found.route.redirect));
      render();
      return;
    }

    const changedRoute = !current || current.path !== path;
    const scrollY = window.scrollY;
    current = { ...found, path, query };

    // Same page re-rendering after a data change: keep keyboard focus on the
    // equivalent control (e.g. the register tile just toggled).
    keepFocus(container, () => {
      container.replaceChildren();
      try {
        found.route.view.render(container, found.params, query);
      } catch (err) {
        console.error('[router] view failed', err);
        const p = document.createElement('p');
        p.className = 'empty';
        p.textContent = 'Something went wrong showing this page.';
        container.append(p);
      }
    });
    onRoute?.(current);

    if (keepScroll && !changedRoute) window.scrollTo(0, scrollY);
    else if (changedRoute) {
      window.scrollTo(0, 0);
      container.focus({ preventScroll: true });
    }
  }

  // Stamp a new entry with where it came from, before the new page renders
  // (so pageBackLabel() is still the page being left). Entries reached by
  // Back/Forward already have `from` and keep it; sheet entries have no hash
  // change. The first entry is stamped `from: null` (nothing to go back to in
  // the app), so going Back onto it later never stamps it with a later page.
  const stamp = (from) => history.replaceState({ ...history.state, from }, '');
  window.addEventListener('hashchange', (e) => {
    if (!history.state || !('from' in history.state)) {
      stamp({ hash: new URL(e.oldURL).hash || '#/', label: pageBackLabel() });
    }
    render();
  });
  if (!history.state || !('from' in history.state)) stamp(null);
  render();

  return {
    refresh: () => render({ keepScroll: true }),
    current: () => current,
  };
}
