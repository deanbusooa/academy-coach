// R21 + R23: two tabs open at once must not overwrite each other's changes.
import { test, expect } from '@playwright/test';
import { loadDemo, savedState, STORAGE_KEY } from './helpers.js';

/** Change the saved data from a second tab (the first picks it up live). */
async function inOtherTab(context, change, arg) {
  const other = await context.newPage();
  await other.goto('/#/drills');
  await other.evaluate(
    ({ key, src, arg: a }) => {
      const s = JSON.parse(localStorage.getItem(key));
      new Function('s', 'arg', src)(s, a);
      localStorage.setItem(key, JSON.stringify(s));
    },
    { key: STORAGE_KEY, src: change, arg },
  );
  await other.close();
}
const archive =
  'Object.assign(s.players.find((p) => p.id === arg), { archived: true, archivedAt: new Date().toISOString() });';

async function editLeo(page) {
  await loadDemo(page);
  const leo = (await savedState(page)).players.find((p) => p.name === 'Leo Martins');
  await page.goto(`/#/players/${leo.id}`);
  await page.getByRole('button', { name: 'Edit' }).click();
  return { leo, form: page.getByRole('dialog', { name: 'Edit player' }) };
}

test('saving a form keeps a change made in another tab while it was open (R23)', async ({ page, context }) => {
  const { leo, form } = await editLeo(page);
  await inOtherTab(context, archive, leo.id);
  await expect(page.locator('.archived-banner')).toBeVisible(); // this tab saw it

  await form.getByLabel('Notes').fill('Strong left foot');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);

  const saved = (await savedState(page)).players.find((p) => p.id === leo.id);
  expect(saved.notes).toBe('Strong left foot');
  expect(saved.archived).toBe(true); // not undone by the form's old copy
});

test("only the fields edited in the form are written; others keep the other tab's values (R23)", async ({
  page,
  context,
}) => {
  const { leo, form } = await editLeo(page);
  await inOtherTab(context, "s.players.find((p) => p.id === arg).position = 'Goalkeeper';", leo.id);
  await form.getByLabel('Notes').fill('Edited here');
  await form.getByRole('button', { name: 'Save' }).click();
  const saved = (await savedState(page)).players.find((p) => p.id === leo.id);
  expect([saved.position, saved.notes]).toEqual(['Goalkeeper', 'Edited here']);
});

test("a resumed draft can't undo a change made since it was started (R25 + R23)", async ({ page, context }) => {
  const { leo, form } = await editLeo(page);
  await form.getByLabel('Notes').fill('Draft note');
  await page.evaluate(() => history.back()); // Back: draft kept
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await inOtherTab(context, archive, leo.id);
  await page.locator('.toast', { hasText: 'Draft kept' }).getByRole('button', { name: 'Resume' }).click();
  const resumed = page.getByRole('dialog', { name: 'Edit player' });
  await expect(resumed.getByLabel('Notes')).toHaveValue('Draft note');
  await resumed.getByRole('button', { name: 'Save' }).click();

  const saved = (await savedState(page)).players.find((p) => p.id === leo.id);
  expect(saved.notes).toBe('Draft note');
  expect(saved.archived).toBe(true);
});

test('data saved by a newer app version in another tab stops saving here (R21)', async ({ page, context }) => {
  await loadDemo(page);
  await page.goto('/#/players');
  await inOtherTab(context, 's.schemaVersion = 99;');

  const banner = page.getByRole('alert').filter({ hasText: 'Updated in another tab — reload to continue' });
  await expect(banner).toBeVisible();
  await expect(banner.getByRole('button', { name: 'Reload' })).toBeVisible();

  const before = await page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY);
  await page.getByRole('button', { name: 'Add player', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Add player' });
  await form.getByLabel('Full name').fill('Not Saved');
  await form.getByLabel('Age group').selectOption('U9');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeVisible(); // stays open: nothing saved
  expect(await page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY)).toBe(before); // newer data untouched
});

const deletePlayerElsewhere = 's.players = s.players.filter((p) => p.id !== arg);';
const deletedToast = (page, what) =>
  page.locator('.toast', { hasText: `This ${what} was deleted on another tab — your changes weren't saved` });

test('saving a form whose record was deleted in another tab is refused, not recreated', async ({ page, context }) => {
  const { leo, form } = await editLeo(page);
  await form.getByLabel('Notes').fill('Typed after it was deleted');
  await inOtherTab(context, deletePlayerElsewhere, leo.id);

  await form.getByRole('button', { name: 'Save' }).click();
  await expect(deletedToast(page, 'player')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0); // closed: there's nothing left to edit
  expect((await savedState(page)).players.some((p) => p.id === leo.id)).toBe(false);
});

test("a draft for a record deleted in another tab is dropped: Resume doesn't reopen it", async ({ page, context }) => {
  const { leo, form } = await editLeo(page);
  await form.getByLabel('Notes').fill('Draft for a deleted player');
  await page.evaluate(() => history.back()); // Back: draft kept
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await inOtherTab(context, deletePlayerElsewhere, leo.id);
  await page.locator('.toast', { hasText: 'Draft kept' }).getByRole('button', { name: 'Resume' }).click();
  await expect(deletedToast(page, 'player')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await savedState(page)).players.some((p) => p.id === leo.id)).toBe(false);
});

test('the same applies to other edit forms (drill)', async ({ page, context }) => {
  await loadDemo(page);
  const drill = (await savedState(page)).drills.find((d) => d.name === 'Rondo 4v1');
  await page.goto('/#/drills');
  await page.locator('details.drill', { hasText: 'Rondo 4v1' }).locator('summary').click();
  await page.locator('details.drill', { hasText: 'Rondo 4v1' }).getByRole('button', { name: 'Edit drill' }).click();
  const form = page.getByRole('dialog', { name: 'Edit drill' });
  await form.getByLabel('Setup notes').fill('20x20 grid');
  await inOtherTab(context, 's.drills = s.drills.filter((d) => d.id !== arg);', drill.id);

  await form.getByRole('button', { name: 'Save' }).click();
  await expect(deletedToast(page, 'drill')).toBeVisible();
  expect((await savedState(page)).drills.some((d) => d.id === drill.id)).toBe(false);
});

// The rating form is built by progress.js, not openFormModal: same rule.
async function rateLeo(page) {
  await loadDemo(page);
  const s = await savedState(page);
  const leo = s.players.find((p) => p.name === 'Leo Martins');
  const latest = s.ratings
    .filter((r) => r.playerId === leo.id)
    .sort((a, b) => a.date.localeCompare(b.date))
    .at(-1);
  await page.goto(`/#/progress/${leo.id}`);
  return { leo, latest };
}

test('editing a rating deleted in another tab is refused, not recreated', async ({ page, context }) => {
  const { latest } = await rateLeo(page);
  await page.locator('.list-item').first().click(); // newest rating in History
  const form = page.getByRole('dialog', { name: /Edit rating/ });
  await form.getByRole('button', { name: 'Passing 5' }).click();
  await inOtherTab(context, 's.ratings = s.ratings.filter((r) => r.id !== arg);', latest.id);

  await form.getByRole('button', { name: 'Save rating' }).click();
  await expect(deletedToast(page, 'rating')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await savedState(page)).ratings.some((r) => r.id === latest.id)).toBe(false);
});

test('a new rating for a player deleted in another tab is refused (no orphan rating)', async ({ page, context }) => {
  const { leo } = await rateLeo(page);
  await page.getByRole('button', { name: 'Rate now' }).click();
  const form = page.getByRole('dialog', { name: /Rate/ });
  await form.getByRole('button', { name: 'Shooting 5' }).click();
  await inOtherTab(
    context,
    's.players = s.players.filter((p) => p.id !== arg); s.ratings = s.ratings.filter((r) => r.playerId !== arg);',
    leo.id,
  );

  await form.getByRole('button', { name: 'Save rating' }).click();
  await expect(deletedToast(page, 'player')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await savedState(page)).ratings.filter((r) => r.playerId === leo.id)).toEqual([]);
});

test("a rating draft whose rating was deleted in another tab is dropped: Resume doesn't reopen it", async ({
  page,
  context,
}) => {
  const { latest } = await rateLeo(page);
  await page.locator('.list-item').first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Passing 5' }).click();
  await page.evaluate(() => history.back()); // Back: draft kept
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await inOtherTab(context, 's.ratings = s.ratings.filter((r) => r.id !== arg);', latest.id);
  await page.locator('.toast', { hasText: 'Draft kept' }).getByRole('button', { name: 'Resume' }).click();
  await expect(deletedToast(page, 'rating')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await savedState(page)).ratings.some((r) => r.id === latest.id)).toBe(false);
});
