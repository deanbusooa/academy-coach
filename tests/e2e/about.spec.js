// Settings → About shows which build of the app is running.
import { test, expect } from '@playwright/test';

test('About shows "Development build" when running from the repo', async ({ page }) => {
  await page.goto('/#/settings');
  const about = page.locator('.about');
  await expect(about.getByRole('heading', { name: 'About' })).toBeVisible();
  await expect(about).toContainText('Development build');
});
