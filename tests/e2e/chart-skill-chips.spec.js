// Progress chart: skill filter chips (like the age-group filters) instead of a
// strike-out legend. "All" plus one chip per skill, each keeping its colour and
// marker. The chart is never empty, and the choice resets on leaving the page.
import { test, expect } from './fixtures.js';
import { loadDemo, savedState } from './helpers.js';

const SKILLS = ['Dribbling', 'Passing', 'First touch', 'Shooting', 'Defending', 'Fitness'];
const KEY = {
  Dribbling: 'dribbling',
  Passing: 'passing',
  'First touch': 'firstTouch',
  Shooting: 'shooting',
  Defending: 'defending',
  Fitness: 'fitness',
};

async function openChart(page) {
  await loadDemo(page);
  const leo = (await savedState(page)).players.find((p) => p.name === 'Leo Martins');
  await page.goto(`/#/progress/${leo.id}`);
  const chips = page.getByRole('group', { name: 'Skills on the chart' });
  await expect(chips).toBeVisible();
  return { leo, chips, chip: (name) => chips.getByRole('button', { name, exact: true }) };
}

/** Skills whose line is drawn, in chart order. */
const drawn = (page) => page.locator('.chart .chart-series').evaluateAll((gs) => gs.map((g) => g.dataset.skill));

/** Only these chips are pressed ("All" or skills). */
async function expectPressed(chip, pressed) {
  for (const name of ['All', ...SKILLS])
    await expect(chip(name), name).toHaveAttribute('aria-pressed', String(pressed.includes(name)));
}

test('default: All selected and every line shown', async ({ page }) => {
  const { chip } = await openChart(page);
  await expectPressed(chip, ['All']);
  expect(await drawn(page)).toEqual(Object.values(KEY));
});

test('a skill tapped while All is selected shows only that skill', async ({ page }) => {
  const { chip } = await openChart(page);
  await chip('Passing').click();
  await expectPressed(chip, ['Passing']);
  expect(await drawn(page)).toEqual(['passing']);
});

test('more skills add lines; tapping a selected skill removes it', async ({ page }) => {
  const { chip } = await openChart(page);
  await chip('Passing').click();
  await chip('Shooting').click();
  await expectPressed(chip, ['Passing', 'Shooting']);
  expect(await drawn(page)).toEqual(['passing', 'shooting']);
  await chip('Passing').click();
  await expectPressed(chip, ['Shooting']);
  expect(await drawn(page)).toEqual(['shooting']);
});

test('removing the last selected skill returns to All (never an empty chart)', async ({ page }) => {
  const { chip } = await openChart(page);
  await chip('Defending').click();
  await chip('Defending').click();
  await expectPressed(chip, ['All']);
  expect(await drawn(page)).toEqual(Object.values(KEY));
});

test('tapping All shows every line again', async ({ page }) => {
  const { chip } = await openChart(page);
  await chip('Passing').click();
  await chip('Fitness').click();
  await chip('All').click();
  await expectPressed(chip, ['All']);
  expect(await drawn(page)).toEqual(Object.values(KEY));
});

test('chips keep colour and marker; unselected ones are outlined, never struck through', async ({ page }) => {
  const { chips, chip } = await openChart(page);
  await chip('Passing').click();
  for (const name of SKILLS) {
    const c = chip(name);
    await expect(c.locator('[data-marker]')).toHaveCount(1); // the line's marker shape
    const style = await c.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { line: cs.textDecorationLine, border: cs.borderTopStyle, width: parseFloat(cs.borderTopWidth) };
    });
    expect(style.line, name).toBe('none');
    expect(style.border, name).toBe('solid');
    expect(style.width, name).toBeGreaterThan(0);
  }
  await expect(chips.getByRole('button')).toHaveCount(7);
  await expect(page.locator('.legend-item')).toHaveCount(0); // the old strike-out legend is gone
});

test('keyboard: Tab to a chip, Space/Enter toggle it, focus stays on it', async ({ page }) => {
  const { chip } = await openChart(page);
  await chip('All').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab'); // All → Dribbling → Passing
  await expect(chip('Passing')).toBeFocused();
  await page.keyboard.press('Space');
  await expectPressed(chip, ['Passing']);
  await expect(chip('Passing')).toBeFocused(); // survives the redraw
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter'); // Dribbling
  await expectPressed(chip, ['Dribbling', 'Passing']);
  await expect(chip('Dribbling')).toBeFocused();
  expect(await drawn(page)).toEqual(['dribbling', 'passing']);
});

test('the choice resets on leaving the page', async ({ page }) => {
  const { leo, chip } = await openChart(page);
  await chip('Passing').click();
  await page.goto('/#/players');
  await page.goto(`/#/progress/${leo.id}`);
  await expectPressed(chip, ['All']);
  expect(await drawn(page)).toEqual(Object.values(KEY));
});

test('the choice survives a re-render while staying on the page (e.g. a new rating)', async ({ page }) => {
  const { chip } = await openChart(page);
  await chip('Passing').click();
  await page.getByRole('button', { name: 'Rate now' }).click();
  const form = page.getByRole('dialog');
  await form.getByRole('button', { name: 'Shooting 4' }).click();
  await form.getByRole('button', { name: 'Save rating' }).click();
  await expect(form).toHaveCount(0);
  await expectPressed(chip, ['Passing']);
});
