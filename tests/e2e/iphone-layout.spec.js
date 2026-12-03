// Layout problems found on a real iPhone (portrait and landscape recordings).
// Native controls can't be fully reproduced here, so these tests pin the CSS
// that fixes them; a real-iPhone check is still needed for native controls.
import { test, expect } from '@playwright/test';
import { loadDemo, savedState } from './helpers.js';

const PORTRAIT = { width: 320, height: 700 };
const LANDSCAPE = { width: 844, height: 390 }; // iPhone 14 on its side

// ---------- 1. Date/time inputs never widen a form ----------

const DATE_FORMS = {
  'Add player': async (page) => {
    await page.goto('/#/players');
    await page.getByRole('button', { name: 'Add player', exact: true }).click();
  },
  'Plan session': async (page) => {
    await page.goto('/#/sessions');
    await page.getByRole('button', { name: 'Plan session', exact: true }).click();
  },
  'New 1-1 booking': async (page) => {
    await page.goto('/#/bookings');
    await page.getByRole('button', { name: 'Add booking', exact: true }).click();
  },
  Rate: async (page) => {
    const leo = (await savedState(page)).players.find((p) => p.name === 'Leo Martins');
    await page.goto(`/#/progress/${leo.id}`);
    await page.getByRole('button', { name: 'Rate now' }).click();
  },
};

test.describe('1. date/time inputs', () => {
  for (const [name, open] of Object.entries(DATE_FORMS)) {
    test(`${name}: date/time inputs are plain blocks as wide as their field`, async ({ page }) => {
      await loadDemo(page);
      for (const size of [PORTRAIT, LANDSCAPE]) {
        await page.setViewportSize(size);
        await page.reload();
        await open(page);
        const sheet = page.getByRole('dialog');
        await expect(sheet).toBeVisible();
        const inputs = await sheet.locator('input[type="date"], input[type="time"]').evaluateAll((els) =>
          els.map((el) => {
            const cs = getComputedStyle(el);
            const field = el.closest('.field') || el.parentElement;
            return {
              type: el.type,
              appearance: cs.appearance,
              webkitAppearance: cs.webkitAppearance,
              display: cs.display,
              minWidth: cs.minWidth,
              boxSizing: cs.boxSizing,
              width: Math.round(el.getBoundingClientRect().width),
              fieldWidth: Math.round(field.getBoundingClientRect().width),
            };
          }),
        );
        expect(inputs.length, `${name} has date/time inputs`).toBeGreaterThan(0);
        for (const i of inputs) {
          const where = `${name} ${i.type} at ${size.width}px`;
          expect.soft(i.appearance, where).toBe('none');
          expect.soft(i.webkitAppearance, where).toBe('none');
          expect.soft(i.display, where).toBe('block');
          expect.soft(i.minWidth, where).toBe('0px');
          expect.soft(i.boxSizing, where).toBe('border-box');
          expect.soft(i.width, `${where}: input width = field width`).toBe(i.fieldWidth);
        }
        const body = sheet.locator('.modal-body');
        expect
          .soft(await body.evaluate((el) => el.scrollWidth <= el.clientWidth), `${name} at ${size.width}px: no pan`)
          .toBe(true);
      }
    });
  }
});
