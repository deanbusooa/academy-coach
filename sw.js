// Offline support. Updates are atomic: a deployed build serves the app shell
// only from the cache that addAll filled at install, so a phone never runs a
// mix of two builds (old app.js with new store.js after a dropped connection).
// A new build arrives only when CACHE_VERSION changes, all files at once.
//
// Don't edit CACHE_VERSION by hand: the deploy (scripts/stamp-version.mjs in CI)
// replaces 'dev' with the commit SHA. In 'dev' (local runs) app files are
// network-first so edits show up straight away; the cache is only a fallback.
// Adding or renaming an app file still means adding it to ASSETS.

const CACHE_VERSION = 'dev';
const CACHE = `academy-coach-${CACHE_VERSION}`;

const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/base.css',
  './css/components.css',
  './css/views.css',
  './assets/icons/icon.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './js/app.js',
  './js/router.js',
  './js/store.js',
  './js/actions.js',
  './js/backup.js',
  './js/demo.js',
  './js/utils/dom.js',
  './js/utils/date.js',
  './js/utils/format.js',
  './js/utils/tap-guard.js',
  './js/version.js',
  './js/models/players.js',
  './js/models/drills.js',
  './js/models/sessions.js',
  './js/models/bookings.js',
  './js/models/ratings.js',
  './js/ui/icons.js',
  './js/ui/modal.js',
  './js/ui/toast.js',
  './js/ui/form.js',
  './js/ui/chart.js',
  './js/ui/drafts.js',
  './js/ui/undo.js',
  './js/views/shared.js',
  './js/views/players.js',
  './js/views/player-detail.js',
  './js/views/sessions.js',
  './js/views/session-detail.js',
  './js/views/bookings.js',
  './js/views/progress.js',
  './js/views/rating-panel.js',
  './js/views/rating-run.js',
  './js/views/drills.js',
  './js/views/settings.js',
];

// addAll is all-or-nothing: if any file fails, install fails and the browser
// retries on the next visit, so we never activate with a half-empty cache.
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith('academy-coach-') && k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

const SHELL = new Set(ASSETS.map((a) => new URL(a, self.location).pathname));
const DEV = CACHE_VERSION === 'dev';

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const isShell = SHELL.has(url.pathname) || request.mode === 'navigate';
  if (!isShell) return; // not ours (e.g. /tests/): straight to the network

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const fromCache = () =>
        request.mode === 'navigate' ? cache.match('./index.html') : cache.match(request, { ignoreSearch: true });
      if (DEV) {
        // Local development: always fresh, cache only when offline. Never cache.put.
        try {
          return await fetch(request);
        } catch {
          return (await fromCache()) || Response.error();
        }
      }
      // Deployed build: only what this version installed. Network only if the
      // cache somehow lacks it, and never written back (that would mix builds).
      return (await fromCache()) || fetch(request).catch(() => Response.error());
    })(),
  );
});
