// R14: a drill already in the plan can't be picked again (duplicate ids broke
// the reorder buttons' focus keys).
import { test, expect } from '@playwright/test';
import { loadDemo, savedState } from './helpers.js';

test("the drill picker won't add a drill that is already in the plan (R14)", async ({ page }) => {
  await loadDemo(page);
  const s = await savedState(page);
  const session = s.sessions.find((x) => x.drillIds.length > 0);
  const inPlan = s.drills.find((d) => d.id === session.drillIds[0]);
  await page.goto(`/#/sessions/${session.id}`);
  await page.getByRole('button', { name: 'Add drills' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add drills' });
  await dialog.getByLabel(/Show drills for all ages/).check();

  const item = dialog.locator('.picker-item', { hasText: inPlan.name });
  await expect(item.locator('.badge', { hasText: 'In plan' })).toBeVisible();
  await expect(item.locator('input')).toBeDisabled();
  await item.click({ force: true }); // tapping the row does nothing
  await expect(item.locator('input')).not.toBeChecked();

  const other = dialog.locator('.picker-item:not(:has(.badge))').first();
  await other.locator('input').check();
  await dialog.getByRole('button', { name: 'Add 1 drill' }).click();
  await expect(dialog).toHaveCount(0);

  const ids = (await savedState(page)).sessions.find((x) => x.id === session.id).drillIds;
  expect(ids.length).toBe(session.drillIds.length + 1);
  expect(new Set(ids).size).toBe(ids.length); // no duplicates
});
