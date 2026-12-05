// The app-wide save helpers are generic: a description, change lines and an
// undo function, nothing about ratings. Exercised here with other input.
import { test, expect } from './fixtures.js';

test('confirmChanges lists exactly the given lines, starts on Cancel, and answers', async ({ page }) => {
  await page.goto('/#/players');
  const ask = () =>
    page.evaluate(() => {
      window.__answer = import('/js/ui/modal.js').then((m) =>
        m.confirmChanges({
          title: 'Rename U9?',
          intro: 'This renames the group everywhere.',
          changes: ['5 players', '3 sessions'],
          confirmLabel: 'Rename everywhere',
        }),
      );
    });

  await ask();
  const dialog = page.getByRole('dialog', { name: 'Rename U9?' });
  await expect(dialog).toContainText('This renames the group everywhere.');
  await expect(dialog.locator('ul.change-list > li')).toHaveText(['5 players', '3 sessions']);
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(await page.evaluate(() => window.__answer)).toBe(false);

  await ask();
  await page.getByRole('dialog', { name: 'Rename U9?' }).getByRole('button', { name: 'Rename everywhere' }).click();
  expect(await page.evaluate(() => window.__answer)).toBe(true);
});

test('toastWithUndo runs the undo and says whether it worked', async ({ page }) => {
  await page.goto('/#/players');
  await page.evaluate(async () => {
    const { toastWithUndo } = await import('/js/ui/undo.js');
    window.__undone = 0;
    toastWithUndo('Moved 2 drills', () => {
      window.__undone++;
      return true;
    });
  });
  const toast = page.locator('.toast', { hasText: 'Moved 2 drills' });
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.toast', { hasText: 'Undone' })).toBeVisible();
  expect(await page.evaluate(() => window.__undone)).toBe(1);

  await page.evaluate(async () => {
    const { toastWithUndo } = await import('/js/ui/undo.js');
    toastWithUndo('Moved 1 drill', () => false);
  });
  await page.locator('.toast', { hasText: 'Moved 1 drill' }).getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.toast.error', { hasText: "Couldn't undo — it was changed since" })).toBeVisible();
});
