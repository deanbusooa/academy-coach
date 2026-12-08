// Navigation: five tabs, old #/progress links redirect, and Back returns to
// where the coach came from, named after that page (falls back to the logical
// parent after a reload or a cold start).
import { test, expect } from './fixtures.js';
import { loadDemo, trackErrors, STORAGE_KEY } from './helpers.js';

const backLinkEl = (page) => page.locator('#view .back-link');

async function leoId(page) {
  return page.evaluate(
    (k) => JSON.parse(localStorage.getItem(k)).players.find((p) => p.name === 'Leo Martins').id,
    STORAGE_KEY,
  );
}

/** Players → Leo's page, by tapping (so the history entry is stamped). */
async function openLeo(page) {
  await loadDemo(page);
  await page.locator('.list a', { hasText: 'Leo Martins' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Leo Martins' })).toBeVisible();
}

/** Settings → Leo's page (as any in-app link elsewhere would), so "came from" ≠ the logical parent. */
async function openLeoFromSettings(page) {
  await loadDemo(page);
  const id = await leoId(page);
  await page.locator('#nav a', { hasText: 'Settings' }).click();
  await expect(page.locator('#page-title')).toHaveText('Settings'); // rendered, not just the URL
  await page.evaluate((pid) => (location.hash = `#/players/${pid}`), id);
  await expect(page.getByRole('heading', { level: 2, name: 'Leo Martins' })).toBeVisible();
}

test('the tab bar has five tabs: Players, Sessions, 1-1s, Drills, Settings', async ({ page }) => {
  await page.goto('/#/players');
  await expect(page.locator('#nav a')).toHaveText(['Players', 'Sessions', '1-1s', 'Drills', 'Settings']);
});

test('#/progress redirects to Players, and Back does not bounce to it', async ({ page }) => {
  const errs = trackErrors(page);
  await page.goto('/#/settings');
  await page.evaluate(() => (location.hash = '#/progress'));
  await expect(page).toHaveURL(/#\/players$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/settings$/);
  errs.expectNone();
});

test("#/progress/<id> shows that player's progress under the Players tab", async ({ page }) => {
  await loadDemo(page);
  const id = await leoId(page);
  await page.goto(`/#/progress/${id}`);
  await expect(page.locator('#page-title')).toHaveText(/Leo Martins/);
  await expect(page.locator('#nav a[aria-current="page"]')).toHaveText('Players');
});

test('Back links name the page you came from, and go there', async ({ page }) => {
  const errs = trackErrors(page);
  await openLeoFromSettings(page);
  await expect(backLinkEl(page)).toHaveText('Settings');
  await page.locator('#view a', { hasText: /^Progress$/ }).click();
  await expect(backLinkEl(page)).toHaveText('Leo Martins');
  await backLinkEl(page).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Leo Martins' })).toBeVisible();
  await expect(backLinkEl(page)).toHaveText('Settings');
  await backLinkEl(page).click();
  await expect(page).toHaveURL(/#\/settings$/);
  errs.expectNone();
});

test("Players → Leo: the Back link says '‹ Players'", async ({ page }) => {
  await openLeo(page);
  await expect(backLinkEl(page)).toHaveText('Players');
});

test("a session page's Back link names Sessions", async ({ page }) => {
  await loadDemo(page);
  await page.locator('#nav a', { hasText: 'Sessions' }).click();
  await page.locator('#view .list a').first().click();
  await expect(page).toHaveURL(/#\/sessions\/.+/);
  await expect(backLinkEl(page)).toHaveText('Sessions');
});

test('a sheet open while the page re-renders keeps the Back link where you came from', async ({ page }) => {
  await openLeoFromSettings(page);
  await expect(backLinkEl(page)).toHaveText('Settings');
  await page.getByRole('button', { name: /^Edit/ }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  // Another tab's write re-renders the page under the open sheet.
  await page.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k));
    s.settings.currency = s.settings.currency === 'EUR' ? 'GBP' : 'EUR';
    const v = JSON.stringify(s);
    localStorage.setItem(k, v);
    window.dispatchEvent(new StorageEvent('storage', { key: k, newValue: v }));
  }, STORAGE_KEY);
  await expect(backLinkEl(page)).toHaveText('Settings');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(backLinkEl(page)).toHaveText('Settings');
});

test.describe('@device', () => {
  // Two taps before the first navigation is handled (a busy phone queues them):
  // each entry must still record the page before it, so the Back label and
  // where Back goes agree. Both taps run in one task, as queued input would.
  test('two quick taps: every page still records where it came from', async ({ page }) => {
    await loadDemo(page);
    await page.evaluate(() => {
      const tab = (name) => [...document.querySelectorAll('#nav a')].find((a) => a.textContent.trim() === name);
      tab('Sessions').click();
      tab('Settings').click();
    });
    await expect(page.locator('#page-title')).toHaveText('Settings');
    expect(await page.evaluate(() => history.state.from)).toEqual({ hash: '#/sessions', label: 'Sessions' });
    await page.goBack();
    await expect(page.locator('#page-title')).toHaveText('Sessions');
    expect(await page.evaluate(() => history.state.from)).toEqual({ hash: '#/players', label: 'Players' });
  });

  test('browser Back and the in-app Back link go to the same page', async ({ page }) => {
    await openLeoFromSettings(page);
    await page.locator('#view a', { hasText: /^Progress$/ }).click();
    await expect(backLinkEl(page)).toHaveText('Leo Martins');
    await page.goBack();
    await expect(page.getByRole('heading', { level: 2, name: 'Leo Martins' })).toBeVisible();
    await expect(backLinkEl(page)).toHaveText('Settings');
    await page.goBack();
    await expect(page).toHaveURL(/#\/settings$/);
  });

  test('opened cold (a link or a new tab), the Back link falls back to the logical parent', async ({
    page,
    context,
  }) => {
    await loadDemo(page);
    const id = await leoId(page);
    const fresh = await context.newPage();
    await fresh.goto(`/#/progress/${id}`);
    await expect(backLinkEl(fresh)).toHaveText('Leo Martins');
    await expect(backLinkEl(fresh)).toHaveAttribute('href', `#/players/${id}`);
    await backLinkEl(fresh).click();
    await expect(fresh).toHaveURL(new RegExp(`#/players/${id}$`));
    const other = await context.newPage();
    await other.goto(`/#/players/${id}`);
    await expect(backLinkEl(other)).toHaveText('Players');
  });

  test('after a reload the Back link still goes where you came from, like browser Back', async ({ page }) => {
    await openLeoFromSettings(page);
    await page.reload();
    await expect(backLinkEl(page)).toHaveText('Settings');
    await backLinkEl(page).click();
    await expect(page).toHaveURL(/#\/settings$/);
  });

  test('a reload with a sheet open leaves its history entry; one tap on the Back link still goes back', async ({
    page,
  }) => {
    await openLeoFromSettings(page);
    await page.getByRole('button', { name: /^Edit/ }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await backLinkEl(page).click();
    await expect(page).toHaveURL(/#\/settings$/);
  });

  test('with a sheet open, one Back closes the sheet and keeps the page', async ({ page }) => {
    await openLeoFromSettings(page);
    await page.getByRole('button', { name: /^Edit/ }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.evaluate(() => history.back());
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 2, name: 'Leo Martins' })).toBeVisible();
    await expect(backLinkEl(page)).toHaveText('Settings');
  });
});
