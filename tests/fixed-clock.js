// A fixed "now" for the unit tests, so none depends on the real date, weekday
// or time. Imported first by tests/tests.js, before any app module runs.
// Override to try another moment: TEST_NOW=2026-03-31T23:55 npm test, or
// tests/index.html?now=2026-03-31T23:55 in the browser.

const override =
  globalThis.process?.env?.TEST_NOW ||
  (globalThis.location ? new globalThis.URLSearchParams(globalThis.location.search).get('now') : null);

/** Wednesday 25 Nov 2026, 12:00 local time (same as the browser tests). */
export const FIXED_NOW = new Date(override || '2026-11-25T12:00:00');
if (Number.isNaN(FIXED_NOW.getTime())) throw new Error(`Bad TEST_NOW: ${override}`);

const RealDate = Date;
const start = FIXED_NOW.getTime();
let tick = 0; // each reading moves on 1 ms, so timestamps stay in order

class FixedDate extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(FixedDate.now());
    else super(...args);
  }
  static now() {
    tick += 1;
    return start + tick;
  }
}
globalThis.Date = FixedDate;
