// Session lengths are native <select> pickers (iOS shows a scroll wheel):
// 1-1 length and the 1-1 default in 15-minute steps up to 90, drill minutes
// 1–120. A stored value that isn't in the list is offered as "<n> min
// (current)" so editing never changes it silently.
import { test, expect } from './fixtures.js';
import { loadDemo, savedState, isoDaysFromToday, STORAGE_KEY } from './helpers.js';
import { formatDuration, plural } from '../../js/utils/format.js';

const BOOKING_LABELS = ['15 min', '30 min', '45 min', '60 min', '75 min', '90 min'];

/** Change stored data directly, then reload so the app reads it. */
async function patch(page, fn, arg) {
  await page.evaluate(
    ({ key, src, a }) => {
      const s = JSON.parse(localStorage.getItem(key));
      new Function('s', 'arg', src)(s, a);
      localStorage.setItem(key, JSON.stringify(s));
    },
    { key: STORAGE_KEY, src: fn, a: arg },
  );
  await page.reload();
}

const optionLabels = (select) => select.locator('option').allTextContents();

test.describe('1-1 length', () => {
  test('the booking form picks from 15–90 minutes, default 60', { tag: '@device' }, async ({ page }) => {
    await loadDemo(page);
    await page.goto('/#/bookings');
    await page.getByRole('button', { name: 'Add booking', exact: true }).click();
    const minutes = page.getByRole('dialog').getByRole('combobox', { name: 'Minutes' });
    expect(await minutes.evaluate((el) => el.tagName)).toBe('SELECT');
    expect(await optionLabels(minutes)).toEqual(BOOKING_LABELS);
    await expect(minutes).toHaveValue('60');
  });

  test('"1-1 default minutes" picks from the same list; a new 1-1 uses it', async ({ page }) => {
    await loadDemo(page);
    await page.goto('/#/settings');
    const setting = page.getByRole('combobox', { name: '1-1 default minutes' });
    expect(await optionLabels(setting)).toEqual(BOOKING_LABELS);
    await expect(setting).toHaveValue('60');
    await setting.selectOption('90');
    await page.getByRole('button', { name: 'Save preferences' }).click();
    await expect(page.locator('.toast', { hasText: 'Preferences saved' })).toBeVisible();
    expect((await savedState(page)).settings.defaultDuration).toBe(90);

    await page.goto('/#/bookings');
    await page.getByRole('button', { name: 'Add booking', exact: true }).click();
    await expect(page.getByRole('dialog').getByRole('combobox', { name: 'Minutes' })).toHaveValue('90');
  });

  test('75 and 90 minutes: end time shown and clashes found', async ({ page }) => {
    await loadDemo(page);
    const day = await isoDaysFromToday(page, 2);
    await patch(page, 's.bookings = [];'); // a clean calendar
    for (const [mins, end] of [
      ['75', '17:15'],
      ['90', '17:30'],
    ]) {
      await patch(page, 's.bookings = [];');
      await page.goto(`/#/bookings?week=${day}`);
      await page.getByRole('button', { name: 'Add booking', exact: true }).click();
      let form = page.getByRole('dialog');
      await form.getByLabel('Date').fill(day);
      await form.getByLabel('Player').selectOption({ index: 1 });
      await form.getByLabel('Start').fill('16:00');
      await form.getByRole('combobox', { name: 'Minutes' }).selectOption(mins);
      await form.getByRole('button', { name: 'Save' }).click();
      await expect(form).toHaveCount(0);
      expect((await savedState(page)).bookings[0].durationMin).toBe(Number(mins));
      await expect(page.locator('.booking-time', { hasText: `16:00–${end}` })).toBeVisible();

      // Another 1-1 starting 10 minutes before this one ends clashes...
      const [h, m] = end.split(':').map(Number);
      const clashStart = `${String(h).padStart(2, '0')}:${String(m - 10).padStart(2, '0')}`;
      await page.getByRole('button', { name: 'Add booking', exact: true }).click();
      form = page.getByRole('dialog');
      await form.getByLabel('Date').fill(day);
      await form.getByLabel('Player').selectOption({ index: 1 });
      await form.getByLabel('Start').fill(clashStart);
      await form.getByRole('button', { name: 'Save' }).click();
      await expect(form.locator('.form-warning')).toContainText('This overlaps 1 other 1-1');
      // ...one starting exactly when it ends doesn't.
      await form.getByLabel('Start').fill(end);
      await form.getByRole('button', { name: 'Save' }).click();
      await expect(form).toHaveCount(0);
    }
  });
});

test.describe('drill minutes', () => {
  test(
    'the drill form picks every minute from 1 to 120 ("12 min"), default 15',
    { tag: '@device' },
    async ({ page }) => {
      await loadDemo(page);
      await page.goto('/#/drills');
      await page.getByRole('button', { name: 'Add drill', exact: true }).click();
      const minutes = page.getByRole('dialog').getByRole('combobox', { name: 'Minutes' });
      const labels = await optionLabels(minutes);
      expect(labels).toHaveLength(120);
      expect(labels[0]).toBe('1 min');
      expect(labels[11]).toBe('12 min');
      expect(labels.at(-1)).toBe('120 min');
      await expect(minutes).toHaveValue('15');
    },
  );

  test('a session plan totals a drill with a picked length', async ({ page }) => {
    await loadDemo(page);
    await page.goto('/#/drills');
    await page.getByRole('button', { name: 'Add drill', exact: true }).click();
    const form = page.getByRole('dialog');
    await form.getByLabel('Drill name').fill('Twelve minute drill');
    await form.getByRole('combobox', { name: 'Minutes' }).selectOption('12');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toHaveCount(0);

    const s = await savedState(page);
    expect(s.drills.find((d) => d.name === 'Twelve minute drill').durationMin).toBe(12);
    const session = s.sessions.find((x) => x.drillIds.length);
    const before = session.drillIds.reduce((sum, id) => sum + s.drills.find((d) => d.id === id).durationMin, 0);
    await page.goto(`/#/sessions/${session.id}`);
    await page.getByRole('button', { name: 'Add drills' }).first().click();
    const picker = page.getByRole('dialog', { name: 'Add drills' });
    await picker.getByLabel(/Show drills for all ages/).check();
    await picker.locator('.picker-item', { hasText: 'Twelve minute drill' }).locator('input').check();
    await picker.getByRole('button', { name: 'Add 1 drill' }).click();
    await expect(page.locator('.card-head .badge')).toHaveText(
      `${plural(session.drillIds.length + 1, 'drill')} · ${formatDuration(before + 12)}`,
    );
  });
});

test.describe('a stored length not in the list is kept', () => {
  test('1-1 booking of 50 min: shown as "50 min (current)", unchanged by an edit', async ({ page }) => {
    await loadDemo(page);
    const b = (await savedState(page)).bookings.find((x) => x.status !== 'cancelled');
    await patch(page, 's.bookings.find((x) => x.id === arg).durationMin = 50;', b.id);
    await page.goto(`/#/bookings?week=${b.date}`);
    await page.locator('.booking', { hasText: b.startTime }).locator('.booking-main').first().click();
    const form = page.getByRole('dialog', { name: 'Edit 1-1 booking' });
    const minutes = form.getByRole('combobox', { name: 'Minutes' });
    await expect(minutes).toHaveValue('50');
    expect(await optionLabels(minutes)).toContain('50 min (current)');
    await form.getByLabel('Notes').fill('Edited, length untouched');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toHaveCount(0);
    expect((await savedState(page)).bookings.find((x) => x.id === b.id)).toMatchObject({
      durationMin: 50,
      notes: 'Edited, length untouched',
    });
  });

  test('drill of 150 min: shown as "150 min (current)", unchanged by an edit', async ({ page }) => {
    await loadDemo(page);
    const d = (await savedState(page)).drills[0];
    await patch(page, 's.drills.find((x) => x.id === arg).durationMin = 150;', d.id);
    await page.goto('/#/drills');
    const card = page.locator('details.drill', { hasText: d.name });
    await card.locator('summary').click();
    await card.getByRole('button', { name: 'Edit drill' }).click();
    const form = page.getByRole('dialog', { name: 'Edit drill' });
    const minutes = form.getByRole('combobox', { name: 'Minutes' });
    await expect(minutes).toHaveValue('150');
    expect(await optionLabels(minutes)).toContain('150 min (current)');
    await form.getByLabel('Setup notes').fill('Edited, length untouched');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toHaveCount(0);
    expect((await savedState(page)).drills.find((x) => x.id === d.id).durationMin).toBe(150);
  });

  test('1-1 default of 50 min: shown as "50 min (current)", kept when preferences are saved', async ({ page }) => {
    await loadDemo(page);
    await patch(page, 's.settings.defaultDuration = 50;');
    await page.goto('/#/settings');
    const setting = page.getByRole('combobox', { name: '1-1 default minutes' });
    await expect(setting).toHaveValue('50');
    expect(await optionLabels(setting)).toContain('50 min (current)');
    await page.getByRole('button', { name: 'Save preferences' }).click();
    await expect(page.locator('.toast', { hasText: 'Preferences saved' })).toBeVisible();
    expect((await savedState(page)).settings.defaultDuration).toBe(50);
  });
});
