// Every browser test runs at a fixed "now", so none depends on the real date,
// weekday or time of day (the demo data and "upcoming" logic are relative to
// today). Specs import { test, expect } from here, never from @playwright/test
// (tests/node-only.js checks). Time still runs on from that moment, so
// timers, toasts and animations behave normally.
// Try another moment: PW_NOW=2026-03-31T23:55 npm run test:e2e
import { test as base, expect } from '@playwright/test';

/** Wednesday 25 Nov 2026, 12:00 local time (same as the unit tests). */
export const FIXED_NOW = new Date(process.env.PW_NOW || '2026-11-25T12:00:00');
if (Number.isNaN(FIXED_NOW.getTime())) throw new Error(`Bad PW_NOW: ${process.env.PW_NOW}`);

export const test = base.extend({
  // The rating run's double-tap guard (js/utils/tap-guard.js) is off in browser
  // tests, so a tap needn't wait for it; test.use({ tapGuard: true }) keeps it on
  // (the one test of the guard). The switch only works in a 'dev' build.
  tapGuard: [false, { option: true }],
  context: async ({ context, tapGuard }, use) => {
    await context.clock.install({ time: FIXED_NOW }); // every page, including second tabs
    if (!tapGuard) await context.addInitScript(() => (globalThis.__acTapGuardOff = true));
    await use(context);
  },
});

export { expect };
