// R30: an error appears next to the field it's about (not only in a toast or
// at the bottom of the sheet), and the field says so to screen readers:
// aria-invalid="true" and aria-describedby pointing at the message.
import { test, expect } from './fixtures.js';
import { loadDemo, savedState } from './helpers.js';

/** The control is marked invalid and described by a visible message with this text, inside its field box (`near`: a CSS selector for the control's closest container). */
async function expectFieldError(control, near, text) {
  await expect(control).toHaveAttribute('aria-invalid', 'true');
  const ids = (await control.getAttribute('aria-describedby')).split(/\s+/);
  const page = control.page();
  const messages = await Promise.all(
    ids.map((id) =>
      page
        .locator(`[id="${id}"]`)
        .innerText()
        .catch(() => ''),
    ),
  );
  expect(messages).toContain(text);
  const id = ids[messages.indexOf(text)];
  await expect(page.locator(`[id="${id}"]`)).toBeVisible();
  // Right by the field: the message is inside the control's own field box.
  const sameField = await control.evaluate(
    (el, { msgId, box }) => el.closest(box)?.contains(document.getElementById(msgId)) ?? false,
    { msgId: id, box: near },
  );
  expect(sameField, `"${text}" is inside the field box (${near}) of its control`).toBe(true);
}

test('rating form: date and score errors sit by their fields', async ({ page }) => {
  await loadDemo(page);
  const leo = (await savedState(page)).players.find((p) => p.name === 'Leo Martins');
  await page.goto(`/#/progress/${leo.id}`);
  await page.getByRole('button', { name: 'Rate now' }).click();
  const form = page.getByRole('dialog');

  await form.getByRole('button', { name: 'Save rating' }).click(); // nothing scored
  const grid = form.locator('.score-grid');
  await expectFieldError(grid, '.score-block', 'Rate at least one skill');

  await form.getByRole('button', { name: 'Passing 3' }).click();
  await form.getByLabel('Date').fill('');
  await form.getByRole('button', { name: 'Save rating' }).click();
  const date = form.getByLabel('Date');
  await expectFieldError(date, '.field', 'Pick a date');
  await expect(grid).not.toHaveAttribute('aria-invalid', 'true'); // fixed one clears
});

test('new age group: a duplicate or empty name is shown by the field, not as a toast', async ({ page }) => {
  await page.goto('/#/settings');
  const input = page.getByLabel('New age group');
  const near = '.add-group';
  await input.fill('u9');
  await input.press('Enter');
  await expectFieldError(input, near, 'That age group exists');
  await expect(page.locator('.toast', { hasText: 'That age group exists' })).toHaveCount(0);

  await input.fill('   ');
  await page.getByRole('button', { name: /^Add( age group)?$/ }).click();
  await expectFieldError(input, near, 'Enter a name');

  await input.fill('U17');
  await expect(input).not.toHaveAttribute('aria-invalid', 'true'); // typing clears it
  await input.press('Enter');
  await expect(page.locator('.list-item .title', { hasText: /^U17$/ })).toBeVisible();
});

test('encrypted backup: each passphrase error sits under the field it is about', async ({ page }) => {
  await loadDemo(page);
  await page.goto('/#/settings');
  await page.getByRole('button', { name: /Export encrypted/ }).click();
  const form = page.getByRole('dialog', { name: 'Encrypted backup' });
  const pass = form.getByLabel('Passphrase', { exact: true });
  const again = form.getByLabel('Repeat passphrase');

  await pass.fill('short');
  await form.getByRole('button', { name: /^Encrypt/ }).click();
  await expectFieldError(pass, '.field', 'Use at least 8 characters.');

  await pass.fill('correct horse battery');
  await again.fill('something else');
  await form.getByRole('button', { name: /^Encrypt/ }).click();
  await expectFieldError(again, '.field', 'The passphrases do not match.');
  await expect(pass).not.toHaveAttribute('aria-invalid', 'true');
});

test('standard forms mark the invalid field too (Add player)', async ({ page }) => {
  await page.goto('/#/players');
  await page.getByRole('button', { name: 'Add first player' }).click();
  const form = page.getByRole('dialog');
  await form.getByRole('button', { name: /^Save/ }).click();
  const name = form.getByLabel('Full name');
  await expectFieldError(name, '.field', 'Name is required');
});
