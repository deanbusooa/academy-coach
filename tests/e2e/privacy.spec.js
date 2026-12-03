// Settings → Your data: what is stored and where, and deleting long-archived players.
import { test, expect } from './fixtures.js';
import { loadDemo, savedState, trackErrors, STORAGE_KEY } from './helpers.js';

test('"Your data" panel explains what is stored, where, and how to delete it', async ({ page }) => {
  await loadDemo(page);
  await page.goto('/#/settings');
  const panel = page.locator('.your-data');
  await expect(panel.getByRole('heading', { name: 'Your data' })).toBeVisible();
  for (const h of ['What is stored', 'Where', 'How to delete', 'Archived players']) {
    await expect(panel.getByRole('heading', { name: h })).toBeVisible();
  }
  await expect(panel).toContainText('Players (8, 0 archived)');
  await expect(panel).toContainText('Only in this browser, on this device');
  await expect(panel).toContainText('Delete all data');
  await expect(panel).toContainText('undo copy of your previous data stays on this device for up to 7 days');
  await expect(panel).toContainText('permanently delete a player');
});

test('Your data lists every stored free-text field (R16)', async ({ page }) => {
  await loadDemo(page);
  await page.goto('/#/settings');
  const panel = page.locator('.your-data');
  for (const field of [
    'parent name, phone and email',
    'notes', // players
    'theme',
    'location', // sessions
    'equipment',
    'coaching points',
    'setup notes', // drills
    'focus area',
    'responsible adult',
    'drop-off / collection', // bookings
    'age group names', // settings
  ])
    await expect(panel).toContainText(field);
});

test('set-aside (unreadable) data is shown in Your data and can be deleted (R6)', async ({ page }) => {
  await loadDemo(page);
  await page.evaluate(
    (key) => localStorage.setItem(`${key}.corrupt-${Date.now()}`, '{"players":[{"name":"Old copy"}'),
    STORAGE_KEY,
  );
  await page.goto('/#/settings');
  await page.reload();
  const panel = page.locator('.your-data');
  await expect(panel).toContainText('Set-aside data');
  await panel.getByRole('button', { name: 'Delete set-aside data' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete set-aside data', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Delete set-aside data' })).toHaveCount(0);
  const left = await page.evaluate(
    (key) => Object.keys(localStorage).filter((k) => k.startsWith(`${key}.corrupt-`)),
    STORAGE_KEY,
  );
  expect(left).toEqual([]);
});

test('retention confirm lists every name to be deleted, and who is kept for a refund', async ({ page }) => {
  await loadDemo(page);
  const doomed = ['Ava Okafor', 'Ella Reid', 'Kai Mensah', 'Leo Martins', 'Mia Novak', 'Noah Kim'];
  await page.evaluate(
    ({ key, doomed }) => {
      const s = JSON.parse(localStorage.getItem(key));
      const longAgo = new Date();
      longAgo.setMonth(longAgo.getMonth() - 30);
      for (const p of s.players) {
        if (doomed.includes(p.name) || p.name === 'Zara Ali')
          Object.assign(p, { archived: true, archivedAt: longAgo.toISOString() });
      }
      // Zara has a paid 1-1 that was cancelled: refund still due, so she must be kept.
      const zara = s.players.find((p) => p.name === 'Zara Ali');
      s.bookings.push({
        id: 'refund-1',
        playerId: zara.id,
        date: '2025-01-10',
        startTime: '10:00',
        durationMin: 60,
        price: 30,
        paid: true,
        status: 'cancelled',
        refundDue: true,
      });
      localStorage.setItem(key, JSON.stringify(s));
    },
    { key: STORAGE_KEY, doomed },
  );
  await page.goto('/#/settings');
  await page.reload();

  const button = page.locator('.your-data').getByRole('button', { name: 'Delete 6 archived players' });
  await expect(button).toBeVisible(); // Zara not counted
  await button.click();
  const confirm = page.getByRole('dialog');
  for (const name of doomed) await expect(confirm).toContainText(`• ${name}`);
  await expect(confirm).not.toContainText('…and'); // no "…and N more" truncation
  await expect(confirm).toContainText('Kept, because a refund is still due:');
  await expect(confirm).toContainText('• Zara Ali');
  await confirm.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(page.locator('.toast', { hasText: /^Deleted \d+ player/ })).toBeVisible(); // delete finished

  const left = (await savedState(page)).players.map((p) => p.name).sort();
  expect(left).toEqual(['Sam Patel', 'Zara Ali']);
});

test('delete archived players older than N months', async ({ page }) => {
  const errs = trackErrors(page);
  await loadDemo(page);
  // Two players archived ~18 months ago, one last month.
  await page.evaluate((key) => {
    const s = JSON.parse(localStorage.getItem(key));
    const at = (monthsBack) => {
      const d = new Date();
      d.setMonth(d.getMonth() - monthsBack);
      return d.toISOString();
    };
    const set = (name, months) =>
      Object.assign(
        s.players.find((p) => p.name === name),
        { archived: true, archivedAt: at(months) },
      );
    set('Sam Patel', 18);
    set('Noah Kim', 18);
    set('Zara Ali', 1);
    localStorage.setItem(key, JSON.stringify(s));
    // An undo-import copy from earlier today (it still contains these players).
    localStorage.setItem(`${key}.undo-import`, JSON.stringify({ savedAt: new Date().toISOString(), state: s }));
  }, STORAGE_KEY);
  await page.goto('/#/settings');
  await page.reload();

  const panel = page.locator('.your-data');
  await expect(page.locator('.undo-import')).toBeVisible();
  await page.locator('#retention-months').selectOption('24');
  await expect(panel.getByRole('button', { name: 'None to delete' })).toBeDisabled();
  await page.locator('#retention-months').focus(); // as a keyboard user would
  await page.locator('#retention-months').selectOption('12');
  await expect(page.locator('#retention-months')).toBeFocused(); // focus kept after re-render
  await panel.getByRole('button', { name: 'Delete 2 archived players' }).click();
  const confirm = page.getByRole('dialog');
  await expect(confirm).toContainText('Archived more than 12 months ago');
  await expect(confirm).toContainText('Noah Kim');
  await expect(confirm).toContainText('Sam Patel');
  await confirm.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(page.locator('.toast', { hasText: /^Deleted \d+ player/ })).toBeVisible(); // delete finished

  const names = (await savedState(page)).players.map((p) => p.name);
  expect(names).not.toContain('Sam Patel');
  expect(names).not.toContain('Noah Kim');
  expect(names).toContain('Zara Ali'); // archived recently: kept
  expect(names).toHaveLength(6);
  await expect(panel.getByRole('button', { name: 'None to delete' })).toBeVisible();
  // The undo copy would have brought the deleted players back: it's gone too.
  await expect(page.locator('.undo-import')).toHaveCount(0);
  expect(await page.evaluate((k) => localStorage.getItem(`${k}.undo-import`), STORAGE_KEY)).toBeNull();
  errs.expectNone();
});

test('"Discard undo copy" removes the undo-import copy from the device (R22)', async ({ page }) => {
  await loadDemo(page);
  await page.evaluate((key) => {
    const s = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(`${key}.undo-import`, JSON.stringify({ savedAt: new Date().toISOString(), state: s }));
  }, STORAGE_KEY);
  await page.goto('/#/settings');
  await page.reload();
  const card = page.locator('.undo-import').first();
  await expect(card.getByRole('button', { name: 'Undo last import' })).toBeVisible();

  await card.getByRole('button', { name: 'Discard undo copy' }).click();
  await expect(page.locator('.toast', { hasText: 'Undo copy discarded' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo last import' })).toHaveCount(0);
  expect(await page.evaluate((k) => localStorage.getItem(`${k}.undo-import`), STORAGE_KEY)).toBeNull();
  expect((await savedState(page)).players.length).toBe(8); // current data untouched
});
