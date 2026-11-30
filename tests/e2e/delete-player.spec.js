// Permanent delete is blocked while the player has refunds due.
import { test, expect } from '@playwright/test';
import { loadDemo, savedState, isoDaysFromToday, trackErrors, STORAGE_KEY } from './helpers.js';

test('cannot permanently delete a player with refunds due until they are marked refunded', async ({ page }) => {
  const errs = trackErrors(page);
  await loadDemo(page);
  const mia = (await savedState(page)).players.find((p) => p.name === 'Mia Novak');

  // A paid 1-1 tomorrow, then archive: it becomes a refund due.
  await page.goto(`/#/players/${mia.id}`);
  await page.getByRole('button', { name: 'Book 1-1' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Date').fill(await isoDaysFromToday(page, 1));
  await dialog.getByLabel('Start').fill('07:00');
  await dialog.getByLabel('Paid').check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
  await page
    .getByRole('dialog')
    .last()
    .getByRole('button', { name: /^Archive & cancel/ })
    .click();
  await expect(page.locator('.archived-banner')).toBeVisible();

  // Player page shows the refund next to Unpaid.
  const refundStat = page.locator('.stat', { has: page.locator('.label', { hasText: 'Refund due' }) });
  await expect(refundStat).toHaveCount(1);
  await expect(refundStat.locator('.value')).toHaveText(/30/);
  await expect(refundStat).toHaveClass(/warn/);

  // Delete is refused, listing what's owed.
  await page.getByRole('button', { name: 'Delete permanently…' }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toHaveText("Can't delete Mia Novak yet");
  await expect(dialog).toContainText('1 refund still due');
  await expect(dialog).toContainText('07:00');
  await dialog.getByRole('button', { name: 'Open Refunds due' }).click();
  await expect(page).toHaveURL(/#\/bookings/);
  expect((await savedState(page)).players.some((p) => p.id === mia.id)).toBe(true);

  // Settle it, then delete works.
  await page
    .locator('.refunds-card .list-item', { hasText: 'Mia Novak' })
    .getByRole('button', { name: /Mark refunded/ })
    .click();
  await page.goto(`/#/players/${mia.id}`);
  await expect(refundStat).toHaveCount(0); // nothing due any more
  await page.getByRole('button', { name: 'Delete permanently…' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete permanently' }).click();
  await expect(page).toHaveURL(/#\/players$/);
  expect((await savedState(page)).players.some((p) => p.id === mia.id)).toBe(false);
  errs.expectNone();
});

test('the delete confirm says everything that is lost, like the bulk delete does (R11)', async ({ page }) => {
  await loadDemo(page);
  const s0 = await savedState(page);
  const leo = s0.players.find((p) => p.name === 'Leo Martins');
  const ratings = s0.ratings.filter((r) => r.playerId === leo.id).length;
  const bookings = s0.bookings.filter((b) => b.playerId === leo.id && !b.refundDue).length;
  const sessions = s0.sessions.filter((x) => x.attendance?.[leo.id]).length;
  expect(ratings * sessions).toBeGreaterThan(0); // demo data has some of each
  await page.evaluate(
    ({ key, id }) => {
      const s = JSON.parse(localStorage.getItem(key));
      Object.assign(
        s.players.find((p) => p.id === id),
        { archived: true, archivedAt: new Date().toISOString() },
      );
      s.bookings = s.bookings.filter((b) => !(b.playerId === id && b.refundDue));
      localStorage.setItem(key, JSON.stringify(s));
    },
    { key: STORAGE_KEY, id: leo.id },
  );
  await page.goto(`/#/players/${leo.id}`);
  await page.reload();
  await page.getByRole('button', { name: 'Delete permanently…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(`${ratings} rating`);
  await expect(dialog).toContainText(`${bookings} 1-1 booking`);
  await expect(dialog).toContainText(`attendance in ${sessions} session`);
  await expect(dialog).toContainText('Any undo-import copy and set-aside data are removed too.');
  await expect(dialog).toContainText('This cannot be undone.');
});
