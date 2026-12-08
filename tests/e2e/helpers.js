import { expect } from './fixtures.js';

/** Collect uncaught page errors and console errors; assert none at the end of a test. */
export function trackErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  return {
    errors,
    expectNone: () => expect(errors, errors.join('\n')).toEqual([]),
  };
}

/** Open the app on a clean profile and load the demo squad. */
export async function loadDemo(page) {
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Load demo data' }).click();
  await expect(page).toHaveURL(/#\/players$/);
  await expect(page.locator('.list .title').first()).toBeVisible();
}

export const STORAGE_KEY = 'academyCoach.v1';

/** Read the persisted app state from localStorage. */
export function savedState(page) {
  return page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), STORAGE_KEY);
}

/** ISO date n days from today (local), as the app computes it. */
export function isoDaysFromToday(page, n) {
  return page.evaluate((days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }, n);
}

/**
 * Wait until the open sheets have come to rest, before measuring them: their
 * open animations (backdrop fade, sheet slide-up) have finished and the top
 * sheet's box is the same on two frames running. No fixed timeouts: on CI's
 * WebKit a frame can take seconds, and a sheet measured before then sits at
 * its first keyframe (40px low). Reduced motion (the config's default) only
 * shortens the animation; it still ends on a frame.
 */
export async function sheetSettled(page) {
  await expect(page.locator('.modal').last()).toBeVisible();
  await page.evaluate(async () => {
    const backdrops = [...document.querySelectorAll('.modal-backdrop')];
    const finite = (a) => a.effect?.getComputedTiming().endTime !== Infinity;
    await Promise.all(
      backdrops
        .flatMap((b) => b.getAnimations({ subtree: true }))
        .filter(finite)
        .map((a) => a.finished.catch(() => {})), // a cancelled animation rejects: nothing left to wait for
    );
    const modal = backdrops.at(-1).querySelector('.modal');
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const box = () => JSON.stringify(modal.getBoundingClientRect());
    let before = box();
    for (;;) {
      await frame();
      const now = box();
      if (now === before) return;
      before = now;
    }
  });
}

/**
 * Wait until every sheet has closed AND stepped back over its own history entry
 * (the app's signal: `history.state.acModal` is gone). A sheet closed by Cancel,
 * Save or × leaves at once, but its `history.back()` finishes a moment later;
 * WebKit drops a second `history.back()` made while that one is pending, so a
 * test pressing Back right after would lose the press.
 */
export async function sheetsClosed(page) {
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => history.state?.acModal ?? 0)).toBe(0);
}
