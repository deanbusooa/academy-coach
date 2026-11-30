// R2: an age-group filter whose group disappears must not leave a list stuck empty.
// The group is emptied from a second tab (synced via the storage event); a delete or
// archive in the same tab leaves the same stale filter behind.
import { test, expect } from '@playwright/test';
import { loadDemo, STORAGE_KEY } from './helpers.js';

/** In another tab, change the saved data (the first tab picks it up live). */
async function inOtherTab(context, change) {
  const other = await context.newPage();
  await other.goto('/#/drills');
  await other.evaluate(({ key, src }) => {
    const s = JSON.parse(localStorage.getItem(key));
    new Function('s', src)(s); // eslint-disable-line no-new-func
    localStorage.setItem(key, JSON.stringify(s));
  }, { key: STORAGE_KEY, src: change });
  await other.close();
}

const archiveGroup = (group) => `for (const p of s.players) if (p.ageGroup === '${group}') { p.archived = true; p.archivedAt = new Date().toISOString(); }`;

test('Sessions: filter clears when its age group has no sessions left', async ({ page, context }) => {
  await loadDemo(page);
  await page.goto('/#/sessions');
  await page.getByRole('tab', { name: /Past/ }).click();
  await page.getByRole('button', { name: 'U9', exact: true }).click();
  await expect(page.locator('.list .title')).toHaveCount(1); // the past U9 session

  await inOtherTab(context, `s.sessions = s.sessions.filter((x) => x.ageGroup !== 'U9');`);

  // Only U11 is left: no chip bar, so nothing may still be filtering.
  await expect(page.getByRole('button', { name: 'U9', exact: true })).toHaveCount(0);
  await expect(page.locator('.list .title')).toHaveText(['Keeping possession']);
});

test('Progress: filter clears when its age group has no active players left', async ({ page, context }) => {
  await loadDemo(page);
  await page.goto('/#/progress');
  await page.getByRole('button', { name: 'U11', exact: true }).click();
  await expect(page.locator('.list .title')).toHaveCount(3);

  await inOtherTab(context, archiveGroup('U11'));

  await expect(page.getByRole('button', { name: 'U11', exact: true })).toHaveCount(0);
  await expect(page.locator('.list .title')).toHaveCount(5); // the U9 players
});

test('Players: filter falls back to "All" when its group has no players left', async ({ page, context }) => {
  await loadDemo(page);
  await page.goto('/#/players');
  await page.getByRole('button', { name: /^U11 · 3$/ }).click();
  await expect(page.locator('.list .title')).toHaveCount(3);

  await inOtherTab(context, archiveGroup('U11'));

  await expect(page.locator('.list .title')).toHaveCount(5);
  await expect(page.getByRole('button', { name: 'All', exact: true })).toHaveAttribute('aria-pressed', 'true');
});
