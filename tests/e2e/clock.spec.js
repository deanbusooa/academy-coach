// Browser tests run at a fixed "now" (tests/e2e/fixtures.js), in every tab.
import { test, expect, FIXED_NOW } from './fixtures.js';

const localDay = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

test('pages, including a second tab, run at the fixed "now"', async ({ page, context }) => {
  await page.goto('/#/players');
  const pageDay = () =>
    page.evaluate(() => {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    });
  expect(await pageDay()).toBe(localDay(FIXED_NOW));
  const other = await context.newPage();
  await other.goto('/#/drills');
  expect(Math.abs((await other.evaluate(() => Date.now())) - FIXED_NOW.getTime())).toBeLessThan(5 * 60_000);
  await other.close();
});
