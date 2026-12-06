// R8: leaving a form with unsaved changes asks "Discard changes?"; an untouched form just closes.
import { test, expect } from './fixtures.js';
import { savedState, trackErrors } from './helpers.js';

/** Tap the dimmed area outside the sheet/dialog (top-left corner is always backdrop). */
const tapBackdrop = (page) => page.mouse.click(5, 5);

async function openAddPlayer(page) {
  await page.goto('/#/players');
  await page.getByRole('button', { name: 'Add first player' }).click();
  const form = page.getByRole('dialog', { name: 'Add player' });
  await expect(form).toBeVisible();
  return form;
}

// Device-specific: runs on every project (phone, desktop, iphone). See CLAUDE.md, "Where a test goes".
test.describe('@device', () => {
  test('backdrop tap on a form with changes asks first; Keep editing keeps the text', async ({ page }) => {
    const errs = trackErrors(page);
    const form = await openAddPlayer(page);
    await form.getByLabel('Full name').fill('Half Typed');

    await tapBackdrop(page);
    const ask = page.getByRole('dialog', { name: 'Discard changes?' });
    await expect(ask).toBeVisible();
    await ask.getByRole('button', { name: 'Keep editing' }).click();
    await expect(ask).toHaveCount(0);
    await expect(form.getByLabel('Full name')).toHaveValue('Half Typed');

    await tapBackdrop(page);
    await page.getByRole('dialog', { name: 'Discard changes?' }).getByRole('button', { name: 'Discard' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await savedState(page))?.players ?? []).toHaveLength(0);
    errs.expectNone();
  });

  test('an untouched form closes straight away, without asking', async ({ page }) => {
    await openAddPlayer(page);
    await tapBackdrop(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('Cancel and Escape also ask when the form has changes', async ({ page }) => {
    const form = await openAddPlayer(page);
    await form.getByLabel('Full name').fill('Someone');

    await form.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Discard changes?' })).toBeVisible();
    await page.getByRole('dialog', { name: 'Discard changes?' }).getByRole('button', { name: 'Keep editing' }).click();

    await form.getByLabel('Full name').focus();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Discard changes?' })).toBeVisible();
    await page.keyboard.press('Escape'); // Escape on the question = keep editing
    await expect(form.getByLabel('Full name')).toHaveValue('Someone');
  });

  test('rating form: picking a score counts as a change', async ({ page }) => {
    await page.goto('/#/settings');
    await page.getByRole('button', { name: 'Load demo data' }).click();
    const leo = (await savedState(page)).players.find((p) => p.name === 'Leo Martins');
    await page.goto(`/#/progress/${leo.id}`);

    await page.getByRole('button', { name: 'Rate now' }).click();
    await tapBackdrop(page); // untouched: closes
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.getByRole('button', { name: 'Rate now' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Passing 4' }).click();
    await tapBackdrop(page);
    await expect(page.getByRole('dialog', { name: 'Discard changes?' })).toBeVisible();
  });
});
