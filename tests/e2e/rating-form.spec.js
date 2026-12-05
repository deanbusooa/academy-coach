// The rating form: dates between Joined and today, the mode (new or editing
// that date's rating) shown by the date, hints from before the date, and
// clear saves. Fixed "today": Wed 25 Nov 2026. Leo joined 3 Nov and has
// ratings A 10 Nov {dribbling 4, passing 3}, B 18 Nov {dribbling 5},
// C 22 Nov {passing 4, defending 5}.
import { test, expect } from './fixtures.js';
import { loadDemo, savedState, STORAGE_KEY } from './helpers.js';

async function setup(page) {
  await loadDemo(page);
  const leo = (await savedState(page)).players.find((p) => p.name === 'Leo Martins');
  await page.evaluate(
    ({ key, id }) => {
      const s = JSON.parse(localStorage.getItem(key));
      s.players.find((p) => p.id === id).joinedOn = '2026-11-03';
      s.ratings = s.ratings.filter((r) => r.playerId !== id);
      const r = (rid, date, scores) => ({ id: rid, playerId: id, date, scores, notes: '' });
      s.ratings.push(
        r('A', '2026-11-10', { dribbling: 4, passing: 3 }),
        r('B', '2026-11-18', { dribbling: 5 }),
        r('C', '2026-11-22', { passing: 4, defending: 5 }),
      );
      localStorage.setItem(key, JSON.stringify(s));
    },
    { key: STORAGE_KEY, id: leo.id },
  );
  await page.goto(`/#/progress/${leo.id}`);
  await page.reload();
  const short = (iso) => page.evaluate((d) => import('/js/utils/date.js').then((m) => m.formatShortDate(d)), iso);
  return { leo, short, form: page.getByRole('dialog') };
}

const rateNow = (page) => page.getByRole('button', { name: 'Rate now' }).click();
const openHistory = (page, i) => page.locator('.list-item').nth(i).click(); // newest first: 0 = 22 Nov
const pressed = (form, label) => form.getByRole('button', { name: label, exact: true });
const setDate = async (form, iso) => {
  await form.getByLabel('Date').fill(iso);
  await form.getByLabel('Date').dispatchEvent('change');
};

test.describe('dates', () => {
  test('a future date is refused by the field', async ({ page }) => {
    const { form } = await setup(page);
    await rateNow(page);
    const date = form.getByLabel('Date');
    await expect(date).toHaveAttribute('max', '2026-11-25');
    await setDate(form, '2026-11-26');
    await pressed(form, 'Shooting 3').click();
    await form.getByRole('button', { name: 'Save rating' }).click();
    await expect(date).toHaveAttribute('aria-invalid', 'true');
    await expect(form.getByText('Pick today or an earlier date')).toBeVisible();
    await expect(form).toBeVisible(); // not saved
  });

  test('before the Joined date: a note, a button to move Joined, and no save without it', async ({ page }) => {
    const { form, short } = await setup(page);
    const [nov1, nov3] = [await short('2026-11-01'), await short('2026-11-03')];
    await rateNow(page);
    await setDate(form, '2026-11-01');
    const note = form.getByText(`Before Leo Martins's Joined date (${nov3})`);
    await expect(note).toBeVisible();
    const change = form.getByRole('button', { name: `Change Joined date to ${nov1}` });
    await expect(change).toBeVisible();

    await pressed(form, 'Shooting 3').click();
    await form.getByRole('button', { name: 'Save rating' }).click();
    await expect(form.getByLabel('Date')).toHaveAttribute('aria-invalid', 'true');
    await expect(form).toBeVisible(); // refused

    await change.click();
    await expect(form.getByText(`Joined date will change to ${nov1} when you save`)).toBeVisible();
    await form.getByRole('button', { name: 'Keep Joined date' }).click();
    await expect(form.getByRole('button', { name: `Change Joined date to ${nov1}` })).toBeVisible();

    // Choosing it, then moving the date into range, drops the choice.
    await form.getByRole('button', { name: `Change Joined date to ${nov1}` }).click();
    await setDate(form, '2026-11-20');
    await expect(form.getByText(/Joined date/).filter({ visible: true })).toHaveCount(0);
    await setDate(form, '2026-11-01');
    await expect(form.getByRole('button', { name: `Change Joined date to ${nov1}` })).toBeVisible();
  });
});

test.describe('mode by date', () => {
  test('Rate now on an unrated day is a new rating, with no Delete', async ({ page }) => {
    const { form } = await setup(page);
    await rateNow(page);
    await expect(form.locator('.rating-mode')).toHaveText('New rating');
    await expect(form.getByRole('button', { name: 'Delete rating' })).toHaveCount(0);
  });

  test('opening a rated date edits it: its scores chosen, and Delete shown', async ({ page }) => {
    const { form, short } = await setup(page);
    await openHistory(page, 0);
    await expect(form.locator('.rating-mode')).toHaveText(`Editing ${await short('2026-11-22')} rating`);
    await expect(pressed(form, 'Passing 4')).toHaveAttribute('aria-pressed', 'true');
    await expect(pressed(form, 'Defending 5')).toHaveAttribute('aria-pressed', 'true');
    await expect(form.getByRole('button', { name: 'Delete rating' })).toBeVisible();
  });

  test("changing the date before touching anything loads that date's rating, or a blank form", async ({ page }) => {
    const { form, short } = await setup(page);
    await rateNow(page);
    await setDate(form, '2026-11-22');
    await expect(form.locator('.rating-mode')).toHaveText(`Editing ${await short('2026-11-22')} rating`);
    await expect(pressed(form, 'Passing 4')).toHaveAttribute('aria-pressed', 'true');
    await setDate(form, '2026-11-21');
    await expect(form.locator('.rating-mode')).toHaveText('New rating');
    await expect(form.locator('.score-btn[aria-pressed="true"]')).toHaveCount(0);
  });

  test('changing to a rated date after scoring keeps the scores and says the date is rated', async ({ page }) => {
    const { form, short } = await setup(page);
    const nov22 = await short('2026-11-22');
    await rateNow(page);
    await pressed(form, 'Fitness 3').click();
    await setDate(form, '2026-11-22');
    await expect(pressed(form, 'Fitness 3')).toHaveAttribute('aria-pressed', 'true');
    await expect(pressed(form, 'Passing 4')).toHaveAttribute('aria-pressed', 'false');
    await expect(form.getByText(`${nov22} is already rated — saving will update it`)).toBeVisible();
    await form.getByRole('button', { name: `Show ${nov22}'s scores` }).click();
    await expect(pressed(form, 'Passing 4')).toHaveAttribute('aria-pressed', 'true');
    await expect(pressed(form, 'Defending 5')).toHaveAttribute('aria-pressed', 'true');
    await expect(pressed(form, 'Fitness 3')).toHaveAttribute('aria-pressed', 'false');
    await expect(form.getByText(/is already rated/).filter({ visible: true })).toHaveCount(0);
  });
});

test('hints come from before the selected date, each with its date (the 2 Dec case)', async ({ page }) => {
  const { form, short } = await setup(page);
  await openHistory(page, 0); // 22 Nov
  const hint = (skill) => form.locator(`[data-skill="${skill}"] .score-last`);
  await expect(hint('dribbling')).toHaveText(`Last: 5 · ${await short('2026-11-18')}`);
  await expect(hint('passing')).toHaveText(`Last: 3 · ${await short('2026-11-10')}`);
  await expect(hint('defending')).toHaveCount(0);
  await setDate(form, '2026-11-10');
  await expect(form.locator('.score-last')).toHaveCount(0);
});
