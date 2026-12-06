// A strict Content-Security-Policy: only the app's own files run or load.
// The app must work with it on every screen, and inline script must be blocked.
import { test, expect } from './fixtures.js';
import { loadDemo, savedState, trackErrors } from './helpers.js';

/** Every CSP violation the page reports, collected from the first script on. */
async function recordViolations(page) {
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      window.__csp.push(`${e.effectiveDirective} blocked ${e.blockedURI || '(inline)'}`),
    );
  });
  return () => page.evaluate(() => window.__csp);
}

// Device-specific: runs on every project (phone, desktop, iphone). See CLAUDE.md, "Where a test goes".
test.describe('@device', () => {
  test('index.html sets a strict Content-Security-Policy', async ({ page }) => {
    await page.goto('/');
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    const directives = Object.fromEntries(
      csp
        .split(';')
        .map((d) => d.trim().split(/\s+/))
        .filter((d) => d[0])
        .map(([name, ...values]) => [name, values]),
    );
    expect(directives['default-src']).toEqual(["'self'"]);
    expect(directives['script-src']).toEqual(["'self'"]); // no 'unsafe-inline', no 'unsafe-eval'
    expect(directives['object-src']).toEqual(["'none'"]);
    expect(directives['base-uri']).toEqual(["'none'"]);
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|\*|https?:/);
  });

  test('every screen works under the policy with no violations', async ({ page }) => {
    const violations = await recordViolations(page);
    const errs = trackErrors(page);
    await loadDemo(page);
    const s = await savedState(page);
    const leo = s.players.find((p) => p.name === 'Leo Martins');
    const session = s.sessions.find((x) => x.drillIds.length);
    for (const path of [
      '/players',
      `/players/${leo.id}`,
      '/sessions',
      `/sessions/${session.id}`,
      '/bookings',
      '/progress',
      `/progress/${leo.id}`,
      '/drills',
      '/settings',
    ]) {
      await page.goto(`/#${path}`);
      await expect(page.locator('#view')).not.toBeEmpty();
    }
    // Inline styles set from JS (chart dots, skill colours) and a form sheet.
    await page.goto(`/#/progress/${leo.id}`);
    await expect(page.locator('svg.chart, .chart svg').first()).toBeVisible();
    await page.getByRole('button', { name: 'Rate now' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await violations()).toEqual([]);
    errs.expectNone();
  });

  test('inline script is blocked', async ({ page }) => {
    const violations = await recordViolations(page);
    await page.goto('/#/players');
    await page.evaluate(() => {
      const s = document.createElement('script');
      s.textContent = 'window.__inlineRan = true;';
      document.body.append(s);
    });
    expect(await page.evaluate(() => window.__inlineRan === true)).toBe(false);
    await expect.poll(violations).toContainEqual(expect.stringMatching(/^script-src/));
  });
});
