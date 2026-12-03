// Regression: removing an age group explains which players (active/archived) block it.
import { test, expect } from './fixtures.js';

test('age group with only an archived player explains why it cannot be removed', async ({ page }) => {
  // One U7 player, then archive them.
  await page.goto('/#/players');
  await page.getByRole('button', { name: 'Add first player' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Full name').fill('Old Player');
  await dialog.getByLabel('Age group').selectOption('U7');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
  await expect(page.locator('.archived-banner')).toBeVisible();

  await page.goto('/#/settings');
  const row = page.locator('.list-item', { has: page.locator('.title', { hasText: /^U7$/ }) });
  await expect(row.locator('.sub')).toHaveText('0 players · 1 archived');

  await row.getByRole('button', { name: 'Remove U7' }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toHaveText("Can't remove U7 yet");
  await expect(dialog).toContainText('U7 still has 1 archived player.');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Back to age groups' }).click();
  await expect(row).toBeVisible(); // not removed

  // An unused group is removed straight away.
  const u6 = page.locator('.list-item', { has: page.locator('.title', { hasText: /^U6$/ }) });
  await u6.getByRole('button', { name: 'Remove U6' }).click();
  await expect(u6).toHaveCount(0);
});

test('an age group can be renamed to change only its capitalisation (R9)', async ({ page }) => {
  await page.goto('/#/settings');
  await page.getByLabel('New age group').fill('girls u12');
  await page.getByLabel('New age group').press('Enter');
  await page.getByRole('button', { name: 'Rename girls u12' }).click();
  const dialog = page.getByRole('dialog', { name: 'Rename girls u12' });
  await dialog.getByLabel('New name').fill('Girls U12');
  await dialog.getByRole('button', { name: 'Rename age group' }).click();
  await expect(dialog).toHaveCount(0); // saved, no "That age group exists"
  await expect(page.locator('.list-item .title', { hasText: /^Girls U12$/ })).toBeVisible();

  // Renaming onto a different existing group is still refused.
  await page.getByRole('button', { name: 'Rename Girls U12' }).click();
  const again = page.getByRole('dialog', { name: 'Rename Girls U12' });
  await again.getByLabel('New name').fill('u9');
  await again.getByRole('button', { name: 'Rename age group' }).click();
  await expect(again).toContainText('That age group exists');
});
