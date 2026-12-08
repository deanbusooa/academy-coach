// The rating run's double-tap guard: after moving to the next player the footer
// ignores taps for a moment, so a double tap advances only once.
//
// Browser tests switch it off (globalThis.__acTapGuardOff = true, set by
// tests/e2e/fixtures.js) so ordinary taps needn't wait; one test switches it
// back on. The switch only works in a 'dev' build (served from the repo): a
// deployed build has its commit stamped into APP_VERSION and ignores it.

import { APP_VERSION } from '../version.js';

export const TAP_GUARD_MS = 400;

/** Is the guard on? Off only for the test switch, in a dev build. */
export function tapGuardOn(version = APP_VERSION, off = globalThis.__acTapGuardOff) {
  return !(version === 'dev' && off === true);
}

/** Should a tap at `now` be ignored, the footer having been shown at `shownAt` (ms)? */
export function tooSoonAfter(shownAt, now, on = tapGuardOn()) {
  return on && now - shownAt < TAP_GUARD_MS;
}
