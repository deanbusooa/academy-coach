// R7: a drill tagged with an age group that was since removed from Settings
// keeps that tag when edited (it used to widen silently to "all ages").
import { test, expect } from '@playwright/test';
import { loadDemo, savedState, STORAGE_KEY } from './helpers.js';

test('editing a drill keeps a tag for an age group no longer in Settings (R7)', async ({ page }) => {
  await loadDemo(page);
  await page.evaluate((key) => {
    const s = JSON.parse(localStorage.getItem(key));
    s.drills.find((d) => d.name === 'Rondo 4v1').ageGroups = ['U5 Minis']; // not in settings.ageGroups
    localStorage.setItem(key, JSON.stringify(s));
  }, STORAGE_KEY);
  await page.goto('/#/drills');
  await page.reload();
  const card = page.locator('details.drill', { hasText: 'Rondo 4v1' });
  await card.locator('summary').click();
  await card.getByRole('button', { name: 'Edit drill' }).click();

  const form = page.getByRole('dialog', { name: 'Edit drill' });
  const chips = form.locator('[data-chips="ageGroups"]');
  await expect(chips.getByRole('button', { name: 'U5 Minis' })).toHaveAttribute('aria-pressed', 'true');
  await chips.getByRole('button', { name: 'U9', exact: true }).click(); // widen to U9 as well
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);

  const drill = (await savedState(page)).drills.find((d) => d.name === 'Rondo 4v1');
  expect(drill.ageGroups.sort()).toEqual(['U5 Minis', 'U9']); // old tag kept, not "all ages but U9"
});

test('deleting a drill says how many session plans it is in, and removes it from them (R22)', async ({ page }) => {
  await loadDemo(page);
  const s = await savedState(page);
  const counts = {};
  for (const x of s.sessions) for (const id of x.drillIds) counts[id] = (counts[id] || 0) + 1;
  const [drillId, used] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  const drill = s.drills.find((d) => d.id === drillId);
  await page.goto('/#/drills');
  const card = page.locator('details.drill', { hasText: drill.name });
  await card.locator('summary').click();
  await card.getByRole('button', { name: 'Edit drill' }).click();
  await page.getByRole('dialog', { name: 'Edit drill' }).getByRole('button', { name: 'Delete' }).click();

  const confirm = page.getByRole('dialog', { name: `Delete “${drill.name}”?` });
  await expect(confirm).toContainText(`It will also be removed from ${used} session plan${used === 1 ? '' : 's'}.`);
  await confirm.getByRole('button', { name: 'Delete drill' }).click();
  await expect(page.locator('.toast', { hasText: 'Drill deleted' })).toBeVisible();

  const after = await savedState(page);
  expect(after.drills.some((d) => d.id === drillId)).toBe(false);
  expect(after.sessions.some((x) => x.drillIds.includes(drillId))).toBe(false);
});
