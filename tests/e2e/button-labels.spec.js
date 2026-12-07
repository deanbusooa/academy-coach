// R31: buttons say what they do — a verb and its object ("Save drill",
// "Encrypt backup"), never a bare "OK"/"Save"/"Edit". Where space is tight the
// visible text stays short and the accessible name adds the item ("Edit
// player Leo Martins"), always containing the visible text (WCAG 2.5.3).
import { test, expect } from './fixtures.js';
import { loadDemo, savedState } from './helpers.js';

const BARE = ['ok', 'yes', 'no', 'save', 'edit', 'add', 'delete', 'encrypt', 'unlock', 'submit', 'done', 'go'];

/** Buttons in the top sheet (or the page) with a bare name, or a name that hides the visible text. */
function labelProblems(page) {
  return page.evaluate((bare) => {
    const scope = [...document.querySelectorAll('.modal')].pop() || document.body;
    const out = [];
    for (const el of scope.querySelectorAll('button, [role="button"], a.btn')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || el.closest('[inert]')) continue;
      const visible = el.innerText.replace(/\s+/g, ' ').trim();
      const label = el.getAttribute('aria-label')?.trim();
      const name = (label || visible).toLowerCase();
      if (bare.includes(name)) out.push(`bare "${label || visible}"`);
      // Compare words: case (CSS uppercase) and punctuation don't matter to a voice command.
      const words = (t) =>
        t
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, ' ')
          .trim();
      if (label && visible && !words(label).includes(words(visible)))
        out.push(`name "${label}" doesn't contain its visible text "${visible}"`);
    }
    return out;
  }, BARE);
}

test('no bare button names on any page or main sheet; names contain the visible text', async ({ page }) => {
  test.slow();
  await loadDemo(page);
  const s = await savedState(page);
  const leo = s.players.find((p) => p.name === 'Leo Martins');
  const session = s.sessions.find((x) => x.drillIds.length);
  const past = s.sessions.find((x) => Object.values(x.attendance || {}).includes('present'));
  const check = async (where) => expect.soft(await labelProblems(page), where).toEqual([]);
  const sheet = () => page.getByRole('dialog').last();

  for (const path of [
    '/players',
    `/players/${leo.id}`,
    '/sessions',
    `/sessions/${session.id}`,
    '/bookings',
    `/progress/${leo.id}`,
    '/drills',
    '/settings',
  ]) {
    await page.goto(`/#${path}`);
    await expect(page.locator('#view')).not.toBeEmpty();
    if (path === '/drills') await page.locator('details.drill summary').first().click();
    await check(path);
  }

  const open = async (path, how) => {
    await page.goto(`/#${path}`);
    await page.reload();
    await how();
    await expect(sheet()).toBeVisible();
  };
  const sheets = [
    ['Edit player', `/players/${leo.id}`, () => page.getByRole('button', { name: /^Edit player/ }).click()],
    ['Add player', '/players', () => page.getByRole('button', { name: 'Add player', exact: true }).click()],
    ['Edit session', `/sessions/${session.id}`, () => page.getByRole('button', { name: /^Edit session/ }).click()],
    ['Plan session', '/sessions', () => page.getByRole('button', { name: 'Plan session', exact: true }).click()],
    [
      'Add drills picker',
      `/sessions/${session.id}`,
      () => page.getByRole('button', { name: 'Add drills' }).first().click(),
    ],
    ['New 1-1', '/bookings', () => page.getByRole('button', { name: 'Add booking', exact: true }).click()],
    ['Edit 1-1', '/bookings', () => page.locator('.booking-main').first().click()],
    ['Add drill', '/drills', () => page.getByRole('button', { name: 'Add drill', exact: true }).click()],
    ['Rate', `/progress/${leo.id}`, () => page.getByRole('button', { name: 'Rate now' }).click()],
    ['Edit rating', `/progress/${leo.id}`, () => page.locator('.list-item').first().click()],
    ['Rate players', `/sessions/${past.id}`, () => page.getByRole('button', { name: /^Rate players \(/ }).click()],
    [
      'Rate players: summary',
      `/sessions/${past.id}`,
      async () => {
        await page.getByRole('button', { name: /^Rate players \(/ }).click();
        await sheet().getByRole('button', { name: 'Close' }).click();
        await page.locator('.run-summary').waitFor();
      },
    ],
    ['Rename age group', '/settings', () => page.getByRole('button', { name: 'Rename U9' }).click()],
    ['Encrypted backup', '/settings', () => page.getByRole('button', { name: /Export encrypted/ }).click()],
    ["Can't remove notice", '/settings', () => page.getByRole('button', { name: 'Remove U9' }).click()],
  ];
  for (const [name, path, how] of sheets) {
    await open(path, how);
    await check(`sheet ${name}`);
  }
  // Confirms reached from a sheet.
  await open(`/progress/${leo.id}`, () => page.locator('.list-item').first().click());
  await sheet()
    .getByRole('button', { name: /^Delete/ })
    .click();
  await expect(page.getByRole('dialog', { name: /^Delete Leo Martins's .+ rating\?$/ })).toBeVisible();
  await check('confirm: delete rating');
});

test('the names coaches will hear and see', async ({ page }) => {
  await loadDemo(page);
  const s = await savedState(page);
  const leo = s.players.find((p) => p.name === 'Leo Martins');
  const drill = s.drills.find((d) => d.name === 'Rondo 4v1');

  await page.goto(`/#/players/${leo.id}`);
  await expect(page.getByRole('button', { name: 'Edit player Leo Martins' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit player Leo Martins' }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Save player' })).toBeVisible();

  await page.goto('/#/drills');
  const card = page.locator('details.drill', { hasText: drill.name });
  await card.locator('summary').click();
  await card.getByRole('button', { name: `Edit drill ${drill.name}` }).click();
  const form = page.getByRole('dialog');
  await expect(form.getByRole('button', { name: 'Save drill' })).toBeVisible();
  await expect(form.getByRole('button', { name: 'Delete drill' })).toBeVisible();

  await page.goto('/#/settings');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Add age group' })).toBeVisible();
  await page.getByRole('button', { name: /Export encrypted/ }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Encrypt backup' })).toBeVisible();

  await page.goto('/#/settings');
  await page.reload();
  await page.getByRole('button', { name: 'Remove U9' }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Back to age groups' })).toBeVisible();
});
