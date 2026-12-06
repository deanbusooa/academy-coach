// R3: the browser/Android Back button closes an open sheet instead of changing page.
import { test, expect } from './fixtures.js';
import { savedState, trackErrors, isoDaysFromToday, STORAGE_KEY } from './helpers.js';

const back = (page) => page.evaluate(() => history.back());

/** Players list reached from Settings, so there is a previous page to go back to. */
async function playersAfterSettings(page) {
  await page.goto('/#/settings');
  await page.goto('/#/players');
  await expect(page.getByRole('heading', { level: 2, name: 'Players' })).toBeVisible();
}

// Device-specific: runs on every project (phone, desktop, iphone). See CLAUDE.md, "Where a test goes".
test.describe('@device', () => {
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

  // R25: on iPhone, Back (swipe) has already finished navigating before popstate
  // fires, so asking "Discard changes?" then only flickers. Back closes at once
  // and keeps an in-memory draft instead.
  const addPlayer = (page) => page.getByRole('button', { name: 'Add player', exact: true }).click();
  const draftToast = (page) => page.locator('.toast', { hasText: 'Draft kept' });

  test('Back on a form with changes closes at once, keeps a draft, and Resume restores it', async ({ page }) => {
    const errs = trackErrors(page);
    await playersAfterSettings(page);
    await addPlayer(page);
    await page.getByRole('dialog', { name: 'Add player' }).getByLabel('Full name').fill('Half Typed');

    await back(page);
    await expect(page.getByRole('dialog')).toHaveCount(0); // no "Discard changes?", no re-opened form
    await expect(page).toHaveURL(/#\/players$/);
    await expect(draftToast(page)).toBeVisible();
    // Nothing was saved.
    expect((await savedState(page))?.players ?? []).toHaveLength(0);

    await draftToast(page).getByRole('button', { name: 'Resume' }).click();
    const form = page.getByRole('dialog', { name: 'Add player' });
    await expect(form.getByLabel('Full name')).toHaveValue('Half Typed');
    errs.expectNone();
  });

  test('reopening the same form restores the draft until it is saved', async ({ page }) => {
    await playersAfterSettings(page);
    await addPlayer(page);
    await page.getByRole('dialog', { name: 'Add player' }).getByLabel('Full name').fill('Half Typed');
    await back(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Opened the normal way (not via Resume): the draft is still there.
    await addPlayer(page);
    let form = page.getByRole('dialog', { name: 'Add player' });
    await expect(form.getByLabel('Full name')).toHaveValue('Half Typed');
    await form.getByLabel('Age group').selectOption('U9');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page).toHaveURL(/#\/players\/.+/);

    // Saving cleared it.
    await page.goto('/#/players');
    await addPlayer(page);
    form = page.getByRole('dialog', { name: 'Add player' });
    await expect(form.getByLabel('Full name')).toHaveValue('');
  });

  test('choosing Discard clears the draft; Back then works as a normal page Back', async ({ page }) => {
    await playersAfterSettings(page);
    await addPlayer(page);
    await page.getByRole('dialog', { name: 'Add player' }).getByLabel('Full name').fill('Half Typed');
    await back(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await addPlayer(page);
    const form = page.getByRole('dialog', { name: 'Add player' });
    await expect(form.getByLabel('Full name')).toHaveValue('Half Typed');
    await form.getByRole('button', { name: 'Cancel', exact: true }).click(); // X/Cancel still ask
    await page.getByRole('dialog', { name: 'Discard changes?' }).getByRole('button', { name: 'Discard' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await addPlayer(page);
    await expect(page.getByRole('dialog', { name: 'Add player' }).getByLabel('Full name')).toHaveValue('');
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click(); // untouched: closes
    await back(page);
    await expect(page).toHaveURL(/#\/settings$/);
  });

  test('rating form: Back keeps the picked scores as a draft', async ({ page }) => {
    await page.goto('/#/settings');
    await page.getByRole('button', { name: 'Load demo data' }).click();
    const leo = (await savedState(page)).players.find((p) => p.name === 'Leo Martins');
    await page.goto(`/#/progress/${leo.id}`);
    await page.getByRole('button', { name: 'Rate now' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Passing 4' }).click();

    await back(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await draftToast(page).getByRole('button', { name: 'Resume' }).click();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Passing 4' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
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
    // A 1-1 tomorrow, so archiving asks to confirm whatever day the test runs
    // (the demo's own 1-1s are fixed weekdays and may already be past).
    const tomorrow = await isoDaysFromToday(page, 1);
    await page.evaluate(
      ({ key, id, date }) => {
        const st = JSON.parse(localStorage.getItem(key));
        st.bookings.push({
          id: 'tomorrow',
          playerId: id,
          date,
          startTime: '16:00',
          durationMin: 60,
          price: 30,
          paid: false,
          status: 'booked',
        });
        localStorage.setItem(key, JSON.stringify(st));
      },
      { key: STORAGE_KEY, id: leo.id, date: tomorrow },
    );
    await page.goto(`/#/players/${leo.id}`);
    await page.reload();
    await page.getByRole('button', { name: 'Edit' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click(); // upcoming 1-1 → confirm
    await expect(page.locator('.modal-backdrop')).toHaveCount(2);

    await back(page);
    await expect(page.locator('.modal-backdrop')).toHaveCount(1);
    await expect(page.getByRole('dialog', { name: 'Edit player' })).toBeVisible();
    expect((await savedState(page)).players.find((p) => p.id === leo.id).archived).toBeFalsy(); // demo players have no flag
  });
});
