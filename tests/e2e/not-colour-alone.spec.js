// R29: status is never shown by colour alone — it is also said in words or
// shapes, so colour-blind coaches (and screen readers) get it too.
import { test, expect } from './fixtures.js';
import { loadDemo, savedState } from './helpers.js';

test('unpaid 1-1s say "Unpaid" (calendar and player page); paid ones say "Paid"', async ({ page }) => {
  await loadDemo(page);
  const s = await savedState(page);
  await page.goto('/#/bookings');
  const unpaid = page.locator('.booking.is-unpaid .paid-toggle');
  await expect(unpaid.first()).toBeVisible();
  for (const text of await unpaid.allInnerTexts()) expect(text).toMatch(/^Unpaid · /);
  for (const text of await page.locator('.booking.is-paid .paid-toggle').allInnerTexts()) expect(text).toBe('Paid');

  const owner = s.bookings.find((b) => !b.paid && b.status !== 'cancelled' && b.date >= '2026-11-25').playerId;
  await page.goto(`/#/players/${owner}`);
  const badges = page
    .locator('section', { has: page.getByRole('heading', { name: 'Upcoming 1-1s' }) })
    .locator('.badge');
  await expect(badges.filter({ hasText: /^Unpaid · / }).first()).toBeVisible();
});

test('today\'s calendar column is labelled "Today", and only today\'s', async ({ page }) => {
  await loadDemo(page);
  await page.goto('/#/bookings');
  await expect(page.locator('.day.is-today .day-head')).toContainText('Today');
  await expect(page.locator('.day:not(.is-today) .day-head', { hasText: 'Today' })).toHaveCount(0);
});

test('each chart line has its own marker shape, shown on the skill chips too', async ({ page }) => {
  await loadDemo(page);
  const leo = (await savedState(page)).players.find((p) => p.name === 'Leo Martins');
  await page.goto(`/#/progress/${leo.id}`);
  const series = page.locator('.chart .chart-series');
  await expect(series.first()).toBeVisible();
  const shapes = await series.evaluateAll((gs) =>
    gs.map((g) => [...new Set([...g.querySelectorAll('.chart-dot')].map((m) => m.dataset.marker))]),
  );
  for (const s of shapes) expect(s).toHaveLength(1); // one shape per line
  const flat = shapes.map((s) => s[0]);
  expect(new Set(flat).size).toBe(flat.length); // all different
  expect(flat.every(Boolean)).toBe(true);

  const legend = await page
    .locator('.skill-chips .chip')
    .evaluateAll((items) => items.map((i) => i.querySelector('[data-marker]')?.dataset.marker).filter(Boolean));
  expect(legend).toHaveLength(6);
  expect(new Set(legend).size).toBe(6);
  for (const m of flat) expect(legend).toContain(m);
});
