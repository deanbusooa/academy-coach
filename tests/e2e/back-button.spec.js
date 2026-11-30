// R3: the browser/Android Back button closes an open sheet instead of changing page.
import { test, expect } from '@playwright/test';
import { savedState, trackErrors } from './helpers.js';

const back = (page) => page.evaluate(() => history.back());

/** Players list reached from Settings, so there is a previous page to go back to. */
async function playersAfterSettings(page) {
  await page.goto('/#/settings');
  await page.goto('/#/players');
  await expect(page.getByRole('heading', { level: 2, name: 'Players' })).toBeVisible();
}

test('Back closes an open sheet and stays on the same page', async ({ page }) => {
  const errs = trackErrors(page);
  await playersAfterSettings(page);
  await page.getByRole('button', { name: 'Add first player' }).click();
  await expect(page.getByRole('dialog', { name: 'Add player' })).toBeVisible();

  await back(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/#\/players$/);
  await expect(page.locator('.app')).toHaveJSProperty('inert', false);

  // The next Back is a normal page Back.
  await back(page);
  await expect(page).toHaveURL(/#\/settings$/);
  errs.expectNone();
});

test('Back on a sheet with changes asks first; Keep editing keeps it open', async ({ page }) => {
  await playersAfterSettings(page);
  await page.getByRole('button', { name: 'Add first player' }).click();
  const form = page.getByRole('dialog', { name: 'Add player' });
  await form.getByLabel('Full name').fill('Half Typed');

  await back(page);
  const ask = page.getByRole('dialog', { name: 'Discard changes?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Keep editing' }).click();
  await expect(form.getByLabel('Full name')).toHaveValue('Half Typed');
  await expect(page).toHaveURL(/#\/players$/);

  // Back still works afterwards, and Discard closes it.
  await back(page);
  await page.getByRole('dialog', { name: 'Discard changes?' }).getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/#\/players$/);
  await back(page);
  await expect(page).toHaveURL(/#\/settings$/);
});

test('closing a sheet with Cancel leaves no extra Back step', async ({ page }) => {
  await playersAfterSettings(page);
  await page.getByRole('button', { name: 'Add first player' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await back(page);
  await expect(page).toHaveURL(/#\/settings$/); // one press, straight to the previous page
});

test('after saving a new player, one Back returns to the list', async ({ page }) => {
  await playersAfterSettings(page);
  await page.getByRole('button', { name: 'Add first player' }).click();
  const form = page.getByRole('dialog', { name: 'Add player' });
  await form.getByLabel('Full name').fill('New Kid');
  await form.getByLabel('Age group').selectOption('U9');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/#\/players\/.+/);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await back(page);
  await expect(page).toHaveURL(/#\/players$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.list .title')).toHaveText(['New Kid']);
});

test('with a confirm open over a form, Back closes only the confirm', async ({ page }) => {
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Load demo data' }).click();
  const leo = (await savedState(page)).players.find((p) => p.name === 'Leo Martins');
  await page.goto(`/#/players/${leo.id}`);
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click(); // Leo has an upcoming 1-1 → confirm
  await expect(page.locator('.modal-backdrop')).toHaveCount(2);

  await back(page);
  await expect(page.locator('.modal-backdrop')).toHaveCount(1);
  await expect(page.getByRole('dialog', { name: 'Edit player' })).toBeVisible();
  expect((await savedState(page)).players.find((p) => p.id === leo.id).archived).toBeFalsy(); // demo players have no flag
});
