// Rate players from a session: one sheet, one player per screen, Save & next /
// Skip, a summary with Undo. Fixed "today": Wed 25 Nov 2026 12:00.
// Setup: the demo's past U9 session (18 Nov, 17:00) with
//   Ava present (already rated on 18 Nov: Dribbling 3, Passing 3),
//   Ella Reid (U11) present as a guest, Leo present,
//   Mia present but archived (not rated), Sam late (Joined 20 Nov, after the session),
//   Noah absent.
// So the run is: Ava, Ella Reid, Leo Martins, Sam Patel (4).
import { test, expect } from './fixtures.js';
import { loadDemo, savedState, trackErrors, STORAGE_KEY } from './helpers.js';

const SESSION_DATE = '2026-11-18';

async function setup(page) {
  await loadDemo(page);
  const ids = await page.evaluate(
    ({ key, date }) => {
      const s = JSON.parse(localStorage.getItem(key));
      const by = (n) => s.players.find((p) => p.name === n);
      const session = s.sessions.find((x) => x.ageGroup === 'U9' && x.date === date);
      const [ava, ella, leo, mia, sam, noah] = [
        'Ava Okafor',
        'Ella Reid',
        'Leo Martins',
        'Mia Novak',
        'Sam Patel',
        'Noah Kim',
      ].map(by);
      session.title = 'Dribbling & 1v1s';
      session.attendance = {
        [ava.id]: 'present',
        [ella.id]: 'present',
        [leo.id]: 'present',
        [mia.id]: 'present',
        [sam.id]: 'late',
        [noah.id]: 'absent',
      };
      mia.archived = true;
      mia.archivedAt = '2026-11-20T10:00:00.000Z';
      sam.joinedOn = '2026-11-20';
      s.ratings = s.ratings.filter((r) => r.date !== date);
      s.ratings.push({ id: 'ava18', playerId: ava.id, date, scores: { dribbling: 3, passing: 3 }, notes: '' });
      localStorage.setItem(key, JSON.stringify(s));
      return { session: session.id, ava: ava.id, ella: ella.id, leo: leo.id, sam: sam.id };
    },
    { key: STORAGE_KEY, date: SESSION_DATE },
  );
  await page.goto(`/#/sessions/${ids.session}`);
  await page.reload();
  const short = (iso) => page.evaluate((d) => import('/js/utils/date.js').then((m) => m.formatShortDate(d)), iso);
  return { ids, short, sheet: page.getByRole('dialog') };
}

/**
 * Open the run over everyone who came (Ava, already rated that day, included),
 * as "Rate players"/"Rate again" do. The button's own choice of who to walk
 * ("Continue rating" walks only who's left) is tested in "Ratings card".
 */
const startRun = (page) =>
  page.evaluate(() => import('/js/views/rating-run.js').then((m) => m.openRatingRun(location.hash.split('/')[2])));
const score = (sheet, label) => sheet.getByRole('button', { name: label, exact: true });
const saveNext = (sheet) => sheet.getByRole('button', { name: /^Save & (next|finish)$/ });
const skip = (sheet) => sheet.getByRole('button', { name: 'Skip', exact: true });
const heading = (sheet) => sheet.locator('.run-player');
/**
 * Tap a footer button like a coach does: the footer ignores taps for a moment
 * after moving to the next player (a double tap must advance only once), so
 * let that moment pass first (real time).
 */
const settle = (page) => page.waitForTimeout(450);
const tap = async (button) => {
  await settle(button.page());
  await button.click();
};
const ratingsOn = async (page, playerId) =>
  (await savedState(page)).ratings.filter((r) => r.playerId === playerId && r.date === SESSION_DATE);

test.describe('the button', () => {
  test('a past session offers "Rate players (N)" for Present and Late players, not archived', async ({ page }) => {
    await setup(page);
    // Without Ava's rating that day nobody is rated yet.
    await page.evaluate((k) => {
      const s = JSON.parse(localStorage.getItem(k));
      s.ratings = s.ratings.filter((r) => r.id !== 'ava18');
      localStorage.setItem(k, JSON.stringify(s));
    }, STORAGE_KEY);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Rate players (4)' })).toBeVisible();
  });

  test('no button for a session later today; a line instead when nobody came', async ({ page }) => {
    const { ids } = await setup(page);
    await page.evaluate(
      ({ key, id }) => {
        const s = JSON.parse(localStorage.getItem(key));
        const x = s.sessions.find((y) => y.id === id);
        x.date = '2026-11-25';
        x.time = '12:30';
        localStorage.setItem(key, JSON.stringify(s));
      },
      { key: STORAGE_KEY, id: ids.session },
    );
    await page.reload();
    await expect(page.getByRole('button', { name: /^Rate players/ })).toHaveCount(0);
    await expect(page.getByText('Mark who came (Present or Late) to rate them.')).toHaveCount(0);

    await page.evaluate(
      ({ key, id }) => {
        const s = JSON.parse(localStorage.getItem(key));
        const x = s.sessions.find((y) => y.id === id);
        x.date = '2026-11-18';
        x.attendance = Object.fromEntries(Object.keys(x.attendance).map((k) => [k, 'absent']));
        localStorage.setItem(key, JSON.stringify(s));
      },
      { key: STORAGE_KEY, id: ids.session },
    );
    await page.reload();
    await expect(page.getByRole('button', { name: /^Rate players/ })).toHaveCount(0);
    await expect(page.getByText('Mark who came (Present or Late) to rate them.')).toBeVisible();
  });
});

test.describe('stepping through', () => {
  test('counter, fixed date, focus and announcement; Save & next saves at once with the session', async ({ page }) => {
    const errs = trackErrors(page);
    const { ids, short, sheet } = await setup(page);
    await startRun(page);
    await expect(sheet.getByRole('heading', { name: 'Rate players · Dribbling & 1v1s' })).toBeVisible();
    await expect(sheet.locator('.run-counter')).toHaveText('1 of 4');
    await expect(heading(sheet)).toHaveText('Ava Okafor');
    await expect(heading(sheet)).toBeFocused();
    // Announced once, by the focus: the heading's name carries the position.
    await expect(heading(sheet)).toHaveAccessibleName('Player 1 of 4, Ava Okafor');
    await expect(sheet.locator('.modal-body [aria-live]')).toHaveCount(0);
    await expect(sheet.locator('input[type=date]')).toHaveCount(0);
    await expect(sheet.locator('.rating-fixed-date')).toContainText(await short(SESSION_DATE));

    // Ava: already rated that day → edit mode; Save & next unchanged just moves on.
    await expect(sheet.getByText(`Editing ${await short(SESSION_DATE)} rating`)).toBeVisible();
    await expect(score(sheet, 'Dribbling 3')).toHaveAttribute('aria-pressed', 'true');
    await tap(skip(sheet));

    // Ella (guest): a new rating saves at once, no dialog.
    await expect(sheet.locator('.run-counter')).toHaveText('2 of 4');
    await expect(heading(sheet)).toHaveText('Ella Reid');
    await expect(heading(sheet)).toBeFocused();
    await expect(heading(sheet)).toHaveAccessibleName('Player 2 of 4, Ella Reid');
    await expect(sheet.locator('.modal-body [aria-live]')).toHaveCount(0);
    await score(sheet, 'Passing 4').click();
    await tap(saveNext(sheet));
    await expect(page.getByRole('dialog')).toHaveCount(1); // no confirm
    await expect(sheet.locator('.run-counter')).toHaveText('3 of 4');
    const [ella] = await ratingsOn(page, ids.ella);
    expect(ella).toMatchObject({ date: SESSION_DATE, sessionId: ids.session, scores: { passing: 4 } });
    expect(await sheet.locator('.modal-body').evaluate((b) => b.scrollTop)).toBe(0);
    // No Undo toast per player during the run.
    await expect(page.locator('.toast')).toHaveCount(0);

    // Skip saves nothing.
    await expect(heading(sheet)).toHaveText('Leo Martins');
    await score(sheet, 'Shooting 2').click();
    await tap(skip(sheet));
    expect(await ratingsOn(page, ids.leo)).toEqual([]);

    // The last player: Save & finish.
    await expect(heading(sheet)).toHaveText('Sam Patel');
    await expect(sheet.getByRole('button', { name: 'Save & finish' })).toBeVisible();
    errs.expectNone();
  });

  test('Skip sits far left, Save & next far right, not adjacent', async ({ page }) => {
    const { sheet } = await setup(page);
    await startRun(page);
    const foot = await sheet.locator('.modal-foot').boundingBox();
    const s = await skip(sheet).boundingBox();
    const n = await saveNext(sheet).boundingBox();
    expect(s.x - foot.x).toBeLessThan(foot.width * 0.1);
    expect(foot.x + foot.width - (n.x + n.width)).toBeLessThan(foot.width * 0.1);
    expect(n.x - (s.x + s.width)).toBeGreaterThanOrEqual(foot.width * 0.25);
  });

  test('amending an existing rating confirms the diff over the panel; Cancel keeps the scores', async ({ page }) => {
    const { ids, sheet } = await setup(page);
    await startRun(page);
    await score(sheet, 'Dribbling 4').click();
    await tap(saveNext(sheet));
    const confirm = page.getByRole('dialog', { name: 'Save these changes?' });
    await expect(confirm.locator('.change-list li')).toHaveText(['Dribbling 3 → 4']);
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(heading(sheet)).toHaveText('Ava Okafor');
    await expect(score(sheet, 'Dribbling 4')).toHaveAttribute('aria-pressed', 'true');

    await tap(saveNext(sheet));
    await confirm.getByRole('button', { name: 'Save changes' }).click();
    await expect(heading(sheet)).toHaveText('Ella Reid');
    const [ava] = await ratingsOn(page, ids.ava);
    expect(ava.scores).toEqual({ dribbling: 4, passing: 3 });
    expect(ava.sessionId).toBe(ids.session);
  });

  test('Joined after the session: the note, the choice (confirmed), or Skip', async ({ page }) => {
    const { ids, short, sheet } = await setup(page);
    await startRun(page);
    for (let i = 0; i < 3; i++) await tap(skip(sheet));
    await expect(heading(sheet)).toHaveText('Sam Patel');
    await expect(sheet.getByText(`Before Sam Patel's Joined date (${await short('2026-11-20')})`)).toBeVisible();
    await score(sheet, 'Fitness 4').click();
    await tap(saveNext(sheet));
    await expect(page.getByRole('dialog')).toHaveCount(1); // refused by the note, no confirm
    expect(await ratingsOn(page, ids.sam)).toEqual([]);

    await sheet.getByRole('button', { name: `Change Joined date to ${await short(SESSION_DATE)}` }).click();
    await tap(saveNext(sheet));
    const confirm = page.getByRole('dialog', { name: 'Save these changes?' });
    await expect(confirm.locator('.change-list li').last()).toContainText('Joined date');
    await confirm.getByRole('button', { name: 'Save changes' }).click();
    await expect(sheet.locator('.run-summary')).toBeVisible();
    const s = await savedState(page);
    expect(s.players.find((p) => p.id === ids.sam).joinedOn).toBe(SESSION_DATE);
    expect(await ratingsOn(page, ids.sam)).toHaveLength(1);
  });
});

test.describe('summary', () => {
  /** Ava updated, Ella rated, Leo skipped, Sam rated with the Joined move. */
  async function runThrough(page) {
    const ctx = await setup(page);
    const { sheet, short } = ctx;
    await startRun(page);
    await score(sheet, 'Dribbling 4').click();
    await tap(saveNext(sheet));
    await page
      .getByRole('dialog', { name: 'Save these changes?' })
      .getByRole('button', { name: 'Save changes' })
      .click();
    await score(sheet, 'Passing 4').click();
    await tap(saveNext(sheet));
    await tap(skip(sheet));
    await score(sheet, 'Fitness 4').click();
    await sheet.getByRole('button', { name: `Change Joined date to ${await short(SESSION_DATE)}` }).click();
    await tap(saveNext(sheet));
    await page
      .getByRole('dialog', { name: 'Save these changes?' })
      .getByRole('button', { name: 'Save changes' })
      .click();
    await expect(sheet.locator('.run-summary')).toBeVisible();
    return ctx;
  }
  const row = (sheet, name) => sheet.locator('.run-row', { hasText: name });

  test('counts, outcomes, and Undo per player (with the Joined move)', async ({ page }) => {
    const { ids, sheet } = await runThrough(page);
    await expect(sheet.locator('.run-summary-head')).toHaveText('2 rated · 1 updated · 1 skipped');
    await expect(row(sheet, 'Ava Okafor')).toContainText('updated');
    await expect(row(sheet, 'Ella Reid')).toContainText('rated');
    await expect(row(sheet, 'Leo Martins')).toContainText('skipped');

    await row(sheet, 'Ella Reid').getByRole('button', { name: 'Undo' }).click();
    await expect(row(sheet, 'Ella Reid')).toContainText('undone');
    expect(await ratingsOn(page, ids.ella)).toEqual([]);

    await row(sheet, 'Sam Patel').getByRole('button', { name: 'Undo' }).click();
    await expect(row(sheet, 'Sam Patel')).toContainText('undone');
    const s = await savedState(page);
    expect(s.players.find((p) => p.id === ids.sam).joinedOn).toBe('2026-11-20');
    expect(await ratingsOn(page, ids.sam)).toEqual([]);

    await row(sheet, 'Ava Okafor').getByRole('button', { name: 'Undo' }).click();
    const [ava] = await ratingsOn(page, ids.ava);
    expect(ava.scores).toEqual({ dribbling: 3, passing: 3 });
  });

  test('Undo after another tab changed the rating says so and changes nothing', async ({ page }) => {
    const { ids, sheet } = await runThrough(page);
    await page.evaluate(
      ({ key, id }) => {
        const s = JSON.parse(localStorage.getItem(key));
        const r = s.ratings.find((x) => x.playerId === id && x.date === '2026-11-18');
        r.scores = { passing: 2 };
        r.updatedAt = '2026-11-25T12:30:00.000Z';
        const v = JSON.stringify(s);
        localStorage.setItem(key, v);
        window.dispatchEvent(new StorageEvent('storage', { key, newValue: v }));
      },
      { key: STORAGE_KEY, id: ids.ella },
    );
    await row(sheet, 'Ella Reid').getByRole('button', { name: 'Undo' }).click();
    await expect(row(sheet, 'Ella Reid')).toContainText('Changed since, not undone');
    const [ella] = await ratingsOn(page, ids.ella);
    expect(ella.scores).toEqual({ passing: 2 });
  });

  test('"Rate <name>" on a skipped player reopens the run there and returns to the summary', async ({ page }) => {
    const { ids, sheet } = await runThrough(page);
    await row(sheet, 'Leo Martins').getByRole('button', { name: 'Rate Leo Martins' }).click();
    await expect(heading(sheet)).toHaveText('Leo Martins');
    await score(sheet, 'Shooting 3').click();
    await tap(saveNext(sheet));
    await expect(sheet.locator('.run-summary')).toBeVisible();
    await expect(row(sheet, 'Leo Martins')).toContainText('rated');
    await expect(sheet.locator('.run-summary-head')).toHaveText('3 rated · 1 updated');
    expect(await ratingsOn(page, ids.leo)).toHaveLength(1);
    await sheet.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});

test('× mid-run asks about typed scores, then shows the summary so far', async ({ page }) => {
  const { sheet } = await setup(page);
  await startRun(page);
  await tap(skip(sheet));
  await score(sheet, 'Passing 2').click();
  await sheet.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('dialog', { name: 'Discard changes?' }).getByRole('button', { name: 'Discard' }).click();
  await expect(sheet.locator('.run-summary')).toBeVisible();
  await expect(sheet.locator('.run-summary-head')).toHaveText('1 skipped · 3 not reached');
  await expect(sheet.locator('.run-row', { hasText: 'Ella Reid' })).toContainText('not reached');
});

test('History says "Rated at <session>" for run ratings; amending keeps it', async ({ page }) => {
  const { ids, sheet } = await setup(page);
  await startRun(page);
  await tap(skip(sheet));
  await score(sheet, 'Passing 4').click();
  await tap(saveNext(sheet));
  await sheet.getByRole('button', { name: 'Close' }).click();
  await sheet.getByRole('button', { name: 'Done' }).click();

  await page.goto(`/#/progress/${ids.ella}`);
  const item = page.locator('.list-item').first();
  await expect(item).toContainText('Rated at Dribbling & 1v1s');
  await item.click();
  await score(page.getByRole('dialog'), 'Passing 5').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save rating' }).click();
  await page.getByRole('dialog', { name: 'Save these changes?' }).getByRole('button', { name: 'Save changes' }).click();
  const [ella] = await ratingsOn(page, ids.ella);
  expect(ella.sessionId).toBe(ids.session);

  // A hand-made rating has no line.
  await page.goto(`/#/progress/${ids.leo}`);
  await expect(page.locator('.list-item').first()).not.toContainText('Rated at');
});

// Back or swipe mid-run closes the run at once (R25), never asks, and offers
// the summary in a toast; typed scores are kept as a draft with Resume.
test.describe('@device', () => {
  const back = (page) => page.evaluate(() => history.back());
  const toastWith = (page, text) => page.locator('.toast', { hasText: text });
  // Long flows: on CI's WebKit runner each click can wait seconds for a repaint,
  // so give them the slow budget, and switch the sheet animations off.
  test.beforeEach(async ({ page }) => {
    test.slow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
  });

  test('Back mid-run closes it with the counts and "View summary"; the summary still has Undo', async ({ page }) => {
    const errs = trackErrors(page);
    const { ids, sheet } = await setup(page);
    await startRun(page);
    await score(sheet, 'Dribbling 4').click();
    await tap(saveNext(sheet));
    await page
      .getByRole('dialog', { name: 'Save these changes?' })
      .getByRole('button', { name: 'Save changes' })
      .click();
    await score(sheet, 'Passing 4').click();
    await tap(saveNext(sheet));
    await tap(skip(sheet));
    await expect(heading(sheet)).toHaveText('Sam Patel');

    await back(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(toastWith(page, 'Draft kept')).toHaveCount(0); // nothing typed for Sam
    const counts = toastWith(page, '1 rated, 1 updated, 1 skipped');
    await expect(counts).toBeVisible();
    await counts.getByRole('button', { name: 'View summary' }).click();
    await expect(sheet.locator('.run-summary-head')).toHaveText('1 rated · 1 updated · 1 skipped · 1 not reached');
    await sheet.locator('.run-row', { hasText: 'Ella Reid' }).getByRole('button', { name: 'Undo' }).click();
    await expect(sheet.locator('.run-row', { hasText: 'Ella Reid' })).toContainText('undone');
    expect(await ratingsOn(page, ids.ella)).toEqual([]);
    errs.expectNone();
  });

  test('Back with typed scores keeps a draft; Resume reopens the run at that player', async ({ page }) => {
    const { ids, sheet } = await setup(page);
    await startRun(page);
    await tap(skip(sheet));
    await score(sheet, 'Passing 4').click();
    await tap(saveNext(sheet));
    await expect(heading(sheet)).toHaveText('Leo Martins');
    await score(sheet, 'Shooting 2').click();

    await back(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(toastWith(page, '1 rated, 1 skipped')).toBeVisible();
    await toastWith(page, 'Draft kept').getByRole('button', { name: 'Resume' }).click();

    await expect(heading(sheet)).toHaveText('Leo Martins');
    await expect(sheet.locator('.run-counter')).toHaveText('3 of 4');
    await expect(score(sheet, 'Shooting 2')).toHaveAttribute('aria-pressed', 'true');
    await tap(saveNext(sheet));
    await expect(heading(sheet)).toHaveText('Sam Patel');
    expect((await ratingsOn(page, ids.leo))[0].scores).toEqual({ shooting: 2 });
    await tap(skip(sheet));
    await expect(sheet.locator('.run-summary-head')).toHaveText('2 rated · 2 skipped');
  });
});

test('the Back toasts stay safe: Resume after the summary closed reopens that player; no second sheet', async ({
  page,
}) => {
  const { sheet } = await setup(page);
  const toastWith = (text) => page.locator('.toast', { hasText: text });
  await startRun(page);
  await tap(skip(sheet));
  await tap(skip(sheet));
  await score(sheet, 'Shooting 2').click();
  await page.evaluate(() => history.back());
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // View summary, then Done: the run is over…
  await toastWith('2 skipped').getByRole('button', { name: 'View summary' }).click();
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // …but Resume still goes to Leo with his draft, not back to player 1.
  await toastWith('Draft kept').getByRole('button', { name: 'Resume' }).click();
  await expect(heading(sheet)).toHaveText('Leo Martins');
  await expect(score(sheet, 'Shooting 2')).toHaveAttribute('aria-pressed', 'true');
});

test('a toast action while the run is open does not stack a second sheet', async ({ page }) => {
  const { sheet } = await setup(page);
  const toastWith = (text) => page.locator('.toast', { hasText: text });
  await startRun(page);
  await tap(skip(sheet));
  await score(sheet, 'Passing 2').click();
  await page.evaluate(() => history.back());
  await toastWith('Draft kept').getByRole('button', { name: 'Resume' }).click();
  await expect(heading(sheet)).toHaveText('Ella Reid');
  await toastWith('1 skipped').getByRole('button', { name: 'View summary' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(heading(sheet)).toHaveText('Ella Reid');
});

test.describe('Ratings card', () => {
  const card = (page) => page.locator('section.card', { has: page.getByRole('heading', { name: /^Ratings · / }) });
  const runButton = (page) => page.locator('.rate-players');
  const rowOf = (page, name) => card(page).locator('.rated-row', { hasText: name });
  /** "Continue rating": Ella (Passing 4), then leave via × and Done. */
  async function rateElla(page, sheet) {
    await runButton(page).click();
    await expect(sheet.locator('.run-counter')).toHaveText('1 of 3');
    await expect(heading(sheet)).toHaveText('Ella Reid');
    await score(sheet, 'Passing 4').click();
    await tap(saveNext(sheet));
    await sheet.getByRole('button', { name: 'Close' }).click();
    await sheet.getByRole('button', { name: 'Done' }).click();
  }

  test('any rating on the session date counts; one not made here says "Rated separately"', async ({ page }) => {
    const errs = trackErrors(page);
    const { sheet, short } = await setup(page);
    // Ava was rated by hand that day: rated, separately.
    await expect(card(page).getByRole('heading')).toHaveText('Ratings · 1 of 4 rated');
    await expect(rowOf(page, 'Ava Okafor')).toContainText('Rated separately');
    await expect(card(page).locator('.not-rated .title')).toHaveText(['Ella Reid', 'Leo Martins', 'Sam Patel']);
    await expect(runButton(page)).toHaveText('Continue rating (3 left)');

    await rateElla(page, sheet);
    await expect(card(page).getByRole('heading')).toHaveText('Ratings · 2 of 4 rated');
    await expect(runButton(page)).toHaveText('Continue rating (2 left)');
    const ella = rowOf(page, 'Ella Reid');
    await expect(ella).not.toContainText('Rated separately');
    // One cell per skill in skill order: marker + score, "–" when not observed.
    await expect(ella.locator('.rated-score')).toHaveText([
      /Dribbling.*–/,
      /Passing.*4/,
      /First touch.*–/,
      /Shooting.*–/,
      /Defending.*–/,
      /Fitness.*–/,
    ]);
    await expect(ella.locator('.rated-score .marker-icon')).toHaveCount(6);
    await expect(card(page).locator('.not-rated .title')).toHaveText(['Leo Martins', 'Sam Patel']);

    // Tap → that rating in edit mode.
    await ella.click();
    const form = page.getByRole('dialog');
    await expect(form.getByRole('heading', { name: 'Edit rating · Ella Reid' })).toBeVisible();
    await expect(form.getByText(`Editing ${await short(SESSION_DATE)} rating`)).toBeVisible();
    errs.expectNone();
  });

  test('saving a separate rating from the card links it to this session', async ({ page }) => {
    const { ids } = await setup(page);
    await rowOf(page, 'Ava Okafor').click();
    const form = page.getByRole('dialog');
    await score(form, 'Dribbling 4').click();
    await form.getByRole('button', { name: 'Save rating' }).click();
    await page
      .getByRole('dialog', { name: 'Save these changes?' })
      .getByRole('button', { name: 'Save changes' })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const [ava] = await ratingsOn(page, ids.ava);
    expect(ava).toMatchObject({ sessionId: ids.session, scores: { dribbling: 4, passing: 3 } });
    await expect(rowOf(page, 'Ava Okafor')).not.toContainText('Rated separately');
  });

  test('a row\'s "Rate" starts the run over who\'s left at that player', async ({ page }) => {
    const { sheet } = await setup(page);
    await card(page).getByRole('button', { name: 'Rate Leo Martins' }).click();
    await expect(heading(sheet)).toHaveText('Leo Martins');
    await expect(sheet.locator('.run-counter')).toHaveText('2 of 3');
  });

  test('everyone rated: "Rate again" runs everyone from the first', async ({ page }) => {
    const { ids, sheet } = await setup(page);
    await page.evaluate(
      ({ key, ids: i, date }) => {
        const s = JSON.parse(localStorage.getItem(key));
        s.ratings = s.ratings.filter((r) => r.date !== date);
        for (const pid of [i.ava, i.ella, i.leo, i.sam])
          s.ratings.push({
            id: `r-${pid}`,
            playerId: pid,
            date,
            scores: { fitness: 3 },
            notes: '',
            sessionId: i.session,
          });
        localStorage.setItem(key, JSON.stringify(s));
      },
      { key: STORAGE_KEY, ids, date: SESSION_DATE },
    );
    await page.reload();
    await expect(card(page).getByRole('heading')).toHaveText('Ratings · 4 of 4 rated');
    await expect(card(page).locator('.not-rated')).toHaveCount(0);
    await expect(runButton(page)).toHaveText('Rate again');
    await runButton(page).click();
    await expect(sheet.locator('.run-counter')).toHaveText('1 of 4');
  });
});

test.describe('run fixes', () => {
  test('a double tap on Skip or Save & next advances only one player', async ({ page }) => {
    const { sheet } = await setup(page);
    await startRun(page);
    // Ava is already rated that day: Save & next without changes moves on ("unchanged").
    await settle(page);
    await saveNext(sheet).dblclick();
    await expect(heading(sheet)).toHaveText('Ella Reid');
    await settle(page);
    await skip(sheet).dblclick();
    await expect(heading(sheet)).toHaveText('Leo Martins');
    await expect(sheet.locator('.run-counter')).toHaveText('3 of 4');
  });

  test('after Undo focus stays on that row; a failed Undo loses its button', async ({ page }) => {
    const { ids, sheet } = await setup(page);
    await startRun(page);
    await tap(skip(sheet));
    await score(sheet, 'Passing 4').click();
    await tap(saveNext(sheet));
    await score(sheet, 'Shooting 3').click();
    await tap(saveNext(sheet));
    await sheet.getByRole('button', { name: 'Close' }).click();
    const row = (name) => sheet.locator('.run-row', { hasText: name });

    await row('Ella Reid').getByRole('button', { name: 'Undo' }).click();
    await expect(row('Ella Reid')).toContainText('undone');
    await expect(row('Ella Reid')).toBeFocused();

    // Leo's rating changed in another tab: Undo fails, says so, and its button goes.
    await page.evaluate(
      ({ key, id }) => {
        const s = JSON.parse(localStorage.getItem(key));
        const r = s.ratings.find((x) => x.playerId === id && x.date === '2026-11-18');
        r.scores = { passing: 1 };
        r.updatedAt = '2026-11-25T12:30:00.000Z';
        const v = JSON.stringify(s);
        localStorage.setItem(key, v);
        window.dispatchEvent(new StorageEvent('storage', { key, newValue: v }));
      },
      { key: STORAGE_KEY, id: ids.leo },
    );
    await row('Leo Martins').getByRole('button', { name: 'Undo' }).click();
    await expect(row('Leo Martins')).toContainText('Changed since, not undone');
    await expect(row('Leo Martins').getByRole('button', { name: /Undo/ })).toHaveCount(0);
    await expect(row('Leo Martins')).toBeFocused();
  });
});
