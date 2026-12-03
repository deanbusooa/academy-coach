// Edit forms whose fields are shaped differently from the stored record (the
// drill form edits equipment/coaching points as one line per item, stored as
// arrays) must show, compare, draft and save in the form's shape. Regression:
// since R23 the form started from the stored arrays, so the textarea showed
// "BibsPop-up goalsBalls" and saving could store that as one item.
import { test, expect } from './fixtures.js';
import { loadDemo, savedState, STORAGE_KEY } from './helpers.js';

const EQUIPMENT = ['Bibs', 'Pop-up goals', 'Balls'];
const POINTS = ['Head up before the first touch', 'Pass into the space, not the feet'];

async function seedDrill(page) {
  await loadDemo(page);
  await page.evaluate(
    ({ key, equipment, coachingPoints }) => {
      const s = JSON.parse(localStorage.getItem(key));
      s.drills.push({
        id: 'lists',
        name: 'List drill',
        durationMin: 15,
        equipment,
        coachingPoints,
        ageGroups: [],
        notes: '',
      });
      localStorage.setItem(key, JSON.stringify(s));
    },
    { key: STORAGE_KEY, equipment: EQUIPMENT, coachingPoints: POINTS },
  );
  await page.goto('/#/drills');
  await page.reload();
}

async function openEdit(page) {
  const card = page.locator('details.drill', { hasText: 'List drill' });
  if (!(await card.getAttribute('open'))) await card.locator('summary').click();
  await card.getByRole('button', { name: 'Edit drill' }).click();
  return page.getByRole('dialog', { name: 'Edit drill' });
}

const stored = async (page) => (await savedState(page)).drills.find((d) => d.id === 'lists');

test('edit drill shows one item per line, and saving Minutes only keeps both lists', async ({ page }) => {
  await seedDrill(page);
  const form = await openEdit(page);
  await expect(form.getByLabel('Equipment')).toHaveValue(EQUIPMENT.join('\n'));
  await expect(form.getByLabel('Coaching points')).toHaveValue(POINTS.join('\n'));

  await form.getByLabel('Minutes').selectOption('20');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);

  const d = await stored(page);
  expect(d.durationMin).toBe(20);
  expect(d.equipment).toEqual(EQUIPMENT);
  expect(d.coachingPoints).toEqual(POINTS);
});

test('adding an equipment line (as a coach would) saves one item per line', async ({ page }) => {
  await seedDrill(page);
  const form = await openEdit(page);
  // Type at the end of what the form shows, rather than replacing it: the
  // corrupting path was editing run-together text and saving it.
  const equipment = form.getByLabel('Equipment');
  await equipment.evaluate((el) => {
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  });
  await equipment.pressSequentially('\nCones');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);

  const d = await stored(page);
  expect(d.equipment).toEqual([...EQUIPMENT, 'Cones']);
  expect(d.coachingPoints).toEqual(POINTS); // untouched
});

test('an unchanged drill form is not dirty: Cancel closes without asking', async ({ page }) => {
  await seedDrill(page);
  const form = await openEdit(page);
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0); // no "Discard changes?"
  expect(await stored(page)).toMatchObject({ equipment: EQUIPMENT, coachingPoints: POINTS });
});

test('a drill draft (Back, then Resume) keeps the lines and saves the lists intact', async ({ page }) => {
  await seedDrill(page);
  let form = await openEdit(page);
  await form.getByLabel('Minutes').selectOption('25');
  await page.evaluate(() => history.back()); // Back keeps a draft
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.locator('.toast', { hasText: 'Draft kept' }).getByRole('button', { name: 'Resume' }).click();
  form = page.getByRole('dialog', { name: 'Edit drill' });
  await expect(form.getByLabel('Minutes')).toHaveValue('25');
  await expect(form.getByLabel('Equipment')).toHaveValue(EQUIPMENT.join('\n'));
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);

  expect(await stored(page)).toMatchObject({ durationMin: 25, equipment: EQUIPMENT, coachingPoints: POINTS });
});

// Audit: no other edit form reshapes a field today. If one ever starts to
// without toFormValues, its untouched form would count as changed.
test('every other edit form opened and closed unchanged is not dirty', async ({ page }) => {
  await loadDemo(page);
  const s = await savedState(page);
  const leo = s.players.find((p) => p.name === 'Leo Martins');
  const forms = [
    [
      'Edit player',
      async () => {
        await page.goto(`/#/players/${leo.id}`);
        await page.getByRole('button', { name: 'Edit' }).click();
      },
    ],
    [
      'Edit session',
      async () => {
        await page.goto(`/#/sessions/${s.sessions[0].id}`);
        await page.getByRole('button', { name: /^Edit (player|session) / }).click();
      },
    ],
    [
      'Edit 1-1 booking',
      async () => {
        const b = s.bookings[0];
        await page.goto(`/#/players/${b.playerId}`);
        await page.goto(`/#/bookings?week=${b.date}`);
        await page.locator('.booking-main').first().click();
      },
    ],
  ];
  for (const [name, open] of forms) {
    await open();
    const form = page.getByRole('dialog', { name });
    await expect(form).toBeVisible();
    await form.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog'), `${name}: no "Discard changes?"`).toHaveCount(0);
  }
  expect(await savedState(page)).toEqual(s); // nothing written
});
