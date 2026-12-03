// R12: the player page's "Upcoming 1-1s" uses date AND start time, like the
// rest of the app, so a 1-1 that finished this morning isn't "upcoming".
import { test, expect, FIXED_NOW } from './fixtures.js';
import { loadDemo, savedState, STORAGE_KEY } from './helpers.js';

test('a 1-1 earlier today is not listed as upcoming on the player page (R12)', async ({ page }) => {
  const now = new Date(FIXED_NOW);
  now.setHours(15, 0, 0, 0); // 3 pm today, local time
  await page.clock.setFixedTime(now);
  await loadDemo(page);
  const leo = (await savedState(page)).players.find((p) => p.name === 'Leo Martins');
  const pad = (n) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  await page.evaluate(
    ({ key, id, today: d }) => {
      const s = JSON.parse(localStorage.getItem(key));
      s.bookings = s.bookings.filter((b) => b.playerId !== id); // only the two below
      const base = { playerId: id, date: d, durationMin: 60, price: 30, paid: false, status: 'booked' };
      s.bookings.push({ ...base, id: 'morning', startTime: '09:00', focusArea: 'Finished this morning' });
      s.bookings.push({ ...base, id: 'evening', startTime: '18:00', focusArea: 'Later today' });
      localStorage.setItem(key, JSON.stringify(s));
    },
    { key: STORAGE_KEY, id: leo.id, today },
  );
  await page.goto(`/#/players/${leo.id}`);
  await page.reload();
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Upcoming 1-1s' }) });
  await expect(card).toContainText('18:00');
  await expect(card).not.toContainText('09:00');
});
