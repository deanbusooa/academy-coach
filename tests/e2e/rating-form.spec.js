// The rating form: dates between Joined and today, the mode (new or editing
// that date's rating) shown by the date, hints from before the date, and
// clear saves. Fixed "today": Wed 25 Nov 2026. Leo joined 3 Nov and has
// ratings A 10 Nov {dribbling 4, passing 3}, B 18 Nov {dribbling 5},
// C 22 Nov {passing 4, defending 5}.
import { test, expect } from './fixtures.js';
import { loadDemo, savedState, STORAGE_KEY } from './helpers.js';

async function setup(page, { notes = {}, joinedOn = '2026-11-03' } = {}) {
  await loadDemo(page);
  const leo = (await savedState(page)).players.find((p) => p.name === 'Leo Martins');
  await page.evaluate(
    ({ key, id, notes: n, joinedOn: j }) => {
      const s = JSON.parse(localStorage.getItem(key));
      s.players.find((p) => p.id === id).joinedOn = j;
      s.ratings = s.ratings.filter((r) => r.playerId !== id);
      const r = (rid, date, scores) => ({ id: rid, playerId: id, date, scores, notes: n[rid] || '' });
      s.ratings.push(
        r('A', '2026-11-10', { dribbling: 4, passing: 3 }),
        r('B', '2026-11-18', { dribbling: 5 }),
        r('C', '2026-11-22', { passing: 4, defending: 5 }),
      );
      localStorage.setItem(key, JSON.stringify(s));
    },
    { key: STORAGE_KEY, id: leo.id, notes, joinedOn },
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

// ---------- saving: Undo for new ratings, a diff confirm for changes ----------

const leoRatings = async (page, leo) => (await savedState(page)).ratings.filter((r) => r.playerId === leo.id);
const save = (form) => form.getByRole('button', { name: 'Save rating' }).click();
const confirmDialog = (page) => page.getByRole('dialog', { name: 'Save these changes?' });
const undo = (page, text) => page.locator('.toast', { hasText: text }).getByRole('button', { name: 'Undo' }).click();

test.describe('saving', () => {
  test('a new rating saves at once, with Undo', async ({ page }) => {
    const { leo, form, short } = await setup(page);
    await rateNow(page);
    await setDate(form, '2026-11-21');
    await pressed(form, 'Shooting 3').click();
    await save(form);
    await expect(page.getByRole('dialog')).toHaveCount(0); // no confirm
    const msg = `Rated Leo Martins for ${await short('2026-11-21')}`;
    await expect(page.locator('.toast', { hasText: msg })).toBeVisible();
    expect((await leoRatings(page, leo)).some((r) => r.date === '2026-11-21')).toBe(true);
    await undo(page, msg);
    await expect(page.locator('.toast', { hasText: 'Undone' })).toBeVisible();
    expect((await leoRatings(page, leo)).some((r) => r.date === '2026-11-21')).toBe(false);
  });

  test('amending a rating confirms the exact changes; Cancel keeps editing; Undo restores', async ({ page }) => {
    const { leo, form, short } = await setup(page);
    await openHistory(page, 0); // 22 Nov {passing 4, defending 5}
    await pressed(form, 'Defending 4').click();
    await pressed(form, 'Passing 4').click(); // tap again: cleared
    await save(form);
    const ask = confirmDialog(page);
    await expect(ask.locator('.change-list li')).toHaveText(['Passing cleared', 'Defending 5 → 4']);
    await ask.getByRole('button', { name: 'Cancel' }).click();
    await expect(ask).toHaveCount(0);
    await expect(pressed(form, 'Defending 4')).toHaveAttribute('aria-pressed', 'true'); // still editing

    await save(form);
    await confirmDialog(page).getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await leoRatings(page, leo)).find((r) => r.id === 'C').scores).toEqual({ defending: 4 });
    // Still one rating for that date: one history row, one point (Defending) on the chart.
    const nov22 = await short('2026-11-22');
    await expect(page.locator('.list-item', { hasText: nov22 })).toHaveCount(1);
    await expect(page.locator('.chart .chart-dot title', { hasText: nov22 })).toHaveCount(1);
    const msg = `Updated Leo Martins's ${nov22} rating`;
    await undo(page, msg);
    await expect(page.locator('.toast', { hasText: 'Undone' })).toBeVisible();
    expect((await leoRatings(page, leo)).find((r) => r.id === 'C').scores).toEqual({ passing: 4, defending: 5 });
  });

  test('saving an unchanged rating saves nothing', async ({ page }) => {
    const { leo, form } = await setup(page);
    const before = (await leoRatings(page, leo)).find((r) => r.id === 'C');
    await openHistory(page, 0);
    await save(form);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.toast', { hasText: 'No changes' })).toBeVisible();
    expect((await leoRatings(page, leo)).find((r) => r.id === 'C')).toEqual(before);
  });

  test('moving the Joined date is confirmed with its effect, and Undo restores rating and Joined date', async ({
    page,
  }) => {
    const { leo, form, short } = await setup(page);
    const [nov1, nov3] = [await short('2026-11-01'), await short('2026-11-03')];
    await rateNow(page);
    await setDate(form, '2026-11-01');
    await form.getByRole('button', { name: `Change Joined date to ${nov1}` }).click();
    await pressed(form, 'Shooting 3').click();
    await save(form);
    await expect(confirmDialog(page).locator('.change-list li')).toHaveText([
      'Shooting set to 3',
      `Joined date ${nov3} → ${nov1} (attendance will now count from ${nov1})`,
    ]);
    await confirmDialog(page).getByRole('button', { name: 'Save changes' }).click();
    const player = async () => (await savedState(page)).players.find((p) => p.id === leo.id);
    expect((await player()).joinedOn).toBe('2026-11-01');
    expect((await leoRatings(page, leo)).some((r) => r.date === '2026-11-01')).toBe(true);
    await undo(page, `Rated Leo Martins for ${nov1}`);
    await expect(page.locator('.toast', { hasText: 'Undone' })).toBeVisible();
    expect((await player()).joinedOn).toBe('2026-11-03');
    expect((await leoRatings(page, leo)).some((r) => r.date === '2026-11-01')).toBe(false);
  });

  test('Undo is refused if the rating was changed in another tab meanwhile', async ({ page, context }) => {
    const { leo, form, short } = await setup(page);
    await rateNow(page);
    await setDate(form, '2026-11-21');
    await pressed(form, 'Shooting 3').click();
    await save(form);
    const msg = `Rated Leo Martins for ${await short('2026-11-21')}`;
    await expect(page.locator('.toast', { hasText: msg })).toBeVisible();
    const other = await context.newPage();
    await other.goto('/#/drills');
    await other.evaluate(
      ({ key, id }) => {
        const s = JSON.parse(localStorage.getItem(key));
        const r = s.ratings.find((x) => x.playerId === id && x.date === '2026-11-21');
        Object.assign(r, { notes: 'edited in another tab', updatedAt: '2030-01-01T00:00:00.000Z' });
        localStorage.setItem(key, JSON.stringify(s));
      },
      { key: STORAGE_KEY, id: leo.id },
    );
    await other.close();
    await undo(page, msg);
    await expect(page.locator('.toast.error', { hasText: "Couldn't undo — it was changed since" })).toBeVisible();
    expect((await leoRatings(page, leo)).find((r) => r.date === '2026-11-21').notes).toBe('edited in another tab');
  });

  test('Delete asks first (permanent), then the rating is gone from the history and the chart', async ({ page }) => {
    const { leo, form, short } = await setup(page);
    const nov22 = await short('2026-11-22');
    await openHistory(page, 0);
    await form.getByRole('button', { name: 'Delete rating' }).click();
    const ask = page.getByRole('dialog', { name: `Delete Leo Martins's ${nov22} rating?` });
    await expect(ask).toContainText("This can't be undone.");
    await expect(ask.locator('.change-list li')).toHaveText(['Passing 4', 'Defending 5']);
    await ask.getByRole('button', { name: 'Delete rating' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.toast', { hasText: 'Rating deleted' })).toBeVisible();
    expect((await leoRatings(page, leo)).some((r) => r.id === 'C')).toBe(false);
    await expect(page.locator('.list-item', { hasText: nov22 })).toHaveCount(0);
    await expect(page.locator('.chart .chart-dot title', { hasText: nov22 })).toHaveCount(0);
  });

  test('Back mid-edit keeps the draft: date, scores, the rated-date banner and the Joined choice', async ({ page }) => {
    const { form, short } = await setup(page);
    const [nov1, nov22] = [await short('2026-11-01'), await short('2026-11-22')];
    const resume = () =>
      page.locator('.toast', { hasText: 'Draft kept' }).getByRole('button', { name: 'Resume' }).click();

    await rateNow(page);
    await pressed(form, 'Fitness 3').click();
    await setDate(form, '2026-11-22');
    await page.evaluate(() => history.back());
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await resume();
    await expect(form.getByLabel('Date')).toHaveValue('2026-11-22');
    await expect(pressed(form, 'Fitness 3')).toHaveAttribute('aria-pressed', 'true');
    await expect(form.getByText(`${nov22} is already rated — saving will update it`)).toBeVisible();

    await setDate(form, '2026-11-01');
    await form.getByRole('button', { name: `Change Joined date to ${nov1}` }).click();
    await page.evaluate(() => history.back());
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await resume();
    await expect(form.getByLabel('Date')).toHaveValue('2026-11-01');
    await expect(form.getByText(`Joined date will change to ${nov1} when you save`)).toBeVisible();
  });
});

// ---------- fixes from the final review ----------

test("changing the date untouched also loads that date's notes (both ways)", async ({ page }) => {
  const { form } = await setup(page, { notes: { C: 'Great passing' } });
  const notes = form.getByLabel('Notes');
  await openHistory(page, 0); // 22 Nov, with notes
  await expect(notes).toHaveValue('Great passing');
  await setDate(form, '2026-11-24'); // unrated
  await expect(notes).toHaveValue('');
  await setDate(form, '2026-11-22');
  await expect(notes).toHaveValue('Great passing');
});

test("Rate now, then picking a rated date, shows that rating's notes", async ({ page }) => {
  const { form } = await setup(page, { notes: { C: 'Great passing' } });
  await rateNow(page);
  await expect(form.getByLabel('Notes')).toHaveValue('');
  await setDate(form, '2026-11-22');
  await expect(form.getByLabel('Notes')).toHaveValue('Great passing');
});

test('an existing rating dated before Joined can still be amended; a new one there is refused', async ({ page }) => {
  // Leo's Joined date is later than his 22 Nov rating (e.g. old data, or Joined moved).
  const { leo, form, short } = await setup(page, { joinedOn: '2026-11-24' });
  await openHistory(page, 0); // 22 Nov
  await expect(form.getByText(`Before Leo Martins's Joined date (${await short('2026-11-24')})`)).toBeVisible();
  await pressed(form, 'Defending 4').click();
  await save(form);
  const ask = confirmDialog(page);
  await expect(ask.locator('.change-list li')).toHaveText(['Defending 5 → 4']); // no Joined move
  await ask.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await leoRatings(page, leo)).find((r) => r.id === 'C').scores.defending).toBe(4);
  expect((await savedState(page)).players.find((p) => p.id === leo.id).joinedOn).toBe('2026-11-24');

  await rateNow(page);
  await setDate(form, '2026-11-21'); // unrated and before Joined: still refused
  await pressed(form, 'Shooting 3').click();
  await save(form);
  await expect(form.getByLabel('Date')).toHaveAttribute('aria-invalid', 'true');
  await expect(form).toBeVisible();
});
